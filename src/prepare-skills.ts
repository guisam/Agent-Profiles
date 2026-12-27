import { realpathSync } from "node:fs";
import path from "node:path";
import { parseDocument, stringify } from "yaml";
import { refuseWithAdapter } from "./adapter.ts";
import { applyChanges, readLocal } from "./files.ts";
import { githubIdentity } from "./github-skills.ts";
import { starterConfiguration } from "./install.ts";
import { formatLint, lintPackage } from "./lint.ts";
import { lookupPackage, storeRoot } from "./package-store.ts";
import {
	hashRecord,
	hashTree,
	readSkillTree,
	validatePackageFiles,
} from "./packages.ts";
import { previewSkills, safe } from "./skill-preview.ts";
import { importCandidate } from "./upstream-import.ts";

type Options = {
	starter?: string;
	directory: string;
	id: string;
	source: string;
	storeRoot?: string;
	apply?: boolean;
	expect?: string;
	confirm: () => Promise<void>;
};

function inside(root: string, target: string) {
	const rel = path.relative(root, target);
	return (
		!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`)
	);
}

// The location is a user-supplied provenance claim, never a network request.
function origin(source: string) {
	const match =
		/^https:\/\/github\.com\/([^/]+\/[^/]+)\/tree\/([a-f0-9]{40})(?:\/([\w./-]+))?$/.exec(
			source,
		);
	if (!match || match[3]?.split("/").some((x) => !x || x === "." || x === ".."))
		throw new Error("Use a GitHub tree URL pinned to a full lowercase commit");
	const { repository, host } = githubIdentity(match[1]);
	if (host || repository !== match[1])
		throw new Error("Expected a GitHub repository");
	return repository.split("/")[0].toLowerCase();
}

function starterChange(directory: string, skills: Record<string, unknown>) {
	const root = realpathSync(directory);
	refuseWithAdapter(root, "library prepare --starter");
	const file = ".agent-profiles/agents.yaml";
	const before = readLocal(root, file);
	const template = starterConfiguration();
	if (
		!before ||
		before.toString().replaceAll("\r\n", "\n") !==
			template.replaceAll("\r\n", "\n") ||
		readLocal(root, ".agent-profiles/agent-profiles.lock")
	)
		throw new Error(
			"--starter requires an unmodified init configuration without a lock. Omit --starter to preview bindings for manual merge.",
		);
	const doc = parseDocument(template);
	const role = String(doc.get("default_role"));
	const list = ["roles", role, "skills", "available"];
	for (const id of Object.keys(skills)) {
		if (
			["testing", "code-review", "ap-status"].includes(id) ||
			readLocal(root, `.agent-profiles/skills/${id}/SKILL.md`)
		)
			throw new Error(`Existing skill conflicts with ${id}`);
		doc.addIn(list, id);
	}
	doc.set("version", 2);
	doc.set("skills", skills);
	return { root, file, before, after: Buffer.from(String(doc)), role };
}
export async function prepareSkills(opts: Options) {
	const { id, source, directory, apply, expect } = opts;
	if (apply ? !expect || !/^[a-f0-9]{64}$/.test(expect) : expect !== undefined)
		throw new Error(
			"Preview first, then use --apply --expect <digest> together",
		);
	if (opts.starter !== undefined && !opts.starter.trim())
		throw new Error("Expected starter directory");
	const owner = origin(source);
	const preview = previewSkills(directory, id, undefined, true);
	if (preview.matched !== 1)
		throw new Error("Expected exactly one skill with that name");
	const root = realpathSync(preview.root),
		store = storeRoot(opts.storeRoot);
	if (inside(root, store) || inside(store, root))
		throw new Error("Source and store must be separate");
	const ordered: typeof preview.skills = [];
	const visiting = new Set<string>();
	function visit(skill: (typeof preview.skills)[number]) {
		if (ordered.includes(skill)) return;
		if (visiting.has(skill.name)) throw new Error("Cyclic skill reference");
		visiting.add(skill.name);
		for (const dep of skill.dependencies) {
			const peer = preview.skills.find((other) => other.name === dep.name);
			if (!peer || dep.locations.length !== 1)
				throw new Error(
					`Missing or ambiguous skill reference: ${safe(dep.name)}`,
				);
			visit(peer);
		}
		ordered.push(skill);
	}
	visit(preview.skills[0]);
	const candidates = ordered.map((skill) => {
		const { name, directory: dir } = skill;
		if (
			!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
			name.length > 64 ||
			!/^[\w./-]+$/.test(dir)
		)
			throw new Error("Expected portable skill names and source paths");
		const files = readSkillTree({
			root: path.join(root, dir),
			approvedRoot: root,
		});
		if (hashTree(files) !== skill.sha256)
			throw new Error("Source changed during review");
		if (
			files.some((f) => !["SKILL.md", "agents/openai.yaml"].includes(f.path)) ||
			skill.requirements.some(
				(item) => item !== "Skill tool" && item !== "subagents",
			)
		)
			throw new Error(
				"Only plain skills with SKILL.md and optional agents/openai.yaml are supported. Review additional files or native features and package manually.",
			);
		const url = dir === "." ? source : `${source}/${dir}`;
		const pkg = `@local-${owner}/${name}`;
		const manifest = {
			schema_version: 1,
			package: { name: pkg, version: "0.0.1", type: "skill" },
			entrypoint: "SKILL.md",
			behavior: {
				delivery: "instruction",
				hosts: [],
				effects: ["external-references"],
			},
		};
		const candidate = validatePackageFiles([
			...files,
			{ path: "package.yaml", bytes: Buffer.from(stringify(manifest)) },
			{ path: "PROVENANCE.md", bytes: Buffer.from(`Source: ${url}\n`) },
		]);
		const existing = lookupPackage({
			storeRoot: store,
			name: pkg,
			version: manifest.package.version,
		});
		if (existing && existing.sha256 !== candidate.sha256)
			throw new Error(
				`${pkg}@0.0.1 already exists with different content. Review the existing package before updating.`,
			);
		const requires = skill.dependencies.map((d) => d.name);
		const binding = {
			package: pkg,
			version: manifest.package.version,
			...(requires.length ? { requires } : {}),
		};
		return {
			candidate,
			review: {
				id: name,
				source: url,
				manifest,
				sha256: candidate.sha256,
				binding,
				requirements: skill.requirements,
				explicitOnly: skill.explicitOnly,
				findings: skill.findings,
				lint: lintPackage(candidate.files, manifest.behavior.effects),
			},
		};
	});
	const packages = candidates.map((c) => c.review);
	const skills = Object.fromEntries(packages.map((p) => [p.id, p.binding]));
	const change =
		opts.starter !== undefined
			? starterChange(opts.starter, skills)
			: undefined;
	const starter = change
		? {
				root: change.root,
				file: change.file,
				role: change.role,
				yaml: change.after.toString(),
			}
		: null;
	const previewDigest = hashRecord("agent-profiles/prepare-skills/v1", {
		store,
		starter,
		id,
		packages: packages.map((p) => p.sha256),
	});
	const report = {
		starter,
		store,
		packages,
		previewDigest,
		skills,
		available: Object.keys(skills),
	};
	if (!apply) return { ...report, status: "preview" };
	if (expect !== previewDigest)
		throw new Error("Preparation changed. Preview again before applying.");
	await opts.confirm();
	// Immutable imports are independently retryable. Never roll back a shared library.
	for (const { candidate } of candidates) importCandidate(candidate, store);
	if (change) applyChanges(change.root, [change]);
	return { ...report, status: "imported" };
}

export function formatPreparation(
	r: Awaited<ReturnType<typeof prepareSkills>>,
) {
	const lines = [
		r.status === "preview"
			? "Preview only. Review every source file and dependency before importing."
			: "Local packages ready.",
		`Store: ${r.store}`,
		"Source locations are unverified. Instruction delivery with external-references. No approvals or activation.",
	];
	for (const p of r.packages) {
		lines.push(
			p.source,
			`${p.id} sha256 ${p.sha256}`,
			...p.requirements.map((x) => `Check support for ${x}`),
			...p.explicitOnly.map((x) => `Explicit invocation requested by ${x}`),
			...p.findings.flatMap((f) => f.signals.map((s) => `${f.path}: ${s}`)),
			...formatLint(p.lint),
		);
	}
	if (r.starter)
		lines.push(
			`Starter configuration: ${r.starter.root}/${r.starter.file}`,
			r.starter.yaml,
		);
	else
		lines.push(
			"Suggested v2 bindings (merge into top-level skills):",
			stringify({ skills: r.skills }).trimEnd(),
			`Make available to your role: ${r.available.join(", ")}`,
		);
	if (r.status === "preview")
		lines.push(
			`To apply the changes above repeat with --apply --expect ${r.previewDigest}`,
		);
	else
		lines.push(
			"Next: review approvals and role bindings, then run install --offline.",
		);
	return lines.map((x) => x.split("\n").map(safe).join("\n")).join("\n");
}
