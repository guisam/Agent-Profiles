import { createHash } from "node:crypto";
import {
	closeSync,
	existsSync,
	lstatSync,
	openSync,
	readFileSync,
	readSync,
	realpathSync,
	statSync,
} from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
import {
	type Adapter,
	composeConfiguration,
	readAdapter,
	type Sources,
} from "./adapter.ts";
import { approvalStatus } from "./approvals.ts";
import { contextDiagnostics, measureFile, measureText } from "./diagnostics.ts";
import { errorCode, errorMessage, safePath } from "./files.ts";
import {
	type Integration,
	integrations,
	managedSurface,
} from "./integrations.ts";
import { invocationBodies } from "./invocation.ts";
import { readLockState } from "./package-lock.ts";
import {
	safePath as guardedPath,
	inStoreSession,
	lookupPackage,
	storeRoot as resolveStoreRoot,
	verifyObject,
} from "./package-store.ts";
import {
	type PackageManifest,
	parseManifest,
	validateMembers,
} from "./packages.ts";
import {
	type ClosureMember,
	type RevisionRecord,
	readRevisionRecord,
	releasedPackage,
	revisionClosure,
} from "./revisions.ts";
import {
	type DependencyMode,
	dependencyModes,
	loadTrustPolicy,
} from "./trust.ts";

/**
 * Parsed YAML (`toJS({mapAsMap: true})`). Its shape is unknown until mapping(),
 * identifier() and the other validators below have checked it at runtime.
 */
// biome-ignore lint/suspicious/noExplicitAny: values are validated at runtime, field by field.
export type YamlMap = Map<string, any>;

/** One assignment rule overriding a package binding's version for matching selectors. */
export type PackageRule = {
	id: string;
	when: YamlMap;
	version: unknown;
	source?: YamlMap;
};

export type PackagePin = {
	manifest: PackageManifest;
	bytes: Buffer;
	metadata: SkillMetadata | null;
	sha256: string;
	// Added for config v3 from the revision closure.
	closure?: ClosureMember[];
	revision?: RevisionRecord | null;
	revisionDigest?: string | null;
};

/** A package selected for one actor, with the backing and identity reported in output. */
type SelectedPackage = PackagePin & {
	output: {
		path: null;
		backing: { type: "package"; sha256: string; path: string };
		package: {
			binding: string;
			name: string;
			version: string;
			sha256: string;
			revisionDigest?: string | null;
			selectedBy: string;
			selectors: Record<string, unknown>;
		};
	};
};

/** One loaded package instruction body in a workflow-aware (config v3) composition. */
type Part = {
	path: null;
	kind: string;
	id: string;
	binding: string;
	owner: string;
	backing: { type: "package"; sha256: string; path: string };
	package: SelectedPackage["output"]["package"];
	revision: RevisionRecord | null;
	content: string;
};

type ActorBody = {
	parts: Part[];
	loadedBindings: Map<string, Part[]>;
	roots: Map<string, SelectedPackage>;
};

type Assignment = { role: string; model: string; host: string };

/** A catalog skill after package selection: package skills gain backing and package identity. */
export type ResolvedSkill = CatalogSkill & {
	backing?: SelectedPackage["output"]["backing"];
	package?: SelectedPackage["output"]["package"];
	supportedHosts?: string[];
};
type RoleLists<T> = { required: T[]; available: T[] };

/** An evaluated, unpublished candidate revision substituted for its parent in one assignment. */
export type Candidate = {
	digest: string;
	record: RevisionRecord;
	files: { path: string; bytes: Buffer }[];
	assignment: {
		role?: string | null;
		model?: string | null;
		host?: string | null;
	};
	closure: ClosureMember[];
};

export type ResolveOptions = {
	/** Invocation endpoints require a policy enforcing approval on every call. */
	requireSignedSkills?: boolean;
	root?: string;
	host?: string;
	model?: string;
	family?: string;
	identitySource?: "host" | "host-stated" | "user";
	role?: string;
	skills?: string[];
	configuration?: YamlMap;
	/** #97: with `configuration`, compose the referenced adapter using this overlay. */
	adapterConfiguration?: YamlMap;
	storeRoot?: string;
	lockMode?: "required" | "validation";
	newRoleFile?: { path: string; content: string };
	preview?: Map<string, Buffer>;
	metadataOnly?: boolean;
};

export type PackageBinding = {
	source: YamlMap;
	type: "instruction" | "skill";
	rules: PackageRule[];
	pins: Map<string, PackagePin>;
};

/** A configured skill: local instruction, host-native reference, or package binding reference. */
export type CatalogSkill = {
	id: string;
	binding?: string;
	type?: string;
	host?: string | null;
	hostId?: string | null;
	scope?: string;
	delivery?: string;
	name?: string;
	nameSource?: string;
	description?: string | null;
	path?: string | null;
	verification?: string;
	metadataError?: string;
	resources?: string[];
};

function fail(entry: string, message: string): never {
	throw new Error(`${entry}: ${message}`);
}

function memberBytes(files: { path: string; bytes: Buffer }[], file: string) {
	const found = files.find((member) => member.path === file);
	if (!found) fail("package", `missing member ${file}`);
	return found.bytes;
}

export function mapping(
	value: unknown,
	entry: string,
	fields?: string[],
	optional: string[] = [],
): YamlMap {
	if (!(value instanceof Map)) fail(entry, "expected a mapping");
	for (const key of value.keys()) {
		if (typeof key !== "string" || !key.trim())
			fail(entry, "keys must be nonempty strings");
		if (fields && !fields.includes(key) && !optional.includes(key))
			fail(`${entry}.${key}`, "unknown field");
	}
	for (const key of fields ?? []) {
		if (!value.has(key)) fail(`${entry}.${key}`, "required field is missing");
	}
	return value;
}

export function identifier(value: unknown, entry: string): string {
	if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(value)) {
		fail(
			entry,
			"expected an ID containing lowercase letters, digits, and hyphens",
		);
	}
	return value;
}

export function localFile(
	base: string,
	file: unknown,
	entry: string,
	scope = ".agent-profiles",
	allowMissing = false,
	preview: Map<string, unknown> = new Map(),
): string {
	if (
		typeof file !== "string" ||
		!file.endsWith(".md") ||
		/[:\\]/.test(file) ||
		path.posix.isAbsolute(file) ||
		file.split("/").includes("..")
	) {
		fail(
			entry,
			`expected a relative Markdown path inside ${scope} (no .., URLs, or backslashes)`,
		);
	}
	if (preview.has(path.resolve(base, file))) return safePath(base, file);
	try {
		const resolved = realpathSync(path.resolve(base, file));
		const relative = path.relative(base, resolved);
		if (
			path.isAbsolute(relative) ||
			relative === ".." ||
			relative.startsWith(`..${path.sep}`)
		) {
			fail(entry, `${file} resolves outside ${scope}`);
		}
		if (!statSync(resolved).isFile()) fail(entry, `${file} is not a file`);
		return resolved;
	} catch (error) {
		if (allowMissing && errorCode(error) === "ENOENT")
			return safePath(base, file);
		if (errorCode(error))
			fail(
				entry,
				`cannot access ${file} (${errorCode(error)}); restore the file or correct this reference in .agent-profiles/agents.yaml, then run agent-profiles doctor`,
			);
		throw error;
	}
}

function profileFile(
	base: string,
	id: unknown,
	entry: string,
	preview: Map<string, unknown>,
) {
	identifier(id, entry);
	const file = `profiles/${id}.md`;
	localFile(base, file, entry, ".agent-profiles", false, preview);
	return file;
}

export function parseYamlDocument(text: string) {
	const document = parseDocument(text);
	if (document.errors.length || document.warnings.length) {
		throw new Error(
			[...document.errors, ...document.warnings]
				.map((error) => error.message)
				.join("\n"),
		);
	}
	return document;
}

// biome-ignore lint/suspicious/noExplicitAny: parsed YAML; callers validate it with mapping() and friends.
export function parseYaml(text: string): any {
	return parseYamlDocument(text).toJS({ mapAsMap: true, maxAliasCount: 100 });
}

export type SkillMetadata = {
	name: string;
	nameSource: "directory" | "frontmatter";
	description: string | null;
};

export function skillMetadata(
	file: string,
	entry: string,
	content?: Buffer,
	display = file,
	requireDescription = true,
): SkillMetadata {
	let descriptor: number | undefined;
	try {
		if (content === undefined) descriptor = openSync(file, "r");
		const chunks: Buffer[] = [];
		// ponytail: frontmatter is capped at 64 KiB; raise the limit if a local format needs more.
		for (let size = 0; size < 65536; ) {
			const buffer = Buffer.alloc(1024);
			const count =
				content !== undefined
					? content.copy(
							buffer,
							0,
							size,
							Math.min(size + buffer.length, content.length),
						)
					: readSync(descriptor as number, buffer, 0, buffer.length, null); // opened above
			chunks.push(buffer.subarray(0, count));
			size += count;
			const text = Buffer.concat(chunks)
				.toString("utf8")
				.replace(/^\uFEFF/, "");
			const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
			if (match && (!count || match[0].endsWith("\n"))) {
				const metadata = mapping(parseYaml(match[1]), "frontmatter");
				const text = (key: string): string | null => {
					if (!metadata.has(key) && (key === "name" || !requireDescription))
						return null;
					if (
						typeof metadata.get(key) !== "string" ||
						!metadata.get(key).trim()
					)
						fail(`frontmatter.${key}`, "expected a nonempty string");
					return metadata.get(key).trim();
				};
				const name = text("name");
				return name === null
					? {
							name: path.basename(path.dirname(display)),
							nameSource: "directory",
							description: text("description"),
						}
					: {
							name,
							nameSource: "frontmatter",
							description: text("description"),
						};
			}
			if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) break;
			if (!count) break;
		}
		throw new Error("expected YAML frontmatter delimited by --- within 64 KiB");
	} catch (error) {
		return fail(entry, `${display}: ${errorMessage(error)}`);
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}

function strings(value: unknown, entry: string): string[] {
	if (
		!Array.isArray(value) ||
		value.some((item) => typeof item !== "string" || !item.trim())
	)
		fail(entry, "expected a list of nonempty strings");
	if (new Set(value).size !== value.length) fail(entry, "duplicate entries");
	return value;
}

function skillFiles<T>(
	ids: unknown,
	entry: string,
	resolveSkill: (id: string, location: string) => T,
): T[] {
	if (!Array.isArray(ids)) fail(entry, "expected a list of skill IDs");
	const seen = new Set();
	return ids.map((id, index) => {
		const location = `${entry}[${index}]`;
		identifier(id, location);
		if (seen.has(id)) fail(location, `duplicate skill ${id}`);
		seen.add(id);
		return resolveSkill(id, location);
	});
}

// Resource checks inspect named members only; binary bodies belong to stamp capture.
export function localDeclaration(
	root: string,
	value: unknown,
	binding: string,
	instruction: string | undefined,
	fields: string[] = ["file"],
	optional: string[] = [],
): { resources?: string[] } {
	const source = mapping(value, binding, fields, [...optional, "resources"]);
	if (!source.has("resources")) return {};
	const resources = source.get("resources"),
		entry = `${binding}.resources`;
	if (!Array.isArray(resources)) fail(entry, "expected a list of strings");
	if (resources.some((file) => typeof file !== "string"))
		fail(entry, "expected resource path strings");
	try {
		validateMembers(
			resources.map((file) => ({ path: file, type: "file", nlink: 1 })),
		);
		if (resources.includes(instruction))
			fail(entry, "resource duplicates owning instruction entrypoint");
		if (resources.length)
			validateMembers(
				[instruction, ...resources].map((file) => ({
					path: file,
					type: "file",
					nlink: 1,
				})),
			);
		for (const file of resources) {
			try {
				const stat = lstatSync(guardedPath(root, file), { bigint: true });
				if (!stat.isFile() || stat.nlink !== 1n)
					throw new Error("expected a regular unlinked file");
			} catch (error) {
				throw new Error(`${file}: ${errorMessage(error)}`);
			}
		}
	} catch (error) {
		fail(entry, errorMessage(error));
	}
	return resources.length
		? {
				resources: [...resources].sort((a, b) =>
					Buffer.compare(Buffer.from(a), Buffer.from(b)),
				),
			}
		: {};
}

export type ValidateOptions = {
	root?: string;
	configuration?: YamlMap;
	/** #97: with `configuration`, compose the referenced adapter using this overlay instead of its file. */
	adapterConfiguration?: YamlMap;
	newRoleFile?: { path: string; content: string };
	preview?: Map<string, Buffer>;
};

export function validateConfiguration({
	root = process.cwd(),
	configuration = undefined,
	adapterConfiguration = undefined,
	newRoleFile = undefined,
	preview = new Map(),
}: ValidateOptions = {}) {
	let repository: string, base: string, config: YamlMap;
	try {
		repository = realpathSync(root);
		base = realpathSync(path.join(repository, ".agent-profiles"));
		config =
			configuration === undefined
				? parseYaml(readFileSync(path.join(base, "agents.yaml"), "utf8"))
				: configuration;
	} catch (error) {
		fail(
			".agent-profiles/agents.yaml",
			`${errorMessage(error)}; run agent-profiles init for a new installation, or repair the existing configuration and run agent-profiles doctor`,
		);
	}
	// #85: only the configuration read from disk composes; an explicit one is the caller's,
	// unless the caller also supplies the adapter's (#97 update previews an edited layer).
	let adapter: Adapter | null = null,
		adapterSources: Sources = {};
	if (configuration === undefined || adapterConfiguration !== undefined) {
		adapter = readAdapter(repository);
		if (!adapter && adapterConfiguration !== undefined)
			fail("adapterConfiguration", "no adapter is referenced");
		if (adapter) {
			mapping(config, "agents.yaml");
			// Composition mutates the project mapping; an explicit one is reused by callers.
			if (configuration !== undefined) config = structuredClone(config);
			preview = new Map(preview);
			adapterSources = composeConfiguration(
				config,
				adapter,
				base,
				preview,
				adapterConfiguration && structuredClone(adapterConfiguration),
			);
		}
	}
	if (newRoleFile !== undefined) {
		if (typeof newRoleFile?.content !== "string")
			fail("newRoleFile", "expected path and text content");
		localFile(
			base,
			newRoleFile.path,
			"newRoleFile.path",
			".agent-profiles",
			true,
		);
	}

	mapping(config, "agents.yaml");
	if (!config.has("version")) fail("version", "required field is missing");
	if (![1, 2, 3].includes(config.get("version")))
		fail("version", "only versions 1, 2 and 3 are supported");
	if (config.get("version") === 1) {
		if (config.has("profiles"))
			fail(
				"profiles",
				"unknown field in version 1; requires version 2; upgrade/migrate agents.yaml to v2",
			);
		for (const section of ["roles", "skills"])
			for (const [id, source] of config.get(section) instanceof Map
				? config.get(section)
				: []) {
				if (source instanceof Map && source.has("resources"))
					fail(
						`${section}.${id}.resources`,
						"unknown field in version 1; requires version 2; upgrade/migrate agents.yaml to v2",
					);
			}
	}
	if (config.get("version") === 2 && config.has("workflow_links"))
		fail(
			"workflow_links",
			"requires version 3; see docs/migrations/config-v2-to-v3.md",
		);
	mapping(
		config,
		"agents.yaml",
		[
			"version",
			"default_profile",
			"default_role",
			"models",
			"families",
			"roles",
		],
		config.get("version") === 3
			? ["skills", "profiles", "assignments", "workflow_links"]
			: config.get("version") === 2
				? ["skills", "profiles", "assignments"]
				: ["skills"],
	);
	const profiles = mapping(
		config.has("profiles") ? config.get("profiles") : new Map(),
		"profiles",
	);
	const bindings = new Map<string, PackageBinding>();
	const local = new Map<string, { resources?: string[] }>();
	const exists = (file: string) =>
		existsSync(path.join(repository, file)) ||
		preview.has(path.join(repository, file));
	function bindPackage(
		binding: string,
		source: YamlMap,
		type: PackageBinding["type"],
		conventional: string,
	) {
		if (exists(conventional))
			fail(binding, `ambiguous package binding: ${conventional} also exists`);
		bindings.set(binding, { source, type, rules: [], pins: new Map() });
	}
	for (const [id, source] of profiles) {
		identifier(id, `profiles.${id}`);
		const binding = `profiles.${id}`;
		if (source instanceof Map && source.has("file")) {
			local.set(
				binding,
				localDeclaration(
					repository,
					source,
					binding,
					`.agent-profiles/${source.get("file")}`,
				),
			);
			localFile(
				base,
				source.get("file"),
				`${binding}.file`,
				".agent-profiles",
				false,
				preview,
			);
		} else {
			mapping(
				source,
				binding,
				["package", "version"],
				config.get("version") === 3 ? ["revision"] : [],
			);
			bindPackage(
				binding,
				source,
				"instruction",
				`.agent-profiles/profiles/${id}.md`,
			);
		}
	}
	const referencedProfiles = new Set<string>();
	function validateProfile(value: unknown, entry: string) {
		const id = identifier(value, entry);
		referencedProfiles.add(id);
		if (!profiles.has(id)) profileFile(base, id, entry, preview);
	}
	const defaultProfile = config.get("default_profile");
	validateProfile(defaultProfile, "default_profile");
	const defaultRole = identifier(config.get("default_role"), "default_role");
	const models = mapping(config.get("models"), "models");
	const aliases = new Map<string, string>();
	for (const [identity, value] of models) {
		const entry = `models.${identity}`;
		mapping(value, entry, ["profile"], ["aliases"]);
		validateProfile(value.get("profile"), `${entry}.profile`);
		for (const alias of value.has("aliases")
			? strings(value.get("aliases"), `${entry}.aliases`)
			: []) {
			if (alias === identity) continue; // Redundant but harmless.
			if (models.has(alias))
				fail(
					`${entry}.aliases`,
					`alias ${alias} shadows the configured model ${alias}`,
				);
			if (aliases.has(alias))
				fail(
					`${entry}.aliases`,
					`alias ${alias} is also an alias of models.${aliases.get(alias)}`,
				);
			aliases.set(alias, identity);
		}
	}
	const families = mapping(config.get("families"), "families");
	const prefixes = new Map<string, string>();
	for (const [name, value] of families) {
		const entry = `families.${name}`;
		mapping(value, entry, ["profile"], ["match"]);
		validateProfile(value.get("profile"), `${entry}.profile`);
		if (!value.has("match")) continue;
		const match = mapping(value.get("match"), `${entry}.match`, ["prefixes"]);
		for (const prefix of strings(
			match.get("prefixes"),
			`${entry}.match.prefixes`,
		)) {
			// Distinct prefixes of one identity differ in length, so only an identical prefix can tie.
			if (prefixes.has(prefix))
				fail(
					`${entry}.match.prefixes`,
					`prefix ${prefix} is also used by families.${prefixes.get(prefix)}; equally specific rules are ambiguous`,
				);
			prefixes.set(prefix, name);
		}
	}

	const roles = mapping(config.get("roles"), "roles");
	if (!roles.has(defaultRole))
		fail("default_role", `role ${defaultRole} is not declared in roles`);
	const sources = mapping(
		config.has("skills") ? config.get("skills") : new Map(),
		"skills",
	);
	const skillDependencies = new Map<string, string[]>();
	const dependencyPolicies = new Map<string, Map<string, DependencyMode>>();
	const hosts = integrations.filter((adapter) => adapter.skills);
	const hostOf = (source: YamlMap) =>
		hosts.find((adapter) => adapter.id === source.get("host"));
	for (const [id, source] of sources) {
		identifier(id, `skills.${id}`);
		if (
			config.get("version") >= 2 &&
			source instanceof Map &&
			source.has("package")
		) {
			mapping(
				source,
				`skills.${id}`,
				["package", "version"],
				config.get("version") === 3
					? ["revision", "requires", "dependency_fallback"]
					: ["requires", "dependency_fallback"],
			);
			if (source.has("requires")) {
				const ids = skillFiles(
					source.get("requires"),
					`skills.${id}.requires`,
					(dep) => dep,
				);
				if (ids.length) skillDependencies.set(id, ids);
			}
			if (source.has("dependency_fallback")) {
				const key = `skills.${id}.dependency_fallback`;
				const configured = mapping(source.get("dependency_fallback"), key);
				const policies = new Map<string, DependencyMode>();
				for (const [dep, mode] of configured) {
					if (!skillDependencies.get(id)?.includes(dep))
						fail(key, `undeclared dependency: ${dep}`);
					if (!dependencyModes.some((value) => value === mode))
						fail(
							`${key}.${dep}`,
							"expected canonical, strict, confirm or native",
						);
					policies.set(dep, mode as DependencyMode);
				}
				dependencyPolicies.set(id, policies);
			}
			bindPackage(
				`skills.${id}`,
				source,
				"skill",
				`.agent-profiles/skills/${id}/SKILL.md`,
			);
			continue;
		}
		if (!(source instanceof Map && source.has("host"))) {
			if (config.get("version") >= 2)
				local.set(
					`skills.${id}`,
					localDeclaration(
						repository,
						source,
						`skills.${id}`,
						source instanceof Map ? source.get("file") : undefined,
					),
				);
			else mapping(source, `skills.${id}`, ["file"]);
			continue;
		}
		mapping(source, `skills.${id}`, ["host", "scope"], ["id"]);
		const adapter = hostOf(source);
		if (!adapter?.skills)
			fail(
				`skills.${id}.host`,
				`expected a host with native skills: ${hosts.map((item) => item.id).join(", ")}`,
			);
		const scope = Object.hasOwn(adapter.skills, source.get("scope"))
			? adapter.skills[source.get("scope")]
			: undefined;
		if (!scope)
			fail(
				`skills.${id}.scope`,
				`expected one of ${Object.keys(adapter.skills).join(", ")}`,
			);
		const hostId = source.has("id") ? source.get("id") : id;
		if (typeof hostId !== "string" || !scope.id.test(hostId))
			fail(
				`skills.${id}.id`,
				`expected a ${adapter.name} ${source.get("scope")} skill identifier`,
			);
	}
	for (const [id, value] of roles) {
		const entry = `roles.${id}`;
		identifier(id, entry);
		const packaged =
			config.get("version") >= 2 &&
			value instanceof Map &&
			value.has("package");
		if (!packaged && config.get("version") >= 2)
			local.set(
				entry,
				localDeclaration(
					repository,
					value,
					entry,
					`.agent-profiles/${value instanceof Map ? value.get("file") : ""}`,
					["file", "skills"],
					["description"],
				),
			);
		else
			mapping(
				value,
				entry,
				packaged ? ["package", "version", "skills"] : ["file", "skills"],
				[
					"description",
					...(packaged && config.get("version") === 3 ? ["revision"] : []),
				],
			);
		if (packaged)
			bindPackage(
				entry,
				value,
				"instruction",
				`.agent-profiles/roles/${id}.md`,
			);
	}

	const assignments = mapping(
		config.has("assignments") ? config.get("assignments") : new Map(),
		"assignments",
	);
	const adapterModels = new Set<string>();
	for (const [id, value] of assignments) {
		const entry = `assignments.${id}`;
		identifier(id, entry);
		const overrides = config.get("version") === 3 ? "bindings" : "versions";
		mapping(value, entry, ["when", overrides]);
		const when = mapping(
			value.get("when"),
			`${entry}.when`,
			[],
			["model", "role", "profile", "host"],
		);
		const allowed: Record<string, { has(value: unknown): boolean }> = {
			model: models,
			role: roles,
			profile: referencedProfiles,
			host: new Set(integrations.map((item) => item.id)),
		};
		for (const [key, value] of when) {
			// #85: an adapter rule may select an exact, undeclared model ID for its own
			// bindings. Routing stays the project's; only that exact stated ID matches.
			if (
				key === "model" &&
				adapterSources[entry] === "adapter" &&
				!models.has(value)
			) {
				if (
					typeof value !== "string" ||
					!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value)
				)
					fail(`${entry}.when.model`, "expected an exact model ID");
				if (aliases.has(value))
					fail(
						`${entry}.when.model`,
						`${value} is an alias of models.${aliases.get(value)}; use the canonical ID`,
					);
				adapterModels.add(value);
				continue;
			}
			if (!allowed[key].has(value))
				fail(
					`${entry}.when.${key}`,
					"expected a declared canonical model, role, referenced profile, or known host",
				);
		}
		const versions = mapping(value.get(overrides), `${entry}.${overrides}`);
		if (!versions.size)
			fail(`${entry}.versions`, "expected at least one package binding");
		for (const [binding, version] of versions) {
			if (!bindings.has(binding))
				fail(
					`${entry}.versions.${binding}`,
					"expected a declared package binding",
				);
			if (config.get("version") === 3)
				mapping(
					version,
					`${entry}.bindings.${binding}`,
					["package", "version"],
					["revision"],
				);
			// Checked above: every overridden binding is declared.
			(bindings.get(binding) as PackageBinding).rules.push({
				id,
				when,
				version: config.get("version") === 3 ? version.get("version") : version,
				...(config.get("version") === 3 ? { source: version } : {}),
			});
		}
	}
	for (const [binding, { source, rules }] of bindings) {
		for (const [index, rule] of rules.entries()) {
			const duplicate = rules
				.slice(0, index)
				.find(
					(other) =>
						other.when.size === rule.when.size &&
						contains(other.when, rule.when),
				);
			if (duplicate)
				fail(
					binding,
					`ambiguous duplicate selectors in assignments ${duplicate.id}, ${rule.id}`,
				);
		}
		const pairs = [
			[null, defaultProfile],
			...[...models].map(([id, value]) => [id, value.get("profile")]),
			...[...families.values()].map((value) => [null, value.get("profile")]),
			// An adapter-named model can route by default, prefix or supplied family.
			...[...adapterModels].flatMap((id) => [
				[id, defaultProfile],
				...[...families.values()].map((value) => [id, value.get("profile")]),
			]),
		];
		for (const [model, profile] of pairs) {
			for (const role of roles.keys()) {
				for (const host of [null, ...integrations.map((item) => item.id)])
					selectRule(binding, rules, { model, profile, role, host });
			}
		}
		for (const { reference, entry } of packageReferences(binding, {
			source,
			rules,
		})) {
			const name = reference.get("package"),
				version = reference.get("version");
			if (
				typeof name !== "string" ||
				!/^@[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(name)
			)
				fail(entry, "package: expected @namespace/name");
			if (
				typeof version !== "string" ||
				!/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version) ||
				version.split(".").some((n) => !Number.isSafeInteger(Number(n)))
			)
				fail(entry, "version: expected exact safe release version");
			if (
				reference.has("revision") &&
				(typeof reference.get("revision") !== "string" ||
					!/^[0-9a-f]{64}$/.test(reference.get("revision")))
			)
				fail(`${entry}.revision`, "expected revision digest");
		}
	}
	const catalog = new Map<string, CatalogSkill>();
	function resolveSkill(id: string, entry: string): CatalogSkill {
		const cached = catalog.get(id);
		if (cached) return cached;
		const conventional = `.agent-profiles/skills/${id}/SKILL.md`;
		const source = sources.get(id);
		if (bindings.has(`skills.${id}`)) {
			const reference = { id, binding: `skills.${id}` };
			catalog.set(id, reference);
			return reference;
		}
		if (source?.has("host")) {
			if (exists(conventional))
				fail(
					entry,
					`ambiguous skill ${id}: ${conventional} exists and skills.${id} names a host skill`,
				);
			// Validated above: a host with native skills and a declared scope.
			const adapter = hostOf(source) as Integration;
			const hostId = source.get("id") ?? id;
			const scope = source.get("scope");
			// User and plugin skills live outside the repository: host-provided, never verified here.
			let skill: CatalogSkill = {
				id,
				type: "host",
				host: adapter.id,
				hostId,
				scope,
				delivery: "invoke",
				name: hostId,
				nameSource: "host",
				description: null,
				path: null,
				verification: "host-provided",
			};
			if (scope === "project") {
				// A declared project skill must exist, so a misspelled ID fails like any missing file.
				// Project scopes always carry a path; see integrations.ts.
				const file = adapter.skills?.project?.path?.(hostId) as string;
				const resolved = localFile(
					repository,
					file,
					entry,
					"repository",
					false,
					preview,
				);
				skill = { ...skill, path: file, verification: "verified-local" };
				// The host owns this file's format; unreadable metadata is reported, not fatal to every role.
				try {
					skill = {
						...skill,
						...skillMetadata(
							resolved,
							entry,
							preview.get(resolved),
							file,
							false,
						),
					};
				} catch (error) {
					skill.metadataError = errorMessage(error).slice(
						errorMessage(error).indexOf(`${file}: `) + file.length + 2,
					);
				}
			}
			catalog.set(id, skill);
			return skill;
		}
		const file = source ? source.get("file") : conventional;
		const resolved = localFile(
			repository,
			file,
			entry,
			"repository",
			false,
			preview,
		);
		if (
			source &&
			exists(conventional) &&
			localFile(
				repository,
				conventional,
				entry,
				"repository",
				false,
				preview,
			) !== resolved
		) {
			fail(
				entry,
				`ambiguous skill ${id}: both ${conventional} and ${file} exist`,
			);
		}
		const skill: CatalogSkill = {
			id,
			type: "instruction",
			delivery: "inject",
			...skillMetadata(resolved, entry, preview.get(resolved), file),
			path: file,
			...local.get(`skills.${id}`),
		};
		catalog.set(id, skill);
		return skill;
	}
	const roleSkills = new Map<
		string,
		{ required: CatalogSkill[]; available: CatalogSkill[] }
	>();
	for (const [id, value] of roles) {
		const entry = `roles.${id}`;
		identifier(id, entry);
		if (
			value.has("description") &&
			typeof value.get("description") !== "string"
		)
			fail(`${entry}.description`, "expected a string");
		if (!bindings.has(entry))
			localFile(
				base,
				value.get("file"),
				`${entry}.file`,
				".agent-profiles",
				newRoleFile?.path === value.get("file"),
				preview,
			);
		const skills = mapping(value.get("skills"), `${entry}.skills`, [
			"required",
			"available",
		]);
		const required = skillFiles(
			skills.get("required"),
			`${entry}.skills.required`,
			resolveSkill,
		);
		const available = skillFiles(
			skills.get("available"),
			`${entry}.skills.available`,
			resolveSkill,
		);
		for (const skill of available) {
			if (required.some((item) => item.id === skill.id)) {
				fail(`${entry}.skills.available`, `${skill.id} is also required`);
			}
		}
		for (const skill of required) {
			if (skillDependencies.has(skill.id))
				fail(
					entry,
					`skills with requires must be available for explicit activation: ${skill.id}`,
				);
		}
		const allowed = new Set(available.map((s) => s.id));
		for (const skill of available) {
			for (const dep of skillDependencies.get(skill.id) ?? []) {
				if (!allowed.has(dep))
					fail(entry, `${skill.id} requires available skill ${dep}`);
			}
		}
		roleSkills.set(id, { required, available });
	}
	for (const id of sources.keys()) resolveSkill(id, `skills.${id}.file`);

	const visited = new Set<string>(),
		visiting = new Set<string>();
	function checkDependency(id: string) {
		if (visited.has(id)) return;
		if (visiting.has(id))
			fail(`skills.${id}.requires`, "cyclic skill dependency");
		visiting.add(id);
		for (const dep of skillDependencies.get(id) ?? []) {
			if (!bindings.has(`skills.${dep}`))
				fail(`skills.${id}.requires`, `expected a packaged skill: ${dep}`);
			checkDependency(dep);
		}
		visiting.delete(id);
		visited.add(id);
	}
	for (const id of skillDependencies.keys()) checkDependency(id);
	const workflowLinks = mapping(
		config.has("workflow_links") ? config.get("workflow_links") : new Map(),
		"workflow_links",
	);
	for (const [id, link] of workflowLinks) {
		identifier(id, `workflow_links.${id}`);
		mapping(link, `workflow_links.${id}`, [
			"protocol",
			"consumer",
			"providers",
		]);
		if (
			typeof link.get("protocol") !== "string" ||
			!/^@[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(link.get("protocol"))
		)
			fail(`workflow_links.${id}.protocol`, "expected namespaced protocol");
		if (!Array.isArray(link.get("providers")) || !link.get("providers").length)
			fail(`workflow_links.${id}.providers`, "expected nonempty array");
		const peers = [link.get("consumer"), ...link.get("providers")],
			seen = new Set<string>();
		for (const [index, peer] of peers.entries()) {
			const entry = `workflow_links.${id}.${index === 0 ? "consumer" : "providers"}`;
			mapping(peer, entry, ["assignment", "binding"]);
			const actor = mapping(peer.get("assignment"), `${entry}.assignment`, [
				"role",
				"model",
				"host",
			]);
			if (
				!roles.has(actor.get("role")) ||
				!models.has(actor.get("model")) ||
				!integrations.some((item) => item.id === actor.get("host"))
			)
				fail(entry, "expected declared canonical role/model/known host");
			if (!bindings.has(peer.get("binding")))
				fail(entry, "expected declared package binding");
			const pin = JSON.stringify([...actor].sort()) + peer.get("binding");
			if (index > 0 && seen.has(pin)) fail(entry, "duplicate provider");
			if (index > 0) seen.add(pin);
		}
	}
	return {
		repository,
		config,
		adapter,
		adapterSources,
		adapterModels,
		preview,
		bindings,
		local,
		profiles,
		defaultProfile,
		defaultRole,
		models,
		aliases,
		families,
		prefixes,
		roles,
		roleSkills,
		skillDependencies,
		dependencyPolicies,
		workflowLinks,
	};
}

export function packageReferences(
	binding: string,
	{ source, rules }: { source: YamlMap; rules: PackageRule[] },
): { reference: YamlMap; rule: string | null; entry: string }[] {
	return [
		{ reference: source, rule: null, entry: binding },
		...rules.map((rule) => ({
			reference:
				rule.source ??
				new Map([
					["package", source.get("package")],
					["version", rule.version],
				]),
			rule: rule.id,
			entry: `assignments.${rule.id}.${rule.source ? "bindings" : "versions"}.${binding}`,
		})),
	];
}
export const referenceKey = (reference: YamlMap) =>
	JSON.stringify([
		reference.get("package"),
		reference.get("version"),
		reference.get("revision") ?? null,
	]);

const contains = (a: YamlMap, b: YamlMap) =>
	[...b].every(([key, value]) => a.get(key) === value);
function selectRule(
	binding: string,
	rules: PackageRule[],
	context: Record<string, unknown>,
): PackageRule | undefined {
	const matching = rules.filter((rule) =>
		[...rule.when].every(([key, value]) => context[key] === value),
	);
	const maxima = matching.filter(
		(rule) =>
			!matching.some(
				(other) =>
					other.when.size > rule.when.size && contains(other.when, rule.when),
			),
	);
	if (maxima.length > 1)
		fail(
			binding,
			`ambiguous assignments ${maxima
				.map((rule) => rule.id)
				.sort()
				.join(", ")}`,
		);
	return maxima[0];
}

export type StorePackage = {
	sha256: string;
	files: { path: string; bytes: Buffer }[];
};

export function validatePackageBindings(
	bindings: Map<string, PackageBinding>,
	packages: Map<string, StorePackage | null>,
) {
	for (const [binding, { source, type, rules, pins }] of bindings) {
		for (const { reference, entry } of packageReferences(binding, {
			source,
			rules,
		})) {
			const version = reference.get("version");
			try {
				const name = reference.get("package");
				const found = packages.get(`${name}@${version}`);
				if (!found) fail(entry, `missing-package ${name}@${version}`);
				const manifestFile = found.files.find(
					(file) => file.path === "package.yaml",
				);
				if (!manifestFile)
					fail(entry, `${name}@${version}: missing package.yaml`);
				const manifest = parseManifest(manifestFile.bytes);
				if (
					manifest.package.type !== type ||
					(type === "instruction" &&
						manifest.behavior.delivery !== "instruction")
				) {
					fail(
						entry,
						`${name}@${version}: expected ${type} package with compatible delivery`,
					);
				}
				const bytes = found.files.find(
					(file) => file.path === manifest.entrypoint,
				)?.bytes;
				if (!bytes)
					fail(
						entry,
						`${name}@${version}: missing entrypoint ${manifest.entrypoint}`,
					);
				new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
					bytes,
				);
				const metadata =
					type === "skill"
						? skillMetadata("unused", entry, bytes, manifest.entrypoint)
						: null;
				if (
					metadata?.nameSource === "directory" &&
					path.posix.dirname(manifest.entrypoint) === "."
				)
					metadata.name = name.split("/")[1];
				const pin = { manifest, bytes, metadata, sha256: found.sha256 };
				pins.set(referenceKey(reference), pin);
				// Legacy snapshot validation reads version aliases; v3 selection uses full reference keys.
				pins.set(version, pin);
			} catch (error) {
				fail(
					entry,
					`${reference.get("package")}@${version}: ${errorMessage(error)}`,
				);
			}
		}
	}
}

/**
 * Validate all configuration, then load only the selected additional layers.
 * Identity matching is exact and case-sensitive: model key, alias, supplied family,
 * longest configured family prefix, then default_profile.
 * `host` names the integration consuming the result; host-native skills of another host
 * are unusable there, and required ones are reported as unsatisfied.
 * `lockMode: 'required'` (public selection) refuses package pins without a valid current lock; internal
 * configure/preset `validation` checks the complete configuration against verified store bytes and only reports lock state.
 */
function resolveCore(
	{
		root = process.cwd(),
		host,
		model,
		family,
		identitySource,
		role,
		skills = [],
		configuration,
		adapterConfiguration,
		storeRoot,
		lockMode = "required",
		newRoleFile,
		preview = new Map(),
		metadataOnly = false,
	}: ResolveOptions = {},
	candidate: Candidate | null = null,
	checkWorkflow = true,
	previewDefault?: string,
) {
	if (!["required", "validation"].includes(lockMode))
		fail("lockMode", "expected required, validation, or an omitted value");
	if (
		host !== undefined &&
		!integrations.some((adapter) => adapter.id === host)
	)
		fail(
			"host",
			`expected one of ${integrations.map((adapter) => adapter.id).join(", ")} or an omitted value`,
		);
	for (const [name, value] of Object.entries({ model, family, role })) {
		if (value !== undefined && (typeof value !== "string" || !value.trim())) {
			fail(name, "expected a nonempty string or an omitted value");
		}
		if (value?.includes("\0"))
			fail(name, "NUL cannot be represented in a command argument");
	}
	if (
		identitySource !== undefined &&
		!["host", "host-stated", "user"].includes(identitySource)
	)
		fail(
			"identitySource",
			"expected host, host-stated, user, or an omitted value",
		);
	if (!Array.isArray(skills))
		fail("skills", "expected a list of requested skill IDs");
	skills.forEach((id, index) => {
		identifier(id, `skills[${index}]`);
	});

	const validated = validateConfiguration({
		root,
		configuration,
		adapterConfiguration,
		newRoleFile,
		preview,
	});
	const {
		repository,
		bindings,
		local,
		profiles,
		defaultProfile,
		defaultRole,
		models,
		aliases,
		families,
		prefixes,
		roles,
	} = validated;
	// Adapter role files are served from the adapter at their project path (#85).
	preview = validated.preview;
	// Lock state is settled before any store access; zero package pins need no lock and never read one.
	const lock: {
		state: string;
		error?: string;
		locked?: Map<string, { sha256: string }>;
	} = bindings.size
		? readLockState(repository, validated, storeRoot)
		: { state: "not-required" };
	if (lockMode === "required" && lock.error) throw new Error(lock.error);
	// null: neither a legacy identity nor a released revision; validatePackageBindings reports it.
	const packages = new Map<string, StorePackage | null>();
	for (const [binding, value] of bindings) {
		for (const { reference, entry } of packageReferences(binding, value)) {
			const name = reference.get("package"),
				version = reference.get("version");
			const key = `${name}@${version}`;
			try {
				if (!packages.has(key))
					packages.set(
						key,
						lookupPackage({ storeRoot, name, version }) ??
							releasedPackage({
								storeRoot,
								name,
								version,
								revisionDigest: reference.get("revision") ?? null,
							}),
					);
			} catch (error) {
				fail(entry, `${name}@${version}: ${errorMessage(error)}`);
			}
			const found = packages.get(key),
				locked = lock.locked?.get(key);
			if (found && locked && found.sha256 !== locked.sha256) {
				if (lockMode === "required")
					fail(
						entry,
						`mismatched-package ${key}: verified store digest ${found.sha256} differs from locked ${locked.sha256}`,
					);
				lock.state = "invalid";
			}
		}
	}
	validatePackageBindings(bindings, packages);
	const v3 = validated.config.get("version") === 3;
	if (v3)
		for (const [binding, value] of bindings)
			for (const { reference } of packageReferences(binding, value)) {
				const closure = revisionClosure({
					storeRoot,
					name: reference.get("package"),
					version: reference.get("version"),
					revisionDigest: reference.get("revision") ?? null,
				});
				for (const member of closure) {
					const locked = lock.locked?.get(
						`${member.identity.name}@${member.identity.version}`,
					);
					if (locked && locked.sha256 !== member.sha256)
						fail(binding, "mismatched-package: dependency differs from lock");
				}
				// validatePackageBindings pinned every reference.
				Object.assign(value.pins.get(referenceKey(reference)) as PackagePin, {
					closure,
					revisionDigest: reference.get("revision") ?? null,
					revision: closure.at(-1)?.revision ?? null, // the root is last
				});
			}
	const exact = model !== undefined && models.has(model);
	const canonical: string | null = exact
		? model
		: model === undefined
			? null
			: (aliases.get(model) ?? null);
	const prefix =
		model === undefined
			? undefined
			: [...prefixes.keys()]
					.filter((item) => model.startsWith(item))
					.sort((a, b) => b.length - a.length)[0];
	const matchedBy = exact
		? "model"
		: canonical
			? "alias"
			: family !== undefined && families.has(family)
				? "family"
				: prefix !== undefined
					? "family-prefix"
					: "default";
	const resolvedFamily =
		matchedBy === "family-prefix"
			? (prefixes.get(prefix as string) ?? null)
			: (family ?? null);
	const familySource =
		matchedBy === "family-prefix"
			? "configured-prefix"
			: family === undefined
				? null
				: "supplied";
	const profile = canonical
		? models.get(canonical).get("profile")
		: matchedBy.startsWith("family")
			? families.get(resolvedFamily as string).get("profile")
			: defaultProfile;
	const selectedRole = role ?? defaultRole;
	if (!roles.has(selectedRole)) {
		const guidance = validated.adapter
			? "add a new role under roles in the adapter's .agent-profiles/agents.yaml"
			: "run agent-profiles configure to create it";
		fail(
			"role",
			`${selectedRole} is not declared in roles; choose ${[...roles.keys()].join(", ")} or ${guidance}`,
		);
	}
	function selectPackages(context: Record<string, unknown>) {
		const selected = new Map<string, SelectedPackage>();
		for (const [binding, { source, rules, pins }] of bindings) {
			const rule =
				binding === previewDefault
					? undefined
					: selectRule(binding, rules, context);
			const reference = rule
				? (rule.source ??
					new Map([
						["package", source.get("package")],
						["version", rule.version],
					]))
				: source;
			const version = reference.get("version");
			// validatePackageBindings pinned every reference of every binding.
			const pin = pins.get(referenceKey(reference)) as PackagePin;
			selected.set(binding, {
				...pin,
				output: {
					path: null,
					backing: {
						type: "package",
						sha256: pin.sha256,
						path: pin.manifest.entrypoint,
					},
					package: {
						binding,
						name: reference.get("package"),
						version,
						sha256: pin.sha256,
						...(v3 ? { revisionDigest: pin.revisionDigest } : {}),
						selectedBy: rule ? rule.id : "binding-default",
						selectors: rule ? Object.fromEntries(rule.when) : {},
					},
				},
			});
		}
		if (
			candidate &&
			context.role === candidate.assignment.role &&
			context.model === candidate.assignment.model &&
			context.host === candidate.assignment.host
		) {
			const binding = candidate.record.provenance.binding,
				prior = selected.get(binding);
			if (
				!prior ||
				prior.revisionDigest !== candidate.record.parent ||
				prior.manifest.behavior.delivery !== "instruction" ||
				prior.manifest.package.type !== "skill"
			)
				fail("candidate", "parent selection mismatch");
			const manifest = parseManifest(
				memberBytes(candidate.files, "package.yaml"),
			);
			const bytes = memberBytes(candidate.files, manifest.entrypoint);
			const metadata = skillMetadata(
				"unused",
				binding,
				bytes,
				manifest.entrypoint,
			);
			if (
				metadata.nameSource === "directory" &&
				path.posix.dirname(manifest.entrypoint) === "."
			)
				metadata.name = candidate.record.identity.name.split("/")[1];
			selected.set(binding, {
				...prior,
				manifest,
				bytes,
				metadata,
				sha256: candidate.record.content.sha256,
				revision: candidate.record,
				revisionDigest: candidate.digest,
				closure: candidate.closure,
				output: {
					path: null,
					backing: {
						type: "package",
						sha256: candidate.record.content.sha256,
						path: manifest.entrypoint,
					},
					package: {
						...prior.output.package,
						...candidate.record.identity,
						sha256: candidate.record.content.sha256,
						revisionDigest: candidate.digest,
					},
				},
			});
		}
		return selected;
	}
	const selectedPackages = selectPackages({
		// Exact-model adapter rules see the stated ID; everything else, the canonical one.
		model:
			canonical ??
			(model !== undefined && validated.adapterModels.has(model)
				? model
				: null),
		profile,
		role: selectedRole,
		host: host ?? null,
	});
	const resolveSkill = (skill: CatalogSkill): ResolvedSkill => {
		if (!skill.binding) return skill;
		const packaged = selectedPackages.get(skill.binding) as SelectedPackage;
		const native = packaged.manifest.behavior.delivery === "native";
		return {
			id: skill.id,
			type: native ? "host" : "instruction",
			delivery: native ? "invoke" : "inject",
			...packaged.metadata,
			...(validated.skillDependencies.has(skill.id)
				? { requires: validated.skillDependencies.get(skill.id) }
				: {}),
			...packaged.output,
			...(native
				? {
						host: host ?? null,
						hostId: null,
						scope: "package",
						supportedHosts: packaged.manifest.behavior.hosts,
						verification: "verified-package",
					}
				: {}),
		};
	};
	const roleSkills = new Map<string, RoleLists<ResolvedSkill>>(
		[...validated.roleSkills].map(([id, lists]) => [
			id,
			{
				required: lists.required.map(resolveSkill),
				available: lists.available.map(resolveSkill),
			},
		]),
	);
	// selectedRole is a declared role, and every declared role has lists.
	const { required, available } = roleSkills.get(
		selectedRole,
	) as RoleLists<ResolvedSkill>;
	const permitted = new Map(
		[...required, ...available].map((skill) => [skill.id, skill]),
	);
	for (const id of skills) {
		if (!permitted.has(id))
			fail(
				`role ${selectedRole}`,
				`skill ${id} is not required or available to this role`,
			);
	}
	// Dependencies are binding IDs. Each version has already been selected for this assignment.
	const activated = new Set<string>();
	const skillLinks: {
		owner: string;
		dependency: string;
		policy: DependencyMode;
		source: string;
		route: "match" | "package" | "confirm" | "native";
		selectedBy: string;
		version: string | null;
		capability?: string;
	}[] = [];
	function activate(id: string) {
		if (activated.has(id)) return;
		for (const dep of validated.skillDependencies.get(id) ?? []) {
			if (
				permitted.get(id)?.type !== "instruction" ||
				permitted.get(dep)?.type !== "instruction"
			)
				fail(
					`skills.${id}.requires`,
					`both skills must use instruction delivery: ${dep}`,
				);
			const specified = validated.dependencyPolicies.get(id)?.get(dep);
			const policy = specified ?? "canonical";
			const source = specified
				? `skills.${id}.dependency_fallback.${dep}`
				: "default";
			// selectPackages already checked every selector, including the active role.
			// A default or generic assignment is not an exact host/model match.
			const chosen = selectedPackages.get(`skills.${dep}`)?.output.package;
			if (!chosen)
				fail(`skills.${id}.requires`, `missing package selection for ${dep}`);
			if (
				policy === "strict" &&
				(!chosen.selectors.host || !chosen.selectors.model)
			)
				fail(
					`skills.${id}.dependency_fallback.${dep}`,
					`strict requires an assignment matching both host and model for ${dep} (${host ?? "unknown host"}, ${model ?? "unknown model"}). Configure a matching assignment before activation.`,
				);
			const exact = Boolean(chosen.selectors.host && chosen.selectors.model);
			const route = exact
				? "match"
				: policy === "native"
					? "native"
					: policy === "confirm"
						? "confirm"
						: "package";
			if (route !== "native") activate(dep);
			skillLinks.push({
				owner: id,
				dependency: dep,
				policy,
				source,
				route,
				selectedBy:
					route === "native" ? "machine-capability" : chosen.selectedBy,
				version: route === "native" ? null : chosen.version,
				...(route === "native"
					? { capability: [host, model, selectedRole, dep].join("/") }
					: {}),
			});
		}
		activated.add(id);
	}
	for (const id of skills) activate(id);
	const selectedSkills = [
		...new Set([...required.map((skill) => skill.id), ...activated]),
	].map((id) => permitted.get(id) as ResolvedSkill); // required, or checked just above
	const files = [
		{
			path: `.agent-profiles/${profiles.get(profile)?.get("file") ?? `profiles/${profile}.md`}`,
			kind: "profile",
			id: profile,
			...local.get(`profiles.${profile}`),
			...selectedPackages.get(`profiles.${profile}`)?.output,
		},
		{
			path: `.agent-profiles/${roles.get(selectedRole).get("file")}`,
			kind: "role",
			id: selectedRole,
			...local.get(`roles.${selectedRole}`),
			...selectedPackages.get(`roles.${selectedRole}`)?.output,
		},
		...selectedSkills
			.filter((skill) => skill.type === "instruction")
			.map((skill) => ({
				path: skill.path,
				id: skill.id,
				kind: required.some((item) => item.id === skill.id)
					? "required-skill"
					: "requested-skill",
				...local.get(`skills.${skill.id}`),
				...selectedPackages.get(`skills.${skill.id}`)?.output,
			})),
	];
	let workflowState:
		| { status: string; runtime: string; peers: unknown[] }
		| undefined;
	let workflowPeerPackages: Part["package"][] | undefined;
	const captureActors: {
		assignment: Assignment;
		profile: string;
		bindings: ReturnType<typeof captureBindings>;
	}[] = [];
	const captureBindings = (body: ActorBody) =>
		[...body.roots.values()].map((selected) => ({
			root: { ...selected.output.package },
			closure: (selected.closure ?? []).map((member) => ({
				...member.identity,
				sha256: member.sha256,
				revisionDigest: member.revisionDigest,
			})),
		}));
	function actorParts(
		selection: Map<string, SelectedPackage>,
		actorProfile: string,
		actorRole: string,
		requested: string[] = [],
	): ActorBody {
		// Actor roles come from declared roles and validated workflow links.
		const lists = validated.roleSkills.get(
			actorRole,
		) as RoleLists<CatalogSkill>;
		const owners = [
			`profiles.${actorProfile}`,
			`roles.${actorRole}`,
			...[
				...new Set([...lists.required.map((item) => item.id), ...requested]),
			].map((id) => `skills.${id}`),
		];
		const parts: Part[] = [],
			loadedBindings = new Map<string, Part[]>(),
			roots = new Map<string, SelectedPackage>(),
			seen = new Map<string, string>();
		for (const binding of owners) {
			const selected = selection.get(binding);
			if (!selected) continue;
			roots.set(binding, selected);
			const members: Part[] = [];
			for (const member of selected.closure ?? []) {
				const name = member.identity.name,
					pin = `${member.identity.version}:${member.sha256}:${member.revisionDigest}`;
				if (seen.has(name) && seen.get(name) !== pin)
					fail("workflow dependency", `conflicting loaded package ${name}`);
				seen.set(name, pin);
				const manifest = parseManifest(
					memberBytes(member.files, "package.yaml"),
				);
				const root =
					member.identity.name === selected.output.package.name &&
					member.identity.version === selected.output.package.version;
				if (manifest.behavior.delivery === "native") {
					if (!root)
						fail(
							"workflow dependency",
							`${name}@${member.identity.version}: native prerequisite cannot be injected; invocation unverified`,
						);
					continue;
				}
				const kind = root
					? binding.startsWith("profiles.")
						? "profile"
						: binding.startsWith("roles.")
							? "role"
							: lists.required.some((item) => binding === `skills.${item.id}`)
								? "required-skill"
								: "requested-skill"
					: "dependency";
				const pkg = {
					...selected.output.package,
					...member.identity,
					sha256: member.sha256,
					revisionDigest: member.revisionDigest,
				};
				const task: Part = {
					path: null,
					kind,
					id: root ? binding.split(".")[1] : name,
					binding,
					owner: binding,
					backing: {
						type: "package",
						sha256: member.sha256,
						path: manifest.entrypoint,
					},
					package: pkg,
					revision: member.revision,
					content: new TextDecoder("utf-8", {
						fatal: true,
						ignoreBOM: true,
					}).decode(memberBytes(member.files, manifest.entrypoint)),
				};
				members.push(task);
				const existing = parts.find(
					(part) =>
						part.backing.sha256 === task.backing.sha256 &&
						part.backing.path === task.backing.path &&
						part.package.revisionDigest === member.revisionDigest,
				);
				if (existing && root && existing.kind === "dependency") {
					// Attribute direct use without moving or copying the dependency's physical bytes/original owner.
					Object.assign(existing, { kind, id: task.id, binding, package: pkg });
					const companion = parts.find(
						(part) =>
							part.kind === "workflow" &&
							part.backing.sha256 === member.sha256 &&
							part.package.revisionDigest === member.revisionDigest,
					);
					if (companion)
						Object.assign(companion, { id: task.id, binding, package: pkg });
				}
				if (!existing) {
					parts.push(task);
					const companion = member.revision?.workflow?.file;
					if (companion !== undefined && companion !== null)
						parts.push({
							...task,
							kind: "workflow",
							backing: { ...task.backing, path: companion },
							content: new TextDecoder("utf-8", {
								fatal: true,
								ignoreBOM: true,
							}).decode(memberBytes(member.files, companion)),
						});
				}
			}
			loadedBindings.set(binding, members);
		}
		return { parts, loadedBindings, roots };
	}
	let composed: ActorBody | undefined;
	if (v3 && !metadataOnly) {
		composed = actorParts(selectedPackages, profile, selectedRole, [
			...activated,
		]);
		workflowState = { status: "unverified", runtime: "unverified", peers: [] };
		workflowPeerPackages = [];
		if (checkWorkflow && host !== undefined && canonical !== null) {
			const actors = new Map<string, ActorBody>();
			const actorKey = (actor: Record<string, unknown>) =>
				JSON.stringify([actor.role, actor.model, actor.host]);
			const current = { role: selectedRole, model: canonical, host };
			actors.set(
				actorKey(current),
				skills.length
					? actorParts(selectedPackages, profile, selectedRole)
					: composed,
			);
			function getActor(peer: YamlMap) {
				const actor = Object.fromEntries(peer.get("assignment")),
					key = actorKey(actor);
				if (!actors.has(key)) {
					const peerProfile = models.get(actor.model).get("profile");
					actors.set(
						key,
						actorParts(
							selectPackages({ ...actor, profile: peerProfile }),
							peerProfile,
							actor.role,
						),
					);
				}
				return {
					actor,
					body: actors.get(key) as ActorBody, // set above when missing
					binding: peer.get("binding"),
				};
			}
			const rows: unknown[] = [],
				covered = new Set<string>(),
				pending = new Set<YamlMap>(validated.workflowLinks.values());
			while (pending.size) {
				const link = [...pending].find((item) =>
					[item.get("consumer"), ...item.get("providers")].some((peer) =>
						actors.has(actorKey(Object.fromEntries(peer.get("assignment")))),
					),
				);
				if (!link) break;
				pending.delete(link);
				const consumerSpec = link.get("consumer"),
					providers = link.get("providers");
				const protocol = link.get("protocol"),
					consumer = getActor(consumerSpec);
				const consumerParts = consumer.body.loadedBindings.get(
					consumer.binding,
				);
				if (!consumerParts)
					fail("workflow consumer", "binding is not loaded/required");
				const consumerRoot = consumer.body.roots.get(
					consumer.binding,
				)?.revision;
				if (!consumerRoot || consumerRoot.workflow === null)
					fail("workflow consumer", "unknown root metadata/declaration");
				const requiring = consumerParts.filter((part) =>
					part.revision?.workflow?.requires.some(
						(item) => item.protocol === protocol,
					),
				);
				if (requiring.length !== 1)
					fail(
						"workflow consumer",
						"missing or unknown required protocol declaration",
					);
				// requiring holds exactly the part whose declaration matched above.
				const requirement = requiring[0].revision?.workflow?.requires.find(
					(item) => item.protocol === protocol,
				);
				if (!requirement)
					fail(
						"workflow consumer",
						"missing or unknown required protocol declaration",
					);
				covered.add(
					`${actorKey(consumer.actor)}:${requiring[0].package.revisionDigest}:${protocol}`,
				);
				for (const providerSpec of providers) {
					const provider = getActor(providerSpec),
						bound = provider.body.loadedBindings.get(provider.binding);
					if (!bound)
						fail("workflow provider", "binding is not loaded/required");
					const providerRoot = provider.body.roots.get(
						provider.binding,
					)?.revision;
					if (!providerRoot || providerRoot.workflow === null)
						fail("workflow provider", "unknown root metadata/declaration");
					if (
						bound.some(
							(part) =>
								part.revision === null || part.revision.workflow === null,
						)
					)
						fail("workflow provider", "unknown metadata/declaration");
					const candidates = provider.body.parts.filter(
						(part) =>
							part.kind !== "workflow" &&
							part.revision?.workflow?.provides.some(
								(item) => item.protocol === protocol,
							),
					);
					if (candidates.length > 1)
						fail(
							"workflow provider",
							"conflicting multiple loaded protocol providers",
						);
					if (
						candidates.length !== 1 ||
						!bound.some(
							(part) =>
								part.package.revisionDigest ===
								candidates[0].package.revisionDigest,
						)
					)
						fail(
							"workflow provider",
							"binding does not provide loaded protocol",
						);
					const provided = candidates[0].revision?.workflow?.provides.find(
						(item) => item.protocol === protocol,
					);
					if (!provided)
						fail(
							"workflow provider",
							"binding does not provide loaded protocol",
						);
					if (provided.major !== requirement.major)
						fail("workflow protocol", "incompatible major");
					const consumerDigest = requiring[0].package.revisionDigest,
						providerDigest = candidates[0].package.revisionDigest;
					const row = {
						protocol,
						major: requirement.major,
						consumer: {
							assignment: consumer.actor,
							binding: consumer.binding,
							revisionDigest: consumerDigest,
						},
						provider: {
							assignment: provider.actor,
							binding: provider.binding,
							revisionDigest: providerDigest,
						},
					};
					if (
						rows.some((prior) => JSON.stringify(prior) === JSON.stringify(row))
					)
						fail("workflow link", "duplicate peer relation");
					rows.push(row);
					for (const part of [requiring[0], candidates[0]])
						if (
							!workflowPeerPackages.some(
								(pkg) => pkg.revisionDigest === part.package.revisionDigest,
							)
						)
							workflowPeerPackages.push(part.package);
				}
			}
			for (const [key, body] of [
				...actors,
				[actorKey(current), composed] as [string, ActorBody],
			])
				for (const part of body.parts.filter(
					(part) => part.kind !== "workflow",
				)) {
					for (const required of part.revision?.workflow?.requires ?? []) {
						if (
							!covered.has(
								`${key}:${part.package.revisionDigest}:${required.protocol}`,
							)
						)
							fail("workflow required", "missing explicit workflow link");
					}
				}
			for (const [key, body] of actors) {
				const [role, model, host] = JSON.parse(key);
				captureActors.push({
					assignment: { role, model, host },
					profile: models.get(model).get("profile"),
					bindings: captureBindings(body),
				});
			}
			const known =
				[...composed.roots.values()].every(
					(root) =>
						root.revision?.workflow !== undefined &&
						root.revision.workflow !== null,
				) &&
				composed.parts
					.filter((part) => part.kind !== "workflow")
					.every(
						(part) =>
							part.revision?.workflow !== undefined &&
							part.revision.workflow !== null,
					);
			workflowState = {
				status: known ? "declared-compatible" : "unverified",
				runtime: "unverified",
				peers: rows,
			};
		}
	}
	const loaded = metadataOnly
		? []
		: files.flatMap((entry) => {
				if (v3 && entry.package) return [];
				const file = entry.path;
				try {
					let content: string;
					if (entry.package)
						content = (
							selectedPackages.get(entry.package.binding) as SelectedPackage
						).bytes.toString("utf8");
					else if (
						newRoleFile &&
						file === `.agent-profiles/${newRoleFile.path}`
					)
						content = newRoleFile.content;
					else {
						const resolved = localFile(
							repository,
							file,
							String(file),
							"repository",
							false,
							preview,
						);
						content = (
							preview.get(resolved) ?? readFileSync(resolved)
						).toString("utf8");
					}
					return { ...entry, content, ...measureText(content) };
				} catch (error) {
					return fail(
						String(file),
						`cannot load instructions: ${errorMessage(error)}`,
					);
				}
			});
	if (composed) {
		// Keep local profile/role order; each package owner contributes dependency-first task/companion pairs.
		const ordered = [];
		const owners = [
			`profiles.${profile}`,
			`roles.${selectedRole}`,
			...selectedSkills.map((skill) => `skills.${skill.id}`),
		];
		for (const owner of owners) {
			for (const part of composed.parts.filter((part) => part.owner === owner))
				ordered.push({ ...part, ...measureText(part.content) });
			const localEntry = loaded.find(
				(entry) =>
					`${entry.kind === "profile" ? "profiles" : entry.kind === "role" ? "roles" : "skills"}.${entry.id}` ===
					owner,
			);
			if (localEntry) ordered.push(localEntry);
		}
		loaded.splice(0, loaded.length, ...ordered);
	}
	const measuredSkills = new Map(
		loaded
			.filter((entry) => entry.kind.endsWith("-skill"))
			.map((entry) => [
				entry.id,
				{ bytes: entry.bytes, characters: entry.characters },
			]),
	);
	if (v3)
		for (const skill of selectedSkills) {
			const { package: pkg, backing } = skill;
			if (skill.type !== "instruction" || !pkg) continue;
			const physical = loaded.find(
				(entry) =>
					entry.package?.name === pkg.name &&
					entry.package.version === pkg.version &&
					entry.package.sha256 === pkg.sha256 &&
					entry.package.revisionDigest === pkg.revisionDigest &&
					entry.backing?.path === backing?.path,
			);
			if (physical)
				measuredSkills.set(skill.id, {
					bytes: physical.bytes,
					characters: physical.characters,
				});
		}
	// Legacy `usable` means host compatibility only; the adapter determines actual invocation.
	const usable = (skill: ResolvedSkill) => ({
		bytes: null,
		characters: null,
		usable:
			host === undefined
				? null
				: skill.supportedHosts
					? skill.supportedHosts.includes(host)
					: skill.host === host,
	});
	const unsatisfied =
		host === undefined
			? []
			: required
					.filter((skill) => skill.type === "host" && !usable(skill).usable)
					.map((skill) => ({
						id: skill.id,
						host: skill.host,
						hostId: skill.hostId,
						reason: skill.package
							? `${skill.package.name}@${skill.package.version} does not support ${host}; native invocation is not verified`
							: `${integrations.find((item) => item.id === skill.host)?.name} skill ${skill.hostId} cannot be invoked by ${integrations.find((item) => item.id === host)?.name}`,
					}));
	const measuredAvailable = available.map((skill) => {
		try {
			if (skill.type === "host") return { ...skill, ...usable(skill) };
			if (metadataOnly) return { ...skill, bytes: null, characters: null };
			let measured = measuredSkills.get(skill.id);
			if (!measured && skill.package)
				measured = measureText(
					(
						selectedPackages.get(skill.package.binding) as SelectedPackage
					).bytes.toString("utf8"),
				);
			if (!measured) {
				const file = localFile(
					repository,
					skill.path,
					String(skill.path),
					"repository",
					false,
					preview,
				);
				const previewed = preview.get(file);
				measured = previewed
					? measureText(previewed.toString("utf8"))
					: measureFile(file);
			}
			return { ...skill, ...measured };
		} catch (error) {
			return fail(
				String(skill.path),
				`cannot measure available instructions: ${errorMessage(error)}`,
			);
		}
	});

	const requiredOut = required.map((skill) => ({
		...skill,
		...(skill.type === "host" ? usable(skill) : measuredSkills.get(skill.id)),
	}));
	// Selected instruction aliases share physical bodies; native invocation entries remain in the inventory.
	const diagnosticAvailable =
		v3 && !metadataOnly
			? measuredAvailable.filter(
					(skill) =>
						skill.type === "host" ||
						!selectedSkills.some(
							(selected) =>
								selected.id === skill.id &&
								selected.type === "instruction" &&
								measuredSkills.has(selected.id),
						),
				)
			: measuredAvailable;
	const resolution = {
		host: host ?? null,
		model: model ?? null,
		family: resolvedFamily,
		familySource,
		matchedBy,
		identity: {
			raw: model ?? null,
			canonical,
			source: model === undefined ? null : (identitySource ?? null),
			matchedBy,
		},
		profile,
		role: selectedRole,
		roleSource: role === undefined ? "default" : "assigned",
		repository: {
			path: "AGENTS.md",
			suppliedBy: "host",
			exists: existsSync(path.join(repository, "AGENTS.md")),
		},
		loaded,
		...(v3
			? {
					workflow: workflowState ?? {
						status: "unverified",
						runtime: "unverified",
						peers: [],
					},
					workflowPeerPackages: workflowPeerPackages ?? [],
					requestedSkills: [...activated],
				}
			: {}),
		...(skillLinks.length
			? { skillLinks, activationRoots: [...new Set(skills)] }
			: {}),
		required: requiredOut,
		available: measuredAvailable,
		unsatisfied,
		lockMode,
		lockState: lock.state,
		installRequired: !["valid", "not-required"].includes(lock.state),
		// #85: present only when an adapter composes; committed-only output is unchanged.
		...(validated.adapter
			? {
					adapter: {
						reference: validated.adapter.reference,
						root: validated.adapter.root,
						entries: Object.keys(validated.adapterSources).sort(),
					},
				}
			: {}),
		diagnostics: contextDiagnostics(
			loaded,
			diagnosticAvailable,
			requiredOut,
			host,
			metadataOnly || host === undefined
				? null
				: managedSurface(repository, host),
		),
	};
	return {
		resolution,
		evidence: {
			primary: composed ? captureBindings(composed) : [],
			actors: captureActors,
		},
	};
}

function checkedSelection(input: ResolveOptions = {}) {
	return checkResolved(input, resolveCore(input).resolution);
}
function checkResolved(
	input: ResolveOptions,
	resolved: ReturnType<typeof resolveCore>["resolution"],
) {
	const root = realpathSync(input.root ?? process.cwd());
	const trust = loadTrustPolicy({ root });
	const result = withholdUntrusted(resolved, input, root, trust);
	if (result.skillLinks) {
		const allowed = new Set(result.available.map((item) => item.id));
		for (const {
			owner,
			dependency,
			route,
			policy,
			capability,
		} of result.skillLinks) {
			const key = `skills.${owner}.requires`;
			if (
				route !== "match" &&
				(trust?.problems.length ||
					trust?.allowedFallbacks.some((list) => !list.includes(policy)))
			)
				fail(key, `trust policy forbids ${policy} fallback for ${dependency}`);
			if (route === "native") {
				if (
					!result.host ||
					result.host.includes("/") ||
					!result.model ||
					!capability ||
					!trust?.nativeDependencies.includes(capability)
				)
					fail(
						key,
						`native capability unavailable or not permitted for ${dependency}. Check the machine capability declaration.`,
					);
				if (
					result.loaded.some(
						(entry) => entry.kind.endsWith("-skill") && entry.id === dependency,
					)
				)
					fail(key, `conflicting native and packaged routes for ${dependency}`);
			}
			if (!allowed.has(owner) || !allowed.has(dependency))
				fail(
					`skills.${owner}.requires`,
					`trust policy blocked activation with ${dependency}`,
				);
		}
	}
	return result;
}

/**
 * #71: under a trust policy, packaged skills the policy blocks are left out of the
 * resolution and listed under `withheld`: versions without a valid signed approval
 * when `require_approval` is on, and versions whose namespace or effects the policy
 * doesn't allow. The profile and role still resolve, so sessions keep working.
 * Without a policy the resolution is unchanged and has no `withheld` field.
 */
function withholdUntrusted<
	R extends {
		required: { id: string; package?: { name: string; version: string } }[];
		available: { id: string; package?: { name: string; version: string } }[];
		loaded: { id: string; package?: { name: string; version: string } }[];
	},
>(
	resolution: R,
	input: ResolveOptions,
	root: string,
	policy: ReturnType<typeof loadTrustPolicy>,
) {
	if (input.requireSignedSkills && !policy?.requireApproval)
		throw new Error("Signed skill approvals required");
	if (!policy) return resolution;
	const verdicts = new Map<string, string | null>();
	const blocked = (pkg: { name: string; version: string } | undefined) => {
		if (!pkg) return null;
		const key = `${pkg.name}@${pkg.version}`;
		if (!verdicts.has(key)) {
			const status = approvalStatus({
				root,
				storeRoot: input.storeRoot,
				name: pkg.name,
				version: pkg.version,
				policy,
			});
			const reasons = [
				...(status?.policy ?? []),
				...(policy.requireApproval && status?.status !== "approved"
					? ["not approved (require_approval is on)"]
					: []),
			];
			verdicts.set(key, reasons.length ? reasons.join("; ") : null);
		}
		return verdicts.get(key) ?? null;
	};
	const withheld = new Map<
		string,
		{ id: string; package: { name: string; version: string }; reason: string }
	>();
	const keep = <
		T extends { id: string; package?: { name: string; version: string } },
	>(
		entries: T[],
	) =>
		entries.filter((entry) => {
			const reason = blocked(entry.package);
			if (reason === null || !entry.package) return true;
			withheld.set(entry.id, {
				id: entry.id,
				package: { name: entry.package.name, version: entry.package.version },
				reason,
			});
			return false;
		});
	return {
		...resolution,
		required: keep(resolution.required),
		available: keep(resolution.available),
		loaded: keep(resolution.loaded),
		withheld: [...withheld.values()],
	};
}

// Internal capture uses the same selected roots and required-only actors as normal resolution.
function resolveCaptureOperation(input: ResolveOptions = {}) {
	return resolveCore(input);
}

// Internal sharing inventory retains validated selection and composition without claiming workflow readiness.
function resolveSharingSelectionOperation(input: ResolveOptions = {}) {
	const { resolution, evidence } = resolveCore(input, null, false);
	return {
		resolution: {
			loaded: resolution.loaded,
			required: resolution.required,
			available: resolution.available,
		},
		evidence: { primary: evidence.primary },
	};
}

// Internal candidate capture validates normal selection first; no public option bypasses the lock.
function resolveCandidateCaptureOperation(
	input: ResolveOptions,
	recordDigest: string,
) {
	const normal = resolveCore(input).resolution,
		record = readRevisionRecord({ storeRoot: input.storeRoot, recordDigest });
	if (record.kind !== "candidate")
		fail("candidate", "expected retained unpublished candidate");
	// Canonical store root, like every other store reader (default store, no links).
	const files = verifyObject(
			resolveStoreRoot(input.storeRoot),
			record.content.sha256,
			record.content.identity,
		),
		members = new Map();
	for (const dependency of record.dependencies)
		for (const member of revisionClosure({
			storeRoot: input.storeRoot,
			name: dependency.name,
			version: dependency.version,
			revisionDigest: dependency.revisionDigest,
		})) {
			const prior = members.get(member.identity.name);
			if (
				prior &&
				(prior.sha256 !== member.sha256 ||
					prior.revisionDigest !== member.revisionDigest)
			)
				fail("candidate dependency", "conflicting closure");
			members.set(member.identity.name, member);
		}
	const candidate = {
		digest: recordDigest,
		record,
		files,
		assignment: {
			role: normal.role,
			model: normal.identity.canonical,
			host: normal.host,
		},
		closure: [
			...members.values(),
			{
				identity: record.identity,
				sha256: record.content.sha256,
				files,
				revisionDigest: recordDigest,
				revision: record,
			},
		],
	};
	return resolveCore(input, candidate);
}

const checkSelection = inStoreSession(checkedSelection);
type Selection = ReturnType<typeof checkSelection>;
function pendingFallbacks(result: Selection) {
	return result.skillLinks?.filter((link) => link.route === "confirm") ?? [];
}

export function resolveInstructions(input: ResolveOptions = {}) {
	const result = checkSelection(input);
	const pending = pendingFallbacks(result)[0];
	if (pending)
		throw new Error(
			`User confirmation required for ${pending.owner} → ${pending.dependency}@${pending.version}. Use interactive resolve or an MCP client supporting elicitation.`,
		);
	return result;
}

// Never expose a pending body to the caller or reuse consent across selections.
export async function resolveInteractive(
	input: ResolveOptions,
	ask: (message: string, selection: string) => Promise<boolean>,
) {
	const result = checkSelection(input);
	const pending = pendingFallbacks(result);
	if (!pending.length) return result;
	const choices = pending
		.map(
			(link) =>
				`${link.owner} → ${link.dependency}@${link.version} (${link.selectedBy})`,
		)
		.join(", ");
	const message = `No host/model match. Use these fallback packages once for ${result.host}/${result.model}, role ${result.role}? ${choices}`;
	if (
		!(await ask(
			message.replace(/[\x00-\x1f\x7f]/g, " "),
			createHash("sha256").update(JSON.stringify(result)).digest("hex"),
		))
	)
		throw new Error("Dependency fallback not confirmed. Delivery stopped.");
	const fresh = checkSelection(input);
	if (JSON.stringify(result) !== JSON.stringify(fresh))
		throw new Error("Selection changed during confirmation. Resolve again.");
	return fresh;
}

// Only metadata escapes the hypothetical selection. Normal delivery has no override.
export const previewSkillPin = inStoreSession(
	(input: ResolveOptions, id: string, original: boolean) => {
		const options = { ...input, skills: [id], requireSignedSkills: true };
		const selected = resolveCore(
			options,
			null,
			true,
			original ? `skills.${id}` : undefined,
		).resolution;
		const pin = selected.loaded.find(
			(entry) => entry.package?.binding === `skills.${id}`,
		)?.package;
		if (!pin || selected.workflow || selected.installRequired)
			throw new Error("Expected a locked, role-accessible skill package");
		let blocked: string | null = null;
		try {
			const checked = checkResolved(options, selected);
			invocationBodies(checked, id);
		} catch (error) {
			blocked = errorMessage(error);
		}
		return {
			pin,
			role: selected.role,
			routes: selected.skillLinks ?? [],
			blocked,
		};
	},
);

export function previewInvocation(input: ResolveOptions, id: string) {
	const result = checkSelection({
		...input,
		skills: [id],
		requireSignedSkills: true,
	});
	if (!input.model?.trim() || result.installRequired || result.workflow)
		throw new Error("Expected model and locked skill packages");
	return {
		packages: invocationBodies(result, id).map(({ id, name, version }) => ({
			id,
			name,
			version,
		})),
		routes: result.skillLinks ?? [],
	};
}
/**
 * The configured selection, before the trust policy withholds anything (#71):
 * for library pins, outdated and update, which reason about configuration rather
 * than what an agent receives.
 */
export const resolveConfigured = inStoreSession(
	(input: ResolveOptions = {}) => resolveCore(input).resolution,
);
export const resolveCapture = inStoreSession(resolveCaptureOperation);
export const resolveSharingSelection = inStoreSession(
	resolveSharingSelectionOperation,
);
export const resolveCandidateCapture = inStoreSession(
	resolveCandidateCaptureOperation,
);
