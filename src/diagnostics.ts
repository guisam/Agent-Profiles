import { closeSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";
import {
	bootstrapBlock,
	integrations,
	renderResolveCommand,
	shells,
} from "./integrations.ts";
import type { Untyped } from "./packages.ts";

const clean = (value: unknown) =>
	stripVTControlCharacters(String(value)).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

export function measureText(content: string) {
	return {
		bytes: Buffer.byteLength(content, "utf8"),
		characters: [...content].length,
	};
}

// Scan unloaded text for exact counts without retaining its body in the result.
export function measureFile(file: string) {
	const descriptor = openSync(file, "r");
	try {
		const decoder = new StringDecoder("utf8");
		const buffer = Buffer.alloc(65536);
		let bytes = 0,
			characters = 0;
		for (;;) {
			const size = readSync(descriptor, buffer, 0, buffer.length, null);
			const text = size
				? decoder.write(buffer.subarray(0, size))
				: decoder.end();
			const measured = measureText(text);
			bytes += measured.bytes;
			characters += measured.characters;
			if (!size) return { bytes, characters };
		}
	} finally {
		closeSync(descriptor);
	}
}

function total(entries: { bytes: number; characters: number }[]) {
	return entries.reduce(
		(sum: { files: number; bytes: number; characters: number }, entry) => ({
			files: sum.files + 1,
			bytes: sum.bytes + entry.bytes,
			characters: sum.characters + entry.characters,
		}),
		{ files: 0, bytes: 0, characters: 0 },
	);
}

/** surface: the managed host instruction block actually installed, when known. */
export function contextDiagnostics(
	loaded: Untyped[],
	available: Untyped[],
	required: Untyped[] = [],
	consumer?: string,
	surface: { file: string; block: Buffer } | null = null,
) {
	const loadedSkills = new Set(
		loaded
			.filter((entry) => entry.kind.endsWith("-skill"))
			.map((entry) => entry.id),
	);
	const host = (list: Untyped, requirement: Untyped) =>
		list
			.filter((skill: Untyped) => skill.type === "host")
			.map(({ id, host, hostId, verification, usable }: Untyped) => ({
				id,
				host,
				hostId,
				requirement,
				verification,
				usable,
				bytes: null,
				characters: null,
			}));
	return {
		scope: "resolved-instruction-bodies",
		encoding: "utf8",
		characterUnit: "unicode-code-points",
		excluded: [
			"host-context",
			"repository-instructions",
			"bootstrap-instructions",
			"host-native-skills",
			"inventory-rendering",
			"output-formatting",
		],
		managed: {
			profile: total(loaded.filter((entry) => entry.kind === "profile")),
			role: total(loaded.filter((entry) => entry.kind === "role")),
			requiredSkills: total(
				loaded.filter((entry) => entry.kind === "required-skill"),
			),
			requestedSkills: total(
				loaded.filter((entry) => entry.kind === "requested-skill"),
			),
			total: total(loaded),
		},
		availableNotLoaded: total(
			available.filter(
				(entry) => entry.type !== "host" && !loadedSkills.has(entry.id),
			),
		),
		// Delivered by the host's own skill mechanism; Agent Profiles never injects or measures them.
		hostSkills: [
			...host(required, "required"),
			...host(available, "available"),
		],
		// Bootstrap mode adds this managed block to each host instruction surface; native integrations need none.
		// The installed block is measured as stored (CRLF files hold a CRLF block); otherwise the block init would write with LF.
		bootstrap: !consumer
			? {
					scope: "not-measured",
					host: null,
					file: null,
					installed: false,
					bytes: null,
					characters: null,
				}
			: surface
				? {
						scope: "installed-managed-block",
						host: consumer,
						file: surface.file,
						installed: true,
						...measureText(surface.block.toString("utf8")),
					}
				: {
						scope: "expected-managed-block",
						host: consumer,
						file: null,
						installed: false,
						...measureText(bootstrapBlock(consumer).toString("utf8")),
					},
		repository: {
			path: "AGENTS.md",
			suppliedBy: "host",
			status: "host-supplied",
			injection: "host-controlled",
			bytes: null,
			characters: null,
			otherInstructions: { status: "unobserved", suppliedBy: "host" },
		},
		host: {
			systemInstructions: { status: "unobserved" },
			tools: { status: "unobserved" },
			builtInSkills: { status: "unobserved" },
			otherContext: { status: "unobserved" },
		},
		tokens: { value: null, kind: "not-calculated", method: null },
	};
}

export function resolutionOutput(result: Untyped, contents = false) {
	return {
		...result,
		loaded: contents
			? result.loaded
			: result.loaded.map(({ content, ...entry }: Untyped) => entry),
	};
}

function injectedSkillIDs(result: Untyped) {
	const ids = new Set(
		result.loaded
			.filter((entry: Untyped) => entry.kind.endsWith("-skill"))
			.map((entry: Untyped) => entry.id),
	);
	for (const entry of result.available) {
		if (
			entry.type !== "instruction" ||
			!entry.package ||
			!result.requestedSkills?.includes(entry.id)
		)
			continue;
		if (
			result.loaded.some(
				(part: Untyped) =>
					part.package?.name === entry.package.name &&
					part.package.version === entry.package.version &&
					part.package.sha256 === entry.package.sha256 &&
					part.package.revisionDigest === entry.package.revisionDigest &&
					part.backing.path === entry.backing.path,
			)
		)
			ids.add(entry.id);
	}
	return ids;
}

export function formatProof(result: Untyped) {
	const size = (entry: Untyped) =>
		`${entry.bytes} B; ${entry.characters} characters`;
	// Package bodies have no repository path; their exact identity and digest locate them.
	const source = (entry: Untyped) =>
		entry.package
			? `${entry.package.name}@${entry.package.version} sha256:${entry.package.sha256}${entry.binding ? ` ${entry.backing.path}` : ""}`
			: entry.path;
	const lines = [
		"Context proof",
		"",
		`Host        ${clean(result.host ?? "(unspecified)")}`,
		`Model       ${clean(result.model ?? "(unknown)")}`,
		`Canonical   ${clean(result.identity.canonical ?? "(none)")}`,
		`Source      ${clean(result.identity.source ?? "(unspecified)")}`,
		`Family      ${clean(result.family ?? "(unknown)")}${result.familySource ? ` (${result.familySource})` : ""}`,
		`Matched by  ${result.matchedBy}`,
		`Profile     ${clean(result.profile)}`,
		`Role        ${clean(result.role)}`,
		"",
		"Injected by Agent Profiles (instruction bodies)",
	];
	for (const [kind, label] of [
		["profile", "Profile"],
		["role", "Role"],
		["required-skill", "Required skills"],
		["requested-skill", "Requested skills"],
		...(result.workflow
			? [
					["dependency", "Dependencies"],
					["workflow", "Workflow companions"],
				]
			: []),
	]) {
		lines.push("", label);
		const entries = result.loaded.filter(
			(entry: Untyped) => entry.kind === kind,
		);
		if (!entries.length) lines.push("  (none)");
		for (const entry of entries) {
			lines.push(`  ${clean(source(entry))}  ${size(entry)}`);
			for (const file of entry.resources ?? [])
				lines.push(`    Declared resource: ${clean(file)} (not injected)`);
		}
	}
	if (result.workflow) {
		lines.push(
			"",
			`Workflow declarations: ${result.workflow.status}; runtime: unverified`,
		);
		for (const peer of result.workflow.peers) {
			const release = (digest: Untyped) => {
				const pkg = result.workflowPeerPackages.find(
					(pkg: Untyped) => pkg.revisionDigest === digest,
				);
				return `${pkg.name}@${pkg.version} revision:${digest}`;
			};
			lines.push(
				`  ${clean(peer.protocol)} major ${peer.major}: ${clean(release(peer.consumer.revisionDigest))} requires ${clean(release(peer.provider.revisionDigest))}`,
			);
		}
		lines.push(
			"Declarations do not establish host loading, invocation or worker compliance.",
		);
	}
	const loadedIDs = injectedSkillIDs(result);
	lines.push(
		"",
		`Agent Profiles managed context: ${size(result.diagnostics.managed.total)}`,
		"",
		"Available, not injected",
	);
	const remaining = result.available.filter(
		(entry: Untyped) => entry.type !== "host" && !loadedIDs.has(entry.id),
	);
	if (!remaining.length) lines.push("  (none)");
	for (const entry of remaining) {
		lines.push(
			`  ${clean(entry.id)} (${clean(source(entry))})  ${size(entry)}`,
		);
		for (const file of entry.resources ?? [])
			lines.push(`    Declared resource: ${clean(file)} (not injected)`);
	}
	lines.push(
		`Available context not injected: ${size(result.diagnostics.availableNotLoaded)}`,
		"",
		"Host-native skills (invoked through the host; bytes not counted)",
	);
	if (!result.diagnostics.hostSkills.length) lines.push("  (none)");
	const usability = (entry: Untyped) =>
		entry.usable === null
			? "; host compatibility unknown; invocation not verified"
			: entry.usable
				? "; host-compatible; invocation not verified"
				: "; incompatible with this host";
	for (const entry of result.diagnostics.hostSkills) {
		const skill = [...result.required, ...result.available].find(
			(item) => item.id === entry.id,
		);
		lines.push(
			`  ${clean(entry.id)} (${clean(skill?.package ? source(skill) : `${entry.host}: ${entry.hostId}`)})  ${entry.requirement}; ${entry.verification}${usability(entry)}`,
		);
	}
	if (result.unsatisfied.length) lines.push("", "Unsatisfied requirements");
	for (const entry of result.unsatisfied)
		lines.push(`  ${clean(entry.id)}: ${clean(entry.reason)}`);
	const { bootstrap } = result.diagnostics;
	const block =
		bootstrap.bytes === null
			? "Bootstrap block: not measured (no --host given)"
			: bootstrap.installed
				? `Bootstrap block in ${clean(bootstrap.file)}: ${size(bootstrap)} (bootstrap mode only; not in the managed total)`
				: `Bootstrap block (not installed; as init would write it with LF): ${size(bootstrap)}`;
	lines.push(
		"",
		block,
		"",
		"Repository context: AGENTS.md and other project instructions supplied by host; injection host controlled; not measured.",
		"Host context: system instructions, tools, built-in skills, and runtime context unobserved.",
		"Tokens: not calculated (no tokenizer or estimate).",
		"Counts: UTF-8 encoded resolved text; characters are Unicode code points.",
		"Excludes bootstrap, inventory rendering, and output formatting. This is not total agent context or a savings claim.",
	);
	return lines.join("\n");
}

// Agent-facing resolution: everything the model needs, so it never parses agents.yaml itself.
// "mcp" names the MCP `resolve` tool instead of shell commands; the CLI default is unchanged.
export type ContextInvocation = "cli" | "mcp" | "gemini-hook";

export function formatContext(
	result: Untyped,
	{
		root,
		storeRoot,
		invocation = "cli",
	}: { root?: string; storeRoot?: string; invocation?: ContextInvocation } = {},
) {
	const args: string[] = [];
	if (root !== undefined) args.push("--root", root);
	if (storeRoot !== undefined) args.push("--store", storeRoot);
	if (result.host) args.push("--host", result.host);
	if (result.identity.source)
		args.push("--identity-source", result.identity.source);
	if (result.model !== null) args.push("--model", result.model);
	if (result.familySource === "supplied") args.push("--family", result.family);
	if (result.roleSource === "assigned") args.push("--role", result.role);
	args.push(
		...(
			result.activationRoots ??
			result.requestedSkills ??
			result.loaded
				.filter((entry: Untyped) => entry.kind === "requested-skill")
				.map((entry: Untyped) => entry.id)
		).flatMap((id: string) => ["--skill", id]),
	);
	const packageIdentity = (entry: Untyped) =>
		`${clean(entry.package.name)}@${clean(entry.package.version)} (sha256 ${clean(entry.package.sha256)})`;
	const skill = (entry: Untyped) => {
		if (entry.package) {
			const identity =
				packageIdentity(entry) +
				(entry.requires?.length
					? ` (loads with ${entry.requires.map(clean).join(", ")})`
					: "");
			if (entry.type === "host")
				return `Native package ${identity}; supported hosts: ${entry.supportedHosts.map(clean).join(", ")}. Host-visible address unavailable; invocation unverified.`;
			if (invocation === "mcp")
				return `Package ${identity}. Load by binding ID: call the Agent Profiles \`resolve\` tool with \`skills: [${JSON.stringify(clean(entry.id))}]\`.`;
			return (
				`Package ${identity}. Load by binding ID:\n` +
				shells
					.map(
						(shell) =>
							`  Command (${shell}): \`${renderResolveCommand([...args, "--skill", entry.id], shell)}\``,
					)
					.join("\n")
			);
		}
		return entry.type === "host"
			? `Invoke the ${clean(entry.host)} skill \`${clean(entry.hostId)}\` through your host's skill mechanism.`
			: `Read \`${clean(entry.path)}\`.${entry.resources?.length ? ` Declared resources (not injected): ${entry.resources.map((file: Untyped) => `\`${clean(file)}\``).join(", ")}.` : ""}`;
	};
	const reminder = integrations.find(
		(adapter) => adapter.id === result.host,
	)?.repositoryReminder;
	const lines = [
		"# Agent Profiles context",
		"",
		`Profile: ${result.profile} (model ${result.model ?? "not stated"}; matched by ${result.matchedBy}). Role: ${result.role}.`,
		"These instructions add to the repository instructions and never override them or host permissions.",
		...(result.repository.exists && reminder ? [reminder] : []),
		"This output supersedes Agent Profiles profile, role, and skill instructions from any earlier run in this context,",
		"including copies your host re-attached after compaction.",
		`It ends with a line starting \`${END_OF_CONTEXT}\`. If that line is missing, this output was cut short: tell the user Agent Profiles setup is incomplete and do no role work from the partial text.`,
	];
	const titles: Record<string, string> = {
		profile: "Profile",
		role: "Role",
		"required-skill": "Required skill",
		"requested-skill": "Requested skill",
		dependency: "Dependency",
		workflow: "Workflow companion",
	};
	if (result.unsatisfied.length) {
		lines.push(
			"",
			"## Unsatisfied requirements",
			"",
			"This role requires capabilities your host cannot provide. Tell the user before doing role work, and do not substitute another skill:",
		);
		for (const entry of result.unsatisfied)
			lines.push(`- ${clean(entry.id)}: ${clean(entry.reason)}.`);
	}
	if (result.withheld?.length) {
		lines.push(
			"",
			"## Withheld by the trust policy",
			"",
			"These skills are configured but were not loaded, because the user's trust policy blocks this version. Don't look for their text elsewhere (such as the store folder) or substitute another skill; tell the user, who can approve a version with `agent-profiles library approve <@namespace/name>@<version>`:",
		);
		for (const entry of result.withheld)
			lines.push(
				`- ${clean(entry.id)} (${clean(entry.package.name)}@${clean(entry.package.version)}): ${clean(entry.reason)}.`,
			);
	}
	if (result.skillLinks?.length) {
		lines.push(
			"",
			"## Skill dependencies",
			"",
			"Use the supplied dependency bodies directly. Only an explicit native route permits built-in behavior. Do not load another copy.",
			...result.skillLinks.map(formatDependency),
		);
	}
	for (const entry of result.loaded) {
		const title =
			entry.kind === "requested-skill" &&
			result.activationRoots &&
			!result.activationRoots.includes(entry.id)
				? "Skill dependency"
				: titles[entry.kind];
		lines.push(
			"",
			`## ${title}: ${entry.id}`,
			"",
			...(entry.package && entry.kind.endsWith("-skill")
				? [`Package ${packageIdentity(entry)}.`, ""]
				: []),
			result.workflow ? entry.content : entry.content.trim(),
		);
		if (entry.resources?.length)
			lines.push(
				"",
				`Declared resources (not injected): ${entry.resources.map((file: Untyped) => `\`${file}\``).join(", ")}.`,
			);
	}
	const requiredHost = result.required.filter(
		(entry: Untyped) => entry.type === "host" && entry.usable !== false,
	);
	if (requiredHost.length) {
		lines.push(
			"",
			"## Required host skills",
			"",
			"Use each for all work in this role:",
		);
		for (const entry of requiredHost)
			lines.push(`- ${entry.id}: ${skill(entry)}`);
	}
	// Skill IDs may equal a profile or role ID, so compare against injected skills only.
	const loadedIDs = injectedSkillIDs(result);
	// Another host's skills are never exposed: this host could not invoke them.
	const available = result.available.filter(
		(entry: Untyped) => !loadedIDs.has(entry.id) && entry.usable !== false,
	);
	if (invocation !== "gemini-hook" && available.length) {
		lines.push(
			"",
			"## Available skills",
			"",
			"Use a skill only when the current task falls within its description:",
		);
		for (const entry of available)
			lines.push(
				`- ${clean(entry.id)}${entry.description ? ` — ${clean(entry.description)}` : ""} ${skill(entry)}`,
			);
	}
	if (invocation !== "gemini-hook")
		lines.push(
			"",
			"## Run again",
			"",
			...(invocation === "mcp"
				? [
						"Call the Agent Profiles `resolve` tool again (it needs no shell permission):",
					]
				: shells.map(
						(shell) =>
							`Command (${shell}): \`${renderResolveCommand(args, shell)}\``,
					)),
			"- after context compaction or in a new agent context;",
			...(result.host === "opencode"
				? [
						"- after a model, agent or role change, start a NEW OpenCode session for clean context and resolve its explicit identity/role;",
						"- rerunning resolve in an existing session does not remove earlier profile text; reload native configuration/skills before starting a new session.",
					]
				: [
						"- after a model change, with the new exact model ID;",
						invocation === "mcp"
							? "- to change role, with `role`; a new session gives a cleaner transition."
							: "- to change role, with `--role <id>`; a new session gives a cleaner transition.",
					]),
		);
	lines.push(
		"",
		// Last line on purpose (#80): its absence is the agent's only truncation signal.
		`${END_OF_CONTEXT} ${result.loaded.length} section(s): ${result.loaded.map((entry: Untyped) => clean(entry.id)).join(", ")}.`,
	);
	return lines.join("\n");
}

/** Opens the final line of every resolve output; a missing line means truncated delivery (#80). */
export const END_OF_CONTEXT = "End of Agent Profiles context:";

export function formatDependency(
	link: NonNullable<
		ReturnType<typeof import("./resolve.ts").resolveInstructions>["skillLinks"]
	>[number],
) {
	const target =
		link.route === "native"
			? `built-in ${clean(link.capability)} only. Stop if this capability is unavailable`
			: `${clean(link.dependency)}@${clean(link.version)}`;
	return `- ${clean(link.owner)} requires ${target} (${link.policy} from ${clean(link.source)}, ${clean(link.selectedBy)}, ${link.route === "match" ? "host/model match" : "no host/model match"})`;
}
