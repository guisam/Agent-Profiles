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
