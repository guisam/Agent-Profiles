import { claudeModelMatcher } from "./claude-model.ts";
import { readLocal } from "./files.ts";

export const START = "<!-- agent-profiles:start -->";
export const END = "<!-- agent-profiles:end -->";
// Bump when the managed block or BOOTSTRAP.md changes meaning; doctor reports older surfaces as stale.
export const PROTOCOL = 3;

/** One candidate instruction file of a host, as install and doctor see it. */
export type SurfaceRecord = {
	file: string;
	before: Buffer | null;
	span: { start: number; end: number } | null;
};

/** One installer-owned hook: an exact command under an event and matcher. */
export type ManagedHook = {
	event: string;
	matcher: string;
	command: string;
	mcpOnly?: boolean;
};
/** The ownership marker recorded for a managed hook beside the owned permission rules. */
/** The ownership marker for an installer-owned deny rule (#55). */
export const denyMarker = (rule: string) => `deny:${rule}`;

/**
 * Commands that change the library, a project's pins or the installation itself.
 * A session agent should not run them; the user runs them in a terminal (#55).
 * Rules match command prefixes, so they are a guardrail, not a sandbox: another
 * invocation (node on the binary, npm exec) is not matched.
 */
export const guardedCommands = [
	"library publish",
	"library prepare",
	"library approve",
	"add",
	"install",
	"update",
	"migrate promote",
	"revision record",
	"init",
	"uninstall",
];
const guardedInvocations = ["npx --no agent-profiles", "agent-profiles"];
export const guardRules = guardedInvocations.flatMap((invocation) =>
	guardedCommands.flatMap((command) =>
		["Bash", "PowerShell"].map(
			(shell) => `${shell}(${invocation} ${command}:*)`,
		),
	),
);

export const hookMarker = (hook: ManagedHook) =>
	`hook:${hook.event}:${hook.matcher}:${hook.command}`;

/** A host adapter: where its instructions live and how it addresses native skills. */
export type Integration = {
	id: string;
	name: string;
	hint: string;
	files: string[];
	select: (records: SurfaceRecord[]) => string;
	repositoryReminder?: string;
	skills?: Partial<
		Record<string, { id: RegExp; path?: (id: string) => string }>
	>;
	permissions?: {
		file: string;
		also: string[];
		rules: string[];
		/** Commands an agent must not run (#55): added to permissions.deny, owned like the rules. */
		deny?: string[];
	};
	/** Hooks the installer manages in the permissions settings file (#49). */
	hooks?: ManagedHook[];
	bootstrapGuidance?: string[];
	capabilities: Record<string, string>;
};

export function adapterFor(host: string): Integration {
	const adapter = integrations.find((item) => item.id === host);
	if (!adapter) throw new Error(`Unknown integration ${host}`);
	return adapter;
}

/** The block this adapter's surface should hold, in the surface's own newline style. */
export function expectedBlock(
	host: string,
	before: Buffer | null,
	mcp = false,
) {
	return bootstrapBlock(
		host,
		before?.includes(Buffer.from("\r\n")) ? "\r\n" : "\n",
		mcp,
	);
}

/**
 * Which current block variant an installed span is: the shell-only block, the
 * MCP handoff block, or neither (modified or another protocol).
 */
export function blockVariant(
	host: string,
	before: Buffer,
	span: Buffer,
): "shell" | "mcp" | null {
	if (span.equals(expectedBlock(host, before))) return "shell";
	if (span.equals(expectedBlock(host, before, true))) return "mcp";
	return null;
}

/** The managed block actually installed for a host, as bytes on disk (line endings included). */
export function managedSurface(
	root: string,
	host: string,
): { file: string; block: Buffer } | null {
	for (const file of adapterFor(host).files) {
		try {
			const before = readLocal(root, file);
			const span = before && managedSpan(before, file, host);
			if (span) return { file, block: before.subarray(span.start, span.end) };
		} catch {
			return null;
		} // Malformed markers are reported by doctor; nothing reliable to measure.
	}
	return null;
}

/** Protocol version declared inside a managed span, or null for an unversioned (pre-2) block. */
export function blockProtocol(span: Buffer) {
	return (
		Number(
			/<!-- agent-profiles:protocol (\d+) -->/.exec(
				span.toString("utf8"),
			)?.[1] ?? NaN,
		) || null
	);
}
// --no refuses to download: an unpublished or squatted npm name must never run from a bootstrap.
export const resolveCommand = "npx --no agent-profiles resolve";
/**
 * Shown wherever resolution fails or is incomplete (#80): the MCP instructions, the
 * MCP tool error and CLI stderr. The managed block carries the same rule, line-wrapped.
 */
export const RESOLVE_INCOMPLETE =
	"Agent Profiles setup is incomplete: report this error and stop. Do no role work (no review, edits or analysis) until a later resolve succeeds; reporting the error does not complete setup.";
// The update notice (#49): startup only, user-facing systemMessage, never model context.
export const noticeCommand = "npx --no agent-profiles notice --hook claude";

// Agent-specific path and precedence choices stay here; file editing is shared.
// capabilities record observed host behavior (docs/host-observations.md), not guarantees.
export const integrations: Integration[] = [
	{
		id: "claude",
		name: "Claude Code",
		hint: ".claude",
		files: ["CLAUDE.md", ".claude/CLAUDE.md"],
		select: (records) =>
			records.find((record) => record.span)?.file ??
			records.find((record) => record.before !== null)?.file ??
			"CLAUDE.md",
		repositoryReminder:
			"AGENTS.md holds this repository's rules. Read it now unless its full text is already in your context.",
		// Only project skills live in the repository and can be verified; user and plugin skills cannot.
		skills: {
			project: {
				id: /^[a-z0-9][a-z0-9-]*$/,
				path: (id: string) => `.claude/skills/${id}/SKILL.md`,
			},
			user: { id: /^[a-z0-9][a-z0-9-]*$/ },
			plugin: { id: /^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/ },
		},
		// Without these, the bootstrap command waits on a permission prompt (or is denied non-interactively).
		// Models on Windows often choose PowerShell, so both shells are allowed; nothing else is.
		permissions: {
			file: ".claude/settings.json",
			also: [".claude/settings.local.json"],
			rules: [`Bash(${resolveCommand}:*)`, `PowerShell(${resolveCommand}:*)`],
			deny: guardRules,
		},
		hooks: [
			{ event: "SessionStart", matcher: "startup", command: noticeCommand },
			{
				event: "PreToolUse",
				matcher: claudeModelMatcher,
				command: "npx --no agent-profiles claude-model",
				mcpOnly: true,
			},
		],
		capabilities: {
			mode: "bootstrap",
			verified: "Claude Code 2.1.283 (bootstrap), 2.1.353 (PreToolUse)",
			identity:
				"PreToolUse can supply the current model for MCP resolve and explain when project hooks run",
			compaction:
				"bootstrap re-injected; recently read files re-attached verbatim",
			modelChange:
				"model must run resolve again; earlier profile text stays in context",
			roleChange: "clean only in a new session or custom agent",
			subagents:
				"custom agents receive the bootstrap; built-in Explore does not",
			hostSkills: "every host skill stays visible regardless of role",
			permissions:
				"project allow rules apply only after the workspace is trusted in an interactive session; until then resolve needs approval",
		},
	},
	{
		id: "codex",
		name: "OpenAI Codex",
		hint: ".codex",
		files: ["AGENTS.override.md", "AGENTS.md"],
		select: (records) =>
			records.find((record) => record.before?.length)?.file ?? "AGENTS.md",
		// Codex user skills are addressed by frontmatter name, never injected here.
		// Other scopes need separate native addressability contracts.
		skills: { user: { id: /^[a-z0-9][a-z0-9-]*$/ } },
		capabilities: {
			mode: "bootstrap",
			verified: "not yet observed",
			identity: "unverified",
		},
	},
	{
		id: "opencode",
		name: "OpenCode",
		hint: ".opencode",
		files: ["AGENTS.md"],
		select: () => "AGENTS.md",
		skills: {
			project: {
				id: /^[a-z0-9][a-z0-9-]*$/,
				path: (id: string) => `.opencode/skills/${id}/SKILL.md`,
			},
			user: { id: /^[a-z0-9][a-z0-9-]*$/ },
		},
		bootstrapGuidance: [
			"",
			"### OpenCode identity and session boundaries",
			"",
			"Keep the exact provider/model ID, including its provider; never use a display name.",
			"If the operator supplies that ID, use --identity-source user instead of host-stated.",
			"Map an OpenCode agent to --role only through an explicit user or agent assignment.",
			"For an assigned role, ALWAYS append --role <id> to the command; do not rely on default_role.",
			"Built-in build, plan and child agents do not imply an Agent Profiles role.",
			"Each child must resolve its own assigned role and actual model; resumed children retain history.",
			"Start a NEW OpenCode session after changing model, agent or role for clean context.",
			"Switching or rerunning resolve does not remove previous instructions; do not claim a clean context.",
			"After changing native configuration or skill files, reload OpenCode before starting that session.",
			"Repository AGENTS.md and configured instructions remain applicable.",
			"Native skill visibility and permissions remain controlled by OpenCode, not this role.",
		],
		capabilities: {
			mode: "bootstrap",
			verified:
				"OpenCode v2.1.3 on Windows; native instruction and skill loading observed",
			identity:
				"explicit provider/model; provenance distinguishes user-selected and host-stated identity",
			modelChange:
				"new session required for clean context; rerunning resolve does not erase history",
			roleChange: "explicit agent-to-role assignment; new session required",
			subagents:
				"separate assignment required; resumed child sessions retain history",
			hostSkills:
				"directory-derived ID in v2.1.3; discovery is metadata only, invocation and overrides remain host-controlled",
			permissions:
				"no OpenCode configuration or permission settings are changed",
		},
	},
	{
		id: "hermes",
		name: "Hermes Agent",
		hint: ".hermes",
		files: [".hermes.md", "HERMES.md"],
		// Hermes picks the first existing name at the nearest directory, not the first nonempty file.
		select: (records) =>
			records.find((record) => record.before !== null)?.file ?? ".hermes.md",
		bootstrapGuidance: [
			"",
			"### Model instructions, not a Hermes runtime profile",
			"",
			"An Agent Profiles model instruction profile adds repository-local model accommodations.",
			"It is not a Hermes runtime profile and does not select one, change SOUL.md,",
			"or change Hermes configuration, memory, credentials, tools, or skill visibility.",
			"Required and available instruction skills are composed by the resolver;",
			"this adapter does not enforce a skill or permission sandbox.",
			"",
			"This Hermes-specific file takes precedence over other project context types.",
			"Also read applicable shared repository instructions using these fallback rules:",
			"Git root through the working directory; outside Git, working directory only.",
			"In each directory, read the first readable nonempty file in order:",
			"AGENTS.override.md, AGENTS.md, agents.md. Skip empty or unreadable files and try the next name.",
			"If the entire AGENTS chain has no nonempty content, try the working directory's",
			"CLAUDE.md then claude.md, again skipping empty or unreadable files.",
			"If neither has content, read all readable nonempty .cursorrules and",
			".cursor/rules/*.mdc files in the working directory only.",
			"Keep more-specific repository rules. A nearer .hermes.md or HERMES.md can shadow",
			"this bootstrap; start in the installation root or provide it explicitly in that context.",
		],
		capabilities: {
			mode: "bootstrap",
			verified: "not yet observed live",
			identity:
				"use only the exact model ID stated by the host; omit it when absent",
			compaction:
				"agent must run resolve again; lifecycle compliance is not verified",
			modelChange:
				"agent must run resolve again; earlier instruction text may remain",
			roleChange: "use a fresh context for clean role separation",
			subagents:
				"bootstrap requires the assigned workspace context; inheritance is host-controlled",
			hostSkills:
				"portable instruction skills only; native Hermes skill visibility remains host-controlled",
			permissions: "no Hermes settings or approvals are changed",
		},
	},
	{
		id: "gemini",
		name: "Gemini CLI",
		hint: ".gemini",
		files: ["GEMINI.md"],
		select: () => "GEMINI.md",
		bootstrapGuidance: [
			"",
			"Use host-stated only for an exact ID supplied by Gemini CLI itself.",
			"Omit model and identity source for a routing alias, a guess or a server-bound model.",
			"For an available packaged skill, request its binding ID through resolve.",
			"Use the returned dependency bodies without activating same-named native skills.",
		],
		capabilities: {
			mode: "bootstrap",
			verified:
				"Gemini CLI 0.60.0 with project MCP and a user-bound model in a trusted workspace",
			identity: "exact model ID when stated, otherwise default routing",
			compaction: "resolve again after compaction",
			modelChange:
				"resolve again with the current model; earlier instructions may remain",
			roleChange: "use a fresh context for clean role separation",
			subagents: "each agent needs its own resolution",
			hostSkills:
				"portable instruction skills only; native discovery is managed by Gemini CLI",
			permissions: "no Gemini settings or permissions are changed",
		},
	},
];

function markers(host?: string) {
	return host === "opencode"
		? [
				"<!-- agent-profiles:opencode:start -->",
				"<!-- agent-profiles:opencode:end -->",
			]
		: [START, END];
}

export function managedSpan(content: Buffer, file: string, host?: string) {
	const [opening, closing] = markers(host);
	const start = content.indexOf(opening);
	const end = content.indexOf(closing);
	if (start === -1 && end === -1) return null;
	if (
		start === -1 ||
		end < start ||
		content.indexOf(opening, start + opening.length) !== -1 ||
		content.indexOf(closing, end + closing.length) !== -1
	) {
		throw new Error(
			`${file}: malformed or duplicate Agent Profiles markers; repair them before retrying`,
		);
	}
	const other = markers(host === "opencode" ? undefined : "opencode");
	if (other.some((marker) => content.subarray(start, end).includes(marker)))
		throw new Error(
			`${file}: overlapping Agent Profiles markers; repair them before retrying`,
		);
	return { start, end: end + Buffer.byteLength(closing) };
}

/**
 * The opt-in MCP handoff (`init --mcp`). The shell command stays the fallback, so
 * the block still works where the server is not configured. Same protocol: the
 * resolver, its inputs and its output mean exactly what they do in the shell block.
 */
function mcpHandoff(host: string) {
	return [
		"",
		"If an `agent-profiles` MCP server's `resolve` tool is available, call it instead",
		`of running the command, with the same values (\`host: "${host}"\`, \`identitySource\`,`,
		"`model`, and `role` when assigned; omit any the server says it is bound to); it",
		"needs no shell permission. The server's instructions never contain your profile,",
		"so always call it. If the tool is not available yet (no server, or one still",
		"connecting), run the command now instead of waiting.",
	];
}

export function bootstrapBlock(host: string, newline = "\n", mcp = false) {
	const adapter = adapterFor(host);
	const [opening, closing] = markers(host);
	// All added whitespace is inside the markers, so removal preserves every other byte.
	// Each block names its host: an agent may read another host's instruction file too.
	return Buffer.from(
		[
			opening,
			`<!-- agent-profiles:protocol ${PROTOCOL} -->`,
			"",
			"## Agent Profiles",
			"",
			`This block is for ${adapter.name}; agents in other hosts skip it. At the start`,
			"of every new or compacted context, and after a model change, run this exact",
			"command (no `cd` or other prefix) and follow its output:",
			"",
			`    ${resolveCommand} --host ${host} --identity-source host-stated --model "<exact model ID>"`,
			"",
			'Use the exact model ID your host states for you (for example, "The exact',
			"model ID is ...\"): not a display name, another model's ID, or your own",
			"recollection. If the host states none, omit `--identity-source` and `--model`.",
			// host-stated records provenance honestly: the host stated it, the agent relayed it.
			"Add `--role <id>` only when the user or your agent definition assigns a role.",
			// #80: an agent reported an ENOENT from resolve and then reviewed anyway.
			"If resolving fails in any way (an error, a missing file, no output, or output",
			"without the final `End of Agent Profiles context:` line), setup is incomplete:",
			"report the error and stop. Do no role work (no review, edits or analysis) until",
			"a later resolve succeeds; reporting the error does not complete setup. Do not",
			"read `.agent-profiles/` to route by hand.",
			...(mcp ? mcpHandoff(host) : []),
			...(adapter.bootstrapGuidance ?? []),
			"",
			closing,
		].join(newline),
	);
}

export const shells = ["Bash", "PowerShell"] as const;

/** Literal arguments for the two bootstrap shells; never evaluate resolver inputs. */
export function renderResolveCommand(
	args: string[],
	shell: (typeof shells)[number],
) {
	const quote = (value: string) =>
		`'${value.replaceAll("'", shell === "Bash" ? "'\"'\"'" : "''")}'`;
	return `${resolveCommand}${args.map((value, index) => ` ${index % 2 === 0 ? value : quote(value)}`).join("")}`;
}
