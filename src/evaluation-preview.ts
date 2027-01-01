import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { summarizeOutcomes } from "./evaluation-outcomes.ts";
import { errorCode, readBounded, safePath } from "./files.ts";

function nonempty(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function prompts(value: unknown, behavioral = false) {
	if (!Array.isArray(value)) return false;
	return value.every(
		(row) =>
			nonempty(row?.prompt) &&
			(!behavioral ||
				(Array.isArray(row.expectations) &&
					row.expectations.length > 0 &&
					row.expectations.every(nonempty))),
	);
}

export function validEvaluationId(id: string) {
	return /^[a-z0-9][a-z0-9_-]{0,127}$/.test(id);
}
export function discoverEvaluation(
	root: string,
	name: string,
	unique: boolean,
	budget: Budget,
	skillDirectory?: string,
) {
	if (!unique) return { status: "ambiguous" } as const;
	if (!validEvaluationId(name)) return { status: "unsupported name" } as const;
	const source = `evals/cases/${name}.json`;
	const input = readJson(root, source, budget);
	if (input.status !== "ok") return input;
	const invalid = { status: "invalid", source } as const;
	const suite = input.value;
	if (!object(suite) || suite.skill_name !== name) return invalid;
	const { evals = [], trigger = {} } = suite;
	if (!object(trigger) || !Array.isArray(evals)) return invalid;
	const { positive = [], negative = [] } = trigger;
	if (
		!prompts(evals, true) ||
		!prompts(positive) ||
		!prompts(negative) ||
		!Array.isArray(positive) ||
		!Array.isArray(negative) ||
		!(evals.length + positive.length + negative.length)
	)
		return invalid;
	const suiteSha256 = createHash("sha256").update(input.bytes).digest("hex");
	const reviews: { model: string; review: unknown }[] = [];
	const results = discoverGrades(root, name, evals, budget, reviews);
	const maintainerOutcomes =
		skillDirectory && suite.outcome_definitions !== undefined
			? results.status !== "inspected"
				? ({ status: "numbered cases required" } as const)
				: summarizeOutcomes(
						root,
						skillDirectory,
						suite.outcome_definitions,
						suiteSha256,
						evals.length,
						reviews,
						budget,
					)
			: undefined;
	return {
		status: "available",
		suiteSha256,
		...(maintainerOutcomes ? { maintainerOutcomes } : {}),
		source,
		behavioralCases: evals.length,
		positiveTriggers: positive.length,
		negativeTriggers: negative.length,
		results,
	} as const;
}

type Budget = { bytes: number; grades: { bytes: number; remaining: number } };
function object(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readJson(
	root: string,
	source: string,
	budget: { bytes: number },
) {
	let bytes: Buffer;
	try {
		const stat = lstatSync(safePath(root, source));
		if (!stat.isFile() || stat.size > 65536)
			return { status: "unreadable", source } as const;
		if (stat.size > budget.bytes)
			return { status: "limit reached", source } as const;
		bytes = readBounded(root, source);
		budget.bytes -= bytes.length;
	} catch (error) {
		return errorCode(error) === "ENOENT"
			? ({ status: "not found" } as const)
			: ({ status: "unreadable", source } as const);
	}
	const invalid = { status: "invalid", source } as const;
	try {
		const value: unknown = JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(bytes),
		);

		return { status: "ok", value, bytes } as const;
	} catch {
		return invalid;
	}
}

type Case = { id?: unknown; expectations: string[] };
function discoverGrades(
	root: string,
	name: string,
	evals: Case[],
	budget: Budget,
	reviews: { model: string; review: unknown }[],
) {
	if (!evals.length) return { status: "no behavioral cases" } as const;
	if (evals.some((e) => !Number.isSafeInteger(e.id)))
		return { status: "missing or invalid case IDs" } as const;
	if (new Set(evals.map((e) => e.id)).size !== evals.length)
		return { status: "ambiguous case IDs" } as const;
	const cases = [];
	const claims = {
		assessed: 0,
		affected: 0,
		contradicted: 0,
		insufficientEvidence: 0,
		invalid: 0,
		total: evals.length,
	};
	let missing = 0,
		unchecked = 0;
	for (const e of evals) {
		if (budget.grades.remaining <= 0) {
			unchecked++;
			continue;
		}
		budget.grades.remaining--;
		const source = `evals/results/${name}.eval-${e.id}.grading.json`;
		const input = readJson(root, source, budget.grades);
		if (input.status === "not found") {
			missing++;
			continue;
		}
		if (input.status !== "ok") {
			cases.push(input);
			continue;
		}
		const grade = validateGrade(input.value, e.expectations);
		if (!grade) {
			cases.push({ source, status: "invalid" } as const);
			continue;
		}
		reviews.push({
			model: grade.model,
			review: object(input.value) ? input.value.outcome_review : undefined,
		});
		const review = grade.claimReview;
		if (review.status === "invalid") claims.invalid++;
		if (review.status === "assessed") {
			claims.assessed++;
			if (review.contradicted + review.insufficientEvidence > 0)
				claims.affected++;
			claims.contradicted += review.contradicted;
			claims.insufficientEvidence += review.insufficientEvidence;
		}
		cases.push({ source, status: "reported", ...grade } as const);
	}
	return {
		status: "inspected",
		claimReview:
			claims.assessed === 0
				? ({
						status: "unassessed",
						assessed: 0,
						total: claims.total,
						invalid: claims.invalid,
					} as const)
				: ({
						...claims,
						status: claims.assessed === claims.total ? "complete" : "partial",
					} as const),

		missing,
		unchecked,
		cases,
		revision: "unverified",
		baseline: "unknown",
	} as const;
}

function validateGrade(value: unknown, rubric: string[]) {
	if (!object(value)) return;
	const { expectations, summary, run } = value;
	if (
		!Array.isArray(expectations) ||
		expectations.length !== rubric.length ||
		!object(summary)
	)
		return;
	const seen = new Set<number>();
	let passed = 0;
	for (const item of expectations) {
		if (!object(item)) return;
		const { id, text, evidence } = item;
		if (
			typeof id !== "number" ||
			!Number.isInteger(id) ||
			id < 1 ||
			id > rubric.length ||
			seen.has(id) ||
			text !== rubric[id - 1] ||
			!nonempty(evidence) ||
			typeof item.passed !== "boolean"
		)
			return;
		seen.add(id);
		if (item.passed) passed++;
	}
	const total = rubric.length;
	if (
		summary.passed !== passed ||
		summary.total !== total ||
		summary.failed !== total - passed ||
		summary.pass_rate !== passed / total
	)
		return;
	const claimReview = reviewCounts(value.claim_review);
	const outcome = value.review_outcome;
	const meta = object(run) ? run : {};
	const model = meta.executor_model;
	const timestamp = meta.timestamp;
	return {
		passed,
		total,
		claimReview,
		reviewOutcome: parseOutcome(outcome, claimReview),
		model:
			typeof model === "string" &&
			/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(model)
				? model
				: "unknown",
		timestamp:
			typeof timestamp === "string" &&
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp) &&
			Number.isFinite(Date.parse(timestamp)) &&
			new Date(timestamp).toISOString() === timestamp
				? timestamp
				: "unknown",
	};
}

// Only verdict counts leave the private grading record.
function reviewCounts(review: unknown) {
	if (review === undefined) return { status: "unassessed" } as const;
	const invalid = { status: "invalid" } as const;
	if (
		!object(review) ||
		review.complete !== true ||
		!Array.isArray(review.findings) ||
		Object.keys(review).length !== 2
	)
		return invalid;
	const seen = new Set<string>();
	let contradicted = 0,
		insufficientEvidence = 0;
	for (const finding of review.findings) {
		if (
			!object(finding) ||
			!nonempty(finding.claim) ||
			!nonempty(finding.reason) ||
			Object.keys(finding).length !== 3
		)
			return invalid;
		const key = finding.claim.trim().replace(/\s+/g, " ");
		if (seen.has(key)) return invalid;
		seen.add(key);
		if (finding.category === "contradicted") contradicted++;
		else if (finding.category === "insufficient-evidence")
			insufficientEvidence++;
		else return invalid;
	}
	return { status: "assessed", contradicted, insufficientEvidence } as const;
}

export function parseOutcome(
	value: unknown,
	review: ReturnType<typeof reviewCounts>,
) {
	if (value === undefined) return;
	if (!object(value) || review.status !== "assessed") return null;
	const { bodySha256, suiteSha256, result, severity, reviewSeconds } = value;
	if (
		(bodySha256 !== null &&
			(typeof bodySha256 !== "string" || !/^[a-f0-9]{64}$/.test(bodySha256))) ||
		typeof suiteSha256 !== "string" ||
		!/^[a-f0-9]{64}$/.test(suiteSha256) ||
		(result !== "caught" &&
			result !== "missed" &&
			result !== "falseAlarm" &&
			result !== "clear") ||
		(severity !== "major" && severity !== "minor" && severity !== "none") ||
		(severity === "none") !==
			(review.contradicted + review.insufficientEvidence === 0) ||
		(reviewSeconds !== null &&
			(typeof reviewSeconds !== "number" ||
				!Number.isSafeInteger(reviewSeconds) ||
				reviewSeconds < 0 ||
				reviewSeconds > 86400))
	)
		return null;
	return { bodySha256, suiteSha256, result, severity, reviewSeconds } as const;
}
