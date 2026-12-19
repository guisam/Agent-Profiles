import * as z from "zod";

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
	const parsed = submission.safeParse(input === undefined ? {} : input);
	if (!parsed.success)
		throw new Error(
			"Invalid contributor evidence. Check fields and counts against the example. Omit unknown fields.",
		);
	const claims = parsed.data;
	const missing = Object.keys(submission.shape).filter(
		(k) => !Object.hasOwn(claims, k),
	);
	const request = optedIn
		? [
				"Thanks for sharing your work.",
				missing.length
					? `Could you add any available details for these fields: ${missing.join(", ")}?`
					: "Could you confirm the comparison and any remaining limitations?",
				"Existing links or a redacted counterexample are welcome. For each version, include the revision, total attempts, failures among included attempts and exclusions. Please omit private data and mark unknowns. No new paid runs needed.",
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
