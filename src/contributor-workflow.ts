import { formatGuidance, guidance } from "./contribution-guidance.ts";
import {
	draftFeedback,
	prepareReview,
	reviewSummary,
} from "./skill-feedback.ts";

const nextSteps = {
	triage:
		"Read the cited rules and decisions first. Choose --route issue for a permitted, reproducible problem, personal for a preference or declined idea, or evidence for an uncertain report.",
	personal:
		"Keep the preference local. Compare the same example with and without the change and check for lost behavior. No variant was installed.",
	issue:
		"Check for duplicates and confirm the library accepts this report. Redact the draft and adapt it to the issue template before sharing.",
	evidence:
		"Gather existing redacted examples and revision IDs. Record failures, attempts and exclusions per version when available. Leave unknowns open. No paid reruns needed.",
};

export function contribute(
	root: string,
	input: unknown,
	options: { route?: string; issues?: string; evidence?: unknown } = {},
) {
	const route = options.route ?? "triage";
	if (!Object.hasOwn(nextSteps, route))
		throw new Error("Choose --route triage, issue, personal or evidence");
	const feedback = draftFeedback(root, input, true);
	const review = prepareReview(root, feedback, { evidence: options.evidence });
	const o = feedback.observation;
	const topic = [
		o.skill.split("/").at(-1),
		o.observed,
		o.proposal ?? o.expected,
	]
		.map((s) => s?.slice(0, 330))
		.join(" ");
	const prior = guidance(root, topic, options.issues);
	const summary = reviewSummary(review);
	const target = [
		o.client,
		o.clientVersion,
		o.model ?? "model unknown",
		o.effort,
	]
		.filter(Boolean)
		.join(" / ");
	const { claims } = review.contributor;
	const reported = [
		...(claims.source ? [`Evidence source: ${claims.source}`] : []),
		...(claims.baseline ? [`Before: ${summary.Before}`] : []),
		...(claims.candidate ? [`After: ${summary.After}`] : []),
		...(claims.regressions ? [`Regressions: ${claims.regressions}`] : []),
		...(claims.accessChanges
			? [`Access changes: ${claims.accessChanges}`]
			: []),
		...(summary.Passed
			? [
					`Requirements: ${summary.Passed}`,
					`Failed: ${summary.Failed}`,
					`Unknown: ${summary.Unknown}`,
				]
			: []),
	];
	const draft =
		route === "issue"
			? [
					`Problem report for ${o.skill}`,
					`Environment: ${target}`,
					`Steps: ${o.steps}`,
					`Observed: ${o.observed}`,
					`Expected: ${o.expected}`,
					...(o.evidence ? [`Source: ${o.evidence}`] : []),
					...(reported.length
						? ["Contributor observations (unverified)", ...reported]
						: []),
				]
			: route === "personal"
				? [
						`Local preference for ${o.skill} on ${target}`,
						`Try: ${o.proposal ?? o.expected}`,
						`Check: ${o.steps}`,
						`Expected: ${o.expected}`,
					]
				: [];
	return {
		route,
		guidance: prior,
		target,
		skill: o.skill,
		evidence: {
			status: review.contributor.status,
			missing: review.contributor.missing,
			before: summary.Before,
			after: summary.After,
			regressions: summary.Regressions,
		},
		security: summary.Security,
		next: nextSteps[route as keyof typeof nextSteps],
		draft: draft.length ? draft.map((line) => `    ${line}`).join("\n") : null,
	};
}

export function formatContribution(result: ReturnType<typeof contribute>) {
	const e = result.evidence;
	return [
		formatGuidance(result.guidance),
		`${result.skill} / ${result.target}`,
		`Contributor evidence: ${e.status}`,
		`Before: ${e.before}`,
		`After: ${e.after}`,
		`Regressions: ${e.regressions}`,
		`Optional evidence gaps: ${e.missing.join(", ") || "none reported"}`,
		`Security: ${result.security}`,
		result.next,
		...(result.draft
			? ["Local draft only. Nothing posted.", "", result.draft]
			: []),
	].join("\n");
}
