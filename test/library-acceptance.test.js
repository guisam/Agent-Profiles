import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { formatGuidance, guidance } from "../src/contribution-guidance.ts";
import { implementationReview } from "../src/implementation-review.ts";

// Only the explicit replay command reads GitHub. Never run anything from a library.
const live = process.argv.includes("--github");
function library(t, repo, sha, examples) {
	const root = mkdtempSync(join(tmpdir(), "ap-library-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	t.diagnostic(live ? `${repo}@${sha}` : "offline scenario");
	for (const [file, sample] of Object.entries(examples)) {
		const dest = join(root, file);
		mkdirSync(dirname(dest), { recursive: true });
		const bytes = live
			? execFileSync(
					"gh",
					[
						"api",
						"-H",
						"Accept: application/vnd.github.raw+json",
						`repos/${repo}/contents/${file}?ref=${sha}`,
					],
					{ timeout: 30000, maxBuffer: 256 * 1024 },
				)
			: sample;
		writeFileSync(dest, bytes);
	}
	return root;
}

test("Superpowers: preserve the wider TDD scope for comparison even with complete bug-fix mappings", (t) => {
	const original = "skills/test-driven-development/SKILL.md";
	const root = library(
		t,
		"obra/superpowers",
		"22f0b463e7a5e579904dd6211a520321035526f7",
		{
			[original]:
				"# Test-driven development\nUse for new features and refactoring. Run the project suite.",
		},
	);
	cpSync(new URL("../examples/skill-verification/", import.meta.url), root, {
		recursive: true,
	});
	const r = implementationReview(
		root,
		"clients/codex",
		undefined,
		undefined,
		original,
	);
	assert.equal(r.structural.complete, true);
	assert.match(r.untrusted.original.text, /new features/i);
	assert.match(r.untrusted.original.text, /refactoring/i);
	assert.match(r.untrusted.original.text, /suite/i);
	assert.equal(r.comparison.specificationCoverage, "pending");
	assert.match(r.security.decision, /pending/);
});

test("Pocock: find prior decisions without confusing a preference with an accepted change", (t) => {
	const badges = ".out-of-scope/grilling-question-metadata.md",
		steps = ".out-of-scope/grilling-pre-round-steps.md";
	const root = library(
		t,
		"mattpocock/skills",
		"558baad362af1352fb24c7998d758ba15ed8d581",
		{
			"CONTRIBUTING.md":
				"Pull requests are for collaborators only.\nRepro first.",
			"SCOPE.md": "Describe an observed failure in a real session.",
			[badges]:
				"# Grilling metadata\nConfidence labels and reversibility badges are out of scope.\n## Why\nLonger rounds.\n#1430",
			[steps]:
				"# Background before grilling\nA background check before asking for decisions is out of scope.\n#1067",
		},
	);
	const r = guidance(root, "grilling confidence labels on questions");
	assert.equal(r.matches[0].file, badges);
	assert.ok(r.matches[0].references.includes("#1430"));
	assert.match(formatGuidance(r), /collaborators only/i);
	assert.match(formatGuidance(r), /observed failure/i);
	assert.equal(
		guidance(root, "grilling background check before asking for decisions")
			.matches[0].file,
		steps,
	);
	assert.equal(guidance(root, "invoice currency rounding").matches.length, 0);
});

test("Ponytail: distinguish a rule benchmark from a docs exemption and maintainer-only skills", (t) => {
	const root = library(
		t,
		"DietrichGebert/ponytail",
		"c01848810e995f356b91dfcf5d1d24fa8c5dda67",
		{
			".github/CONTRIBUTING.md":
				"## New skills\nOpen an issue instead of a PR.\n## Rules need benchmarks\nWe require a benchmark with three arms on the same task, same model:\n1. baseline\n2. current\n3. candidate\n- at least 6 runs per arm\n- an existing task for regression checks\n## Other work\nDocs don't need a benchmark.",
		},
	);
	const rules = formatGuidance(
		guidance(root, "change a rule and run benchmarks"),
	);
	for (const pattern of [
		/same task, same model/i,
		/baseline/i,
		/6 runs per arm/i,
		/existing task/i,
	])
		assert.match(rules, pattern);
	assert.match(
		formatGuidance(guidance(root, "new skill")),
		/open an issue.*instead of a PR/i,
	);
	assert.match(
		formatGuidance(guidance(root, "documentation fix")),
		/docs don't need a benchmark/i,
	);
});

test("ECC: separate issue and PR limits, duplicate policy and testing evidence", (t) => {
	const root = library(
		t,
		"affaan-m/ECC",
		"5c589b6968c23a3abbf4f08b83d0cfba54ec8bb0",
		{
			"CONTRIBUTING.md":
				"Welcome contributors.\n## Table of Contents\n- Pull Request Process\n## MCP and documentation\n- Tools that depend on live docs can use documentation helpers.\n## Issue submission\nPlease submit at most five issues.\n## Skill Checklist\n- [ ] Tested with Claude Code\n## Don't\n- Create duplicates of existing functionality",
			".github/PR_MODERATION.md":
				"| Burst allowance | Five creations per author in 20 minutes |\n| Open-PR cap | Ten open PRs per author |",
			".github/ISSUE_MODERATION.md":
				"| Open-Issue cap | Ten open Issues per author |",
			".github/PULL_REQUEST_TEMPLATE.md":
				"## Testing Done\n- [ ] Manual testing completed\n- [ ] Automated tests pass locally\n## Type of Change\n- [ ] test: Tests",
		},
	);
	const pr = guidance(
		root,
		"How many pull requests can I submit at once as a contributor?",
	);
	const text = formatGuidance(pr);
	assert.match(text, /five creations per author in 20 minutes/i);
	assert.match(text, /ten open PRs per author/i);
	assert.doesNotMatch(text, /Open-Issue cap|Table of Contents|five issues/i);
	const issue = formatGuidance(guidance(root, "issue submission limits"));
	assert.match(issue, /ten open issues per author/i);
	assert.doesNotMatch(issue, /Open-PR cap/i);
	assert.match(
		formatGuidance(
			guidance(root, "check duplicate work before proposing a similar skill"),
		),
		/duplicates of existing functionality/i,
	);
	const skill = formatGuidance(
		guidance(root, "What evidence and tests should I provide for a new skill?"),
	);
	const docs = guidance(root, "Correct a broken documentation link");
	assert.match(formatGuidance(docs), /general guidance only/i);
	assert.doesNotMatch(formatGuidance(docs), /MCP and documentation/);
	assert.match(skill, /tested with Claude Code/i);
	assert.match(skill, /automated tests pass locally/i);
	assert.doesNotMatch(skill, /test: Tests|five issues/i);
});
