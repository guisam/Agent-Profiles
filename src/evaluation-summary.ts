import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { discoverEvaluation, readJson } from "./evaluation-preview.ts";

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
			name: string;
			sha256: string;
			evaluation?: ReturnType<typeof discoverEvaluation>;
		}[];
	},
	name: string,
	model?: string,
	baseline?: string,
) {
	if (!publicModel(model))
		throw new Error("Choose an explicit public executor ID with --model");
	const skill = report.skills.find((s) => s.name === name);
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
	const other = discoverEvaluation(dir, name, true, {
		bytes: 2 * 1024 * 1024,
		grades: { bytes: 2 * 1024 * 1024, remaining: 256 },
	});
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
	return { ...pairedScope, ...counts, baselinePassedExpectations };
}

type Summary = ReturnType<typeof evaluationSummary>;
function valid(v: unknown, name: string): v is Summary {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const row = v as Record<string, unknown>;
	const paired = row.format === pairedScope.format;
	const counts = [
		"behavioralCases",
		"gradedCases",
		"passedExpectations",
		"totalExpectations",
		...(paired ? ["baselinePassedExpectations"] : []),
	] as const;
	const fields = [
		...Object.keys(scope),
		"skill",
		"model",
		"skillSha256",
		"suiteSha256",
		...counts,
	];
	if (
		Object.keys(row).length !== fields.length ||
		!fields.every((k) => Object.hasOwn(row, k))
	)
		return false;
	if (
		!Object.entries(paired ? pairedScope : scope).every(
			([k, value]) => row[k] === value,
		) ||
		row.skill !== name ||
		!publicModel(row.model)
	)
		return false;
	for (const digest of [row.skillSha256, row.suiteSha256])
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
		(evaluation.status === "available" &&
			(row.suiteSha256 !== evaluation.suiteSha256 ||
				row.behavioralCases !== evaluation.behavioralCases))
	)
		return { status: "stale" } as const;
	return {
		...row,
		status: "reported",
		suite: evaluation.status === "available" ? "matched" : "unavailable",
		trust: "unverified",
	} as const;
}
