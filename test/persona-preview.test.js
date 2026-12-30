import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { previewPersonas } from "../src/persona-preview.ts";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "ap persona "));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	function put(file, text) {
		const p = join(root, file);
		mkdirSync(dirname(p), { recursive: true });
		writeFileSync(p, text);
	}
	function cli(...flags) {
		return spawnSync(
			process.execPath,
			["bin/agent-profiles.ts", "persona", "preview", root, ...flags],
			{ encoding: "utf8" },
		);
	}
	for (const name of ["audit", "trace", "tests", "handoff"])
		put(`skills/${name}/SKILL.md`, `---\nname: ${name}\n---\nPrivate body`);
	return { root, put, cli };
}
test("declared, inferred and command-only references remain separate without writing or echoing bodies", (t) => {
	const { root, put, cli } = fixture(t);
	put(
		"agents/check.md",
		"---\nname: check\nskills: [audit, missing]\ntools: [Read]\n---\nUse `tests`.\nIf enabled consult skills/trace/SKILL.md.\n- **Invoke via:** `/release`",
	);
	put("agents/solo.md", "No references");
	put("commands/release.toml", 'prompt = """\nInvoke the handoff skill.\n"""');
	const before = readdirSync(root, { recursive: true });
	const r = cli("--json");
	assert.equal(r.status, 0, r.stderr);
	const report = JSON.parse(r.stdout);
	const [check, solo] = report.personas;
	assert.deepEqual(
		check.findings.map((f) => [f.skill, f.status]),
		[
			["audit", "required"],
			["missing", "unresolved"],
			["tests", "recommended"],
			["trace", "conditional"],
		],
	);
	assert.deepEqual(check.toolOrPermissionHints, ["agents/check.md:4"]);
	assert.equal(check.commandContext[0].source, "commands/release.toml:2");
	assert.equal(check.commandContext[0].via, "agents/check.md:8");
	assert.equal(solo.unresolved, true);
	assert.doesNotMatch(r.stdout, /Private body/);
	assert.equal(previewPersonas(root).sourceDigest, report.sourceDigest);
	assert.match(cli().stdout, /command only.*handoff/);
	assert.notEqual(cli("--apply").status, 0);
	assert.deepEqual(readdirSync(root, { recursive: true }), before);
	put("agents/solo.md", "New text");
	assert.notEqual(previewPersonas(root).sourceDigest, report.sourceDigest);
});
test("negative references and missing paths never become requirements", (t) => {
	const { root, put } = fixture(t);
	put(
		"agents/check.md",
		"---\nskills: [tests]\n---\nRun `tests` in the main session. It does not spawn this persona.\nSee skills/unknown/SKILL.md.",
	);
	const { findings } = previewPersonas(root).personas[0];
	assert.equal(findings.length, 3);
	assert.ok(findings.every((f) => f.status === "unresolved"));
	assert.match(findings[0].reason, /Conflicting/);
});
test("reject malformed inputs and linked files", (t) => {
	const { root, put } = fixture(t);
	put("agents/check.md", "---\nskills: [audit\n---");
	assert.throws(() => previewPersonas(root), /Invalid front matter/);
	put("agents/check.md", "Review");
	linkSync(join(root, "agents/check.md"), join(root, "agents/other.md"));
	assert.throws(() => previewPersonas(root), /linked/);
});
