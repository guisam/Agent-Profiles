import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatContext } from "./diagnostics.ts";
import { readLocal } from "./files.ts";
import { managedSpan } from "./integrations.ts";
import { resolveInstructions } from "./resolve.ts";

type Options = {
	root: string;
	storeRoot?: string;
	role?: string;
	skills?: string[];
};

function checkProject(root: string) {
	const file = readLocal(root, "GEMINI.md");
	if (file && managedSpan(file, "GEMINI.md", "gemini"))
		throw new Error(
			"Remove the Agent Profiles block from GEMINI.md before enabling request delivery.",
		);
	if (!readLocal(root, ".agent-profiles/agents.yaml"))
		throw new Error(
			"Missing .agent-profiles/agents.yaml in the selected project.",
		);
}

function resolveRequest(options: Options, model: string) {
	checkProject(options.root);
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model))
		throw new Error("Invalid Gemini request model.");
	const result = resolveInstructions({
		...options,
		model,
		host: "gemini",
		identitySource: "host",
		lockMode: "required",
	});
	if (result.matchedBy !== "model")
		throw new Error(
			"Declare this exact request model under models in agents.yaml.",
		);
	if (
		result.installRequired ||
		result.unsatisfied.length ||
		("withheld" in result &&
			Array.isArray(result.withheld) &&
			result.withheld.length) ||
		result.required.some((s) => s.type === "host")
	)
		throw new Error(
			"Check the lock, trust policy and required instruction skills with doctor and resolve.",
		);
	return result;
}

export function geminiHook(options: Options, model?: string) {
	const root = realpathSync.native(options.root);
	const config = {
		...options,
		root,
		storeRoot:
			options.storeRoot === undefined
				? undefined
				: path.resolve(options.storeRoot),
	};
	checkProject(root);
	if (model !== undefined) {
		const r = resolveRequest(config, model);
		return {
			model,
			profile: r.profile,
			role: r.role,
			lockState: r.lockState,
			loaded: r.loaded.map(({ id, kind, package: pkg }) => ({
				id,
				kind,
				version: pkg?.version,
			})),
		};
	}
	const launcher = realpathSync.native(
		fileURLToPath(
			new URL(
				import.meta.url.endsWith(".ts")
					? "./gemini-launcher.ts"
					: "./gemini-launcher.js",
				import.meta.url,
			),
		),
	);
	for (const file of [process.execPath, launcher]) {
		const relative = path.relative(root, file);
		if (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`))
			throw new Error(
				"Generate the hook with Node and Agent Profiles installed outside the target project.",
			);
		if (!/^[a-zA-Z0-9_ .:/\\@()+-]+$/.test(file))
			throw new Error(
				"Use a simple installation path without shell special characters.",
			);
	}
	const payload = Buffer.from(JSON.stringify(config)).toString("base64url");
	// Gemini uses PowerShell on Windows. A bare quoted executable is a
	// string there. Exit 2 also blocks if the launcher itself cannot start.
	const run = `"${process.execPath}" "${launcher}" ${payload}`;
	const command =
		process.platform === "win32"
			? `& ${run}; if ($LASTEXITCODE -ne 0) { exit 2 }`
			: `${run} || exit 2`;
	return {
		hooks: {
			BeforeModel: [
				{
					hooks: [
						{
							type: "command",
							name: "agent-profiles-request",
							timeout: 15000,
							command,
						},
					],
				},
			],
		},
	};
}

// The launcher gives this worker only the fixed configuration and request ID.
// No prompts, conversation history or transcript paths enter the resolver.
if (import.meta.main) {
	const options = JSON.parse(
		Buffer.from(process.argv[2], "base64url").toString(),
	);
	const result = resolveRequest(options, process.argv[3]);
	console.log(
		JSON.stringify({
			context: formatContext(result, { invocation: "gemini-hook" }),
		}),
	);
}
