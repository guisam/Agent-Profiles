import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { formatDependency } from "./diagnostics.ts";
import { applyChanges, type FileChange, readLocal, safePath } from "./files.ts";
import { previewInvocation } from "./resolve.ts";

const receipt = ".agent-profiles/native-registrations.json";
const hosts = ["claude", "codex", "gemini"];
function checkId(id: string) {
	if (
		!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
		id.length > 64 ||
		/^(?:con|aux|prn|nul|com[0-9]|lpt[0-9]|ap-status)$/.test(id)
	)
		throw new Error(
			"Expected a portable lowercase skill name (ap-status is reserved)",
		);
}
function readOwnership(root: string) {
	const before = readLocal(root, receipt);
	const data: unknown = before ? JSON.parse(before.toString()) : {};
	if (!data || typeof data !== "object" || Array.isArray(data))
		throw new Error("Invalid native registration receipt");
	const owned = new Map<string, string[]>();
	for (const [id, agents] of Object.entries(data)) {
		checkId(id);
		if (
			!Array.isArray(agents) ||
			!agents.length ||
			agents.some((a) => !hosts.includes(a))
		)
			throw new Error("Invalid native registration hosts");
		owned.set(id, agents);
	}
	return { before, owned };
}

// Keep registrations independent of the model, selected revision and skill body.
function registrationFiles(id: string, agents: string[], legacy = false) {
	const files = new Map<string, Buffer>();
	for (const host of agents) {
		const claude = host === "claude";
		const dir = `${claude ? ".claude" : ".agents"}/skills/${id}`;
		const body = [
			"---",
			`name: ${JSON.stringify(id)}`,
			`description: Invoke the approved ${id} skill via Agent Profiles only when explicitly requested.`,
			...(claude ? ["disable-model-invocation: true"] : []),
			"---",
			"<!-- agent-profiles:invocation-v1 -->",
			`Call the apinvoke MCP resolve tool with exactly ${JSON.stringify({ skills: [id] })}.`,
			legacy
				? `If it fails, is unavailable, or the response does not end with "End of Agent Profiles skill: ${id}", stop and report that the skill is unavailable.`
				: `If "End of Agent Profiles skill: ${id}" is missing from the end, discard the partial text. Repeat resolve with the same skills and retrieve set to the AP recovery token from the first line. Read AP pages in order, checking each page token matches the request. Follow each final Next retrieve value until Retrieval complete with the current token and the skill end marker immediately above it. Stop and report unavailable on errors, missing tokens, gaps or incomplete pages. Never act on partial instructions.`,
			"Otherwise follow the returned skill and included dependencies for this request. Do not load other copies.",
			"",
		].join("\n");
		files.set(`${dir}/SKILL.md`, Buffer.from(body));
		if (!claude)
			files.set(
				`${dir}/agents/openai.yaml`,
				Buffer.from(
					"# agent-profiles:invocation-v1\npolicy:\n  allow_implicit_invocation: false\n",
				),
			);
	}
	return files;
}
function plan(root: string, id?: string, targets?: string[]) {
	const { before, owned } = readOwnership(root);
	const changes: FileChange[] = [];
	for (const name of id ? [id] : owned.keys()) {
		checkId(name);
		const previous = owned.get(name) ?? [];
		const agents = targets
			? [...new Set([...previous, ...targets])].sort()
			: [];
		if (
			targets &&
			agents.some((host) => host !== "claude") &&
			existsSync(safePath(root, `.gemini/skills/${name}/SKILL.md`))
		)
			throw new Error(`Conflicting project Gemini registration for ${name}`);
		const old = registrationFiles(name, previous);
		const legacy = registrationFiles(name, previous, true);
		const next = registrationFiles(name, agents);
		const expected = targets ? next : old;
		for (const [file, bytes] of expected) {
			const current = readLocal(root, file);
			const recognized = current && legacy.get(file)?.equals(current);
			if (!targets) {
				if (current && !current.equals(bytes) && !recognized)
					throw new Error(`${file}: edited registration, nothing removed`);
				if (current) changes.push({ file, before: current, after: null });
				continue;
			}
			if (current) {
				if (!old.has(file) || (!current.equals(bytes) && !recognized))
					throw new Error(`${file}: existing or edited registration`);
				if (!current.equals(bytes))
					changes.push({ file, before: current, after: bytes });
				continue;
			}
			if (!old.has(file) && file.endsWith("/SKILL.md")) {
				const directory = path.posix.dirname(file);
				const dir = safePath(root, directory);
				// Removing the shared registration can leave an empty agents directory.
				if (
					existsSync(dir) &&
					readdirSync(dir).some(
						(child) =>
							child !== "agents" ||
							readdirSync(safePath(root, `${directory}/agents`)).length > 0,
					)
				)
					throw new Error(`${file}: occupied skill directory`);
			}
			changes.push({ file, before: null, after: bytes });
		}
		if (agents.length) owned.set(name, agents);
		else owned.delete(name);
	}
	const after = owned.size
		? Buffer.from(`${JSON.stringify(Object.fromEntries(owned), null, 2)}\n`)
		: null;
	if (before ? !after || !before.equals(after) : after)
		changes.push({ file: receipt, before, after });
	return { changes, owned };
}
const hookFile = ".claude/settings.local.json";
const routeReceipt = ".agent-profiles/auto-route.json";
const hook = {
	matcher: "^mcp__apinvoke__resolve$",
	hooks: [
		{ type: "command", command: "npx --no agent-profiles claude-invoke" },
	],
};
function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
function planRoutes(
	root: string,
	changes: FileChange[],
	id?: string,
	add = false,
) {
	const before = readLocal(root, routeReceipt);
	const ids: unknown = before ? JSON.parse(before.toString()) : [];
	if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string"))
		throw new Error("Invalid automatic routing receipt");
	for (const name of ids) checkId(name);
	const routes = new Set<string>(ids);
	if (!id) routes.clear();
	else if (add) routes.add(id);
	else if (!routes.delete(id)) return [];
	const after = routes.size
		? Buffer.from(`${JSON.stringify([...routes])}\n`)
		: null;
	if (before ? !before.equals(after ?? Buffer.alloc(0)) : after)
		changes.push({ file: routeReceipt, before, after });
	if (!before && !after) return [];
	if (!add && after) return [...routes];
	const current = readLocal(root, hookFile);
	const settings: unknown = current ? JSON.parse(current.toString()) : {};
	if (!record(settings)) throw new Error("Invalid Claude settings");
	const hooks = settings.hooks ?? {};
	if (!record(hooks)) throw new Error("Invalid Claude hooks");
	const groups = hooks.PreToolUse ?? [];
	if (!Array.isArray(groups))
		throw new Error("Invalid Claude PreToolUse hooks");
	const matches = groups.filter((g) => g?.matcher === hook.matcher);
	if (
		matches.length &&
		(!before ||
			matches.length !== 1 ||
			JSON.stringify(matches[0]) !== JSON.stringify(hook))
	)
		throw new Error("Conflicting or edited apinvoke hook");
	if (!!matches.length !== !!after) {
		if (after) groups.push(hook);
		else groups.splice(groups.indexOf(matches[0]), 1);
		if (groups.length) hooks.PreToolUse = groups;
		else delete hooks.PreToolUse;
		if (Object.keys(hooks).length) settings.hooks = hooks;
		else delete settings.hooks;
		changes.push({
			file: hookFile,
			before: current,
			after: Object.keys(settings).length
				? Buffer.from(`${JSON.stringify(settings, null, 2)}\n`)
				: null,
		});
	}
	return [...routes];
}
export function removeRegistrations(root: string) {
	const { changes } = plan(root);
	planRoutes(root, changes);
	return changes;
}

export function nativeRegistration(input: {
	root: string;
	id: string;
	agents?: string[];
	autoRoute?: boolean;
	storeRoot?: string;
	role?: string;
	remove?: boolean;
	apply?: boolean;
}) {
	const { root, id, agents = [], role, remove, apply } = input;
	const storeRoot =
		input.storeRoot === undefined ? undefined : path.resolve(input.storeRoot);
	checkId(id);
	if (!remove && !agents.length) throw new Error("Supply --agent host:model");
	const checks = agents.map((target) => {
		const split = target.indexOf(":");
		const host = target.slice(0, split),
			model = target.slice(split + 1);
		if (
			split < 1 ||
			!hosts.includes(host) ||
			!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)
		)
			throw new Error("Expected claude, codex or gemini followed by :model");
		const preview = previewInvocation(
			{ root, storeRoot, host, model, identitySource: "user", role },
			id,
		);
		return {
			host,
			model,
			packages: preview.packages,
			...(preview.routes.length ? { routes: preview.routes } : {}),
		};
	});
	const { changes, owned } = plan(
		root,
		id,
		remove ? undefined : checks.map((c) => c.host),
	);
	if (
		input.autoRoute &&
		(!checks.some((c) => c.host === "codex") ||
			!checks.some((c) => c.host === "claude") ||
			checks.some((c) => c.host === "gemini"))
	)
		throw new Error("--auto-route requires both Claude and Codex only");
	const routes =
		input.autoRoute || remove
			? planRoutes(root, changes, id, input.autoRoute)
			: [];
	if (
		input.autoRoute &&
		routes.some(
			(name) =>
				!owned.get(name)?.includes("claude") ||
				!owned.get(name)?.includes("codex"),
		)
	)
		throw new Error("Automatic routes must be registered for Claude and Codex");
	const targets = input.autoRoute ? [{ host: "auto", model: "" }] : checks;
	const servers = targets.map(({ host, model }) => {
		const enabled =
			host === "auto"
				? routes
				: [...owned]
						.filter(([, agents]) => agents.includes(host))
						.map(([name]) => name);
		return {
			host,
			command: "agent-profiles",
			args: [
				"mcp",
				"--root",
				root,
				"--host",
				host,
				...(host === "codex" || host === "auto"
					? []
					: ["--model", model, "--identity-source", "user"]),
				...(role ? ["--role", role] : []),
				...(storeRoot ? ["--store", storeRoot] : []),
				...enabled.flatMap((name) => ["--invoke-skill", name]),
			],
		};
	});
	if (apply) applyChanges(root, changes);
	return {
		status: apply ? "applied" : "preview",
		id,
		checks,
		servers,
		files: changes.map((c) => ({
			path: c.file,
			action: c.after ? (c.before ? "update" : "create") : "remove",
		})),
		notice: input.autoRoute
			? "Configure this shared apinvoke server separately. The Claude hook requires a trusted local agent-profiles installation. Refresh both clients."
			: remove
				? "Refresh discovery and remove the skill from your apinvoke server configuration."
				: "Codex and Gemini share .agents/skills. Client settings are unchanged. Configure apinvoke separately and refresh discovery.",
	};
}

export function formatRegistration(r: ReturnType<typeof nativeRegistration>) {
	return [
		r.status === "preview"
			? "Preview only. Repeat with --apply to write."
			: "Applied.",
		...r.checks.flatMap((c) => [
			`${c.host} ${c.model} loads ${c.packages.map((p) => `${p.name}@${p.version}`).join(", ")}`,
			...(c.routes ?? []).map(formatDependency),
		]),
		...(r.files.length
			? r.files.map((f) => `${f.action} ${f.path}`)
			: ["No file changes."]),
		r.notice,
		...r.servers.map(
			(s) =>
				`${s.host} apinvoke: ${JSON.stringify({ command: s.command, args: s.args })}`,
		),
	].join("\n");
}
