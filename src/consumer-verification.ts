import { assess } from "./drift-triage.ts";
import { libraryInfo } from "./library.ts";
import { versionFiles } from "./outdated.ts";
import { inStoreSession } from "./package-store.ts";
import { hashTree } from "./packages.ts";
import { previewSkillPin } from "./resolve.ts";
import { type Row, skillDrift } from "./skill-drift.ts";
import { prepareReview } from "./skill-feedback.ts";
import { safe } from "./skill-preview.ts";

type Options = {
	root: string;
	storeRoot?: string;
	id: string;
	host: string;
	model: string;
	role?: string;
	reviewRoot?: string;
	baseline?: string;
	feedback?: unknown;
	evidence?: unknown;
};

function choice(input: Options, original: boolean) {
	const { root, storeRoot, host, model, role, id } = input;
	const selection = previewSkillPin(
		{ root, storeRoot, host, model, role, identitySource: "user" },
		id,
		original,
	);
	const { name, version, sha256, selectors } = selection.pin;
	const info = libraryInfo({ root, storeRoot, name, version });
	const entry = info.versions[0];
	if (!entry || "error" in entry || entry.sha256 !== sha256)
		throw new Error("Package does not match the locked bytes");
	const files = versionFiles(storeRoot, name, version, entry.revisionDigest);
	const sources =
		files
			.find((f) => f.path === "PROVENANCE.md")
			?.bytes.toString("utf8")
			.split(/\r?\n/)
			.filter((line) => line.startsWith("Source:")) ?? [];
	const claimedSource =
		sources.length === 1
			? (/^Source: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/tree\/[a-f0-9]{40}(?:\/[\w./-]+)?)$/.exec(
					sources[0],
				)?.[1] ?? null)
			: null;
	const specs = files.filter((f) =>
		["SPECIFICATION.md", "NORTH_STAR.md"].includes(f.path),
	);
	const approval = info.approvals?.find((item) => item.version === version);
	const claims = info.evidence.filter(
		(row) =>
			row.assignment.model === model &&
			row.assignment.host === host &&
			row.assignment.role === selection.role,
	);
	return {
		...selection,
		namespace: name.split("/")[0],
		publisher: null,
		claimedSource,
		bundledSpecification: original && specs.length ? hashTree(specs) : null,
		source: entry.source,
		approval: approval ?? null,
		match: original
			? "default pin"
			: selection.pin.selectedBy === "binding-default"
				? "default fallback"
				: selectors.host && selectors.model
					? "host and model assignment"
					: "broader assignment",
		tree: hashTree(
			files.filter(
				(f) =>
					!original || !["SPECIFICATION.md", "NORTH_STAR.md"].includes(f.path),
			),
		),
		evaluations: claims.map(
			({ origin, outcome, resultId, resultDigest, labels }) => ({
				origin,
				outcome,
				resultId,
				resultDigest,
				labels,
			}),
		),
		otherEvaluations: info.evidence.length - claims.length,
		problems: info.problems,
	};
}

function execution(input: Options, row: Row | undefined, current: boolean) {
	if (!input.reviewRoot || input.feedback === undefined)
		return { status: "no execution report" } as const;
	if (!row || !current)
		return { status: "unknown — missing or stale review" } as const;
	try {
		const result = prepareReview(input.reviewRoot, input.feedback, {
			evidence: input.evidence,
		});
		const { binding, observation } = result.evidence;
		const { execution, source } = result.contributor.claims;
		if (
			!execution ||
			!result.requirementResults ||
			observation.client !== input.host ||
			observation.model !== input.model ||
			binding.target !== row.current?.target ||
			binding.specification !== row.current?.specification ||
			binding.canonical !== row.current?.canonical ||
			!("adaptation" in binding) ||
			binding.adaptation !== row.current?.adaptation ||
			Date.parse(execution.observedAt) > Date.now()
		)
			return { status: "unknown — mismatched report" } as const;
		return {
			status: "contributor observations (unverified)",
			source,
			observedAt: execution.observedAt,
			results: result.requirementResults,
		};
	} catch {
		return { status: "unknown — invalid or stale evidence" } as const;
	}
}

export const comparePins = inStoreSession((input: Options) => {
	const original = choice(input, true);
	const configured = choice(input, false);
	const distinct =
		original.pin.name !== configured.pin.name ||
		original.pin.version !== configured.pin.version;
	// A manifest name or model label alone cannot bind a review to these packages.
	const matches =
		input.reviewRoot && distinct
			? skillDrift(input.reviewRoot, input.baseline, undefined, true).filter(
					(row) =>
						row.client === input.host &&
						row.model === input.model &&
						(row.current?.canonical === original.tree ||
							row.reviewed?.canonical === original.tree) &&
						(row.current?.adaptation === configured.tree ||
							row.reviewed?.adaptation === configured.tree),
				)
			: [];
	const row = matches.length === 1 ? matches[0] : undefined;
	const current =
		!!row?.current?.specification &&
		!!row.reviewed &&
		!row.reasons.length &&
		(!original.bundledSpecification ||
			original.bundledSpecification === row.current.specification) &&
		row.current.canonical === original.tree &&
		row.current.adaptation === configured.tree;
	const review = row && !current ? assess(row) : undefined;
	if (
		review &&
		original.bundledSpecification &&
		original.bundledSpecification !== row?.current?.specification
	) {
		review.level = "hold";
		review.holds.push(
			"The installed original contains a different specification",
		);
	}
	return {
		preview: true,
		id: input.id,
		host: input.host,
		model: input.model,
		role: configured.role,
		original,
		configured,
		distinct,
		structural: current
			? "matches reviewed files"
			: row
				? "drifted"
				: matches.length > 1
					? "ambiguous mapping"
					: "unknown",
		reviewedSpecification: row?.reviewed?.specification ?? null,
		checkedAt: new Date().toISOString(),
		rationale: row?.rationale,
		previousRationale: row?.previousRationale,
		review: review ?? null,
		behavior: execution(input, row, current),
		rollback:
			"No pins changed. To undo a new override, preview update with inherit. To restore an existing override, preview its previous exact pin. Recheck the resulting selection and approvals before applying.",
	};
});

export function formatPins(r: ReturnType<typeof comparePins>) {
	const lines = [
		`Read-only comparison for ${r.id} — ${r.host} / ${r.model} / ${r.role}`,
	];
	for (const [label, c] of [
		["Project default (original candidate)", r.original],
		["Configured", r.configured],
	] as const) {
		lines.push(
			`${label}: ${c.pin.name}@${c.pin.version} — ${c.match} (${c.pin.selectedBy})`,
			`  Publisher unknown; namespace ${c.namespace}, source ${c.source}. Approval: ${c.approval?.status ?? "unknown"}`,
			c.blocked
				? `  Blocked: ${c.blocked}`
				: c.routes.some((route) => route.route === "confirm")
					? "  Confirmation required"
					: "  Signed invocation checks passed",
		);
		if (c.claimedSource)
			lines.push(`  Claimed upstream (unverified): ${c.claimedSource}`);
		for (const signature of c.approval?.approvedBy ?? [])
			lines.push(
				`  Approved by ${signature.principal} on ${signature.approvedAt}`,
			);
		for (const reason of [
			...(c.approval?.policy ?? []),
			...(c.approval?.problems ?? []),
		])
			lines.push(`  Trust: ${reason}`);
		for (const route of c.routes)
			lines.push(
				`  ${route.owner} → ${route.dependency}@${route.version ?? "native"} (${route.policy}, ${route.route})`,
			);
		lines.push(
			`  Matching retained evaluations: ${c.evaluations.length}; other contexts excluded: ${c.otherEvaluations}`,
		);
		for (const e of c.evaluations)
			lines.push(
				`  ${e.resultId}: ${e.origin}, ${e.outcome} (external claim, runtime unverified)`,
			);
		for (const problem of c.problems) lines.push(`  Unknown: ${problem}`);
	}
	if (r.distinct && r.structural === "unknown")
		lines.push(
			"No exact original/implementation review mapping. Check --review-root and the requested model.",
		);
	if (!r.distinct)
		lines.push("Same package selected. No separate implementation to compare.");
	lines.push(
		`Structural check ${r.checkedAt}: ${r.structural}. Reviewed specification: ${r.reviewedSpecification ?? "unknown"}`,
	);
	if (r.previousRationale)
		lines.push(
			`Previously reviewed: ${r.previousRationale.why} Preserve: ${r.previousRationale.preserve} Reference: ${r.previousRationale.evidence ?? "unknown"}`,
		);
	if (r.rationale)
		lines.push(
			`Difference: ${r.rationale.why} Preserve: ${r.rationale.preserve} Reference: ${r.rationale.evidence ?? "unknown"}`,
		);
	if (r.review)
		lines.push(
			`Pending review [${r.review.level}]: ${[...r.review.reasons, ...r.review.holds, ...r.review.unknown].join(", ")}`,
		);
	lines.push(
		`Implementation behavior: ${r.behavior.status}. Last observation: ${r.behavior.observedAt ?? "unknown"}. Source: ${r.behavior.source ?? "unknown"}`,
	);
	for (const result of r.behavior.results ?? [])
		lines.push(`  ${result.id}: ${result.outcome}`);
	lines.push(
		"Invoke explicitly only after review. A preview does not change the configured selection.",
		r.rollback,
	);
	return lines.map(safe).join("\n");
}
