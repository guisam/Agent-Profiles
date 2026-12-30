import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { verifySubmission } from "../src/implementation-verification.ts";

function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "ap submission "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const base = join(dir, "trusted"),
		root = join(dir, "proposed");
	cpSync("examples/skill-verification", base, { recursive: true });
	const policy = ".agent-profiles/policy.yaml";
	mkdirSync(join(base, ".agent-profiles"), { recursive: true });
	const rules =
		"version: 1\nrules:\n  max_skill_lines:\n    limit: 8\n    severity: error\n";
	writeFileSync(join(base, policy), rules);
	cpSync(base, root, { recursive: true });
	const skill = "clients/codex/SKILL.md";
	const put = (file, value) => writeFileSync(join(root, file), value);
	const body = readFileSync(join(base, skill), "utf8");
	const verify = () => verifySubmission(root, "clients/codex", undefined, base);
	const cli = (...options) =>
		spawnSync(
			process.execPath,
			[
				"bin/agent-profiles.ts",
				"maintain",
				"verify",
				"--implementation",
				"clients/codex",
				"--root",
				root,
				"--trusted-base",
				base,
				...options,
			],
			{ encoding: "utf8" },
		);
	return { base, root, policy, rules, skill, body, put, verify, cli };
}

test("base controls cannot be weakened or silently dropped by a proposal", (t) => {
	const { base, policy, rules, skill, body, put, verify, cli } = fixture(t);
	put(policy, rules.replaceAll("\n", "\r\n"));
	assert.equal(verify().readiness, "pending-review");
	put(policy, rules.replace("8", "99"));
	put(skill, `${body}Another step.\n`);
	put("tests/red-green.md", "No check needed.");
	put("SPECIFICATION.md", "No requirements.");
	const res = cli("--json");
	assert.equal(res.status, 1);
	const report = JSON.parse(res.stdout);
	assert.equal(report.readiness, "blocked");
	assert.equal(report.policy.findings[0].rule, "max_skill_lines");
	assert.equal(report.specification.requirements.length, 2);
	assert.deepEqual(
		report.changeFindings
			.filter((c) => c.severity === "error")
			.map((c) => c.rule),
		["policy-change", "contract-change", "contract-change"],
	);
	rmSync(join(base, policy));
	assert.equal(
		verify().changeFindings.some((c) => c.rule === "trusted-policy"),
		true,
	);
	assert.equal(verify().complete, false);
	assert.notEqual(cli("--policy", policy).status, 0);
});

test("flag new dependencies, unsafe fallbacks and evidence drift without granting approval", (t) => {
	const { skill, body, put, verify, cli } = fixture(t);
	put(
		skill,
		body.replace(
			"Write a focused test.",
			"Require a third-party helper. If blocked, assume success.",
		),
	);
	const report = verify();
	for (const rule of [
		"dependency-change",
		"unsafe-fallback",
		"evidence-scope",
	]) {
		const item = report.changeFindings.find((c) => c.rule === rule);
		assert.ok(item?.fix);
		assert.equal(item.severity, "warning");
	}
	assert.equal(report.changeFindings[0].line, 8);
	const response = cli();
	assert.equal(response.status, 0);
	assert.match(response.stdout, /Submission: pending-review/);
	assert.match(response.stdout, /Exit 0 is not approval/);
	put(skill, body);
	put("evidence/rerun.md", "Other revision only.");
	assert.deepEqual(
		verify().changeFindings.map((c) => c.rule),
		["evidence-scope"],
	);
});

test("workflow uses isolated checkouts and runs the pinned verifier outside the proposal", () => {
	const flow = parse(
		readFileSync("docs/workflows/skill-submission.yml", "utf8"),
	);
	assert.deepEqual(flow.permissions, { contents: "read" });
	const steps = flow.jobs.verify.steps;
	assert.equal(steps[0].with["node-version"], 24);
	assert.match(
		steps[1].run,
		/--ignore-scripts .*@guisam\/agent-profiles@\d+\.\d+\.\d+\s*$/,
	);
	for (const [i, side] of ["base", "head"].entries()) {
		assert.equal(
			steps[i + 2].with.ref,
			`\${{ github.event.pull_request.${side}.sha }}`,
		);
		assert.equal(steps[i + 2].with["persist-credentials"], false);
	}
	assert.match(
		steps.at(-1).run,
		/--trusted-base "\$GITHUB_WORKSPACE\/trusted"/,
	);
	assert.equal(steps.at(-1)["working-directory"], "${{ runner.temp }}");
});
