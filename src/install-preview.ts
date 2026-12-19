import { type Dirent, lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { errorCode, safePath } from "./files.ts";
import { hashTree, readSkillTree } from "./packages.ts";
import { skillMetadata } from "./resolve.ts";
import { type previewSkills, safe } from "./skill-preview.ts";

const roots = [".claude/skills", ".agents/skills", ".gemini/skills"];
type Report = ReturnType<typeof previewSkills>;
type Found = {
	directory: string;
	folder: string;
	name?: string;
	digest?: string;
	issue?: string;
};

function inventory(root: string, names: Set<string>) {
	if (!root.trim()) throw new Error("Provide an explicit project directory");
	const base = path.resolve(root);
	if (!lstatSync(base).isDirectory())
		throw new Error("Expected a project directory without links");
	const found: Found[] = [];
	const budget = { members: 4096, bytes: 16 * 1024 * 1024 };
	for (const folder of roots) {
		const target = safePath(base, folder);
		let entries: Dirent[];
		try {
			entries = readdirSync(target, { withFileTypes: true });
		} catch (error) {
			if (errorCode(error) === "ENOENT") continue;
			throw error;
		}
		if (entries.length > 512)
			throw new Error("Too many project skill entries to check");
		for (const e of entries) {
			const directory = `${folder}/${e.name}`;
			const row: Found = { directory, folder: e.name };
			const matches = names.has(e.name.toLowerCase());
			if (e.isSymbolicLink()) {
				row.issue = "linked entry, not inspected";
				found.push(row);
				continue;
			}
			if (!e.isDirectory()) {
				if (matches) found.push({ ...row, issue: "target occupied" });
				continue;
			}
			try {
				const entry = safePath(base, `${directory}/SKILL.md`);
				const stat = lstatSync(entry);
				if (!stat.isFile()) throw new Error();
				row.name = skillMetadata(entry, "project skill").name;
				if (!matches && !names.has(row.name.toLowerCase())) continue;
				const files = readSkillTree({
					root: path.join(base, directory),
					approvedRoot: base,
					budget,
				});
				row.digest = hashTree(files);
			} catch (error) {
				if (budget.members < 0 || budget.bytes < 0)
					throw new Error("Project skill inspection limit exceeded");
				if (!matches && errorCode(error) === "ENOENT") continue;
				row.issue = "unreadable or invalid skill, ownership unknown";
			}
			found.push(row);
		}
	}
	return found;
}

type Alternate = {
	alias: string;
	repo: string;
	revision: string;
	name: string;
	directory: string;
};
export function installPreview(
	report: Report,
	project?: string,
	alternates: Alternate[] = [],
) {
	const names = new Set(
		report.skills
			.flatMap((s) => [s.name, ...s.dependencies.map((d) => d.name)])
			.map((name) => name.toLowerCase()),
	);
	const existing = project === undefined ? [] : inventory(project, names);
	const local = (name: string) =>
		existing.filter((e) =>
			[e.folder, e.name].some((n) => n?.toLowerCase() === name.toLowerCase()),
		);
	const skills = report.skills.map((s) => {
		const conflicts = local(s.name).map((e) => ({
			directory: e.directory,
			status:
				e.issue ??
				(e.digest === s.sha256
					? "identical content, ownership unknown"
					: "different content"),
			sha256: e.digest ?? null,
		}));
		const dependencies = s.dependencies.map((d) => ({
			name: d.name,
			otherSources: alternates.filter((a) => a.name === d.name),
			localNames: local(d.name).map((e) => e.directory),
			status:
				d.locations.length === 0
					? "missing"
					: d.locations.length > 1
						? "ambiguous"
						: "same source",
			candidates: d.locations.map((directory) => ({
				directory,
				sha256:
					report.skills.find((peer) => peer.directory === directory)?.sha256 ??
					null,
			})),
		}));
		const warnings: string[] = [];
		if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(s.name))
			warnings.push("Review native name before choosing a destination");
		if (
			report.skills.some(
				(peer) =>
					peer !== s && peer.name.toLowerCase() === s.name.toLowerCase(),
			)
		)
			warnings.push("Multiple incoming skills use this name");
		if (
			conflicts.some(
				(c) =>
					c.directory.startsWith(".agents/skills/") ||
					c.directory.startsWith(".gemini/skills/"),
			)
		)
			warnings.push(
				"Gemini may select the shared .agents copy over its own variant",
			);
		return {
			name: s.name,
			directory: s.directory,
			sha256: s.sha256,
			dependencies,
			conflicts,
			warnings,
		};
	});
	return {
		repo: report.root,
		revision: report.reportedRevision,
		scope:
			project === undefined
				? "Project conflicts unchecked. Supply --root <project> to inspect project skill folders."
				: "Direct project skill folders only. Personal, nested, ancestor and plugin skills unchecked. Codex and Gemini share .agents/skills.",
		roots: project === undefined ? [] : roots,
		unresolved: existing.filter((e) => e.issue).map((e) => e.directory),
		skills,
	};
}

export function formatInstall(result: ReturnType<typeof installPreview>) {
	const lines = [
		"Installation preview · no files changed",
		result.scope,
		`Dependency candidates are limited to ${result.repo}@${result.revision}. Review provenance before use.`,
	];
	for (const s of result.skills) {
		for (const d of s.dependencies) {
			lines.push(`${safe(s.directory)} → ${safe(d.name)} (${d.status})`);
			for (const a of d.otherSources)
				lines.push(
					`  Excluded cached namesake: ${a.alias} · ${a.repo}@${a.revision} · ${safe(a.directory)}`,
				);
			for (const dir of d.localNames)
				lines.push(`  Local namesake, origin unverified: ${safe(dir)}`);
			for (const candidate of d.candidates)
				lines.push(`  ${safe(candidate.directory)} · ${candidate.sha256}`);
		}
		for (const c of s.conflicts)
			lines.push(
				`Conflict: ${safe(s.name)} · ${safe(c.directory)} · ${c.status}`,
			);
		for (const w of s.warnings) lines.push(`${safe(s.name)} · ${w}`);
	}
	for (const dir of result.unresolved)
		lines.push(`Unresolved project entry: ${safe(dir)}`);
	if (
		result.roots.length &&
		!result.unresolved.length &&
		!result.skills.some(
			(s) =>
				s.conflicts.length || s.dependencies.some((d) => d.localNames.length),
		)
	)
		lines.push("No matching names in the inspected project folders.");
	return lines.join("\n");
}
