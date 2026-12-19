import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatInstall, installPreview } from "../src/install-preview.ts";
import { previewSkills } from "../src/skill-preview.ts";

function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "ap-conflicts-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	function put(dir, name, body) {
		const target = path.join(root, dir);
		fs.mkdirSync(target, { recursive: true });
		fs.writeFileSync(
			path.join(target, "SKILL.md"),
			`---\nname: ${name}\ndescription: test\n---\n${body}`,
		);
	}
	put("incoming/start", "start", 'Call the Skill tool with "plan".');
	const project = path.join(root, "project");
	fs.mkdirSync(project);
	const report = () => ({
		...previewSkills(path.join(root, "incoming"), "start", "a".repeat(40)),
		root: "demo/source",
	});
	return { project, put, report };
}
test("preview flags Gemini shadowing, aliases and identical content without changing files", (t) => {
	const { project, put, report } = fixture(t);
	put("incoming/plan", "plan", "original");
	put("project/.agents/skills/alias", "plan", "private");
	put("project/.gemini/skills/plan", "plan", "original");
	put("project/.claude/skills/start", "different", "other");
	const before = fs.readdirSync(project, { recursive: true });
	const result = installPreview(report(), project);
	const [entry, plan] = result.skills;
	assert.equal(entry.conflicts[0].directory, ".claude/skills/start");
	assert.equal(entry.dependencies[0].candidates[0].sha256, plan.sha256);
	assert.equal(plan.conflicts[0].status, "different content");
	assert.match(plan.conflicts[1].status, /identical content/);
	assert.match(formatInstall(result), /Gemini may select/);
	assert.doesNotMatch(JSON.stringify(result), /private/);
	assert.deepEqual(fs.readdirSync(project, { recursive: true }), before);
});
test("unrelated publishers and local names cannot fill a missing dependency", (t) => {
	const { project, put, report } = fixture(t);
	put("project/.agents/skills/plan", "plan", "private");
	const other = {
		name: "plan",
		alias: "other",
		repo: "other/tools",
		revision: "b".repeat(40),
		directory: "skills/plan",
	};
	const result = installPreview(report(), project, [other]);
	const [d] = result.skills[0].dependencies;
	assert.equal(d.status, "missing");
	assert.deepEqual(d.candidates, []);
	assert.deepEqual(d.otherSources, [other]);
	assert.match(formatInstall(result), /origin unverified/);
	assert.doesNotMatch(formatInstall(result), /No matching names/);
	assert.match(formatInstall(installPreview(report())), /unchecked/);
	put("incoming/a", "plan", "a");
	put("incoming/b", "plan", "b");
	assert.equal(
		installPreview(report()).skills[0].dependencies[0].status,
		"ambiguous",
	);
});
test("linked roots and invalid targets cannot produce a clean preview", (t) => {
	const { project, put, report } = fixture(t);
	put("project/.gemini/skills/start", "start", "body");
	fs.writeFileSync(
		path.join(project, ".gemini/skills/start/SKILL.md"),
		"invalid",
	);
	assert.deepEqual(installPreview(report(), project).unresolved, [
		".gemini/skills/start",
	]);
	fs.symlinkSync(
		path.join(project, ".gemini"),
		path.join(project, ".agents"),
		"junction",
	);
	assert.throws(() => installPreview(report(), project), /linked/);
});
