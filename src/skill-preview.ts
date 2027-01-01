import { safe } from "./preview-text.ts";

export { safe } from "./preview-text.ts";

import { createHash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { text } from "./content-diff.ts";
import { discoverEvaluation, validEvaluationId } from "./evaluation-preview.ts";
import { publishedSummary } from "./evaluation-summary.ts";
import {
	hashTree,
	type PackageFile,
	readSkillTree,
	validatePackageFiles,
} from "./packages.ts";
import { mapping, parseYaml, skillMetadata } from "./resolve.ts";
import { securitySignals } from "./skill-security.ts";

function inspect(
	root: string,
	directory: string,
	budget: { members: number; bytes: number },
) {
	const files = readSkillTree({ root: directory, approvedRoot: root, budget });
	return inspectSkillFiles(
		path.relative(root, directory).split(path.sep).join("/") || ".",
		files,
		path.join(directory, "SKILL.md"),
	);
}
export function inspectSkillFiles(
	directory: string,
	files: PackageFile[],
	display = `${directory}/SKILL.md`,
) {
	const entry = files.find((f) => f.path === "SKILL.md");
	if (!entry) throw new Error("Missing SKILL.md");
	const body = text(entry.bytes);
	const header = body && /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
	if (!body || !header)
		throw new Error("Expected UTF-8 SKILL.md with YAML frontmatter");
	if (entry.bytes.length > 1024 * 1024) throw new Error("Large skill");
	const metadata = skillMetadata("unused", "preview", entry.bytes, display);
	const fields = mapping(parseYaml(header[1]), "frontmatter");
	const config = files.find((f) => f.path === "agents/openai.yaml");
	const policy =
		config &&
		mapping(parseYaml(text(config.bytes) ?? ""), "agents/openai.yaml").get(
			"policy",
		);
	const explicitOnly: string[] = [];
	if (fields.get("disable-model-invocation") === true)
		explicitOnly.push("disable-model-invocation");
	if (
		policy !== undefined &&
		mapping(policy, "policy").get("allow_implicit_invocation") === false
	)
		explicitOnly.push("agents/openai.yaml");
	const instructions = body.slice(header[0].length);
	const references = [
		...new Set(
			[
				...instructions.matchAll(
					/\b(?:call|invoke|use)\s+(?:the\s+)?skill\s+tool\s+(?:with\s+)?["'`]?([\w-]+)/gi,
				),
			].map((m) => m[1]),
		),
	];
	if (references.length > 128) throw new Error("Too many skill references");
	const requirements: string[] = [];
	if (/\bskill\s+tool\b/i.test(instructions)) requirements.push("Skill tool");
	if (/\bsub[- ]?agents?\b/i.test(instructions)) requirements.push("subagents");
	if (
		["hooks", "model", "effort", "context", "agent"].some((key) =>
			fields.has(key),
		)
	)
		requirements.push("native host configuration");
	if (/!`|^```!|\$ARGUMENTS|\$\{|^@\S+/m.test(instructions))
		requirements.push("native expansion");
	if (fields.has("allowed-tools"))
		requirements.push("allowed-tools declaration");
	let manifest = null;
	if (files.some((f) => f.path === "package.yaml")) {
		const checked = validatePackageFiles(files).manifest;
		if (checked.package.type !== "skill" || checked.entrypoint !== "SKILL.md")
			throw new Error("Expected a skill manifest targeting SKILL.md");
		manifest = checked;
	}
	return {
		...metadata,
		compatibility: ["claude", "codex", "gemini"].map((client) => {
			const hosts = manifest?.behavior.hosts ?? [];
			const checks: string[] = [];
			if (explicitOnly.length)
				checks.push(
					client === "claude" &&
						explicitOnly.includes("disable-model-invocation")
						? "check manual invocation"
						: client === "codex" && explicitOnly.includes("agents/openai.yaml")
							? "check explicit selection"
							: "verify explicit-only behavior",
				);
			if (requirements.includes("Skill tool"))
				checks.push("verify skill delegation");
			if (requirements.includes("subagents"))
				checks.push("verify subagent permission");
			if (client === "gemini")
				checks.push("verify native discovery separately");
			return {
				client,
				status:
					hosts.length && !hosts.includes(client)
						? "outside declared hosts"
						: "unverified",
				checks,
			};
		}),
		directory,
		sha256: hashTree(files),
		bodySha256: createHash("sha256").update(entry.bytes).digest("hex"),
		manifest,
		explicitOnly,
		requirements,
		references,
		findings: files
			.map((f) => ({ path: f.path, signals: securitySignals(f.path, f.bytes) }))
			.filter((f) => f.signals.length),
	};
}

// Do not derive paths by slugifying a label or falling back from a missing suite.
function evaluationId(skill: Pick<Skill, "name" | "directory">) {
	if (validEvaluationId(skill.name)) return skill.name;
	if (/[\\/]/.test(skill.name)) return null;
	const folder = path.posix.basename(skill.directory);
	return validEvaluationId(folder) ? folder : null;
}

export function previewSkills(
	input: string,
	query = "",
	revision?: string,
	exactName: boolean | "evaluation" = false,
) {
	if (!input.trim() || (revision !== undefined && !revision.trim()))
		throw new Error("Expected a nonempty directory and revision label");
	const root = path.resolve(input);
	const budget = { members: 4096, bytes: 16 * 1024 * 1024 };
	const skills: ReturnType<typeof inspect>[] = [];
	function discover(dir: string, depth: number) {
		if (depth > 12)
			throw new Error("Preview depth exceeded. Select a smaller source");
		const stat = lstatSync(dir);
		if (stat.isSymbolicLink() || !stat.isDirectory())
			throw new Error(
				"Preview requires a directory without links or junctions",
			);
		const entries = readdirSync(dir, { withFileTypes: true });
		if (entries.some((e) => e.name === "SKILL.md")) {
			try {
				skills.push(inspect(root, dir, budget));
			} catch (error) {
				if (budget.members < 0 || budget.bytes < 0) throw error;
				throw new Error(
					"Cannot preview " +
						safe(path.relative(root, dir) || ".") +
						". Check skill metadata, package manifest and file safety.",
				);
			}
			return;
		}
		budget.members -= entries.length;
		if (budget.members < 0)
			throw new Error("Preview entry limit exceeded. Choose a smaller source");
		for (const e of entries) {
			if (e.name.startsWith(".") || e.name === "node_modules") continue;
			if (e.isSymbolicLink())
				throw new Error("Preview refuses links or junctions");
			if (e.isDirectory()) discover(path.join(dir, e.name), depth + 1);
		}
	}
	discover(root, 0);
	const idCounts = new Map<string, number>();
	for (const skill of skills) {
		const id = evaluationId(skill);
		if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
	}
	const matches = skills.filter((s) =>
		exactName === "evaluation"
			? evaluationId(s) === query
			: exactName
				? s.name === query
				: [s.name, s.description, s.directory].some((v) =>
						v?.toLowerCase().includes(query.trim().toLowerCase()),
					),
	);
	// Keep referenced skills in a filtered report so their own requirements stay visible.
	const byName = new Map<string, typeof skills>();
	for (const skill of skills) {
		const group = byName.get(skill.name) ?? [];
		group.push(skill);
		byName.set(skill.name, group);
	}
	const selected = new Set(matches);
	for (const s of selected)
		for (const name of s.references)
			for (const peer of byName.get(name) ?? []) selected.add(peer);
	const summaryBudget = { bytes: 2 * 1024 * 1024 };
	const evaluationBudget = {
		bytes: 2 * 1024 * 1024,
		grades: { bytes: 2 * 1024 * 1024, remaining: 256 },
	};
	return previewReport(
		root,
		revision,
		skills.length,
		matches,
		selected,
		byName,
		(skill) => {
			const id = evaluationId(skill);
			const name = id ?? "";
			const evaluation = discoverEvaluation(
				root,
				name,
				id === null || idCounts.get(id) === 1,
				evaluationBudget,
				skill.directory,
			);
			return {
				evaluationId: id,
				evaluation,
				publishedSummary: publishedSummary(
					root,
					name,
					skill.sha256,
					evaluation,
					summaryBudget,
					skill.bodySha256,
				),
			};
		},
	);
}
type Skill = ReturnType<typeof inspectSkillFiles>;
export function previewReport(
	root: string,
	revision: string | undefined,
	discovered: number,
	matches: Skill[],
	selected: Set<Skill>,
	byName: Map<string, { directory: string }[]>,
	evidence?: (skill: Omit<Skill, "references">) => {
		evaluationId: string | null;
		evaluation: ReturnType<typeof discoverEvaluation>;
		publishedSummary: ReturnType<typeof publishedSummary>;
	},
) {
	return {
		root,
		reportedRevision: revision ?? null,
		discovered,
		matched: matches.length,
		scope:
			"Static local preview. Source labels and declarations are unverified. No installation, execution or client probes.",
		skills: [...selected].map(({ references, ...s }) => ({
			...s,
			...evidence?.(s),
			match: matches.some((m) => m.directory === s.directory),
			dependencies: references.map((name) => ({
				name,
				locations: (byName.get(name) ?? []).map((other) => other.directory),
			})),
		})),
	};
}

export function formatPreview(result: ReturnType<typeof previewSkills>) {
	const lines = [
		result.scope,
		`Source: ${safe(result.root)}`,
		`Revision (reported): ${safe(result.reportedRevision ?? "unknown")}`,
		`${result.matched} matched of ${result.discovered} discovered`,
	];
	for (const s of result.skills) {
		lines.push(
			"",
			(s.match ? "Skill: " : "Referenced skill: ") +
				safe(s.name) +
				" (" +
				safe(s.directory) +
				")",
			safe(s.description ?? ""),
			`SHA-256: ${s.sha256}`,
		);
		if (s.evaluationId && s.evaluationId !== s.name)
			lines.push(`Evaluation ID: ${s.evaluationId}`);
		const suite = s.evaluation;
		const shared = s.publishedSummary;
		const sharedOnly =
			shared?.status === "reported" &&
			shared.format === "ap-evaluation-summary-v5" &&
			suite?.status === "available" &&
			suite.results.status === "inspected" &&
			suite.results.missing === suite.behavioralCases;
		if (!sharedOnly && s.evaluationId && suite?.status === "available")
			lines.push(
				`Draft local maintainer outcomes: library outcome-guide <directory> ${s.evaluationId}`,
			);
		if (suite)
			lines.push(
				suite.status === "available"
					? `Evaluation: ${suite.source} — ${suite.behavioralCases} behavioral case${suite.behavioralCases === 1 ? "" : "s"}, ${suite.positiveTriggers} positive and ${suite.negativeTriggers} negative trigger prompts.`
					: `Evaluation (evals/cases): ${suite.status}`,
			);
		if (sharedOnly)
			lines.push("No local grades supplied. Showing the shared comparison.");
		else if (suite?.status === "available") {
			const outcomes = suite.maintainerOutcomes;
			if (outcomes?.status === "available") {
				lines.push(
					`Maintainer outcomes (reported, ${outcomes.model ?? "no grades"}). Specification SHA-256: ${outcomes.specSha256}. Suite SHA-256: ${suite.suiteSha256}`,
				);
				for (const row of outcomes.rows) {
					const counts = Object.entries(row.counts)
						.map(([label, n]) => `${label} ${n}`)
						.join(", ");
					lines.push(
						`  ${row.id} (${row.requirement}): ${row.assessed} of ${suite.behavioralCases} assessed. ${counts}. Sources: ${row.sources.elicited} elicited, ${row.sources.volunteered} volunteered, ${row.sources.observed} observed. ${row.unassessed} unassessed, ${row.inapplicable} inapplicable, ${row.invalid} invalid, ${row.stale} stale.`,
					);
				}
			} else if (outcomes)
				lines.push(`Maintainer outcomes: ${outcomes.status}`);
			const results = suite.results;
			if (results.status !== "inspected")
				lines.push(`Results not assessed: ${results.status}`);
			else {
				lines.push(
					`Local grading files: ${results.cases.filter((c) => c.status === "reported").length} reported, ${results.missing} missing, ${results.unchecked} unchecked. Skill revision unverified, baseline unknown.`,
				);
				const review = results.claimReview;
				lines.push(
					`Local claim review (${review.status}): ${review.assessed} of ${review.total} cases assessed` +
						(review.status !== "unassessed"
							? `, ${review.affected} affected, ${review.contradicted} contradicted, ${review.insufficientEvidence} insufficient evidence`
							: "") +
						(review.invalid ? `, ${review.invalid} invalid reviews` : ""),
				);
				for (const c of results.cases) {
					if (c.status !== "reported") {
						lines.push(`  ${c.source}: ${c.status}`);
						continue;
					}
					const flags = c.claimReview;
					const note =
						flags.status === "assessed"
							? `${flags.contradicted} contradicted, ${flags.insufficientEvidence} insufficient evidence`
							: flags.status;
					lines.push(
						`  ${c.source}: ${c.passed} of ${c.total} expectations passed (reported), executor ${c.model}, ${c.timestamp}. Claim review: ${note}`,
					);
				}
			}
		}
		if (shared)
			lines.push(
				shared.status === "reported"
					? `Shared report (unverified): ${shared.model}, ${shared.gradedCases} of ${shared.behavioralCases} cases graded, ${shared.passedExpectations} of ${shared.totalExpectations} expectations passed. Suite ${shared.suite}. ${shared.format === "ap-evaluation-summary-v4" ? "Tested hashes declared by reviewer." : "Tested revision unverified."} ${shared.baseline === "unknown" ? "Baseline unknown." : formatBaseline(shared)}`
					: `Shared report: ${shared.status}`,
			);
		if (shared?.status === "reported" && shared.baseline !== "unknown") {
			if (shared.format === "ap-evaluation-summary-v4") {
				const describe = (t: typeof shared.outcomes) =>
					`${t.caught} caught, ${t.missed} missed. Clean controls with a spurious finding: ${t.falseAlarm} of ${t.clear + t.falseAlarm}. Unsupported claims by worst impact per response: ${t.major} major, ${t.minor} minor. Follow-up time: ${t.timed ? `${t.reviewSeconds}s across ${t.timed} of ${shared.gradedCases} responses` : "unmeasured"}.`;
				lines.push(
					"Consequential defect cases (reviewer reported). A spurious finding can occur even with a correct merge decision.",
					`Skill: ${describe(shared.outcomes)}`,
					`No skill: ${describe(shared.baselineOutcomes)}`,
					`Matched SKILL.md SHA-256: ${shared.bodySha256}`,
					"Suite SHA-256: " +
						shared.suiteSha256 +
						(shared.suite === "matched"
							? " (matched local cases)"
							: " (cases unavailable, request matching suite)"),
					`Suite file: evals/cases/${shared.skill}.json. Hashes identify content only. Execution and delivery unverified.`,
				);
			}
			if (shared.format === "ap-evaluation-summary-v5") {
				lines.push(
					`Shared maintainer outcomes (unverified). Specification SHA-256: ${shared.specSha256}. Suite SHA-256: ${shared.suiteSha256}.`,
				);
				for (const row of shared.maintainerOutcomes) {
					const display = (side: typeof row.skill) =>
						`${Object.entries(side.counts)
							.map(([key, n]) => `${key} ${n}`)
							.join(
								", ",
							)} (${side.sources.elicited} elicited, ${side.sources.volunteered} volunteered, ${side.sources.observed} observed)`;
					lines.push(
						`  ${row.id} (${row.requirement}): ${row.assessed} of ${shared.gradedCases} assessed, ${row.inapplicable} inapplicable. Skill: ${display(row.skill)}. No skill: ${display(row.baseline)}.`,
					);
				}
			} else if ("claimReview" in shared) {
				const describe = (r: typeof shared.claimReview) =>
					`${r.affected} of ${r.assessed} affected (${r.contradicted} contradicted, ${r.insufficientEvidence} insufficient evidence)`;
				lines.push(
					`Shared claim review: skill ${describe(shared.claimReview)}. Baseline ${describe(shared.baselineClaimReview)}. Affected counts responses. Categories count individual claims, so one response can contribute multiple flags.`,
				);
			} else lines.push("Claim counts not shared.");
		}
		if (s.manifest) {
			const { package: pkg, behavior } = s.manifest;
			lines.push(
				"Declared: " +
					safe(
						pkg.name +
							"@" +
							pkg.version +
							" · " +
							behavior.delivery +
							" · hosts " +
							(behavior.hosts.join(", ") || "unspecified") +
							" · effects " +
							(behavior.effects.join(", ") || "unspecified"),
					),
			);
		} else
			lines.push(
				"Missing package.yaml — local library import requires a manifest.",
			);
		if (s.explicitOnly.length)
			lines.push(
				`Explicit invocation requested by ${s.explicitOnly.join(", ")}`,
			);
		if (s.requirements.length)
			lines.push(`Check support for: ${s.requirements.join(", ")}`);
		for (const d of s.dependencies)
			lines.push(
				"Skill reference: " +
					safe(d.name) +
					" — " +
					(d.locations.length === 0
						? "missing from source"
						: d.locations.length > 1
							? "ambiguous in source"
							: "present in source only"),
			);
		for (const c of s.compatibility)
			lines.push([`${c.client} ${c.status}`, ...c.checks].join(" · "));
		for (const f of s.findings)
			lines.push(`Review ${safe(f.path)}: ${f.signals.join(", ")}`);
	}
	lines.push(
		"Review before use. Heuristics may miss requirements. A local match does not establish availability or safety.",
	);
	return lines.join("\n");
}

function formatBaseline(report: {
	passedExpectations: number;
	baselinePassedExpectations: number;
	totalExpectations: number;
}) {
	const { passedExpectations, baselinePassedExpectations, totalExpectations } =
		report;
	const delta = Number(
		(
			((passedExpectations - baselinePassedExpectations) * 100) /
			totalExpectations
		).toFixed(3),
	);
	return `Declared no-skill baseline: ${baselinePassedExpectations} of ${totalExpectations} expectations passed. Difference: ${delta > 0 ? "+" : ""}${delta} percentage points.`;
}
