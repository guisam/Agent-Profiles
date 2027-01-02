import { realpathSync } from "node:fs";
import { reviewDomain } from "./domain-review.ts";
import { type Row, skillDrift } from "./skill-drift.ts";
import {
	formatVerification,
	verifySpecification,
} from "./skill-verification.ts";

const levels = ["info", "review", "hold"] as const;
type Level = (typeof levels)[number];
const defaults = {
	documentation: "info",
	implementation: "review",
	specification: "review",
	rationale: "review",
} satisfies Record<string, Level>;
type Rules = Record<keyof typeof defaults, Level>;

function object(value: unknown) {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Expected a triage policy object");
	return value as Record<string, unknown>;
}
function rules(input: unknown) {
	const overrides: Partial<Rules> = {};
	for (const [key, value] of Object.entries(object(input))) {
		if (!Object.hasOwn(defaults, key) || !levels.includes(value as Level))
			throw new Error("Invalid triage category or level");
		overrides[key as keyof Rules] = value as Level;
	}
	return overrides;
}
function policy(input: unknown) {
	const data = object(input);
	if (
		Object.keys(data).some(
			(key) => !["defaults", "skills", "moderators"].includes(key),
		)
	)
		throw new Error("Unknown triage policy field");
	const { defaults: library = {}, skills = {}, moderators = {} } = data;
	const base = { ...defaults, ...rules(library) };
	const overrides = new Map(
		Object.entries(object(skills)).map(([skill, value]) => [
			skill,
			{ ...base, ...rules(value) },
		]),
	);
	const owners = new Map<string, string>();
	for (const [client, login] of Object.entries(object(moderators))) {
		if (
			typeof login !== "string" ||
			!/^[a-z0-9](?:-?[a-z0-9]){0,38}$/i.test(login) ||
			login.length > 39
		)
			throw new Error("Invalid moderator login");
		owners.set(client, login);
	}
	return { base, overrides, owners };
}
function revision(review: Row["current"] | Row["reviewed"]) {
	if (!review) return null;
	const { canonical, specification, adaptation, target } = review;
	return { canonical, specification, adaptation, target };
}
function highest(values: Level[]) {
	return levels[Math.max(...values.map((level) => levels.indexOf(level)))];
}
export function assess(
	row: Row,
	limits: Rules = defaults,
	domain?: ReturnType<typeof impact>["affected"],
) {
	const categories = new Set<keyof Rules>();
	const unknown: string[] = [];
	const holds: string[] = [];
	const existing: string[] = [];
	if (domain?.length) categories.add("specification");
	if (!row.current) unknown.push("Current files unavailable");
	if (!row.reviewed) unknown.push("No reviewed revision");
	if (!row.current?.specification) unknown.push("Missing specification");
	if (row.unavailable) unknown.push(row.unavailable);
	if (row.requirementsUnavailable) unknown.push(row.requirementsUnavailable);
	if (row.reasons.includes("rationale changed")) categories.add("rationale");
	if (row.reasons.includes("specification changed"))
		categories.add("specification");
	if (row.reasons.includes("target changed")) categories.add("implementation");
	for (const change of row.changes) {
		const signals = new Set([
			...change.securitySignals,
			...(change.previousSignals ?? []),
		]);
		for (const signal of change.existingSignals ?? [])
			existing.push(`${change.path} — ${signal}`);
		for (const signal of change.securitySignals)
			if (signal !== "instruction or intent")
				holds.push(
					`${change.path} — ${change.status === "removed" ? "removed" : row.unavailable || change.status === "unknown" ? "unverified" : "current change"}: ${signal}`,
				);
		for (const signal of change.previousSignals ?? [])
			if (
				signal !== "instruction or intent" &&
				!change.securitySignals.includes(signal)
			)
				holds.push(`${change.path} — previous: ${signal}`);
		if (change.status === "unknown")
			unknown.push("File comparison unavailable");
		if (
			change.path === row.specificationPath ||
			change.path === `${row.skill}/SPECIFICATION.md` ||
			change.path === `${row.skill}/NORTH_STAR.md`
		) {
			categories.add("specification");
			continue;
		}
		categories.add(
			/\/(README|CHANGELOG)\.md$/i.test(change.path) && !signals.size
				? "documentation"
				: "implementation",
		);
	}
	for (const req of row.requirementChanges ?? [])
		if (req.unmapped || req.status === "removed")
			holds.push(
				`${req.id} — ${req.status === "removed" ? "removed" : "unmapped"}`,
			);
	if (!row.rationale?.evidence) unknown.push("Missing evidence reference");
	if (!row.current?.specification || !row.reviewed)
		holds.push("Incomplete revision pair");
	const floor: Level = holds.length
		? "hold"
		: unknown.length ||
				categories.has("implementation") ||
				categories.has("specification")
			? "review"
			: "info";
	return {
		client: row.client,
		model: row.model,
		adaptation: row.adaptation,
		level: highest([floor, ...Array.from(categories, (key) => limits[key])]),
		categories: [...categories],
		...(domain?.length ? { domain } : {}),
		unknown: [...new Set(unknown)],
		holds,
		existing,
		reasons: row.reasons,
		rationale: row.rationale,
		previousRationale: row.previousRationale,
		requirements: row.requirementChanges,
		reviewed: revision(row.reviewed),
		current: revision(row.current),
		files: row.changes.map(({ status, path }) => `${status} ${path}`),
	};
}

function identity({ skill, client, model, adaptation }: Row) {
	return JSON.stringify([skill, client, model, adaptation]);
}

function wording(rows: Row[]) {
	const excerpts = new Map<
		string,
		{ file: string; lines: string[]; note?: string }
	>();
	for (const row of rows)
		for (const change of row.changes) {
			const file = `${change.status} ${change.path}`;
			if (excerpts.has(file) || (!change.diff && !change.note)) continue;
			const sensitive = [
				...change.securitySignals,
				...(change.previousSignals ?? []),
			].some((signal) => signal.startsWith("credentials or environment"));
			excerpts.set(
				file,
				sensitive
					? { file, lines: [], note: "sensitive wording withheld" }
					: { file, lines: change.diff?.split("\n") ?? [], note: change.note },
			);
		}
	return [...excerpts.values()];
}

type DomainSelection = { map: string; specification: string };
function impact(
	root: string,
	baseline: string | undefined,
	rows: Row[],
	selection: DomainSelection,
) {
	if (!baseline) throw new Error("Domain triage requires a reviewed baseline.");
	const { map, specification } = selection;
	const usesSpec = (row: Row) =>
		row.specificationPath !== undefined
			? row.specificationPath === specification
			: specification === `${row.skill}/SPECIFICATION.md` ||
				specification === `${row.skill}/NORTH_STAR.md`;
	const reviewed = skillDrift(baseline).filter(usesSpec);
	if (
		!reviewed.some((row) =>
			Object.hasOwn(row.current?.files ?? {}, specification),
		)
	)
		throw new Error("No baseline mapping uses this specification.");
	const targets = new Set(rows.filter(usesSpec).map(identity));
	if (reviewed.some((row) => !targets.has(identity(row))))
		throw new Error(
			"A baseline mapping is missing or retargeted. Reconcile the drift manifest before domain triage.",
		);
	const spec = verifySpecification(baseline, specification);
	for (const [label, report] of [
		["Reviewed", spec],
		["Proposed", verifySpecification(root, specification)],
	] as const) {
		if (!report.complete)
			throw new Error(
				`${label} specification incomplete. Run maintain verify.\n${formatVerification(report)}`,
			);
	}
	const links = reviewDomain(
		realpathSync(root),
		map,
		new Set(spec.requirements.map((r) => r.id)),
		baseline,
		undefined,
		true,
	);
	const affected = links
		.map(({ id, path, sha256, currentSha256, baselineSha256, status }) => ({
			id,
			path,
			sha256,
			currentSha256,
			baselineSha256,
			status:
				sha256 && !baselineSha256
					? "baseline-unavailable"
					: sha256 && baselineSha256 !== sha256
						? "baseline-mismatch"
						: status,
		}))
		.filter((link) => link.status !== "unchanged");
	return { targets, affected, specification };
}

export function triageDrift(
	root: string,
	baseline?: string,
	input: unknown = {},
	previous?: string,
	domain?: DomainSelection,
) {
	const { base, overrides, owners } = policy(input);
	const rows = skillDrift(root, baseline, undefined, true);
	const scope = domain ? impact(root, baseline, rows, domain) : undefined;
	const prior = new Map(
		previous
			? skillDrift(previous, undefined, undefined, true).map((row) => [
					identity(row),
					row,
				])
			: [],
	);
	const restored = [];
	const groups = new Map<string, Row[]>();
	const matching = new Map<string, Row[]>();
	for (const row of rows) {
		if (scope?.affected.length && scope.targets.has(identity(row)))
			row.reasons.push("domain evidence requires review");
		if (!groups.has(row.skill)) groups.set(row.skill, []);
		if (row.reasons.length || !row.current?.specification)
			groups.get(row.skill)?.push(row);
		else {
			const old = prior.get(identity(row));
			if (
				old?.current &&
				old.reviewed &&
				old.reasons.length &&
				JSON.stringify(revision(old.reviewed)) ===
					JSON.stringify(revision(row.reviewed)) &&
				JSON.stringify(old.reviewed.rationale ?? null) ===
					JSON.stringify(row.reviewed?.rationale ?? null)
			) {
				restored.push({
					skill: row.skill,
					client: row.client,
					model: row.model,
					adaptation: row.adaptation,
				});
			} else {
				if (!matching.has(row.skill)) matching.set(row.skill, []);
				matching.get(row.skill)?.push(row);
			}
		}
	}
	const retire: string[] = [];
	const outsideScope = new Set(
		scope
			? rows
					.filter((row) => !scope.targets.has(identity(row)))
					.map((row) => row.skill)
			: [],
	);
	const findings = [];
	for (const [skill, affected] of groups) {
		const key = `drift:${skill}`;
		if (!affected.length) {
			if (!outsideScope.has(skill)) retire.push(key);
			continue;
		}
		const variants = affected.map((row) =>
			assess(
				row,
				overrides.get(skill) ?? base,
				scope?.targets.has(identity(row)) ? scope.affected : undefined,
			),
		);
		const level = highest(variants.map((v) => v.level));
		const routes = new Set(variants.map((v) => owners.get(v.client)));
		const ticket =
			level === "info"
				? null
				: {
						title: `Review ${skill} drift`,
						moderator:
							routes.size === 1 ? routes.values().next().value : undefined,
					};

		findings.push({
			key,
			...(variants.some((v) => v.domain?.length)
				? {
						canonical: {
							skill,
							path: `${skill}/SKILL.md`,
							domain: scope?.affected,
							assessment: "pending",
							owner: "maintainer",
						},
					}
				: {}),
			level,
			ticket,
			files: [...new Set(variants.flatMap((v) => v.files))],
			excerpts: wording(affected),
			matching: (matching.get(skill) ?? []).map(
				({ client, model, adaptation }) => ({ client, model, adaptation }),
			),
			holds: [...new Set(variants.flatMap((v) => v.holds))],
			existing: [...new Set(variants.flatMap((v) => v.existing))],
			variants,
		});
	}
	findings.sort(
		(a, b) =>
			levels.indexOf(b.level) - levels.indexOf(a.level) ||
			a.key.localeCompare(b.key),
	);
	return {
		preview: true,
		...(scope ? { domainSpecification: scope.specification } : {}),
		restored,
		checked: rows.length,
		tickets: findings.filter((f) => f.ticket).length,
		findings,
		retire,
	};
}
export function formatTriage(report: ReturnType<typeof triageDrift>) {
	const lines = [
		`Preview only — ${report.checked} variants, ${report.tickets} suggested tickets. Evidence references are unverified.`,
	];
	const safe = (value: string) =>
		value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
	if (report.domainSpecification)
		lines.push(
			safe(
				`Domain coverage: ${report.domainSpecification} only. Review affected requirements before updating baselines.`,
			),
		);
	for (const v of report.restored)
		lines.push(
			safe(
				`Back to reviewed state: ${v.skill} — ${v.client} ${v.model ?? "*"} (${v.adaptation})`,
			),
		);
	for (const group of report.findings) {
		lines.push(
			`[${group.level}] ${group.key} — ${group.ticket ? `create or update: ${group.ticket.title} (${group.ticket.moderator ?? "maintainer"})` : "no ticket"}`,
		);
		if (group.canonical)
			lines.push(
				safe(
					`  Canonical review pending (maintainer): ${group.canonical.path}`,
				),
			);
		const excerpts = new Map(group.excerpts.map((item) => [item.file, item]));
		for (const file of group.files) {
			lines.push(`  ${safe(file)}`);
			const excerpt = excerpts.get(file);
			if (excerpt) {
				for (const line of excerpt.lines) lines.push(`    | ${safe(line)}`);
				if (excerpt.note) lines.push(`    ${safe(excerpt.note)}`);
			}
		}
		for (const v of group.matching)
			lines.push(
				safe(
					`  Matches review: ${v.client} ${v.model ?? "*"} (${v.adaptation})`,
				),
			);
		for (const hold of group.holds) lines.push(`  Hold: ${safe(hold)}`);
		for (const signal of group.existing)
			lines.push(`  Existing signal (unchanged line): ${safe(signal)}`);
		for (const v of group.variants) {
			lines.push(
				safe(
					`  ${v.client} ${v.model ?? "*"} (${v.adaptation}) [${v.level}] ${v.reasons.join(", ")}`,
				),
			);
			for (const link of v.domain ?? [])
				lines.push(
					safe(`    Domain ${link.id} (${link.status}): ${link.path}`),
				);
			if (v.reasons.includes("rationale changed")) {
				for (const [label, r] of [
					["Reviewed", v.previousRationale],
					["Proposed", v.rationale],
				] as const)
					lines.push(
						safe(
							`    ${label}: ${r ? `Why: ${r.why} Preserve: ${r.preserve} Evidence: ${r.evidence ?? "missing"}` : "none recorded"}`,
						),
					);
			} else if (v.rationale)
				lines.push(
					safe(
						`    Why: ${v.rationale.why} Preserve: ${v.rationale.preserve} Evidence: ${v.rationale.evidence ?? "unknown"}`,
					),
				);
			for (const req of v.requirements ?? [])
				lines.push(safe(`    ${req.id} ${req.status}`));
			for (const reason of v.unknown)
				lines.push(safe(`    Unknown: ${reason}`));
		}
	}
	if (report.retire.length)
		lines.push(
			`No drift in tracked variants — check before retiring: ${report.retire.length > 5 ? `${report.retire.length} keys (see --json)` : report.retire.join(", ")}`,
		);
	return lines.join("\n");
}
