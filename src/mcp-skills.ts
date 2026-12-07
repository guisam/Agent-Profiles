// #127: prototype of the MCP Skills extension (SEP-2640, io.modelcontextprotocol/skills),
// off unless `agent-profiles mcp --skills-extension` turns it on. Read-only, like every tool.
//
// The catalog is the bound session's resolution: only the selected role's required and
// available skills, and only packaged ones. Every call resolves again, so `skills/get`
// and `resources/read` enforce the same selection and trust policy (#71) as
// `skills/list`; filtering the list is not the access control. File bytes come only
// from `readLibraryVersion`, which verifies the package object first (#67); manifest
// digests and sizes are computed from those same bytes.
//
// Project-local skills (files under the repository, no package) are not served: they
// have no verified digest, and the host can already read them from the checkout.
import {
	SKILL_LIMITS,
	type Skill,
	type SkillReadResult,
	type SkillSource,
	SkillsExtension,
	type SkillWarning,
	skillEntry,
} from "@modelcontextprotocol/server/ext/skills";
import { errorMessage } from "./files.ts";
import { readLibraryVersion } from "./library.ts";
import { type ResolveOptions, resolveInstructions } from "./resolve.ts";

export const SKILLS_BASE_URI = "skill://";

type PackageRef = { name: string; version: string; sha256?: string };
type ResolvedEntry = { id: string; name?: string; package?: PackageRef };

/** One served skill: its manifest entry and the verified bytes behind it. */
type Served = { skill: Skill; files: Map<string, Buffer> };

/** `@scope/name` + version + skill name → `skill://scope/name/version/skill/`. */
export function skillDirectory(pkg: PackageRef, skillName: string): string {
	return `${pkg.name.replace(/^@/, "")}/${pkg.version}/${skillName}`;
}

/**
 * Build the served entries for one resolution. Skills that cannot be served (no
 * package, an entrypoint other than SKILL.md, a pin that no longer matches the
 * library, SKILL.md frontmatter that the extension rejects, over the limits) are
 * left out and reported through `warn`.
 */
async function servedSkills(
	select: () => ResolveOptions & { root: string },
	storeRoot: string | undefined,
	warn: (warning: SkillWarning) => void,
): Promise<Served[]> {
	const resolution = resolveInstructions(select()) as unknown as {
		required: ResolvedEntry[];
		available: ResolvedEntry[];
	};
	const served: Served[] = [];
	const seen = new Set<string>();
	for (const entry of [...resolution.required, ...resolution.available]) {
		const pkg = entry.package;
		if (!pkg) continue; // project-local: not served (see the header comment)
		const key = `${pkg.name}@${pkg.version}`;
		if (seen.has(key)) continue;
		seen.add(key);
		try {
			const found = readLibraryVersion({
				storeRoot,
				name: pkg.name,
				version: pkg.version,
			});
			if (pkg.sha256 !== undefined && found.sha256 !== pkg.sha256)
				throw new Error(
					`the library's ${key} (sha256 ${found.sha256}) is not the pinned object (sha256 ${pkg.sha256})`,
				);
			if (found.type !== "skill") throw new Error(`${key} is not a skill`);
			if (found.entrypoint !== "SKILL.md")
				throw new Error(
					`${key} has entrypoint ${found.entrypoint}; the extension needs SKILL.md`,
				);
			// package.yaml is Agent Profiles metadata, not part of the skill.
			const files = new Map(
				found.files
					.filter((file) => file.path !== "package.yaml")
					.map((file) => [file.path, file.bytes]),
			);
			const bytes = [...files.values()].reduce((sum, b) => sum + b.length, 0);
			if (files.size > SKILL_LIMITS.files || bytes > SKILL_LIMITS.bytes)
				throw new Error(
					`${key} has ${files.size} files and ${bytes} bytes; the limit is ${SKILL_LIMITS.files} files and ${SKILL_LIMITS.bytes} bytes`,
				);
			const skill = await skillEntry(
				skillDirectory(pkg, entry.name ?? entry.id),
				Object.fromEntries(
					[...files].map(([file, content]) => [file, new Uint8Array(content)]),
				),
				{ baseUri: SKILLS_BASE_URI },
			);
			served.push({ skill, files });
		} catch (error) {
			warn({
				path: key,
				message: `not served over the skills extension: ${errorMessage(error)}`,
			});
		}
	}
	return served;
}

/** The served skill whose directory holds `uri`, with the file's path in it. */
function locate(
	served: Served[],
	uri: string,
): { entry: Served; file: string } | undefined {
	for (const entry of served) {
		const directory = entry.skill.uri.slice(0, -"SKILL.md".length);
		if (!uri.startsWith(directory)) continue;
		const file = uri.slice(directory.length);
		const listed =
			Array.isArray(entry.skill.resources) &&
			entry.skill.resources.some((resource) => resource.uri === uri);
		if (listed && entry.files.has(file)) return { entry, file };
	}
	return undefined;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A SkillSource over the bound session's resolution. */
export function resolutionSkillSource(
	select: () => ResolveOptions & { root: string },
	storeRoot: string | undefined,
	warn: (warning: SkillWarning) => void,
): SkillSource {
	const current = () => servedSkills(select, storeRoot, warn);
	return {
		async list() {
			return { skills: (await current()).map((entry) => entry.skill) };
		},
		async get(uri) {
			return (await current()).find((entry) => entry.skill.uri === uri)?.skill;
		},
		async read(uri): Promise<SkillReadResult | undefined> {
			const found = locate(await current(), uri);
			if (!found) return undefined;
			const bytes = found.entry.files.get(found.file) as Buffer;
			// Text only when it round-trips to the same bytes, so the digest still matches.
			if (!bytes.includes(0))
				try {
					return { text: utf8.decode(bytes) };
				} catch {
					// Not UTF-8: bytes below.
				}
			return { bytes: new Uint8Array(bytes) };
		},
	};
}

/** The extension for one server; per-session resolution, never cached by hosts. */
export function skillsExtension(
	select: () => ResolveOptions & { root: string },
	storeRoot: string | undefined,
	warn: (warning: SkillWarning) => void = (warning) =>
		process.stderr.write(
			`Agent Profiles MCP skills: ${warning.path}: ${warning.message}\n`,
		),
): SkillsExtension {
	return new SkillsExtension({
		source: resolutionSkillSource(select, storeRoot, warn),
		baseUri: SKILLS_BASE_URI,
		cacheHint: { ttlMs: 0, cacheScope: "private" },
		strict: true,
		onWarning: warn,
	});
}
