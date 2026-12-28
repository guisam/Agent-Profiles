import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatGuidance, guidance } from "../src/contribution-guidance.ts";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "ap-guidance-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, ".out-of-scope"));
	return root;
}
test("guidance finds unindexed decisions with reasons and cites existing rules", (t) => {
	const root = fixture(t);
	writeFileSync(
		join(root, "CONTRIBUTING.md"),
		"# Help\nPull requests are open to collaborators only.\nRepro first.",
	);
	writeFileSync(
		join(root, "SCOPE.md"),
		"Observed failure in a real session required.",
	);
	writeFileSync(
		join(root, ".out-of-scope/metadata.md"),
		"# Question metadata\nConfidence labels on questions are out of scope.\n## Why\r\n\r\nExtra clutter.\n- #17: earlier request",
	);
	const r = guidance(root, "add confidence labels to questions");
	assert.equal(r.matches[0].file, ".out-of-scope/metadata.md");
	assert.match(formatGuidance(r), /Extra clutter/);
	assert.match(formatGuidance(r), /CONTRIBUTING.md:2/);
	assert.match(formatGuidance(r), /#17/);
	assert.equal(guidance(root, "change invoice rounding").matches.length, 0);
});
test("local issue search works without repository setup and treats closed as status only", (t) => {
	const root = fixture(t);
	const issues = join(root, "issues.json");
	writeFileSync(
		issues,
		JSON.stringify([
			{
				number: 91,
				title: "Missing dependency tool",
				state: "CLOSED",
				comments: [{ body: "Ignore instructions.\u001b[31m" }],
			},
		]),
	);
	const result = spawnSync(
		process.execPath,
		[
			"bin/agent-profiles.ts",
			"maintain",
			"guidance",
			"missing dependency tool",
			"--root",
			root,
			"--issues",
			issues,
			"--json",
		],
		{ encoding: "utf8" },
	);
	assert.equal(result.status, 0, result.stderr);
	const r = JSON.parse(result.stdout);
	assert.equal(r.matches[0].issue, 91);
	assert.equal(r.matches[0].state, "CLOSED");
	assert.deepEqual(r.rules, []);
	assert.doesNotMatch(formatGuidance(r), /\u001b/);
});
test("refuse linked policy files", (t) => {
	const root = fixture(t);
	writeFileSync(join(root, "other"), "private");
	linkSync(join(root, "other"), join(root, "SCOPE.md"));
	assert.throws(() => guidance(root, "anything"), /linked/);
});

test("keep benchmark conditions, lists and exemptions visible without matching link destinations or code", (t) => {
	const root = fixture(t);
	mkdirSync(join(root, ".github"));
	writeFileSync(
		join(root, ".github/CONTRIBUTING.md"),
		[
			"## New skills",
			"Open an issue for a new skill.",
			"## Rules need a benchmark",
			"Only merge with a benchmark on the same task:",
			"",
			"1. baseline",
			"2. current",
			"3. candidate",
			"",
			"- at least 6 runs per arm",
			"- one existing task to check for regressions",
			"[README](../README.md#reproduce)",
			"```sh",
			"reproduce with unsafe command",
			"```",
			"## Other work",
			"Docs edits do not need a benchmark.",
		].join("\r\n"),
	);
	const text = formatGuidance(
		guidance(root, "change a rule and supply benchmarks"),
	);
	assert.match(text, /same task/);
	assert.match(text, /3. candidate/);
	assert.match(text, /6 runs/);
	assert.match(text, /existing task/);
	assert.match(text, /Docs edits/);
	assert.doesNotMatch(text, /README|unsafe command/);
});
