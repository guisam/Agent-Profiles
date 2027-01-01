import { readBounded } from "./files.ts";
import { previewSkills } from "./skill-preview.ts";
import { parseSpecification } from "./skill-verification.ts";

export function outcomeGuide(root: string, id: string) {
	const report = previewSkills(root, id, undefined, "evaluation");

	const skill = report.skills.find((s) => s.match);

	if (!skill || report.matched !== 1)
		throw new Error("Use a unique evaluation ID from library preview.");

	const suite = skill.evaluation;

	const specPath =
		skill.directory === "."
			? "SPECIFICATION.md"
			: `${skill.directory}/SPECIFICATION.md`;

	const spec = parseSpecification(
		readBounded(report.root, specPath).toString("utf8"),
	);

	if (spec.errors.length)
		throw new Error("Check SPECIFICATION.md with maintain verify first.");

	const file = `evals/cases/${id}.json`;

	const requirements = spec.requirements.map((r) => r.id);

	const start = { file, requirements, mode: "read-only" };

	if (suite?.status !== "available" || !suite.maintainerOutcomes) {
		return {
			...start,
			step: "define",
			instructions:
				"Add outcome_definitions to the numbered suite without replacing existing fields. Adapt the draft to a real decision, include contrasting examples, and run this guide again. Use follow_up for scripted replies.",
			draft: {
				outcome_definitions: [
					{
						id: "decision",
						requirement: requirements[0],
						definition: "Did the response preserve the required decision?",
						labels: [
							{
								id: "preserved",
								example: "The answer keeps the agreed constraint.",
							},
							{
								id: "lost",
								example: "The answer silently drops the constraint.",
							},
						],
					},
				],
			},
		};
	}

	const outcomes = suite.maintainerOutcomes;

	if (outcomes.status !== "available")
		throw new Error(
			`Check ${file}: ${outcomes.status}. Use unique outcome IDs, known requirement IDs and 2-16 labels with examples per outcome.`,
		);

	return {
		...start,
		step: "rate",
		instructions:
			"Review each saved answer. Merge the draft into each existing grading file, preserving other fields. Replace unassessed with a label and source (observed, elicited or volunteered), or inapplicable without a source. Never refresh stale ratings without reviewing again.",
		files:
			suite.results.status === "inspected"
				? suite.results.cases.flatMap((c) =>
						c.status === "reported" ? [c.source] : [],
					)
				: [],
		choices: outcomes.rows.map((row) => ({
			id: row.id,
			requirement: row.requirement,
			labels: Object.keys(row.counts),
		})),
		example: {
			label: Object.keys(outcomes.rows[0].counts)[0],
			source: "observed",
		},
		draft: {
			outcome_review: {
				suiteSha256: suite.suiteSha256,
				specSha256: outcomes.specSha256,
				ratings: Object.fromEntries(
					outcomes.rows.map((r) => [r.id, { label: "unassessed" }]),
				),
			},
		},
		verify: "library preview <directory> --json",
		share: `library evaluation-summary <directory> ${id} --model <executor> --baseline <no-skill-directory> --include-maintainer-outcomes`,
	};
}
