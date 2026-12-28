import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contribute } from "../src/contributor-workflow.ts";

const root = "examples/skill-drift";
const file = `${root}/observation.json`;
const observation = JSON.parse(readFileSync(file, "utf8"));
test("triage leaves the decision open and personal drafts stay local", () => {
	const result = contribute(root, observation);
	assert.equal(result.draft, null);
	assert.equal(result.evidence.status, "not supplied");
	assert.ok(
		result.guidance.notices.some((n) => n.includes("GitHub was not searched")),
	);
	const personal = contribute(root, observation, { route: "personal" });
	assert.ok(personal.draft.includes(observation.proposal));
	assert.match(personal.next, /No variant was installed/);
});
test("issue draft preserves negative evidence and excludes proposed instructions", () => {
	const run = spawnSync(
		process.execPath,
		[
			"bin/agent-profiles.ts",
			"maintain",
			"contribute",
			file,
			"--root",
			root,
			"--evidence",
			`${root}/contributor-evidence.json`,
			"--route",
			"issue",
			"--json",
		],
		{ encoding: "utf8" },
	);
	assert.equal(run.status, 0, run.stderr);
	const { draft } = JSON.parse(run.stdout);
	assert.ok(
		draft.includes(observation.steps) &&
			draft.includes(observation.observed) &&
			draft.includes(observation.expected),
	);
	assert.ok(!draft.includes(observation.proposal));
	assert.match(
		draft,
		/unverified[\s\S]+After: 2\/2 failed[\s\S]+disclose the private parent path/,
	);
});
test("evidence gaps stay explicit and invalid counts or routes fail", () => {
	const result = contribute(root, observation, {
		route: "evidence",
		evidence: { source: "redacted report" },
	});
	assert.ok(result.evidence.missing.includes("baseline"));
	assert.ok(!result.evidence.missing.includes("source"));
	assert.equal(result.draft, null);
	assert.throws(
		() => contribute(root, observation, { route: "publish" }),
		/Choose --route/,
	);
	assert.throws(
		() =>
			contribute(root, observation, {
				evidence: {
					candidate: { revision: "v1", attempts: 1, failures: 2, excluded: 0 },
				},
			}),
		/Invalid contributor evidence/,
	);
});
