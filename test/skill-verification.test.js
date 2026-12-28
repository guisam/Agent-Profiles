import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyImplementation } from "../src/implementation-verification.ts";
import { verifySpecification } from "../src/skill-verification.ts";

function setup(t) {
	const root = mkdtempSync(join(tmpdir(), "ap-verify-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const file = join(root, "SPECIFICATION.md");
	writeFileSync(
		join(root, "check.js"),
		"throw new Error('must never execute')",
	);
	return { root, file };
}

const spec = `## Purpose
Prevent regressions.
## Required behavior
- TDD-002: Observe green.
- TDD-001: Observe red.
## Acceptance criteria
Show both results.
## Tests
- TDD-001: check.js
`;

test("IDs bind independently of order and test mappings are never executed", (t) => {
	const { root, file } = setup(t);
	writeFileSync(file, spec);
	const result = verifySpecification(root);
	assert.deepEqual(result.unmapped, ["TDD-002"]);
	assert.deepEqual(result.errors, []);
	assert.equal(result.complete, false);
	writeFileSync(file, `${spec}- TDD-002: check.js\n`);
	assert.equal(verifySpecification(root).complete, true);
	assert.equal(
		verifySpecification("examples/skill-verification").complete,
		true,
	);
});

test("invalid rules and missing content cannot hide behind example blocks", (t) => {
	const { root, file } = setup(t);
	writeFileSync(
		file,
		`${spec
			.replace("Prevent regressions.", "")
			.replace(
				"## Acceptance criteria",
				"- TDD-001: Again\n- bad: Wrong\n## Acceptance criteria",
			)}~~~\n- TDD-002: check.js\n~~~`,
	);
	const report = verifySpecification(root);
	assert.deepEqual(report.unmapped, ["TDD-002"]);
	assert.deepEqual(
		report.errors.map((e) => e.line),
		[6, 7, undefined],
	);
	assert.match(report.errors[2].message, /Purpose/);
});

test("CLI returns JSON and fails for unknown IDs and broken or unsafe references", (t) => {
	const { root, file } = setup(t);
	mkdirSync(join(root, "tests"));
	symlinkSync(join(root, "tests"), join(root, "linked"), "junction");
	writeFileSync(join(root, "tests", "trace.md"), "manual check");
	writeFileSync(
		file,
		spec +
			"- TDD-002: missing.js\n- TDD-999: check.js\n- TDD-002: ../outside.js\n- TDD-002: linked/trace.md\n",
	);
	const run = spawnSync(
		process.execPath,
		["bin/agent-profiles.ts", "maintain", "verify", "--root", root, "--json"],
		{ encoding: "utf8" },
	);
	assert.equal(run.status, 1, run.stderr);
	const report = JSON.parse(run.stdout);
	assert.deepEqual(report.unmapped, ["TDD-002"]);
	assert.equal(report.errors.length, 4);
	assert.match(report.errors[1].message, /Unknown requirement TDD-999/);
	assert.match(report.errors[3].message, /linked/);
	assert.match(readFileSync(file, "utf8"), /TDD-999/);
});

test("implementation verification separates references from unsupported claims", (t) => {
	const example = "examples/skill-verification";
	assert.equal(
		verifyImplementation(example, "clients/codex", verifySpecification(example))
			.complete,
		true,
	);
	const { root, file } = setup(t);
	writeFileSync(file, `${spec}- TDD-002: check.js\n`);
	writeFileSync(
		join(root, "SKILL.md"),
		"~~~\n## Red\n~~~\n## Green\nRerun the test.",
	);
	const mapping = join(root, "IMPLEMENTATION.yaml");
	const check = (rules) => {
		writeFileSync(
			mapping,
			`specification: SPECIFICATION.md\nclient: codex\nrequirements:\n${rules}`,
		);
		return verifyImplementation(root, ".", verifySpecification(root));
	};
	const report = check(
		"  TDD-001: { strategy: explicit, section: Red }\n  TDD-002: { strategy: model-native, rationale: Native, evidence: check.js }",
	);
	assert.equal(report.complete, false);
	assert.match(
		report.rows.find((r) => r.id === "TDD-001").issues.join(),
		/heading/,
	);
	assert.match(
		report.rows.find((r) => r.id === "TDD-002").issues.join(),
		/model.*separate evidence/,
	);
	const missing = check(
		"  TDD-001: { strategy: unsupported, rationale: No access }\n  TDD-999: { strategy: explicit, section: Green }",
	);
	assert.match(missing.errors.join(), /TDD-999/);
	assert.match(
		missing.rows.find((r) => r.id === "TDD-001").issues.join(),
		/Unsupported/,
	);
	assert.equal(
		missing.rows.find((r) => r.id === "TDD-002").strategy,
		"missing",
	);
	const native = check(
		"  TDD-001: { strategy: delegated, rationale: Shared, evidence: ../outside }\n  TDD-002: { strategy: harness-native }",
	);
	assert.match(
		native.rows.find((r) => r.id === "TDD-001").issues.join(),
		/delegated.*local evidence/,
	);
	assert.match(
		native.rows.find((r) => r.id === "TDD-002").issues.join(),
		/Explain.*local evidence/,
	);
});

test("CLI fails an otherwise mapped specification on a missing implementation", () => {
	const run = spawnSync(
		process.execPath,
		[
			"bin/agent-profiles.ts",
			"maintain",
			"verify",
			"--root",
			"examples/skill-verification",
			"--implementation",
			"clients/missing",
			"--json",
		],
		{ encoding: "utf8" },
	);
	assert.equal(run.status, 1, run.stderr);
	const report = JSON.parse(run.stdout);
	assert.equal(report.specification.complete, true);
	assert.equal(report.complete, false);
	assert.match(report.errors[0], /IMPLEMENTATION.yaml/);
});
