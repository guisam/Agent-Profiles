import * as z from "zod";
import { hashRecord } from "./packages.ts";
import { parseSpecification } from "./skill-verification.ts";

const line = z
	.string()
	.min(1)
	.max(1000)
	.refine((s) => s.trim().length > 0 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s));
const result = z
	.strictObject({
		revision: line,
		attempts: z.int().positive(),
		failures: z.int().nonnegative(),
		excluded: z.int().nonnegative(),
	})
	.refine(
		(r) => r.excluded < r.attempts && r.failures <= r.attempts - r.excluded,
	);
const execution = z.strictObject({
	schema: z.literal(1),
	feedback: z.string().regex(/^[a-f0-9]{64}$/),
	observedAt: z.iso.datetime({ offset: true }),
	results: z
		.array(
			z.strictObject({
				id: line,
				outcome: z.enum(["pass", "fail", "unknown"]),
				observation: line,
				test: line.optional(),
			}),
		)
		.min(1),
});

type Context = {
	specification: string | null;
	binding: unknown;
	observation: { model?: string };
};
function executionContext({ specification, binding, observation }: Context) {
	if (!observation.model)
		throw new Error(
			"Include the observed model in feedback before recording execution evidence.",
		);
	const parsed = parseSpecification(specification ?? "");
	if (parsed.errors.length)
		throw new Error(
			"Execution evidence requires a structured specification. Check maintain verify.",
		);
	return {
		feedback: hashRecord("agent-profiles/execution-feedback/v1", [
			binding,
			observation,
		]),
		requirements: parsed.requirements,
	};
}

export function executionTemplate(context: Context) {
	const { feedback, requirements } = executionContext(context);
	return {
		source: "",
		environment: "",
		execution: {
			schema: 1,
			feedback,
			observedAt: "",
			results: requirements.map(({ id }) => ({
				id,
				outcome: "unknown",
				observation: "",
			})),
		},
	};
}

export function summarizeExecution(
	context: Context,
	run: z.infer<typeof execution>,
) {
	const { feedback, requirements } = executionContext(context);
	if (feedback !== run.feedback)
		throw new Error(
			"Execution evidence belongs to different feedback or files. Check the original run.",
		);
	const rules = new Map(requirements.map((r) => [r.id, r]));
	const outcomes = new Map<
		string,
		z.infer<typeof execution>["results"][number]["outcome"]
	>();
	for (const result of run.results) {
		const rule = rules.get(result.id);
		if (!rule) throw new Error("Unknown execution requirement ID");
		if (outcomes.has(result.id))
			throw new Error("Duplicate execution requirement ID");
		outcomes.set(result.id, result.outcome);
		if (result.test && !rule.tests.includes(result.test))
			throw new Error(`Test not mapped to ${result.id}`);
	}

	return requirements.map(({ id }) => ({
		id,
		outcome: outcomes.get(id) ?? "unknown",
		reported: outcomes.has(id),
	}));
}

const submission = z
	.strictObject({
		source: line,
		environment: line,
		reproduction: line,
		acceptance: line,
		baseline: result,
		candidate: result,
		regressions: line,
		accessChanges: line,
		cost: line,
	})
	.partial();

export function contributorEvidence(input: unknown, optedIn = false) {
	const parsed = submission
		.extend({ execution: execution.optional() })
		.safeParse(input === undefined ? {} : input);
	if (!parsed.success)
		throw new Error(
			`Invalid contributor evidence at ${parsed.error.issues[0].path.join(".") || "root"}. Check fields against the example.`,
		);
	const claims = parsed.data;
	if (claims.execution && (!claims.source || !claims.environment))
		throw new Error(
			"Execution evidence requires a redacted source and environment.",
		);
	const missing = (
		claims.execution
			? ["source", "environment", "cost", "accessChanges"]
			: Object.keys(submission.shape)
	).filter((k) => !Object.hasOwn(claims, k));
	const request = optedIn
		? [
				"Thanks for sharing your work.",
				missing.length
					? `Could you add any available details for these fields: ${missing.join(", ")}?`
					: "Could you confirm any remaining limitations?",
				claims.execution
					? "Please share only existing redacted observations. Mark uncertain results unknown. No new paid runs needed."
					: "Existing links or a redacted counterexample are welcome. For each version, include the revision, total attempts, failures among included attempts and exclusions. Please omit private data and mark unknowns. No new paid runs needed.",
			].join(" ")
		: "Would you be open to a short follow-up about the evidence for this change? Existing redacted results are welcome. No new runs needed.";
	return {
		status:
			input === undefined ? "not supplied" : "contributor reported, unverified",
		claims,
		missing,
		outreach: {
			kind: optedIn ? "follow-up" : "invitation",
			draft: request,
			delivery: "manual only",
		},
	};
}
