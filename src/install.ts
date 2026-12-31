import { spawnSync } from "node:child_process";
import {
	existsSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_REFERENCE } from "./adapter.ts";
import { approvalStatus, describeApproval } from "./approvals.ts";
import {
	applyChanges,
	errorMessage,
	type FileChange,
	readLocal,
	safePath,
} from "./files.ts";
import {
	adapterFor,
	blockProtocol,
	blockVariant,
	denyMarker,
	expectedBlock,
	hookMarker,
	type Integration,
	integrations,
	managedSpan,
	PROTOCOL,
	type SurfaceRecord,
} from "./integrations.ts";
import { mcpSetupLines } from "./mcp-setup.ts";
import { noticeLevel, updateSummary } from "./notice.ts";
import { outdatedPins } from "./outdated.ts";
import type { Untyped } from "./packages.ts";
import { resourceNotes } from "./persona-resources.ts";
import { removeRegistrations } from "./registration.ts";
import {
	type ResolvedSkill,
	resolveInstructions,
	validateConfiguration,
} from "./resolve.ts";
import {
	bundledSkillChanges,
	isStandaloneAuthorInstall,
	statusSkillChanges,
} from "./status-skill.ts";
import { loadTrustPolicy, trustReport } from "./trust.ts";

// Sources run from src/; the published build runs from dist/src/.
const located = ["../", "../../"]
	.map((up) => fileURLToPath(new URL(up, import.meta.url)))
	.find((dir) => existsSync(path.join(dir, "package.json")));
if (!located)
	throw new Error(
		"Cannot locate the agent-profiles package root (package.json)",
	);
const packageRoot: string = located;
// The repository root contains AP maintainer roles, never consumer defaults.
const starterRoot = path.join(packageRoot, "starter");
export function starterConfiguration() {
	return readFileSync(
		path.join(starterRoot, ".agent-profiles/agents.yaml"),
		"utf8",
	);
}
const protocolFile = ".agent-profiles/BOOTSTRAP.md";
const ownershipFile = ".agent-profiles/permissions.json";
// BOOTSTRAP.md is a managed reference, compared without regard to line endings, which Git may convert.
const packagedProtocol = () =>
	readFileSync(path.join(starterRoot, protocolFile));
const sameText = (a: Buffer, b: Buffer) =>
	a.toString("utf8").replace(/\r\n/g, "\n") ===
	b.toString("utf8").replace(/\r\n/g, "\n");

// Moved to root.ts (#53) so light commands can find the project without loading the installer.
export { findRoot } from "./root.ts";

function integrationState(root: string, adapter: Integration) {
	const records: SurfaceRecord[] = adapter.files.map((file) => {
		const before = readLocal(root, file);
		return {
			file,
			before,
			span: before === null ? null : managedSpan(before, file, adapter.id),
		};
	});
	const installed = records.filter((record) => record.span);
	if (installed.length > 1)
		throw new Error(
			`${adapter.name}: bootstrap appears in multiple instruction files`,
		);
	const target = adapter.select(records);
	if (installed.length && installed[0].file !== target) {
		throw new Error(
			`${adapter.name}: bootstrap in ${installed[0].file} is shadowed by ${target}; uninstall then init to relocate it`,
		);
	}
	const [record] = installed;
	const variant =
		record?.before && record.span
			? blockVariant(
					adapter.id,
					record.before,
					record.before.subarray(record.span.start, record.span.end),
				)
			: null;
	return {
		id: adapter.id,
		name: adapter.name,
		file: target,
		detected:
			records.some((record) => record.before !== null) ||
			existsSync(path.join(root, adapter.hint)),
		installed: installed.length === 1,
		/** The installed block hands off to the MCP `resolve` tool (`init --mcp`). */
		mcp: variant === "mcp",
		/** The installed block is a current variant (not modified, not another protocol). */
		current: variant !== null,
		records,
	};
}

export function detectAgents(root: string) {
	root = realpathSync(root);
	return integrations.map((adapter) => integrationState(root, adapter));
}

export const ownVersion: string = JSON.parse(
	readFileSync(path.join(packageRoot, "package.json"), "utf8"),
).version;

/**
 * Whether `npx --no agent-profiles` can run from this repository without a download,
 * Verify npm's local/self or ancestor binary without executing package code.
 * Unknown/custom shims are unverified rather than attributed to nearby metadata.
 */
export function bootstrapAvailability(root: string): {
	runnable: boolean;
	version: string | null;
	reason: string | null;
} {
	let prefix = root;
	while (
		!existsSync(path.join(prefix, "package.json")) &&
		!existsSync(path.join(prefix, "node_modules")) &&
		path.dirname(prefix) !== prefix
	)
		prefix = path.dirname(prefix);
	// npm cannot run anything from a project whose manifest it cannot parse.
	const read = (file: string): Untyped => {
		try {
			return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
		} catch (error) {
			throw Object.assign(
				new Error(
					`${path.relative(root, file) || file}: ${errorMessage(error)}`,
				),
				{ unreadable: true },
			);
		}
	};
	let version: string | null = null;
	try {
		const project = read(path.join(prefix, "package.json"));
		const selfBin =
			typeof project?.bin === "string" &&
			project.name === "@guisam/agent-profiles"
				? project.bin
				: project?.bin?.["agent-profiles"];
		let executable: string | undefined;
		if (selfBin) executable = realpathSync(path.resolve(prefix, selfBin));
		else {
			// libnpmexec walks upward for the extensionless .bin entry before package lookup.
			for (let directory = prefix; ; directory = path.dirname(directory)) {
				const bin = path.join(directory, "node_modules/.bin/agent-profiles");
				if (existsSync(bin) && statSync(bin).isFile()) {
					if (process.platform === "win32") {
						const shim = readFileSync(`${bin}.cmd`, "utf8");
						const target = /"%(?:~dp0|dp0%)[\\/]?([^"\r\n]+)"\s+%\*/.exec(
							shim,
						)?.[1];
						if (!target)
							throw new Error(`${bin}.cmd: cannot verify this executable shim`);
						executable = realpathSync(path.resolve(path.dirname(bin), target));
					} else {
						executable = realpathSync(bin);
						if (!(statSync(executable).mode & 0o111))
							throw new Error(`${bin}: executable permission is missing`);
					}
					break;
				}
				if (path.dirname(directory) === directory) break;
			}
		}
		if (executable) {
			if (!statSync(executable).isFile())
				throw new Error(`${executable}: expected an executable file`);
			// Attribute the resolved target to its own package, never the caller's node_modules.
			let directory = path.dirname(executable);
			while (
				!existsSync(path.join(directory, "package.json")) &&
				path.dirname(directory) !== directory
			)
				directory = path.dirname(directory);
			const manifest = read(path.join(directory, "package.json"));
			const bin =
				typeof manifest?.bin === "string"
					? manifest.bin
					: manifest?.bin?.["agent-profiles"];
			if (
				manifest?.name !== "@guisam/agent-profiles" ||
				typeof bin !== "string" ||
				realpathSync(path.resolve(directory, bin)) !== executable ||
				typeof manifest.version !== "string"
			) {
				throw new Error(
					`${executable}: cannot verify an agent-profiles package for this executable`,
				);
			}
			version = manifest.version;
		}
	} catch (error) {
		return {
			runnable: false,
			version: null,
			reason: `${errorMessage(error)}; npx cannot run the bootstrap until it is repaired`,
		};
	}
	if (version === null)
		return {
			runnable: false,
			version,
			reason:
				"agent-profiles is not installed in this repository, so the bootstrap command fails; run init with --package, or npm install --save-dev @guisam/agent-profiles",
		};
	// An older or newer copy may not understand this configuration or print this protocol.
	if (version !== ownVersion)
		return {
			runnable: false,
			version,
			reason: `the bootstrap runs installed agent-profiles ${version}, but this configuration was checked with ${ownVersion}; install ${ownVersion}`,
		};
	return { runnable: true, version, reason: null };
}

function readSettings(
	root: string,
	file: string,
): { before: Buffer | null; settings: Untyped } {
	const before = readLocal(root, file);
	if (before === null) return { before, settings: null };
	try {
		return { before, settings: JSON.parse(before.toString("utf8")) };
	} catch (error) {
		throw new Error(
			`${file}: ${errorMessage(error)}; repair it before Agent Profiles can check or add its permission rules`,
		);
	}
}

/** Missing permission rules for an adapter's bootstrap command, across its settings files. */
function missingPermissions(root: string, adapter: Integration) {
	if (!adapter.permissions) return [];
	const allowed = new Set(
		[adapter.permissions.file, ...adapter.permissions.also].flatMap(
			(file) => readSettings(root, file).settings?.permissions?.allow ?? [],
		),
	);
	return adapter.permissions.rules.filter((rule) => !allowed.has(rule));
}

function permissionOwnership(root: string): {
	before: Buffer | null;
	hosts: Record<string, string[]>;
} {
	const before = readLocal(root, ownershipFile);
	const hosts = before === null ? {} : JSON.parse(before.toString("utf8"));
	if (!hosts || typeof hosts !== "object" || Array.isArray(hosts))
		throw new Error(`${ownershipFile}: expected a host-to-rule mapping`);
	for (const [host, rules] of Object.entries(hosts)) {
		const adapter = integrations.find((item) => item.id === host);
		const allowed = adapter?.permissions && [
			...adapter.permissions.rules,
			...(adapter.hooks ?? []).map(hookMarker),
			...(adapter.permissions.deny ?? []).map(denyMarker),
		];
		if (
			!allowed ||
			!Array.isArray(rules) ||
			rules.some((rule) => typeof rule !== "string" || !allowed.includes(rule))
		)
			throw new Error(`${ownershipFile}: invalid owned rules for ${host}`);
	}
	return { before, hosts };
}

function permissionChange(
	root: string,
	adapter: Integration,
	add: boolean,
	owned: string[] = [],
	mcp = false,
): (FileChange & { added: string[] }) | null {
	// Callers pass only adapters that declare permission rules.
	if (!adapter.permissions) return null;
	const { file, rules } = adapter.permissions;
	const { before, settings } = readSettings(root, file);
	if (!add && settings === null) return null;
	const next = settings ?? {};
	if (typeof next !== "object" || Array.isArray(next))
		throw new Error(`${file}: expected a JSON object`);
	next.permissions ??= {};
	const allow = next.permissions.allow ?? [];
	if (!Array.isArray(allow))
		throw new Error(`${file}: permissions.allow must be a list`);
	const added = rules.filter((rule) => !allow.includes(rule));
	next.permissions.allow = add
		? [...allow, ...added]
		: allow.filter((rule: string) => !owned.includes(rule));
	let changed = add
		? added.length > 0
		: owned.some((rule) => allow.includes(rule));
	// Deny rules (#55) live in permissions.deny; ownership records them with a marker.
	const denyRules = adapter.permissions.deny ?? [];
	if (denyRules.length) {
		const deny = next.permissions.deny ?? [];
		if (!Array.isArray(deny))
			throw new Error(`${file}: permissions.deny must be a list`);
		if (add) {
			const missing = denyRules.filter((rule) => !deny.includes(rule));
			if (missing.length) {
				next.permissions.deny = [...deny, ...missing];
				added.push(...missing.map(denyMarker));
				changed = true;
			}
		} else {
			const ownedDeny = denyRules.filter((rule) =>
				owned.includes(denyMarker(rule)),
			);
			if (ownedDeny.some((rule) => deny.includes(rule))) {
				const kept = deny.filter((rule: string) => !ownedDeny.includes(rule));
				if (kept.length) next.permissions.deny = kept;
				else delete next.permissions.deny;
				changed = true;
			}
		}
	}
	// Managed hooks live in the same file, so they change in the same write (#49).
	for (const hook of adapter.hooks ?? []) {
		const marker = hookMarker(hook);
		if (hook.mcpOnly && !mcp && !owned.includes(marker)) continue;
		const hooks = next.hooks ?? {};
		if (typeof hooks !== "object" || Array.isArray(hooks))
			throw new Error(`${file}: hooks must be an object`);
		const entries = hooks[hook.event] ?? [];
		if (!Array.isArray(entries))
			throw new Error(`${file}: hooks.${hook.event} must be a list`);
		const ours = (item: Untyped) =>
			item?.type === "command" && item.command === hook.command;
		const present = entries.some(
			(entry: Untyped) =>
				entry?.matcher === hook.matcher &&
				Array.isArray(entry.hooks) &&
				entry.hooks.some(ours),
		);
		const wanted = add && (!hook.mcpOnly || mcp);
		if (wanted && !present) {
			hooks[hook.event] = [
				...entries,
				{
					matcher: hook.matcher,
					hooks: [{ type: "command", command: hook.command }],
				},
			];
			next.hooks = hooks;
			added.push(marker);
			changed = true;
		} else if (!wanted && present && owned.includes(marker)) {
			// Remove only the exact owned hook; drop containers it leaves empty.
			const kept = entries.flatMap((entry: Untyped) => {
				if (
					entry?.matcher !== hook.matcher ||
					!Array.isArray(entry.hooks) ||
					!entry.hooks.some(ours)
				)
					return [entry];
				const remaining = entry.hooks.filter((item: Untyped) => !ours(item));
				return remaining.length ? [{ ...entry, hooks: remaining }] : [];
			});
			if (kept.length) hooks[hook.event] = kept;
			else delete hooks[hook.event];
			if (Object.keys(hooks).length) next.hooks = hooks;
			else delete next.hooks;
			changed = true;
		}
	}
	// Untouched when nothing changes, so an existing file keeps its exact bytes.
	if (!changed) return null;
	// On removal, drop containers left empty; a file that held only owned entries is removed.
	if (!add) {
		if (Array.isArray(next.permissions.allow) && !next.permissions.allow.length)
			delete next.permissions.allow;
		if (!Object.keys(next.permissions).length) delete next.permissions;
	}
	const emptied = !add && JSON.stringify(next) === "{}";
	return {
		file,
		before,
		after: emptied ? null : Buffer.from(`${JSON.stringify(next, null, 2)}\n`),
		added,
	};
}

export function doctor(
	root: string,
	{ storeRoot }: { storeRoot?: string } = {},
) {
	root = realpathSync(root);
	const errors: string[] = [];
	const notes: string[] = [];
	const capabilities: string[] = [];
	const hostSkills = new Map<string, ResolvedSkill>();
	const legacy: string[] = [];
	let resolution: ReturnType<typeof resolveInstructions> | undefined,
		roleIDs: string[] = [];
	try {
		resolution = resolveInstructions({ root, storeRoot });
		// The composed configuration (#85): adapter roles are checked like project ones.
		const validated = validateConfiguration({ root });
		const configuration = validated.config;
		if (validated.adapter) {
			const added = Object.keys(validated.adapterSources).sort();
			notes.push(
				`Configuration: committed .agent-profiles/agents.yaml composed with adapter ${validated.adapter.reference} (${validated.adapter.root}) via ${LOCAL_REFERENCE}. Adapter entries (${added.length}): ${added.join(", ") || "none"}. Lock and new approvals: ${validated.adapter.reference}/.agent-profiles/.`,
			);
		}
		roleIDs = [...configuration.get("roles").keys()];
		const localSkills: string[] = [];
		for (const [id, binding] of configuration.get("skills") ?? []) {
			if (binding.get("file") === `.agent-profiles/skills/${id}/SKILL.md`)
				localSkills.push(id);
		}
		notes.push(...resourceNotes(root, localSkills));
		if (configuration.get("version") === 3) {
			const actors = new Map<string, Record<string, Untyped>>();
			for (const link of configuration.get("workflow_links")?.values() ?? []) {
				for (const peer of [link.get("consumer"), ...link.get("providers")]) {
					const actor = Object.fromEntries(peer.get("assignment"));
					actors.set(JSON.stringify(actor), actor);
				}
			}
			for (const actor of actors.values())
				resolveInstructions({ root, storeRoot, ...actor });
			notes.push(
				"Workflow checks cover explicitly linked actors; declarations do not establish host loading or runtime compliance. Unspecified actor readiness is unverified.",
			);
		}
		for (const role of roleIDs) {
			const { required, available } = resolveInstructions({
				root,
				role,
				storeRoot,
			});
			for (const skill of [...required, ...available])
				if (skill.type === "host") hostSkills.set(skill.id, skill);
		}
		// Mappings written before host-native skills existed inject a host skill's file as plain text.
		for (const [id, source] of configuration.get("skills") ?? []) {
			const file = source.get("file");
			const hostId = file?.split("/")[2];
			const adapter = integrations.find(
				(item) =>
					item.skills?.project &&
					hostId &&
					item.skills.project.path?.(hostId) === file,
			);
			if (adapter)
				legacy.push(
					`Skill ${id} maps ${file} as injected text; replace it with {host: ${adapter.id}, scope: project${hostId === id ? "" : `, id: ${hostId}`}} so ${adapter.name} invokes it`,
				);
		}
		if (readLocal(root, ".agent-profiles/BOOTSTRAP.md") === null) {
			errors.push(
				".agent-profiles/BOOTSTRAP.md is missing; run init to add the routing protocol",
			);
		}
	} catch (error) {
		errors.push(errorMessage(error));
	}
	const agents: Omit<ReturnType<typeof integrationState>, "records">[] = [];
	const stale: string[] = [];
	for (const adapter of integrations) {
		try {
			const { records, ...state } = integrationState(root, adapter);
			agents.push(state);
			// A block from another protocol version tells the agent something this CLI no longer means.
			const record = records.find((item) => item.file === state.file);
			const span =
				state.installed && record?.before && record.span
					? record.before.subarray(record.span.start, record.span.end)
					: null;
			if (span && !state.current) {
				const version = blockProtocol(span);
				const found =
					version === PROTOCOL
						? "modified"
						: version
							? `protocol ${version}`
							: "unversioned (before protocol 2)";
				stale.push(
					`${adapter.name}: the managed block in ${state.file} is ${found}, not protocol ${PROTOCOL}; run init to replace it`,
				);
			}
		} catch (error) {
			errors.push(errorMessage(error));
		}
	}
	const protocol = readLocal(root, protocolFile);
	if (protocol !== null && !sameText(protocol, packagedProtocol()))
		stale.push(
			`${protocolFile} differs from protocol ${PROTOCOL}; run init to refresh this managed reference`,
		);
	if (!agents.some((agent) => agent.installed))
		errors.push(
			"No active Agent Profiles integration; run init to select an agent",
		);
	// A required host skill that an installed host cannot invoke makes that role unsatisfiable there.
	if (resolution) {
		for (const agent of agents.filter((item) => item.installed)) {
			for (const role of roleIDs) {
				for (const entry of resolveInstructions({
					root,
					role,
					host: agent.id,
					storeRoot,
				}).unsatisfied)
					capabilities.push(
						`Role ${role} in ${agent.name}: required skill ${entry.id} is unsatisfied (${entry.reason})`,
					);
			}
		}
	}
	for (const skill of hostSkills.values()) {
		// A native package names supported hosts, not an installed host skill.
		if (skill.package) {
			notes.push(
				`Skill ${skill.id} is native package ${skill.package.name}@${skill.package.version} (sha256 ${skill.package.sha256}) for ${skill.supportedHosts?.join(", ") || "no declared host"}: package bytes verified in the store; host installation and invocation are not verified`,
			);
			continue;
		}
		// An integration whose state failed is already reported as an error and has no agent record.
		const adapter = integrations.find((item) => item.id === skill.host);
		const agent = agents.find((item) => item.id === skill.host);
		const state =
			skill.verification === "verified-local"
				? `verified at ${skill.path}`
				: "host-provided; Agent Profiles cannot verify it";
		const unreadable = skill.metadataError
			? `; its metadata could not be read (${skill.metadataError})`
			: "";
		notes.push(
			`Skill ${skill.id} is ${adapter?.name} skill ${skill.hostId}: ${state}${unreadable}${agent && !agent.installed ? `; the ${adapter?.name} integration is not installed` : ""}`,
		);
	}
	if (hostSkills.size)
		notes.push(
			"Native skill invocation is not verified: the host adapter determines invocation controls, namespace precedence, shadowing, and runtime availability.",
		);
	notes.push(...legacy);
	// Bootstrap availability: can each installed block's command actually run here?
	const availability = bootstrapAvailability(root);
	const bootstrap = [...stale];
	for (const agent of agents.filter((item) => item.installed)) {
		const adapter = adapterFor(agent.id);
		if (!availability.runnable)
			bootstrap.push(`${agent.name}: ${availability.reason}`);
		try {
			const missing = missingPermissions(root, adapter);
			if (missing.length)
				bootstrap.push(
					`${agent.name}: ${adapter.permissions?.file} does not allow ${missing.join(" or ")}; run init to add the rules`,
				);
		} catch (error) {
			bootstrap.push(`${agent.name}: ${errorMessage(error)}`);
		}
		if (agent.mcp) notes.push(...mcpSetupLines(root, agent.id));
		// The update-notice hook is optional: its absence is a note, not a bootstrap problem.
		try {
			const settings = adapter.permissions
				? readSettings(root, adapter.permissions.file).settings
				: null;
			// Deny rules (#55) are a guardrail, not a bootstrap requirement: note, don't fail.
			const denied: unknown = settings?.permissions?.deny;
			const missingDeny = (adapter.permissions?.deny ?? []).filter(
				(rule) => !Array.isArray(denied) || !denied.includes(rule),
			);
			if (missingDeny.length)
				notes.push(
					`${agent.name}: ${missingDeny.length} deny rule${missingDeny.length === 1 ? "" : "s"} for library-changing commands ${missingDeny.length === 1 ? "is" : "are"} missing from ${adapter.permissions?.file}; run init to add them`,
				);
			for (const hook of adapter.hooks ?? []) {
				if (hook.mcpOnly && !agent.mcp) continue;
				const entries = settings?.hooks?.[hook.event];
				const present =
					Array.isArray(entries) &&
					entries.some(
						(entry: Untyped) =>
							entry?.matcher === hook.matcher &&
							Array.isArray(entry.hooks) &&
							entry.hooks.some(
								(item: Untyped) =>
									item?.type === "command" && item.command === hook.command,
							),
					);
				if (!present)
					notes.push(
						`${agent.name}: the ${hook.event} (${hook.matcher}) ${hook.mcpOnly ? "model identification" : "update-notice"} hook is not installed; run init to add it`,
					);
			}
		} catch {
			// A malformed settings file is already reported by the permission check above.
		}
		const { mode, verified, ...limits } = adapter.capabilities;
		notes.push(
			[
				`${agent.name}: ${mode} mode (observed: ${verified})`,
				...Object.entries(limits).map(([key, value]) => `  ${key}: ${value}`),
			].join("\n"),
		);
	}
	// Trust policy (#71): what is configured, and anything that would stop approvals verifying.
	try {
		const trust = trustReport(root);
		notes.push(...trust.notes);
		errors.push(...trust.errors);
		// With require_approval on, each pinned version needs a valid approval (#71).
		const policy = loadTrustPolicy({ root });
		if (policy?.requireApproval && resolution) {
			const seen = new Set<string>();
			for (const pin of outdatedPins({ root, storeRoot }).pins) {
				const key = `${pin.package}@${pin.version}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const status = approvalStatus({
					root,
					storeRoot,
					name: pin.package,
					version: pin.version,
					policy,
				});
				if (status?.status !== "approved")
					notes.push(
						`Approval: ${key} is pinned but ${describeApproval(status)}; run agent-profiles library approve ${key}`,
					);
			}
		}
	} catch (error) {
		errors.push(`Trust policy: ${errorMessage(error)}`);
	}
	// Updates (#49): the same summary as the session notice, without state or rate limits.
	let updates: { actionable: string[]; informational: number } | null = null;
	if (resolution)
		try {
			const level = noticeLevel();
			if (level !== "off") {
				const { actionable, informational } = updateSummary({
					root,
					storeRoot,
					level,
				});
				updates = { actionable, informational };
			}
		} catch (error) {
			notes.push(`Updates: not checked (${errorMessage(error)})`);
		}
	return {
		root,
		updates,
		valid:
			errors.length === 0 &&
			bootstrap.length === 0 &&
			capabilities.length === 0,
		profile: resolution?.profile,
		role: resolution?.role,
		agents,
		availability,
		ownVersion,
		errors,
		bootstrap,
		capabilities,
		notes,
	};
}

function templateFiles(directory: string, prefix = ""): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const file = prefix + entry.name;
		if (entry.isDirectory())
			return templateFiles(path.join(directory, entry.name), `${file}/`);
		if (!entry.isFile()) throw new Error(`Unsupported template entry: ${file}`);
		return [file];
	});
}

export function install({
	root,
	agents,
	storeRoot = undefined,
	mcp = undefined,
}: {
	root: string;
	agents: string[];
	storeRoot?: string;
	/** For the selected agents: true writes the MCP handoff block, false the shell block; undefined keeps the installed variant. */
	mcp?: boolean;
}) {
	root = realpathSync(root);
	const choices = integrations.map((adapter) => adapter.id).join(", ");
	if (!Array.isArray(agents) || !agents.length)
		throw new Error(`Select at least one agent: ${choices}`);
	const selected = [...new Set(agents)].map((id) => {
		const adapter = integrations.find((item) => item.id === id);
		if (!adapter) throw new Error(`Unknown agent ${id}; choose ${choices}`);
		return integrationState(root, adapter);
	});
	const changes: FileChange[] = [];
	const config = readLocal(root, ".agent-profiles/agents.yaml");
	if (config === null) {
		const directory = safePath(root, ".agent-profiles");
		const entries = existsSync(directory) ? readdirSync(directory) : [];
		if (entries.length && !isStandaloneAuthorInstall(root, entries)) {
			throw new Error(
				".agent-profiles exists without agents.yaml; restore or move it before init (nothing overwritten)",
			);
		}
		resolveInstructions({ root: starterRoot });
		const templates = path.join(starterRoot, ".agent-profiles");
		for (const file of templateFiles(templates)) {
			changes.push({
				file: `.agent-profiles/${file}`,
				before: null,
				after: readFileSync(path.join(templates, file)),
			});
		}
	} else {
		resolveInstructions({ root, storeRoot });
		const before = readLocal(root, protocolFile);
		if (before === null || !sameText(before, packagedProtocol()))
			changes.push({ file: protocolFile, before, after: packagedProtocol() });
	}
	// Refresh every installed surface, not only the selected ones: a stale block elsewhere still reaches agents.
	const installed = integrations
		.map((adapter) => integrationState(root, adapter))
		.filter(
			(agent) =>
				agent.installed && !selected.some((item) => item.id === agent.id),
		);
	for (const agent of [...selected, ...installed]) {
		const record = agent.records.find((item) => item.file === agent.file);
		// select() always returns one of the adapter's own files.
		if (!record) throw new Error(`${agent.name}: no record for ${agent.file}`);
		const { file } = record;
		const pending = changes.find((change) => change.file === file);
		const before = pending ? pending.after : record.before;
		const span = before && managedSpan(before, file, agent.id);
		// Unselected integrations always keep their variant; selected ones take --mcp/--no-mcp when given.
		const selectedAgent = selected.some((item) => item.id === agent.id);
		const block = expectedBlock(
			agent.id,
			before,
			(selectedAgent ? mcp : undefined) ?? agent.mcp,
		);
		// An outdated managed block is replaced in place; bytes outside the markers are preserved.
		if (
			agent.installed &&
			before &&
			span &&
			before.subarray(span.start, span.end).equals(block)
		)
			continue;
		const after =
			agent.installed && before && span
				? Buffer.concat([
						before.subarray(0, span.start),
						block,
						before.subarray(span.end),
					])
				: Buffer.concat([before ?? Buffer.alloc(0), block]);
		if (pending) pending.after = after;
		else changes.push({ file, before: record.before, after });
	}
	const permissionAgents = [...selected, ...installed].filter(
		(agent) => adapterFor(agent.id).permissions,
	);
	changes.push(
		...statusSkillChanges(
			root,
			packageRoot,
			[...selected, ...installed].map((agent) => agent.id),
		),
	);
	if (permissionAgents.length) {
		const ownership = permissionOwnership(root);
		for (const agent of permissionAgents) {
			const adapter = adapterFor(agent.id);
			const useMcp =
				(selected.some((item) => item.id === agent.id) ? mcp : undefined) ??
				agent.mcp;
			const owned = ownership.hosts[adapter.id] ?? [];
			const change = permissionChange(root, adapter, true, owned, useMcp);
			if (!useMcp && owned.length) {
				const disabled = (adapter.hooks ?? [])
					.filter((h) => h.mcpOnly)
					.map(hookMarker);
				ownership.hosts[adapter.id] = owned.filter(
					(marker) => !disabled.includes(marker),
				);
			}
			if (change) {
				changes.push(change);
				ownership.hosts[adapter.id] = [
					...new Set([...(ownership.hosts[adapter.id] ?? []), ...change.added]),
				];
			}
		}
		const after = Object.keys(ownership.hosts).length
			? Buffer.from(`${JSON.stringify(ownership.hosts, null, 2)}\n`)
			: null;
		if (after && !ownership.before?.equals(after))
			changes.push({ file: ownershipFile, before: ownership.before, after });
	}
	// Preflight every target before the first write, including unselected integrations.
	detectAgents(root);
	for (const change of changes) safePath(root, change.file);
	const modified = applyChanges(root, changes, () => {
		const report = doctor(root, { storeRoot });
		// Host capability gaps are reported by doctor but do not block installing an integration.
		if (report.errors.length) throw new Error(report.errors.join("\n"));
	});
	return { ...doctor(root, { storeRoot }), modified };
}

function npmCli() {
	const node = path.dirname(process.execPath);
	const cli = [
		process.env.npm_execpath,
		path.join(node, "node_modules/npm/bin/npm-cli.js"),
		path.join(node, "../lib/node_modules/npm/bin/npm-cli.js"),
	].find((candidate) => candidate?.endsWith(".js") && existsSync(candidate));
	if (!cli)
		throw new Error(
			"npm was not found beside this Node.js; run npm install --save-dev <package> in the repository",
		);
	return cli;
}

/**
 * Install the package the bootstrap runs, as a dev dependency of the repository.
 * spec is an npm package spec, such as @guisam/agent-profiles@0.1.0 or a tarball path.
 */
export function installPackage(root: string, spec: string) {
	root = realpathSync(root);
	if (typeof spec !== "string" || !spec.trim())
		throw new Error("--package requires an npm package spec or tarball path");
	// A local tarball or directory is resolved from the caller's directory, not the repository.
	const target = existsSync(path.resolve(spec)) ? path.resolve(spec) : spec;
	const result = spawnSync(
		process.execPath,
		[npmCli(), "install", "--save-dev", "--no-audit", "--no-fund", target],
		{ cwd: root, stdio: "inherit" },
	);
	if (result.status !== 0)
		throw new Error(`npm install --save-dev ${target} failed in ${root}`);
	return bootstrapAvailability(root);
}

export function uninstall({
	root,
	deleteConfig = false,
	confirmed = false,
}: {
	root: string;
	deleteConfig?: boolean;
	confirmed?: boolean;
}) {
	root = realpathSync(root);
	if (typeof deleteConfig !== "boolean" || typeof confirmed !== "boolean")
		throw new Error("Deletion options must be booleans");
	if (deleteConfig && !confirmed)
		throw new Error("Deleting .agent-profiles requires explicit confirmation");
	const changes: FileChange[] = [];
	// Inspect every known path, even when an override now shadows a previously installed block.
	for (const file of new Set(
		integrations.flatMap((adapter) => adapter.files),
	)) {
		const before = readLocal(root, file);
		if (!before) continue;
		let after = before;
		for (const adapter of integrations.filter((item) =>
			item.files.includes(file),
		)) {
			const span = managedSpan(after, file, adapter.id);
			if (span)
				after = Buffer.concat([
					after.subarray(0, span.start),
					after.subarray(span.end),
				]);
		}
		if (!after.equals(before)) changes.push({ file, before, after });
	}
	const config = safePath(root, ".agent-profiles");
	if (deleteConfig && existsSync(config)) {
		// Verify the exact recursive-delete target and reject linked descendants before removal.
		for (const file of templateFiles(config))
			safePath(root, `.agent-profiles/${file}`);
		if (realpathSync(config) !== path.join(root, ".agent-profiles"))
			throw new Error("Unsafe configuration deletion target");
	}
	changes.push(
		...statusSkillChanges(root, packageRoot, null),
		...bundledSkillChanges(root, packageRoot, null, "ap-author-skill"),
		...removeRegistrations(root),
	);
	// Remove only the exact permission rules init added; other settings are untouched.
	const ownership = permissionOwnership(root);
	for (const adapter of integrations.filter(
		(item) => item.permissions && ownership.hosts[item.id]?.length,
	)) {
		const change = permissionChange(
			root,
			adapter,
			false,
			ownership.hosts[adapter.id],
		);
		if (change) changes.push(change);
	}
	if (ownership.before !== null)
		changes.push({
			file: ownershipFile,
			before: ownership.before,
			after: null,
		});
	const modified = applyChanges(root, changes);
	if (deleteConfig && existsSync(config)) {
		try {
			rmSync(config, { recursive: true });
			modified.push(".agent-profiles/");
		} catch (error) {
			throw new Error(
				`Integrations removed (${modified.join(", ")}); configuration deletion failed: ${errorMessage(error)}`,
			);
		}
	}
	return { root, modified, configurationRetained: existsSync(config) };
}
