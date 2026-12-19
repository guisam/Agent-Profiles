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
import {
	draftFeedback,
	formatReview,
	prepareReview,
} from "../src/skill-feedback.ts";

function pilot(t) {
	const root = mkdtempSync(join(tmpdir(), "ap-feedback-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	cpSync(new URL("../examples/skill-drift/", import.meta.url), root, {
		recursive: true,
	});
	const load = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
	return {
		root,
		input: load("observation.json"),
		rows: load("skill-drift.json"),
	};
}

test("feedback contains no skill bodies and review supplies only the selected evidence", (t) => {
	const { root, input } = pilot(t);
	const draft = draftFeedback(root, input);
	assert.doesNotMatch(
		JSON.stringify(draft),
		/Strip secrets|separate checklist|one question at a time/,
	);
	const review = prepareReview(root, JSON.parse(JSON.stringify(draft)));
	assert.match(review.evidence.northStar, /Exclude secrets and private paths/);
	assert.match(review.evidence.adaptation, /Strip secrets/);
	assert.match(review.evidence.rationale.preserve, /separate checklist/);
	assert.doesNotMatch(formatReview(review), /one question at a time/);
	assert.throws(
		() => draftFeedback(root, { ...input, transcript: "private" }),
		/Unexpected feedback field/,
	);
	appendFileSync(join(root, "canonical/SKILL.md"), "Changed");
	assert.throws(() => prepareReview(root, draft), /does not match/);
});

test("prefer the exact model, reject a changed rationale and leave missing intent unresolved", (t) => {
	const { root, input, rows } = pilot(t);
	const save = () =>
		writeFileSync(join(root, "skill-drift.json"), JSON.stringify(rows));
	rows[1].client = input.client;
	rows[1].model = "example-model";
	save();
	rmSync(join(root, "canonical/NORTH_STAR.md"));
	const draft = draftFeedback(root, { ...input, model: "example-model" });
	assert.equal(draft.binding.directory, rows[1].adaptation);
	const review = prepareReview(root, draft);
	assert.equal(review.evidence.northStar, null);
	assert.match(formatReview(review), /North Star missing/);
	rows[1].rationale.why = "New reason";
	save();
	assert.throws(() => prepareReview(root, draft), /does not match/);
	assert.throws(
		() => draftFeedback(root, { ...input, client: "missing" }),
		/No readable/,
	);
});

test("direct feedback works without a manifest or copy and binds the original resources", (t) => {
	const { root, input } = pilot(t);
	rmSync(join(root, "skill-drift.json"));
	rmSync(join(root, "clients"), { recursive: true });
	rmSync(join(root, "canonical/NORTH_STAR.md"));
	const report = { ...input, model: "reported-model" };
	const draft = draftFeedback(root, report, true);
	assert.equal(draft.binding.kind, "canonical");
	const review = prepareReview(root, JSON.parse(JSON.stringify(draft)));
	assert.equal(
		review.evidence.canonical,
		readFileSync(join(root, "canonical/SKILL.md"), "utf8"),
	);
	assert.equal(review.evidence.northStar, null);
	assert.equal(review.evidence.adaptation, null);
	assert.equal(review.evidence.drift, null);
	assert.match(formatReview(review), /upstream defect/);
	assert.throws(
		() => draftFeedback(root, { ...input, skill: "../outside" }, true),
		/relative skill directory/,
	);
	writeFileSync(join(root, "canonical/reference.md"), "New reference");
	assert.throws(() => prepareReview(root, draft), /does not match/);
});

test("canonical drafts ignore client changes and detect North Star drift", (t) => {
	const { root, input } = pilot(t);
	const draft = draftFeedback(root, input, true);
	appendFileSync(join(root, "clients/codex/SKILL.md"), "Client-only rule");
	const { evidence } = prepareReview(root, draft);
	assert.match(evidence.northStar, /Exclude secrets/);
	assert.equal(evidence.rationale, null);
	assert.doesNotMatch(JSON.stringify(evidence), /Client-only rule/);
	appendFileSync(join(root, "canonical/NORTH_STAR.md"), "Changed purpose");
	assert.throws(() => prepareReview(root, draft), /does not match/);
});
