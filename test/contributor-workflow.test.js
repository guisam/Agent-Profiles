import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { contribute, formatContribution } from "../src/contributor-workflow.ts";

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
test("contribution finds the tool decision and preserves the owner's conditional evidence request", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "ap-contribution-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const issues = join(dir, "issues.json");
	const request =
		"If loading fails, reply with a transcript and I'll reopen this.";
	writeFileSync(
		issues,
		JSON.stringify([
			{
				number: 1,
				state: "OPEN",
				title: "Grilling questions stopped",
				body: "Pi stopped asking interview questions. Try another file.",
			},
			{
				number: 2,
				state: "CLOSED",
				title: "Remove the Skill tool dependency from grill-me",
				body: `Loading a second file. ${Array.from({ length: 120 }, (_, i) => `item${i}`).join(" ")}`,
				comments: [
					{
						author: { login: "owner" },
						authorAssociation: "OWNER",
						body: "Long discussion. ".repeat(70) + request,
					},
					{ body: "Please send logs.\u001b[31m" },
				],
			},
		]),
	);
	for (const observed of [
		"Pi reported there was no Skill tool and stopped before asking questions.",
		"When I used grill-me in Pi it told me there wasn't a Skill tool and stopped instead of interviewing me.",
	]) {
		const result = contribute(
			root,
			{ ...observation, observed, proposal: "Point at the other file." },
			{ issues, route: "evidence" },
		);
		const first = result.guidance.matches[0];
		assert.equal(first.issue, 2);
		assert.ok(first.comments[0].body.endsWith(request));
		assert.match(first.detail, /full comment in --json/);
		assert.match(result.next, /transcript/i);
		assert.doesNotMatch(result.next, /logs|attempts/);
		assert.match(
			formatContribution(result),
			/reply with a transcript and I'll reopen this/,
		);
		assert.doesNotMatch(JSON.stringify(result), /\\u001b/);
		assert.equal(result.draft, null);
	}
});
test("plain exports with no requested evidence retain general advice", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "ap-plain-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const issues = join(dir, "issues.json");
	writeFileSync(
		issues,
		JSON.stringify([
			{
				number: 4,
				state: "OPEN",
				title: "Duplicate filename report",
				comments: [
					{
						author: "legacy",
						body: "Do not send a transcript.\n> Please provide logs.",
					},
				],
			},
		]),
	);
	const result = contribute(
		root,
		{ ...observation, observed: "Duplicate filename report" },
		{ issues, route: "evidence" },
	);
	assert.equal(result.guidance.matches[0].issue, 4);
	assert.doesNotMatch(result.next, /transcript|logs/);
	assert.match(result.next, /revision IDs/);
});
test("command help teaches the assistant a working stdin example without exposing invalid input", () => {
	const cli = (args, input) =>
		spawnSync(
			process.execPath,
			["bin/agent-profiles.ts", "maintain", "contribute", ...args],
			{ input, encoding: "utf8" },
		);
	const help = cli(["--help"]);
	assert.equal(help.status, 0);
	assert.match(help.stdout, /Required: skill/);
	assert.match(cli([]).stderr, /Required: skill/);
	const sample = JSON.parse(
		help.stdout.split("\n").find((line) => line.startsWith("{")),
	);
	const result = cli(
		["-", "--root", root, "--json"],
		JSON.stringify({ ...sample, skill: observation.skill }),
	);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(JSON.parse(result.stdout).route, "triage");
	const bad = cli(["-"], "private input");
	assert.notEqual(bad.status, 0);
	assert.doesNotMatch(bad.stderr, /private input/);
});
