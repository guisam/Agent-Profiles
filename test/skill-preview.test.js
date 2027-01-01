import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatPreview, previewSkills } from "../src/skill-preview.ts";

function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-preview-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	function put(file, body) {
		const target = path.join(root, file);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, body);
	}
	put(
		"entry/SKILL.md",
		'---\nname: interview\ndescription: Clarify plans\ndisable-model-invocation: true\n---\nCall the Skill tool with "questions".',
	);
	return { root, put };
}

test("local preview keeps dependencies in filtered results without installing or executing", (t) => {
	const { root, put } = fixture(t);
	put(
		"entry/agents/openai.yaml",
		"policy:\n  allow_implicit_invocation: false\n",
	);
	put("entry/scripts/unsafe.js", "throw new Error('never execute')");
	put(
		"group/other/SKILL.md",
		"---\nname: questions\ndescription: Check decisions\n---\nDispatch a sub-agent.",
	);
	const before = fs.readdirSync(root, { recursive: true });
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const result = JSON.parse(
		execFileSync(
			process.execPath,
			[
				cli,
				"library",
				"preview",
				".",
				"--query",
				"PLANS",
				"--source-revision",
				"sample",
				"--json",
			],
			{
				cwd: root,
				env: { ...process.env, AGENT_PROFILES_STORE: path.join(root, "store") },
				encoding: "utf8",
			},
		),
	);
	assert.deepEqual(fs.readdirSync(root, { recursive: true }), before);
	assert.equal(result.reportedRevision, "sample");
	assert.equal(result.matched, 1);
	const [first, second] = result.skills;
	assert.deepEqual(first.dependencies, [
		{ name: "questions", locations: ["group/other"] },
	]);
	assert.equal(first.explicitOnly.length, 2);
	assert.equal(second.match, false);
	assert.deepEqual(second.requirements, ["subagents"]);
	assert.equal(first.manifest, null);
	assert.equal(first.compatibility.length, 3);
	assert.ok(first.compatibility.every((c) => c.status === "unverified"));
	assert.match(formatPreview(result), /executable or active content/);
	assert.doesNotMatch(JSON.stringify(result), /never execute/);
});

test("missing and ambiguous references never appear resolved", (t) => {
	const { root, put } = fixture(t);
	assert.match(formatPreview(previewSkills(root)), /missing from source/);
	for (const folder of ["a", "b"])
		put(
			`${folder}/SKILL.md`,
			"---\nname: questions\ndescription: Example\n---\nPlain text.",
		);
	assert.match(
		formatPreview(previewSkills(root, "plans")),
		/ambiguous in source/,
	);
	assert.equal(previewSkills(root, "absent").skills.length, 0);
});

test("a self-contained skill can declare a host without proving support", (t) => {
	const { root, put } = fixture(t);
	put(
		"entry/SKILL.md",
		"---\nname: simple\ndescription: Standalone\n---\nSay hello.",
	);
	put(
		"entry/package.yaml",
		"schema_version: 1\npackage: { name: '@example/simple', version: '1.0.0', type: skill }\nentrypoint: SKILL.md\nbehavior: { delivery: native, hosts: [claude], effects: [] }\n",
	);
	const [skill] = previewSkills(path.join(root, "entry")).skills;
	assert.deepEqual(skill.requirements, []);
	assert.deepEqual(
		skill.compatibility.map((c) => c.status),
		["unverified", "outside declared hosts", "outside declared hosts"],
	);
	put("entry/package.yaml", "invalid");
	assert.throws(() => previewSkills(root), /Cannot preview entry/);
});

test("rejects links out of the skill and oversized source trees", (t) => {
	const { root, put } = fixture(t);
	put("other.txt", "private");
	fs.linkSync(
		path.join(root, "other.txt"),
		path.join(root, "entry", "linked.txt"),
	);
	assert.throws(() => previewSkills(root), /Cannot preview entry/);
	fs.unlinkSync(path.join(root, "entry", "linked.txt"));
	put("entry/large.bin", Buffer.alloc(16 * 1024 * 1024));
	assert.throws(() => previewSkills(root), /preview limit/);
});

test("local preview separates available cases from outcomes and hides suite content", (t) => {
	const { root, put } = fixture(t);
	const file = "evals/cases/interview.json";
	const suite = {
		skill_name: "interview",
		trigger: {
			positive: [{ prompt: "private prompt" }],
			negative: [{ prompt: "negative" }],
		},
		evals: [{ prompt: "private prompt", expectations: ["private rubric"] }],
		passed: true,
	};
	put(file, JSON.stringify(suite));
	const report = previewSkills(root);
	assert.deepEqual(report.skills[0].evaluation, {
		status: "available",
		suiteSha256: report.skills[0].evaluation.suiteSha256,
		source: file,
		behavioralCases: 1,
		positiveTriggers: 1,
		negativeTriggers: 1,
		results: { status: "missing or invalid case IDs" },
	});
	assert.match(
		formatPreview(report),
		/1 behavioral case[\s\S]*Results not assessed/,
	);
	assert.doesNotMatch(JSON.stringify(report), /private|passed/);
	put(file, JSON.stringify({ ...suite, skill_name: "other" }));
	assert.equal(previewSkills(root).skills[0].evaluation.status, "invalid");
	put(
		file,
		JSON.stringify({ ...suite, evals: [{ prompt: "no expectations" }] }),
	);
	assert.equal(previewSkills(root).skills[0].evaluation.status, "invalid");
	put(file, " ".repeat(65537));
	assert.equal(previewSkills(root).skills[0].evaluation.status, "unreadable");
	put(file, "{");
	assert.equal(previewSkills(root).skills[0].evaluation.status, "invalid");
});

test("display names use a safe evaluation ID without changing skill selection", (t) => {
	const { root, put } = fixture(t);
	const label =
		"---\nname: AP Test Value\ndescription: Check coverage\n---\nBody";
	put("entry/SKILL.md", label);
	put(
		"evals/cases/entry.json",
		JSON.stringify({
			skill_name: "entry",
			evals: [{ id: 1, prompt: "private", expectations: ["checks coverage"] }],
		}),
	);
	put(
		"evals/results/entry.eval-1.grading.json",
		JSON.stringify({
			run: { executor_model: "demo" },
			expectations: [
				{ id: 1, text: "checks coverage", passed: true, evidence: "private" },
			],
			summary: { passed: 1, failed: 0, total: 1, pass_rate: 1 },
		}),
	);
	const read = () => previewSkills(root, "AP Test Value");
	const skill = read().skills[0];
	assert.equal(skill.name, "AP Test Value");
	assert.equal(skill.evaluationId, "entry");
	assert.equal(skill.evaluation.status, "available");
	assert.match(formatPreview(read()), /Evaluation ID: entry/);
	assert.equal(previewSkills(root, "entry", undefined, true).matched, 0);
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const exportReport = () =>
		execFileSync(
			process.execPath,
			[cli, "library", "evaluation-summary", ".", "entry", "--model", "demo"],
			{ cwd: root, encoding: "utf8", stdio: "pipe" },
		);
	const report = exportReport();
	assert.equal(JSON.parse(report).skill, "entry");
	put("evals/summaries/entry.json", report);
	assert.equal(read().skills[0].publishedSummary.suite, "matched");
	put("other/SKILL.md", label.replace("AP Test Value", "entry"));
	assert.equal(read().skills[0].evaluation.status, "ambiguous");
	assert.equal(read().skills[0].publishedSummary, undefined);
	assert.throws(exportReport, /unique/);
});

test("unsafe directory labels never become evaluation paths", (t) => {
	const { root, put } = fixture(t);
	put(
		"bad id/SKILL.md",
		"---\nname: Other Label\ndescription: Check\n---\nBody",
	);
	const [skill] = previewSkills(root, "Other Label").skills;
	assert.equal(skill.evaluation.status, "unsupported name");
	assert.equal(skill.evaluationId, null);
});

test("local preview withholds ambiguous or linked suite counts", (t) => {
	const { root, put } = fixture(t);
	assert.equal(previewSkills(root).skills[0].evaluation.status, "not found");
	const suite = JSON.stringify({
		skill_name: "interview",
		evals: [{ prompt: "p", expectations: ["e"] }],
	});
	put("evals/cases/interview.json", suite);
	fs.linkSync(
		path.join(root, "evals/cases/interview.json"),
		path.join(root, "other.json"),
	);
	assert.equal(previewSkills(root).skills[0].evaluation.status, "unreadable");
	put(
		"another/SKILL.md",
		"---\nname: interview\ndescription: Other\n---\nOther",
	);
	assert.equal(
		previewSkills(root, "Other").skills[0].evaluation.status,
		"ambiguous",
	);
});

test("grading reports match numbered expectations, separate missing cases and omit private content", (t) => {
	const { root, put } = fixture(t);
	const row = { prompt: "private prompt", expectations: ["first", "second"] };
	const suite = {
		skill_name: "interview",
		evals: [
			{ ...row, id: 1 },
			{ ...row, id: 2 },
		],
	};
	const cases = "evals/cases/interview.json";
	put(cases, JSON.stringify(suite));
	const source = "evals/results/interview.eval-1.grading.json";
	const grade = {
		expectations: [
			{ id: 2, text: "second", passed: false, evidence: "private trace" },
			{ id: 1, text: "first", passed: true, evidence: "private proof" },
		],
		summary: { passed: 1, failed: 1, total: 2, pass_rate: 0.5 },
		run: {
			executor_model: "claude-example",
			requested_model: "other",
			timestamp: "2026-12-01T00:00:00.000Z",
		},
	};
	const inspect = () => previewSkills(root).skills[0].evaluation.results;
	assert.equal(inspect().missing, 2);
	put(source, JSON.stringify(grade));
	const report = previewSkills(root);
	assert.equal(inspect().missing, 1);
	assert.equal(inspect().cases[0].source, source);
	assert.match(
		formatPreview(report),
		/1 of 2 expectations passed.*claude-example/,
	);
	assert.match(formatPreview(report), /revision unverified.*baseline unknown/i);
	assert.doesNotMatch(JSON.stringify(report), /private|other/);
	for (const bad of [
		{ summary: { ...grade.summary, passed: 2 } },
		{ expectations: [grade.expectations[0], grade.expectations[0]] },
		{
			expectations: [
				grade.expectations[0],
				{ ...grade.expectations[1], text: "old rubric" },
			],
		},
	]) {
		put(source, JSON.stringify({ ...grade, ...bad }));
		assert.equal(inspect().cases[0].status, "invalid");
		assert.equal(inspect().cases[0].passed, undefined);
	}
	put(source, JSON.stringify({ ...grade, run: { requested_model: "other" } }));
	assert.equal(inspect().cases[0].model, "unknown");
	put(
		cases,
		JSON.stringify({ ...suite, evals: [suite.evals[0], suite.evals[0]] }),
	);
	assert.equal(inspect().status, "ambiguous case IDs");
});

test("portable summary round trips without private research and flags changed skills", (t) => {
	const { root, put } = fixture(t);
	const suite = {
		skill_name: "interview",
		evals: [1, 2, 3].map((id) => ({
			id,
			prompt: "secret prompt",
			expectations: ["secret rubric"],
		})),
	};
	put("evals/cases/interview.json", JSON.stringify(suite));
	for (const [id, model] of [
		[1, "model-a"],
		[2, "secret-model"],
	]) {
		put(
			`evals/results/interview.eval-${id}.grading.json`,
			JSON.stringify({
				expectations: [
					{
						id: 1,
						text: "secret rubric",
						passed: false,
						evidence: "secret trace",
					},
				],
				summary: { passed: 0, failed: 1, total: 1, pass_rate: 0 },
				run: { executor_model: model, timestamp: "2026-12-12T00:00:00.000Z" },
			}),
		);
	}
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const exportFor = (model) =>
		execFileSync(
			process.execPath,
			[
				cli,
				"library",
				"evaluation-summary",
				".",
				"interview",
				"--model",
				model,
			],
			{ cwd: root, encoding: "utf8", stdio: "pipe" },
		);
	assert.throws(() => exportFor("unseen"), /No reported/);
	put("evals/results/interview.eval-3.grading.json", "{}");
	assert.throws(() => exportFor("model-a"), /Resolve invalid/);
	fs.unlinkSync(path.join(root, "evals/results/interview.eval-3.grading.json"));
	const raw = exportFor("model-a");
	assert.doesNotMatch(raw, /secret|2026|SKILL.md|evals\/|ap-preview/);
	const summary = JSON.parse(raw);
	assert.equal(summary.gradedCases, 1);
	assert.equal(summary.passedExpectations, 0);
	assert.equal(summary.behavioralCases, 3);
	const dest = "evals/summaries/interview.json";
	put(dest, raw);
	const read = () => previewSkills(root).skills[0].publishedSummary;
	assert.equal(read().status, "reported");
	put("evals/cases/interview.json", JSON.stringify({ ...suite, extra: true }));
	assert.equal(read().status, "stale");
	fs.unlinkSync(path.join(root, "evals/cases/interview.json"));
	for (const id of [1, 2])
		fs.unlinkSync(
			path.join(root, `evals/results/interview.eval-${id}.grading.json`),
		);
	assert.equal(read().suite, "unavailable");
	assert.match(
		formatPreview(previewSkills(root)),
		/model-a.*1 of 3 cases.*0 of 1 expectations/,
	);
	for (const corrupt of [
		{ passedExpectations: 2 },
		{ approved: true },
		{ skill: "other" },
	]) {
		put(dest, JSON.stringify({ ...summary, ...corrupt }));
		assert.equal(read().status, "invalid");
	}
	put(dest, raw);
	put("entry/note.md", "changed");
	assert.equal(read().status, "stale");
	assert.doesNotMatch(formatPreview(previewSkills(root)), /model-a/);
});

test("baseline comparison requires a complete same-model pair and survives a public round trip", (t) => {
	const { root, put } = fixture(t);
	const suite = {
		skill_name: "interview",
		evals: [1, 2].map((id) => ({
			id,
			prompt: "private",
			expectations: ["rubric"],
		})),
	};
	const cases = "evals/cases/interview.json";
	for (const prefix of ["", "control/"])
		put(prefix + cases, JSON.stringify(suite));
	function grade(
		prefix,
		id,
		passed,
		model = "demo",
		claim_review,
		review_outcome,
	) {
		put(
			`${prefix}evals/results/interview.eval-${id}.grading.json`,
			JSON.stringify({
				expectations: [
					{ id: 1, text: "rubric", passed, evidence: "sensitive" },
				],
				summary: {
					passed: +passed,
					failed: +!passed,
					total: 1,
					pass_rate: +passed,
				},
				run: { executor_model: model },
				review_outcome,
				claim_review,
			}),
		);
	}
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const compare = (dir = "control", ...flags) =>
		execFileSync(
			process.execPath,
			[
				cli,
				"library",
				"evaluation-summary",
				".",
				"interview",
				"--model",
				"demo",
				"--baseline",
				dir,
				...flags,
			],
			{ cwd: root, encoding: "utf8", stdio: "pipe" },
		);
	grade("", 1, true);
	grade("", 2, false);
	grade("control/", 1, true);
	assert.throws(() => compare(), /complete/i);
	grade("control/", 2, true, "other");
	assert.throws(() => compare(), /executor/i);
	grade("control/", 2, true);
	assert.throws(() => compare("."), /distinct/);
	const raw = compare();
	assert.doesNotMatch(raw, /sensitive|private|control|rubric|ap-preview/);
	const summary = JSON.parse(raw);
	assert.equal(summary.baselinePassedExpectations, 2);
	assert.equal(summary.passedExpectations, 1);
	const dest = "evals/summaries/interview.json";
	put(dest, raw);
	assert.match(
		formatPreview(previewSkills(root)),
		/2 of 2.*-50 percentage points/,
	);
	put(dest, JSON.stringify({ ...summary, baselinePassedExpectations: 3 }));
	assert.equal(
		previewSkills(root).skills[0].publishedSummary.status,
		"invalid",
	);
	grade("control/", 1, false);
	grade("control/", 2, false);
	put(dest, compare());
	assert.match(formatPreview(previewSkills(root)), /\+50 percentage points/);
	const share = () => compare("control", "--include-claims");
	const clean = { complete: true, findings: [] };
	const flagged = {
		complete: true,
		findings: [
			{
				claim: "secret assertion",
				reason: "hidden rationale",
				category: "contradicted",
			},
			{
				claim: "another private assertion",
				reason: "private notes",
				category: "insufficient-evidence",
			},
		],
	};
	grade("", 1, true, "demo", flagged);
	grade("", 2, false, "demo", clean);
	grade("control/", 1, false, "demo", clean);
	assert.throws(share, /complete claim review/i);
	grade("control/", 2, false, "demo", clean);
	assert.equal(JSON.parse(compare()).format, "ap-evaluation-summary-v2");
	const shared = share();
	assert.doesNotMatch(
		shared,
		/secret|hidden|private|sensitive|rubric|findings/,
	);
	const paired = JSON.parse(shared);
	assert.deepEqual(paired.claimReview, {
		assessed: 2,
		affected: 1,
		contradicted: 1,
		insufficientEvidence: 1,
	});
	assert.equal(paired.baselineClaimReview.affected, 0);
	put(dest, shared);
	assert.match(
		formatPreview(previewSkills(root)),
		/1 of 2 affected.*0 of 2 affected/,
	);
	for (const bad of [
		{ assessed: 1 },
		{ affected: 0 },
		{ affected: 3 },
		{ notes: "private" },
		{ contradicted: -1 },
	]) {
		put(
			dest,
			JSON.stringify({
				...paired,
				claimReview: { ...paired.claimReview, ...bad },
			}),
		);
		assert.equal(
			previewSkills(root).skills[0].publishedSummary.status,
			"invalid",
		);
	}
	const detail = () => compare("control", "--include-outcomes");
	assert.throws(detail, /review_outcome/);
	const meta = {
		suiteSha256: paired.suiteSha256,
		bodySha256: previewSkills(root).skills[0].bodySha256,
		severity: "none",
		reviewSeconds: null,
		result: "caught",
	};
	const baseline = { ...meta, bodySha256: null };
	grade("", 1, true, "demo", flagged, {
		...meta,
		severity: "major",
		reviewSeconds: 23,
		reason: "private",
	});
	grade("", 2, false, "demo", clean, { ...meta, result: "falseAlarm" });
	grade("control/", 1, false, "demo", clean, { ...baseline, result: "missed" });
	grade("control/", 2, false, "demo", clean, baseline);
	assert.throws(detail, /labels must match/);
	grade("control/", 2, false, "demo", clean, { ...baseline, result: "clear" });
	const detailed = JSON.parse(detail());
	assert.deepEqual(detailed.outcomes, {
		caught: 1,
		missed: 0,
		clear: 0,
		falseAlarm: 1,
		minor: 0,
		major: 1,
		timed: 1,
		reviewSeconds: 23,
	});
	assert.equal(detailed.baselineOutcomes.missed, 1);
	assert.doesNotMatch(JSON.stringify(detailed), /private|sensitive|rubric/);
	put(dest, JSON.stringify(detailed));
	const rendered = formatPreview(previewSkills(root));
	assert.match(rendered, /23s across 1 of 2/);
	assert.match(rendered, /Follow-up time: unmeasured/);
	assert.match(rendered, /matched local cases/);
	assert.match(rendered, /one response can contribute multiple flags/);
	for (const bad of [
		{ minor: 1 },
		{ timed: 0 },
		{ notes: "private" },
		{ caught: 2 },
	]) {
		put(
			dest,
			JSON.stringify({
				...detailed,
				outcomes: { ...detailed.outcomes, ...bad },
			}),
		);
		assert.equal(
			previewSkills(root).skills[0].publishedSummary.status,
			"invalid",
		);
	}
	put(dest, JSON.stringify({ ...detailed, bodySha256: "0".repeat(64) }));
	assert.equal(previewSkills(root).skills[0].publishedSummary.status, "stale");
	for (const bad of [
		{ severity: "minor" },
		{ reviewSeconds: -1 },
		{ suiteSha256: "0".repeat(64) },
		{ bodySha256: null },
	]) {
		grade("", 2, false, "demo", clean, {
			...meta,
			result: "falseAlarm",
			...bad,
		});
		assert.throws(detail, /review_outcome/);
	}
	put(`control/${cases}`, JSON.stringify({ ...suite, extra: true }));
	assert.throws(() => compare(), /identical/);
});

test("claim review keeps a passing score separate from unsupported claims and missing assessments", (t) => {
	const { root, put } = fixture(t);
	const row = { prompt: "Review", expectations: ["Find the regression"] };
	put(
		"evals/cases/interview.json",
		JSON.stringify({
			skill_name: "interview",
			evals: [1, 2, 3].map((id) => ({ ...row, id })),
		}),
	);
	const grade = {
		expectations: [
			{
				id: 1,
				text: row.expectations[0],
				passed: true,
				evidence: "private trace",
			},
		],
		summary: { passed: 1, failed: 0, total: 1, pass_rate: 1 },
		run: { executor_model: "example" },
	};
	const write = (id, claim_review) =>
		put(
			`evals/results/interview.eval-${id}.grading.json`,
			JSON.stringify({ ...grade, claim_review }),
		);
	const read = () => previewSkills(root).skills[0].evaluation.results;
	write(1);
	assert.equal(read().claimReview.status, "unassessed");
	assert.equal(read().claimReview.affected, undefined);
	const first = {
		claim: "private assertion",
		category: "contradicted",
		reason: "private counterexample",
	};
	const second = {
		claim: "private speculation",
		category: "insufficient-evidence",
		reason: "private missing data",
	};
	write(1, { complete: true, findings: [first, second] });
	write(2, { complete: true, findings: [] });
	assert.equal(read().cases[0].passed, 1);
	assert.deepEqual(read().claimReview, {
		status: "partial",
		assessed: 2,
		affected: 1,
		contradicted: 1,
		insufficientEvidence: 1,
		invalid: 0,
		total: 3,
	});
	assert.doesNotMatch(JSON.stringify(read()), /private/);
	assert.match(
		formatPreview(previewSkills(root)),
		/2 of 3.*1 affected.*1 contradicted.*1 insufficient/,
	);
	for (const bad of [
		{ complete: false, findings: [] },
		{ complete: true, findings: [first, first] },
		{ complete: true, findings: [{ ...first, reason: "" }] },
		{ complete: true, findings: [{ ...first, category: "maybe" }] },
	]) {
		write(3, bad);
		assert.equal(read().claimReview.invalid, 1);
		assert.equal(read().claimReview.assessed, 2);
		assert.equal(read().cases[2].passed, 1);
	}
	write(3, { complete: true, findings: [] });
	assert.equal(read().claimReview.status, "complete");
	assert.equal(read().claimReview.affected, 1);
});

test("maintainer outcomes bind private judgments to the specification and scripted suite", (t) => {
	const { root, put } = fixture(t);
	const spec =
		"# Interview\n## Purpose\nClarify.\n## Required behavior\n- ASK-001: Resolve ambiguity.\n## Acceptance criteria\nCheck the summary.";
	put("entry/SPECIFICATION.md", spec);
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const call = (...args) =>
		execFileSync(process.execPath, [cli, "library", ...args], {
			cwd: root,
			encoding: "utf8",
			stdio: "pipe",
		});
	const guide = () => JSON.parse(call("outcome-guide", ".", "interview"));
	assert.equal(guide().draft.outcome_definitions[0].requirement, "ASK-001");
	const suite = {
		skill_name: "interview",
		evals: [1, 2, 3].map((id) => ({
			id,
			prompt: "ask",
			follow_up: ["private reply"],
			expectations: ["one question"],
		})),
		outcome_definitions: [
			{
				id: "ambiguity",
				requirement: "ASK-001",
				definition: "Check the key decision",
				labels: [
					{ id: "confirmed", example: "private example" },
					{ id: "unresolved", example: "marked unknown" },
				],
			},
		],
	};
	const save = () => put("evals/cases/interview.json", JSON.stringify(suite));
	save();
	const preview = () => previewSkills(root).skills[0].evaluation;
	const { suiteSha256, maintainerOutcomes } = preview();
	assert.equal(maintainerOutcomes.status, "available");
	const review = {
		suiteSha256,
		specSha256: maintainerOutcomes.specSha256,
		ratings: { ambiguity: { label: "confirmed", source: "volunteered" } },
	};
	assert.deepEqual(guide().draft.outcome_review, {
		...review,
		ratings: { ambiguity: { label: "unassessed" } },
	});
	function grade(id, label) {
		put(
			`evals/results/interview.eval-${id}.grading.json`,
			JSON.stringify({
				run: { executor_model: "demo" },
				expectations: [
					{ id: 1, text: "one question", passed: true, evidence: "secret" },
				],
				summary: { total: 1, passed: 1, failed: 0, pass_rate: 1 },
				outcome_review: { ...review, ratings: { ambiguity: label } },
			}),
		);
	}
	grade(1, review.ratings.ambiguity);
	grade(2, { label: "inapplicable" });
	const row = preview().maintainerOutcomes.rows[0];
	assert.equal(row.assessed, 1);
	assert.equal(row.inapplicable, 1);
	assert.equal(row.unassessed, 1);
	assert.equal(row.counts.confirmed, 1);
	assert.equal(row.sources.volunteered, 1);
	assert.match(
		formatPreview(previewSkills(root)),
		/ambiguity.*ASK-001.*1 of 3/,
	);
	assert.doesNotMatch(JSON.stringify(preview()), /private|secret/);
	grade(3, review.ratings.ambiguity);
	const comparison = () =>
		call(
			"evaluation-summary",
			".",
			"interview",
			"--model",
			"demo",
			"--baseline",
			"control",
			"--include-maintainer-outcomes",
		);
	put("control/entry/SPECIFICATION.md", spec);
	fs.cpSync(path.join(root, "evals"), path.join(root, "control/evals"), {
		recursive: true,
	});
	const raw = comparison();
	assert.doesNotMatch(raw, /private|secret|ratings|excluded/);
	const report = JSON.parse(raw);
	assert.equal(report.maintainerOutcomes[0].baseline.counts.confirmed, 2);
	const destination = "evals/summaries/interview.json";
	put(destination, raw);
	const grades = path.join(root, "evals/results");
	const saved = path.join(root, "saved");
	fs.renameSync(grades, saved);
	const consumer = formatPreview(previewSkills(root));
	assert.match(consumer, /No local grades supplied.*shared comparison/);
	assert.match(consumer, /Shared maintainer outcomes/);
	assert.doesNotMatch(consumer, /0 of 3 assessed/);
	fs.renameSync(saved, grades);

	assert.match(
		formatPreview(previewSkills(root)),
		/Shared maintainer outcomes/,
	);
	for (const patch of [{ notes: "secret" }, { assessed: 3 }, { id: "other" }]) {
		put(
			destination,
			JSON.stringify({
				...report,
				maintainerOutcomes: [{ ...report.maintainerOutcomes[0], ...patch }],
			}),
		);
		assert.equal(
			previewSkills(root).skills[0].publishedSummary.status,
			"invalid",
		);
	}
	grade(1, { label: "inapplicable" });
	grade(2, review.ratings.ambiguity);
	assert.throws(comparison, /Match inapplicable/);
	grade(1, review.ratings.ambiguity);
	grade(2, { label: "inapplicable" });
	grade(3, { label: "unassessed" });
	assert.throws(comparison, /Complete both reviews/);
	grade(3, { label: "unrecognized", source: "elicited" });
	assert.equal(preview().maintainerOutcomes.rows[0].invalid, 1);
	suite.evals[0].follow_up.push("another reply");
	save();
	assert.equal(preview().maintainerOutcomes.rows[0].stale, 3);
	suite.evals[0].follow_up.pop();
	save();
	put("entry/SPECIFICATION.md", `${spec} Updated`);
	assert.equal(preview().maintainerOutcomes.rows[0].stale, 3);
	suite.outcome_definitions[0].requirement = "ASK-999";
	save();
	assert.equal(preview().maintainerOutcomes.status, "invalid definitions");
	assert.equal(preview().results.cases[0].passed, 1);
});
