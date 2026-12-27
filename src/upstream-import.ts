import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseDocument } from "yaml";
import { packageDiff } from "./content-diff.ts";
import { GithubBatch, githubRequest, githubTree } from "./github-skills.ts";
import { libraryInfo, readLibraryVersion } from "./library.ts";
import { formatLint, lintPackage, newFindings } from "./lint.ts";
import { compareVersions } from "./outdated.ts";
import {
	importPackage,
	isExactVersion,
	PACKAGE_NAME,
} from "./package-store.ts";
import { hashRecord, validatePackageFiles } from "./packages.ts";
import { inspectSkillFiles, safe } from "./skill-preview.ts";
import { discoverUpstream } from "./upstream.ts";

type Options = {
	spec: string;
	version: string;
	storeRoot?: string;
	apply?: boolean;
	expect?: string;
	confirm: () => Promise<void>;
};

export async function importUpstream(
	{ spec, version, storeRoot, apply, expect, confirm }: Options,
	request = githubRequest,
) {
	const at = spec.lastIndexOf("@");
	const name = spec.slice(0, at),
		installed = spec.slice(at + 1);
	if (
		at <= 0 ||
		!PACKAGE_NAME.test(name) ||
		!isExactVersion(installed) ||
		!isExactVersion(version) ||
		compareVersions(version, installed) <= 0
	)
		throw new Error(
			"Use library import @namespace/name@installed-version newer-version",
		);
	if (apply ? !expect || !/^[a-f0-9]{64}$/.test(expect) : expect !== undefined)
		throw new Error(
			"Preview first, then use --apply --expect <previewDigest> together",
		);
	const batch = new GithubBatch();
	const [row] = await discoverUpstream(
		[{ binding: "skills.import", package: name, version: installed }],
		storeRoot,
		request,
		batch,
	);
	if (row.status !== "changed")
		throw new Error(
			row.status === "unknown"
				? row.reason
				: `No importable upstream changes: ${row.status}`,
		);
	const current = readLibraryVersion({ name, version: installed, storeRoot });
	if (
		current.type !== "skill" ||
		current.entrypoint !== "SKILL.md" ||
		current.sha256 !== row.localDigest
	)
		throw new Error("Expected the same verified SKILL.md package as discovery");
	const tree = await githubTree(
		`${row.repo}@${row.latest}`,
		request,
		batch,
		AbortSignal.timeout(60000),
	);
	const files = new Map(current.files.map((f) => [f.path, f.bytes]));
	const prefix = `${row.path}/`;
	const provenance = [
		`Source: https://github.com/${row.repo}/tree/${row.latest}/${row.path}`,
		`Imported from ${spec} sha256 ${current.sha256}`,
	];
	for (const { file, kind } of row.changes) {
		if (["package.yaml", "PROVENANCE.md"].includes(file))
			throw new Error("Reserved upstream metadata requires manual import");
		if (kind === "added" && files.has(file))
			throw new Error(`Upstream collides with local file: ${safe(file)}`);
		if (kind === "removed") files.delete(file);
	}
	for (const item of tree.files.values()) {
		if (!item.path.startsWith(prefix) || item.type === "tree") continue;
		const file = item.path.slice(prefix.length);
		if (
			["package.yaml", "PROVENANCE.md"].includes(file) ||
			item.mode !== "100644"
		)
			throw new Error(
				`Manual review required for reserved or executable file: ${safe(file)}`,
			);
		provenance.push(`${file} Git blob: ${item.sha}`);
		if (row.changes.some((c) => c.file === file))
			files.set(file, await tree.blob(item));
	}
	const original = validatePackageFiles(current.files).manifest;
	const notes = files
		.get("PROVENANCE.md")
		?.toString("utf8")
		.split(/\r?\n/)
		.filter(
			(line) =>
				!line.startsWith("Source:") &&
				!line.startsWith("Imported from ") &&
				!line.includes(" Git blob: ") &&
				line.trim() &&
				line !== "Historical packaging notes (verify before reuse):",
		);
	if (notes?.length)
		provenance.push(
			"",
			"Historical packaging notes (verify before reuse):",
			...notes,
		);
	const doc = parseDocument(files.get("package.yaml")?.toString("utf8") ?? "");
	doc.setIn(["package", "version"], version);
	const description = original.package.description;
	const label = `Local import of ${row.repo} at ${row.installed.slice(0, 7)}.`;
	if (description?.startsWith(label))
		doc.setIn(
			["package", "description"],
			description.replace(
				label,
				`Local import of ${row.repo} at ${row.latest.slice(0, 7)}.`,
			),
		);
	files.set("package.yaml", Buffer.from(doc.toString()));
	files.set("PROVENANCE.md", Buffer.from(`${provenance.join("\n")}\n`));
	const candidate = validatePackageFiles(
		[...files].map(([path, bytes]) => ({ path, bytes })),
	);
	if (
		candidate.manifest.package.name !== name ||
		candidate.manifest.package.version !== version
	)
		throw new Error("Unexpected package identity");
	const existing = libraryInfo({ name, storeRoot }).versions.find(
		(v) => v.version === version,
	);
	if (existing && ("error" in existing || existing.sha256 !== candidate.sha256))
		throw new Error(
			"Target version already exists with different or unverifiable content. Choose a new version.",
		);
	const signals = (files: typeof current.files) => {
		const { requirements, references, findings, explicitOnly } =
			inspectSkillFiles(row.path, files);
		return [
			...requirements,
			...references.map((name) => `skill reference: ${name}`),
			...explicitOnly.map((value) => `explicit only: ${value}`),
			...findings.flatMap((f) =>
				f.signals.map((signal) => `${f.path}: ${signal}`),
			),
		];
	};
	const before = signals(current.files),
		after = signals(candidate.files);
	const changes = packageDiff(current.files, candidate.files);
	if (changes.some((change) => change.diff === null))
		throw new Error("Binary changes require manual import");
	const effects = original.behavior.effects;
	const lint = lintPackage(candidate.files, effects);
	const fresh = new Set(newFindings(lintPackage(current.files, effects), lint));
	const previewDigest = hashRecord("agent-profiles/upstream-import/v1", {
		from: current.sha256,
		to: candidate.sha256,
	});
	const report = {
		spec,
		target: `${name}@${version}`,
		addedSignals: after.filter((item) => !before.includes(item)),
		removedSignals: before.filter((item) => !after.includes(item)),
		source: row.source,
		installed: row.installed,
		latest: row.latest,
		sha256: candidate.sha256,
		previewDigest,
		effects,
		changes,
		lint: lint.map((f) => ({ ...f, new: fresh.has(f) })),
	};
	if (!apply) return { ...report, status: "preview" as const };
	if (expect !== previewDigest)
		throw new Error(
			"Upstream import preview changed. Preview again before applying.",
		);
	await confirm();
	return { ...report, status: importCandidate(candidate, storeRoot).status };
}

export function importCandidate(
	candidate: ReturnType<typeof validatePackageFiles>,
	storeRoot?: string,
) {
	const root = mkdtempSync(join(tmpdir(), "ap-import-"));
	try {
		for (const file of candidate.files) {
			const path = join(root, file.path);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, file.bytes, { flag: "wx" });
		}
		return importPackage({
			sourceDirectory: root,
			storeRoot,
			expectedDigest: candidate.sha256,
		});
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

export function formatImport(r: Awaited<ReturnType<typeof importUpstream>>) {
	const lines = [
		`${r.spec} → ${r.target}`,
		`${r.source} ${r.installed} → ${r.latest}`,
		`Package sha256 ${r.sha256}`,
	];
	if (r.status === "preview") {
		lines.push(
			"Preview only. Review untrusted changes for new tools, dependencies and instructions.",
			`Existing declared effects: ${r.effects.join(", ") || "none"}`,
			...r.addedSignals.map((signal) => `New: ${signal}`),
			...r.removedSignals.map((signal) => `Removed: ${signal}`),
			...formatLint(r.lint),
		);
		for (const file of r.changes) {
			lines.push(`${file.status} ${file.path}`);
			for (const line of (file.diff || "(byte-only change)").split("\n"))
				lines.push(`  | ${line}`);
		}
		lines.push(
			`To import into the local library only, repeat with --apply --expect ${r.previewDigest}`,
		);
	} else
		lines.push(
			`Local library: ${r.status}. No approval or activation performed.`,
			`Review trust before running agent-profiles library approve ${r.target}`,
		);
	return lines.flatMap((line) => line.split("\n").map(safe)).join("\n");
}
