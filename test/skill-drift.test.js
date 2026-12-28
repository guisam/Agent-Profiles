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
import { formatDrift, skillDrift } from "../src/skill-drift.ts";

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
	rmSync(join(root, "canonical/SPECIFICATION.md"));
	writeFileSync(join(root, "canonical/reference.md"), "Additional resource");
	assert.deepEqual(reasons(), [
		["canonical changed", "specification changed", "adaptation changed"],
		["canonical changed", "specification changed"],
	]);
});

test("0.55.0 inline specifications keep their reviewed fingerprint and cannot shadow a new one", (t) => {
	const root = pilot(t);
	const name = join(root, "canonical/SPECIFICATION.md");
	writeFileSync(join(root, "canonical/NORTH_STAR.md"), readFileSync(name));
	assert.throws(() => skillDrift(root), /Choose one specification/);
	rmSync(name);
	const file = join(root, "skill-drift.json");
	const entries = JSON.parse(readFileSync(file, "utf8"));
	for (const { reviewed } of entries) {
		delete reviewed.specification;
		reviewed.northStar =
			"1128dd7c7f347943ef9e8a33e250f5ff057c6a5a33fe6377ec0c00f53f4be3f3";
	}
	writeFileSync(file, JSON.stringify(entries));
	assert.deepEqual(
		skillDrift(root).map((r) => r.reasons),
		[[], []],
	);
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

test("show the review reason with file changes, only diffing verified bytes", (t) => {
	const root = pilot(t),
		baseline = pilot(t);
	appendFileSync(join(root, "clients/codex/SKILL.md"), "Always ask again.\n");
	writeFileSync(join(root, "canonical/logo.bin"), Buffer.from([0, 255]));
	rmSync(join(root, "canonical/SPECIFICATION.md"));
	const [row] = skillDrift(root);
	assert.deepEqual(
		row.changes.map((c) => [c.path, c.status]),
		[
			["canonical/SPECIFICATION.md", "removed"],
			["canonical/logo.bin", "added"],
			["clients/codex/SKILL.md", "changed"],
		],
	);
	assert.ok(row.changes.every((c) => c.diff === undefined));
	const verified = skillDrift(root, baseline);
	const output = formatDrift(verified);
	assert.match(output, /Preserve: Keep separate checklist/);
	assert.match(output, /\+Always ask again/);
	assert.match(output, /binary or non-UTF-8/);
	assert.equal(verified[1].changes.length, 2);
	appendFileSync(join(baseline, "canonical/SKILL.md"), "Unreviewed text");
	const stale = skillDrift(root, baseline)[0];
	assert.match(stale.unavailable, /does not match/);
	assert.deepEqual(stale.changes, row.changes);
});

test("retain approved reasoning if removed and support old fingerprint-only rows", (t) => {
	const root = pilot(t),
		baseline = pilot(t);
	const f = join(root, "skill-drift.json");
	const rows = JSON.parse(readFileSync(f, "utf8"));
	delete rows[0].rationale;
	delete rows[1].rationale;
	delete rows[1].reviewed.rationale;
	delete rows[1].reviewed.files;
	writeFileSync(f, JSON.stringify(rows));
	const [removed, legacy] = skillDrift(root);
	assert.deepEqual(removed.reasons, ["rationale changed"]);
	assert.match(
		formatDrift([removed]),
		/Previously reviewed:[\s\S]+Keep separate checklist/,
	);
	assert.deepEqual(legacy.reasons, []);
	appendFileSync(join(root, "canonical/SKILL.md"), "Change\n");
	assert.equal(
		skillDrift(root, baseline)[1].changes[0].path,
		"canonical/SKILL.md",
	);
});

test("attribute a Windows checkout conversion without inventing a text edit", (t) => {
	const root = pilot(t),
		baseline = pilot(t);
	const file = join(root, "clients/codex/SKILL.md");
	writeFileSync(file, readFileSync(file, "utf8").replaceAll("\n", "\r\n"));
	const [row] = skillDrift(root, baseline);
	assert.equal(row.changes[0].note, "line endings only");
});

test("drift inspects the full changed file without executing it", (t) => {
	const root = pilot(t);
	writeFileSync(
		join(root, "clients/codex/new.js"),
		"throw new Error('must never run');\n" +
			"\n".repeat(100) +
			"// bypass approval",
	);
	const rows = skillDrift(root);
	assert.equal(rows[1].changes.length, 0);
	assert.match(
		formatDrift(rows),
		/executable or active content, instruction override \(line 102\)/,
	);
});
