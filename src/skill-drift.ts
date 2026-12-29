import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { text, unifiedDiff } from "./content-diff.ts";
import { readLocal } from "./files.ts";
import { hashRecord, hashTree, readSkillTree } from "./packages.ts";
import { securitySignals } from "./skill-security.ts";
import { parseSpecification, type Requirement } from "./skill-verification.ts";

const fields = ["canonical", "specification", "adaptation", "target"] as const;
type Fingerprints = Record<(typeof fields)[number], string | null>;
export type Target = {
	specificationPath?: string;
	skill: string;
	client: string;
	model?: string;
	adaptation: string;
};

type Rationale = { why: string; preserve: string; evidence?: string };
type Index = Record<string, string>;
type Review = Fingerprints & { files?: Index; rationale?: Rationale | null };
type Change = {
	securitySignals: string[];
	previousSignals?: string[];
	existingSignals?: string[];
	path: string;
	status: "added" | "removed" | "changed" | "unknown";
	diff?: string;
	note?: string;
};
type RequirementChange = {
	id: string;
	status: "added" | "removed" | "modified" | "remapped";
	unmapped: boolean;
	previousTests: string[];
	tests: string[];
};
export type Row = Target & {
	reviewed?: Review;
	requirementChanges?: RequirementChange[];
	requirementsUnavailable?: string;
	current: Review | null;
	reasons: string[];
	rationale?: Rationale;
	previousRationale?: Rationale;
	changes: Change[];
	unavailable?: string;
};

function readRationale(value: unknown): Rationale | undefined {
	if (value === undefined) return;
	const { why, preserve, evidence } = (value ?? {}) as Rationale;
	const valid = (v: unknown) =>
		typeof v === "string" &&
		v.trim() &&
		v.length <= 1000 &&
		!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
	if (
		!valid(why) ||
		!valid(preserve) ||
		(evidence !== undefined && !valid(evidence))
	)
		throw new Error(
			"Expected single-line rationale.why and rationale.preserve, with optional evidence (1–1000 characters each)",
		);
	return { why, preserve, ...(evidence === undefined ? {} : { evidence }) };
}

function index(files: Map<string, Buffer>): Index {
	return Object.fromEntries(
		[...files].map(([name, bytes]) => [
			name,
			createHash("sha256").update(bytes).digest("hex"),
		]),
	);
}

function excerpt(
	before: Buffer | undefined,
	after: Buffer | undefined,
	triage = false,
): Pick<Change, "diff" | "note"> {
	const a = text(before ?? Buffer.alloc(0)),
		b = text(after ?? Buffer.alloc(0));
	if (a === null || b === null) return { note: "binary or non-UTF-8" };
	if (
		a.length + b.length > 128000 ||
		a.split("\n").length * b.split("\n").length > 2000000
	)
		return { note: "too large for inline diff" };
	const delta = unifiedDiff(a, b, { context: 1 }).split("\n").slice(2);
	if (!delta.length)
		return {
			note:
				a !== b && a.replaceAll("\r\n", "\n") === b.replaceAll("\r\n", "\n")
					? "line endings only"
					: "byte-only change",
		};
	if (triage) {
		const edits = delta.filter((line) => /^[+-]/.test(line));
		const chosen =
			edits.length > 4
				? [...edits.slice(0, 2), "...", ...edits.slice(-2)]
				: edits;
		const diff = chosen
			.map((line) =>
				line.length > 180 ? `${line.slice(0, 90)} … ${line.slice(-86)}` : line,
			)
			.join("\n");
		return {
			diff,
			...(diff !== edits.join("\n") ? { note: "excerpt truncated" } : {}),
		};
	}
	const diff = delta.slice(0, 20).join("\n").slice(0, 1600);
	return {
		diff,
		...(diff.length < delta.join("\n").length
			? { note: "excerpt truncated" }
			: {}),
	};
}

function requirementDiff(
	target: Target,
	previous: Map<string, Buffer>,
	current: Map<string, Buffer>,
) {
	function get(files: Map<string, Buffer>) {
		return target.specificationPath
			? files.get(target.specificationPath)
			: (files.get(`${target.skill}/SPECIFICATION.md`) ??
					files.get(`${target.skill}/NORTH_STAR.md`));
	}
	const before = get(previous),
		after = get(current);
	if ((!before && !after) || (after && before?.equals(after))) return {};
	function read(bytes: Buffer | undefined) {
		if (!bytes) return new Map<string, Requirement>();
		const source = bytes.length <= 1024 * 1024 ? text(bytes) : null;
		if (!source) return;
		const parsed = parseSpecification(source);
		if (parsed.errors.length) return;
		return new Map(parsed.requirements.map((r) => [r.id, r]));
	}
	const old = read(before),
		next = read(after);
	if (!old || !next)
		return {
			requirementsUnavailable:
				"Expected structured specifications on both sides. Check maintain verify and the file diff.",
		};
	const requirementChanges: RequirementChange[] = [];
	for (const id of [...new Set([...old.keys(), ...next.keys()])].sort()) {
		const a = old.get(id),
			b = next.get(id);
		const previousTests = a?.tests.sort() ?? [],
			tests = b?.tests.sort() ?? [];
		let status: RequirementChange["status"];
		if (!a) status = "added";
		else if (!b) status = "removed";
		else if (a.description !== b.description) status = "modified";
		else if (JSON.stringify(previousTests) !== JSON.stringify(tests))
			status = "remapped";
		else continue;
		requirementChanges.push({
			id,
			status,
			previousTests,
			tests,
			unmapped: !!b && tests.length === 0,
		});
	}
	return { requirementChanges };
}

function details(
	root: string | undefined,
	target: Target,
	reviewed: Review,
	files: Map<string, Buffer>,
	triage: boolean,
): Pick<
	Row,
	"changes" | "unavailable" | "requirementChanges" | "requirementsUnavailable"
> {
	let previous: Map<string, Buffer> | undefined;
	let unavailable: string | undefined;
	if (root) {
		try {
			const baseline = snapshotSkill(root, target);
			if (fields.every((k) => baseline.current[k] === reviewed[k]))
				previous = baseline.files;
			else unavailable = "baseline does not match reviewed fingerprints";
		} catch (error) {
			if (!(error instanceof InvalidInput)) throw error;
			unavailable = "baseline missing or unreadable";
		}
	} else
		unavailable =
			"pass --baseline with the reviewed directory for excerpts and requirement comparisons";
	const old = previous ? index(previous) : reviewed.files;
	if (!old) return { changes: [], unavailable };
	const next = index(files);
	const changes: Change[] = [];
	for (const name of [
		...new Set([...Object.keys(old), ...Object.keys(next)]),
	].sort()) {
		if (old[name] === next[name]) continue;
		const status = !Object.hasOwn(next, name)
			? "removed"
			: !Object.hasOwn(old, name)
				? "added"
				: "changed";
		const existingSignals: string[] = [];
		changes.push({
			path: name,
			status,
			securitySignals: securitySignals(
				name,
				files.get(name),
				triage
					? { other: previous?.get(name), existing: existingSignals }
					: undefined,
			),
			...(existingSignals.length ? { existingSignals } : {}),
			...(triage && previous?.has(name)
				? {
						previousSignals: securitySignals(name, previous.get(name), {
							other: files.get(name),
						}),
					}
				: {}),
			...(previous ? excerpt(previous.get(name), files.get(name), triage) : {}),
		});
	}
	return {
		changes,
		unavailable,
		...(previous ? requirementDiff(target, previous, files) : {}),
	};
}

function directory(value: unknown): asserts value is string {
	if (
		typeof value !== "string" ||
		!value
			.split("/")
			.every(
				(part) =>
					/^[a-zA-Z0-9_.@-]+$/.test(part) && part !== "." && part !== "..",
			)
	)
		throw new Error("Expected a relative skill directory using / separators");
}

class InvalidInput extends Error {}

function tree(root: string, dir: string) {
	directory(dir);
	let files: ReturnType<typeof readSkillTree>;
	try {
		files = readSkillTree({
			root: path.resolve(root, dir),
			approvedRoot: root,
		});
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		throw new InvalidInput(
			`${dir}: ${missing ? "missing input" : "invalid or unreadable tree"}`,
		);
	}
	if (!files.some((f) => f.path === "SKILL.md" && f.bytes.toString().trim()))
		throw new InvalidInput(`${dir}: missing or empty SKILL.md`);
	return files;
}

export function snapshotCanonical(root: string, skill: string) {
	const source = tree(root, skill);
	const specs = source.filter(
		(f) => f.path === "SPECIFICATION.md" || f.path === "NORTH_STAR.md",
	);
	if (specs.length > 1)
		throw new Error(
			"Choose one specification: SPECIFICATION.md or legacy NORTH_STAR.md",
		);
	const [spec] = specs;
	if (spec && !spec.bytes.toString().trim())
		throw new InvalidInput(`empty ${spec.path}`);
	const files = new Map(source.map((f) => [`${skill}/${f.path}`, f.bytes]));
	return {
		files,
		canonical: hashTree(source.filter((f) => f !== spec)),
		specification: spec ? hashTree([spec]) : null,
	};
}

export function snapshotSkill(
	root: string,
	target: Target,
	drafts?: Map<string, Buffer>,
) {
	const { files, canonical, specification } = snapshotCanonical(
		root,
		target.skill,
	);
	const sidecar = target.specificationPath;
	let intent = specification;
	if (sidecar !== undefined) {
		directory(sidecar);
		if (
			!sidecar.startsWith("workflow/drift/") ||
			!(
				sidecar.endsWith("/SPECIFICATION.md") ||
				sidecar.endsWith("/NORTH_STAR.md")
			) ||
			specification !== null
		)
			throw new Error("Expected one specification under workflow/drift");
		const bytes =
			drafts?.get(sidecar) ?? readLocal(path.resolve(root), sidecar);
		if (!bytes?.toString().trim())
			throw new InvalidInput(`${sidecar}: missing or empty specification`);
		files.set(sidecar, Buffer.from(bytes));
		intent = hashTree([{ path: sidecar, bytes }]);
	}
	const adapted = tree(root, target.adaptation);
	for (const f of adapted) files.set(`${target.adaptation}/${f.path}`, f.bytes);
	return {
		files,
		current: {
			target: hashRecord("agent-profiles/drift-target/v1", [
				target.skill,
				target.client,
				target.model ?? null,
				target.adaptation,
				...(sidecar ? [sidecar] : []),
			]),
			canonical,
			specification: intent,
			adaptation: hashTree(adapted),
		},
	};
}

export function skillDrift(
	root: string,
	baseline?: string,
	focus?: Pick<Target, "skill" | "client" | "model">,
	triage = false,
): Row[] {
	const file = path.join(root, "skill-drift.json");
	if (!lstatSync(file).isFile())
		throw new Error("Expected a regular skill-drift.json");
	const entries: unknown = JSON.parse(readFileSync(file, "utf8"));
	return compareTargets(root, entries, baseline, focus, undefined, triage);
}

export function compareTargets(
	root: string,
	entries: unknown,
	baseline?: string,
	focus?: Pick<Target, "skill" | "client" | "model">,
	drafts?: Map<string, Buffer>,
	triage = false,
): Row[] {
	if (!Array.isArray(entries) || !entries.length)
		throw new Error("Expected a nonempty array in skill-drift.json");
	const seen = new Set<string>();
	let selected = entries;
	if (focus) {
		const candidates = entries.filter(
			(e) => e?.skill === focus.skill && e.client === focus.client,
		);
		const exact = candidates.filter((e) => e.model === focus.model);
		selected = exact.length
			? exact
			: candidates.filter((e) => e.model === undefined);
	}
	return selected.map((entry, i) => {
		const { skill, client, model, adaptation } = entry ?? {};
		let reviewed = entry?.reviewed;
		// Normalize 0.55.0 inputs without changing the files or hashes under review.
		if (entry?.northStarPath !== undefined) {
			if (entry.specificationPath !== undefined)
				throw new Error("Conflicting specification paths");
			entry = { ...entry, specificationPath: entry.northStarPath };
		}
		if (reviewed?.northStar !== undefined) {
			if (reviewed.specification !== undefined)
				throw new Error("Conflicting specification fingerprints");
			reviewed = { ...reviewed, specification: reviewed.northStar };
		}
		directory(skill);
		directory(adaptation);
		const label = (s: unknown) =>
			typeof s === "string" && /^[a-zA-Z0-9_.-]+$/.test(s);
		if (!label(client) || (model !== undefined && !label(model)))
			throw new Error(`Invalid client or model in row ${i + 1}`);
		const key = JSON.stringify([skill, client, model]);
		if (seen.has(key)) throw new Error(`Duplicate target in row ${i + 1}`);
		seen.add(key);
		const [a, b] = [skill, adaptation].map((s) => `${s.toLowerCase()}/`);
		if (a.startsWith(b) || b.startsWith(a))
			throw new Error("Use separate skill and adaptation trees");
		if (
			reviewed !== undefined &&
			!fields.every(
				(k) =>
					(k === "specification" && reviewed?.[k] === null) ||
					(typeof reviewed?.[k] === "string" &&
						/^[0-9a-f]{64}$/.test(reviewed[k])),
			)
		)
			throw new Error(`Invalid reviewed fingerprints in row ${i + 1}`);
		const rationale = readRationale(entry.rationale);
		const approved = readRationale(reviewed?.rationale ?? undefined);
		const changedRationale =
			reviewed !== undefined &&
			JSON.stringify(approved) !== JSON.stringify(rationale);
		const previousRationale = changedRationale ? approved : undefined;
		if (
			reviewed?.files !== undefined &&
			(!reviewed.files ||
				typeof reviewed.files !== "object" ||
				Array.isArray(reviewed.files) ||
				Object.entries(reviewed.files).some(
					([name, digest]) =>
						!name.includes("/") ||
						typeof digest !== "string" ||
						!/^[0-9a-f]{64}$/.test(digest),
				))
		)
			throw new Error("Invalid reviewed file index");
		const target = {
			skill,
			client,
			model,
			adaptation,
			...(entry.specificationPath !== undefined
				? { specificationPath: entry.specificationPath }
				: {}),
		};
		try {
			const snap = snapshotSkill(root, target, drafts);
			const current = {
				...snap.current,
				files: index(snap.files),
				rationale: rationale ?? null,
			};
			const reasons =
				reviewed === undefined
					? ["unreviewed"]
					: fields
							.filter((k) => current[k] !== reviewed[k])
							.map((k) => `${k} changed`);
			const changes =
				reviewed &&
				fields.some((k) => k !== "target" && current[k] !== reviewed[k])
					? details(baseline, target, reviewed, snap.files, triage)
					: { changes: [] };
			if (changedRationale) reasons.push("rationale changed");
			if (
				triage &&
				reasons.length &&
				!changes.changes.length &&
				(!reviewed || changes.unavailable)
			) {
				for (const [name, bytes] of snap.files)
					changes.changes.push({
						path: name,
						status: "unknown",
						securitySignals: securitySignals(name, bytes, {}),
					});
			}
			return {
				...target,
				...(triage ? { reviewed } : {}),
				rationale,
				previousRationale,
				current,
				reasons,
				...changes,
			};
		} catch (error) {
			if (!(error instanceof InvalidInput)) throw error;
			return {
				...target,
				...(triage ? { reviewed } : {}),
				rationale,
				previousRationale,
				changes: [],
				current: null,
				reasons: [
					error.message,
					...(changedRationale ? ["rationale changed"] : []),
				],
			};
		}
	});
}

function describeDrift(reason: string) {
	switch (reason) {
		case "specification changed":
			return "Specification drift";
		case "canonical changed":
			return "Implementation drift (canonical changed)";
		case "adaptation changed":
			return "Implementation drift (adaptation changed)";
		default:
			return reason;
	}
}

export function formatDrift(rows: Row[]) {
	const lines = [
		"Skill drift • matching fingerprints do not establish behavior",
	];
	for (const r of rows) {
		lines.push(
			[
				r.client,
				r.model,
				r.skill,
				"->",
				r.adaptation,
				r.reasons.length
					? `REVIEW — ${r.reasons.map(describeDrift).join(", ")}`
					: "unchanged",
			]
				.filter(Boolean)
				.join(" "),
		);
		if (r.reasons.length)
			lines.push(
				"  Security review required before adoption. Signals cover current changed files only. Inspect removals and external dependencies separately.",
			);
		if (r.requirementsUnavailable)
			lines.push(
				`  Requirement comparison unavailable: ${r.requirementsUnavailable}`,
			);
		if (r.requirementChanges?.length === 0)
			lines.push(
				"  No ID, rule text or test mapping changes. Review other specification edits.",
			);
		for (const change of r.requirementChanges ?? []) {
			const { id, status, previousTests, tests } = change;
			const retained = new Set(tests);
			const lost = previousTests.filter((t) => !retained.has(t));
			lines.push(`  ${id} ${status}`);
			if (lost.length) lines.push(`    Former tests: ${safe(lost.join(", "))}`);
			if (status !== "removed")
				lines.push(
					tests.length
						? `    Review tests: ${safe(tests.join(", "))}`
						: "    UNMAPPED",
				);
		}
		if (r.previousRationale) {
			lines.push(
				"  Previously reviewed:",
				`    Why: ${r.previousRationale.why}`,
				`    Preserve: ${r.previousRationale.preserve}`,
			);
			if (r.previousRationale.evidence)
				lines.push(`    Evidence: ${r.previousRationale.evidence}`);
		}
		if (r.rationale) {
			lines.push(
				`  Why: ${r.rationale.why}`,
				`  Preserve: ${r.rationale.preserve}`,
			);
			if (r.rationale.evidence)
				lines.push(`  Evidence: ${r.rationale.evidence}`);
		} else if (r.reasons.length) lines.push("  Rationale not recorded");
		if (r.unavailable) lines.push(`  Diff unavailable: ${r.unavailable}`);
		for (const c of r.changes) {
			lines.push(
				`  ${c.status} ${safe(c.path)}${c.note ? ` (${c.note})` : ""}`,
			);
			if (c.securitySignals.length)
				lines.push(`    Review: ${c.securitySignals.join(", ")}`);
			if (c.diff)
				for (const line of c.diff.split("\n")) lines.push(`    ${safe(line)}`);
		}
	}
	return lines.join("\n");
}
function safe(line: string) {
	return line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "�");
}
