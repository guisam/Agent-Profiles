import assert from "node:assert/strict";
import {
	appendFileSync,
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { skillDrift } from "../src/skill-drift.ts";

function pilot(t) {
	const root = mkdtempSync(join(tmpdir(), "ap-drift-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	cpSync(new URL("../examples/skill-drift/", import.meta.url), root, {
		recursive: true,
	});
	return root;
}

test("reviewed trees flag client changes locally and shared changes for both", (t) => {
	const root = pilot(t);
	const reasons = () => skillDrift(root).map((row) => row.reasons);
	assert.deepEqual(reasons(), [[], []]);
	appendFileSync(join(root, "clients/codex/SKILL.md"), "New guidance");
	assert.deepEqual(reasons(), [["adaptation changed"], []]);
	rmSync(join(root, "canonical/NORTH_STAR.md"));
	writeFileSync(join(root, "canonical/reference.md"), "Additional resource");
	assert.deepEqual(reasons(), [
		["canonical changed", "North Star changed", "adaptation changed"],
		["canonical changed", "North Star changed"],
	]);
});

test("a new target needs review, missing files stay visible and paths cannot escape", (t) => {
	const root = pilot(t);
	const file = join(root, "skill-drift.json");
	const entries = JSON.parse(readFileSync(file, "utf8"));
	const save = () => writeFileSync(file, JSON.stringify(entries));
	entries[0].model = "new-model";
	delete entries[1].reviewed;
	save();
	assert.deepEqual(
		skillDrift(root).map((r) => r.reasons),
		[["target changed"], ["unreviewed"]],
	);
	entries[1].adaptation = "missing";
	save();
	assert.equal(skillDrift(root)[1].current, null);
	entries[1].adaptation = "../outside";
	save();
	assert.throws(() => skillDrift(root), /relative skill directory/);
});
