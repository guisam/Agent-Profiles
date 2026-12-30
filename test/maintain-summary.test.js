import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
import { maintainSummary } from "../src/maintain-summary.ts";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "ap-summary-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	cpSync("examples/skill-drift", root, { recursive: true });
	const read = (name) => readFileSync(join(root, name), "utf8");
	const write = (name, text) => writeFileSync(join(root, name), text);
	const apply = () =>
		maintainSummary(root, {
			apply: true,
			expect: maintainSummary(root).digest,
		});
	return { root, read, write, apply };
}

test("CLI checks the committed table and rejects edited rows even with an unchanged digest", (t) => {
	const { root, read, write } = fixture(t);
	const check = () =>
		execFileSync(
			process.execPath,
			[
				"bin/agent-profiles.ts",
				"maintain",
				"summary",
				"--check",
				"--root",
				root,
			],
			{ stdio: "pipe" },
		);
	check();
	const changed = read("README.md").replace("No decision linked", "Approved");
	write("README.md", changed);
	assert.throws(check, /stale README/);
	assert.equal(read("README.md"), changed);
});

test("preview, drift, decision retirement and guarded README edits", (t) => {
	const { root, read, write, apply } = fixture(t);
	const file = "README.md";
	const intro = "Introduction\r\n";
	write(file, intro);
	const entries = JSON.parse(read("skill-drift.json"));
	const path = "decisions/2026-01-01-review.md";
	mkdirSync(join(root, "decisions"));
	entries[0].decision = path;
	write("skill-drift.json", JSON.stringify(entries));
	assert.throws(() => maintainSummary(root), /Missing or invalid/);
	write(
		path,
		"# Review\n\n**Outcome** accept · 2026-01-01\n\n**Scope** codex | <img>\n\nSupervised only.\n\n## Why\n\nSynthetic replay.\n\n**Source** Trial 7\n",
	);
	const preview = maintainSummary(root);
	assert.match(
		preview.block,
		/accept · .*Supervised only.*Decision source · Trial 7/,
	);
	assert.match(preview.block, /all decisions/);
	assert.doesNotMatch(preview.block, /<img>|codex \| <img>/);
	assert.equal(read(file), intro);
	apply();
	const suffix = "\r\nKeep this.\r\n";
	write(file, read(file) + suffix);
	assert.equal(apply().applied, false);
	const old = maintainSummary(root).digest;
	write(
		"canonical/SPECIFICATION.md",
		`${read("canonical/SPECIFICATION.md")}\nNew requirement\n`,
	);
	assert.throws(
		() => maintainSummary(root, { apply: true, expect: old }),
		/Preview again/,
	);
	assert.match(apply().block, /Historical only · accept/);
	write(
		"decisions/2026-01-02-stop.md",
		`# Stop\n\n**Outcome** retired · 2026-01-02\n\n**Scope** codex\n\n**Lifecycle** retire ${path}\n\nStop all uses.\n\n## Why\n\nPrivacy leak.\n\n**Source** Report 42\n\n## Revisit when\n\nRedaction replay passes.\n`,
	);
	assert.throws(() => maintainSummary(root, { check: true }), /stale/);

	assert.match(
		apply().block,
		/retired · stop use.*Privacy leak.*Revisit when · Redaction replay passes.*Report 42/,
	);
	assert.doesNotMatch(read(file), /accept · |(?<!\r)\n/);
	assert.ok(read(file).startsWith(intro) && read(file).endsWith(suffix));
	write(file, read(file).repeat(2));
	assert.throws(apply, /duplicate/);
});

test("maintain init --summary opts a new read-only workflow into verification", (t) => {
	const { root } = fixture(t);
	const result = JSON.parse(
		execFileSync(
			process.execPath,
			[
				"bin/agent-profiles.ts",
				"maintain",
				"init",
				"--summary",
				"--root",
				root,
				"--json",
			],
			{ encoding: "utf8" },
		),
	);
	assert.match(
		result.files.find((f) => f.file.endsWith(".yml")).content,
		/maintain summary --check --root "\$GITHUB_WORKSPACE"/,
	);
});
