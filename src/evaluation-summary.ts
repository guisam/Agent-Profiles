import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { compareOutcomes, validComparison } from "./evaluation-outcomes.ts";
import {
	discoverEvaluation,
	type parseOutcome,
	readJson,
} from "./evaluation-preview.ts";

const scope = {
	format: "ap-evaluation-summary-v1",
	testedRevision: "unverified",
	baseline: "unknown",
} as const;

const pairedScope = {
	...scope,
	format: "ap-evaluation-summary-v2",
	baseline: "declared without skill",
} as const;

const maintainerScope = {
	...pairedScope,
	format: "ap-evaluation-summary-v5",
} as const;
const claimScope = {
	...pairedScope,
	format: "ap-evaluation-summary-v3",
} as const;

const outcomeScope = {
	...claimScope,
	format: "ap-evaluation-summary-v4",
	testedRevision: "declared content hashes",
} as const;

type Reported = {
	source: string;
	reviewOutcome: ReturnType<typeof parseOutcome>;
};

function outcomes(grades: Reported[], skill: string | null, suite: string) {
	const totals = {
		caught: 0,
		missed: 0,
		falseAlarm: 0,
		clear: 0,
		major: 0,
		minor: 0,
		timed: 0,
		reviewSeconds: 0,
	};
	const defects: boolean[] = [];
	for (const grade of grades) {
		const o = grade.reviewOutcome;
		if (!o || o.bodySha256 !== skill || o.suiteSha256 !== suite)
			throw new Error(
				"Expected complete review_outcome with matching skill and suite hashes for " +
					grade.source,
			);
		totals[o.result]++;
		defects.push(o.result === "caught" || o.result === "missed");
		if (o.severity !== "none") totals[o.severity]++;
		if (o.reviewSeconds !== null) {
			totals.timed++;
			totals.reviewSeconds += o.reviewSeconds;
		}
	}
	return { totals, defects };
}

type Totals = ReturnType<typeof outcomes>["totals"];
function validTotals(
	value: unknown,
	cases: number,
	affected: number,
): value is Totals {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const t = value as Totals;
	const keys = [
		"caught",
		"missed",
		"falseAlarm",
		"clear",
		"major",
		"minor",
		"timed",
		"reviewSeconds",
	] as const;
	return (
		Object.keys(t).length === keys.length &&
		keys.every(
			(k) => Object.hasOwn(t, k) && Number.isSafeInteger(t[k]) && t[k] >= 0,
		) &&
		t.caught + t.missed + t.falseAlarm + t.clear === cases &&
		t.minor + t.major === affected &&
		t.timed <= cases &&
		t.reviewSeconds <= 86400 * t.timed
	);
}

function aggregate(
	review: {
		status: string;
		assessed: number;
		affected?: number;
		contradicted?: number;
		insufficientEvidence?: number;
	},
	side: string,
) {
	const { assessed, affected, contradicted, insufficientEvidence } = review;
	if (
		review.status !== "complete" ||
		affected === undefined ||
		contradicted === undefined ||
		insufficientEvidence === undefined
	)
		throw new Error(
			`Complete claim review required for ${side}. Review every case or omit --include-claims.`,
		);
	return { assessed, affected, contradicted, insufficientEvidence };
}
function validAggregate(value: unknown, cases: number) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const row = value as Record<string, unknown>;
	const keys = ["assessed", "affected", "contradicted", "insufficientEvidence"];
	if (
		Object.keys(row).length !== keys.length ||
		!keys.every(
			(k) =>
				Object.hasOwn(row, k) &&
				Number.isSafeInteger(row[k]) &&
				Number(row[k]) >= 0,
		)
	)
		return false;
	const { assessed, affected, contradicted, insufficientEvidence } =
		row as ReturnType<typeof aggregate>;
	const flags = contradicted + insufficientEvidence;
	return (
		assessed === cases &&
		affected <= cases &&
		affected <= flags &&
		(affected === 0) === (flags === 0) &&
		flags <= affected * 65536
	);
}
function publicModel(model: unknown): model is string {
	return (
		typeof model === "string" &&
		model !== "unknown" &&
		/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(model)
	);
}

// Only explicit public identifiers, current fingerprints and counts cross this boundary.
export function evaluationSummary(
	report: {
		root: string;
		skills: {
			directory: string;
			evaluationId?: string | null;
			sha256: string;
			bodySha256: string;
			evaluation?: ReturnType<typeof discoverEvaluation>;
		}[];
	},
	name: string,
	model?: string,
	baseline?: string,
	includeClaims = false,
	includeOutcomes = false,
	includeMaintainer = false,
) {
	if (!publicModel(model))
		throw new Error("Choose an explicit public executor ID with --model");
	const skill = report.skills.find((s) => s.evaluationId === name);
	const suite = skill?.evaluation;
	if (
		!skill ||
		suite?.status !== "available" ||
		suite.results.status !== "inspected"
	)
		throw new Error(
			"Expected a unique skill with a readable numbered evaluation suite",
		);
	const results = suite.results;
	if (results.unchecked || results.cases.some((c) => c.status !== "reported"))
		throw new Error(
			"Resolve invalid, unreadable or unchecked grading files before exporting a summary.",
		);
	let gradedCases = 0,
		passedExpectations = 0,
		totalExpectations = 0;
	for (const grade of results.cases) {
		if (grade.status !== "reported" || grade.model !== model) continue;
		gradedCases++;
		passedExpectations += grade.passed;
		totalExpectations += grade.total;
	}
	if (!gradedCases)
		throw new Error(
			"No reported grades for that executor. Missing results are not failures.",
		);
	const counts = {
		skill: name,
		model,
		skillSha256: skill.sha256,
		suiteSha256: suite.suiteSha256,
		behavioralCases: suite.behavioralCases,
		gradedCases,
		passedExpectations,
		totalExpectations,
	};
	if (includeMaintainer && (includeClaims || includeOutcomes))
		throw new Error(
			"Export maintainer outcomes separately from code review claims.",
		);
	if (includeMaintainer && !baseline)
		throw new Error("--include-maintainer-outcomes requires --baseline");
	if ((includeClaims || includeOutcomes) && baseline === undefined)
		throw new Error("--include-claims requires --baseline");
	if (baseline === undefined) return { ...scope, ...counts };
	const dir = path.resolve(baseline);
	const stat = lstatSync(dir);
	if (
		!stat.isDirectory() ||
		stat.isSymbolicLink() ||
		!path.relative(realpathSync(report.root), realpathSync(dir))
	)
		throw new Error(
			"Use a distinct directory for the declared no-skill baseline.",
		);
	const other = discoverEvaluation(
		dir,
		name,
		true,
		{
			bytes: 2 * 1024 * 1024,
			grades: { bytes: 2 * 1024 * 1024, remaining: 256 },
		},
		includeMaintainer ? skill.directory : undefined,
	);
	if (
		other.status !== "available" ||
		other.suiteSha256 !== suite.suiteSha256 ||
		other.results.status !== "inspected"
	)
		throw new Error("Comparison requires identical numbered suite files.");
	// The same suite fixes the IDs and rubric. Each inspected case has at most one grade.
	if (
		gradedCases !== suite.behavioralCases ||
		other.results.unchecked ||
		other.results.missing ||
		other.results.cases.length !== gradedCases
	)
		throw new Error(
			"Comparison requires complete coverage for the same executor on both sides.",
		);
	let baselinePassedExpectations = 0;
	for (const grade of other.results.cases) {
		if (grade.status !== "reported" || grade.model !== model)
			throw new Error(
				"Comparison requires complete valid grades for the same executor.",
			);
		baselinePassedExpectations += grade.passed;
	}
	if (includeMaintainer) {
		const result = {
			...maintainerScope,
			...counts,
			baselinePassedExpectations,
			...compareOutcomes(suite.maintainerOutcomes, other.maintainerOutcomes),
		};
		if (Buffer.byteLength(JSON.stringify(result, null, 2)) >= 65536)
			throw new Error("Comparison exceeds the 64 KiB reader limit");
		return result;
	}
	if (includeClaims || includeOutcomes) {
		const pair = {
			...counts,
			baselinePassedExpectations,
			claimReview: aggregate(results.claimReview, "the skill"),
			baselineClaimReview: aggregate(other.results.claimReview, "the baseline"),
		};
		if (!includeOutcomes) return { ...claimScope, ...pair };
		const left = outcomes(
			results.cases.filter((c) => c.status === "reported"),
			skill.bodySha256,
			suite.suiteSha256,
		);
		const right = outcomes(
			other.results.cases.filter((c) => c.status === "reported"),
			null,
			suite.suiteSha256,
		);
		if (left.defects.some((d, i) => d !== right.defects[i]))
			throw new Error(
				"Defect and clean control labels must match for each case.",
			);
		return {
			...outcomeScope,
			bodySha256: skill.bodySha256,
			...pair,
			outcomes: left.totals,
			baselineOutcomes: right.totals,
		};
	}
	return { ...pairedScope, ...counts, baselinePassedExpectations };
}

type Summary = ReturnType<typeof evaluationSummary>;
function valid(v: unknown, name: string): v is Summary {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const row = v as Record<string, unknown>;
	const custom = row.format === maintainerScope.format;
	const detailed = row.format === outcomeScope.format;
	const claims = detailed || row.format === claimScope.format;
	const paired = custom || claims || row.format === pairedScope.format;
	const counts = [
		"behavioralCases",
		"gradedCases",
		"passedExpectations",
		"totalExpectations",
		...(paired ? ["baselinePassedExpectations"] : []),
	] as const;
	const fields = [
		...Object.keys(scope),
		...(custom ? ["specSha256", "maintainerOutcomes"] : []),
		"skill",
		"model",
		"skillSha256",
		"suiteSha256",
		...counts,
		...(detailed ? ["outcomes", "baselineOutcomes", "bodySha256"] : []),
		...(claims ? ["claimReview", "baselineClaimReview"] : []),
	];
	if (
		Object.keys(row).length !== fields.length ||
		!fields.every((k) => Object.hasOwn(row, k))
	)
		return false;
	if (
		!Object.entries(
			custom
				? maintainerScope
				: detailed
					? outcomeScope
					: claims
						? claimScope
						: paired
							? pairedScope
							: scope,
		).every(([k, value]) => row[k] === value) ||
		row.skill !== name ||
		!publicModel(row.model)
	)
		return false;
	for (const digest of [
		row.skillSha256,
		row.suiteSha256,
		...(custom ? [row.specSha256] : []),
		...(detailed ? [row.bodySha256] : []),
	])
		if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
			return false;
	if (
		!counts.every(
			(key) => Number.isSafeInteger(row[key]) && Number(row[key]) >= 0,
		)
	)
		return false;
	const {
		behavioralCases,
		gradedCases,
		passedExpectations,
		totalExpectations,
	} = row as Summary;
	return (
		(!custom || validComparison(row.maintainerOutcomes, gradedCases)) &&
		(!claims ||
			(validAggregate(row.claimReview, gradedCases) &&
				validAggregate(row.baselineClaimReview, gradedCases))) &&
		(!detailed ||
			(validTotals(
				row.outcomes,
				gradedCases,
				(row.claimReview as ReturnType<typeof aggregate>).affected,
			) &&
				validTotals(
					row.baselineOutcomes,
					gradedCases,
					(row.baselineClaimReview as ReturnType<typeof aggregate>).affected,
				) &&
				row.outcomes.caught + row.outcomes.missed ===
					row.baselineOutcomes.caught + row.baselineOutcomes.missed)) &&
		gradedCases > 0 &&
		gradedCases <= behavioralCases &&
		gradedCases <= 256 &&
		behavioralCases <= 65536 &&
		totalExpectations <= 65536 &&
		totalExpectations >= gradedCases &&
		passedExpectations <= totalExpectations &&
		(!paired ||
			(gradedCases === behavioralCases &&
				Number(row.baselinePassedExpectations) <= totalExpectations))
	);
}

export function publishedSummary(
	root: string,
	name: string,
	sha256: string,
	evaluation: ReturnType<typeof discoverEvaluation>,
	budget: { bytes: number },
	bodySha256: string,
) {
	if (
		evaluation.status === "unsupported name" ||
		evaluation.status === "ambiguous"
	)
		return;
	const input = readJson(root, `evals/summaries/${name}.json`, budget);
	if (input.status === "not found") return;
	if (input.status !== "ok") return { status: input.status } as const;
	const row = input.value;
	if (!valid(row, name)) return { status: "invalid" } as const;
	if (evaluation.status !== "available" && evaluation.status !== "not found")
		return { status: "suite unreadable" } as const;
	if (
		row.skillSha256 !== sha256 ||
		(row.format === outcomeScope.format && row.bodySha256 !== bodySha256) ||
		(evaluation.status === "available" &&
			(row.suiteSha256 !== evaluation.suiteSha256 ||
				row.behavioralCases !== evaluation.behavioralCases))
	)
		return { status: "stale" } as const;
	if (
		row.format === maintainerScope.format &&
		evaluation.status === "available"
	) {
		const local = evaluation.maintainerOutcomes;
		if (
			local?.status !== "available" ||
			row.specSha256 !== local.specSha256 ||
			row.maintainerOutcomes.length !== local.rows.length ||
			row.maintainerOutcomes.some((r, i) => {
				const definition = local.rows[i];
				return (
					r.id !== definition.id ||
					r.requirement !== definition.requirement ||
					Object.keys(definition.counts).length !==
						Object.keys(r.skill.counts).length ||
					Object.keys(definition.counts).some(
						(k) => !Object.hasOwn(r.skill.counts, k),
					)
				);
			})
		)
			return { status: "invalid" } as const;
	}
	return {
		...row,
		status: "reported",
		suite: evaluation.status === "available" ? "matched" : "unavailable",
		trust: "unverified",
	} as const;
}
