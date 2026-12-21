import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { publishPackage } from "../src/library.ts";
import * as migrations from "../src/migrations.ts";
import {
	applyUpdate,
	formatOutdated,
	formatUpdate,
	outdatedPins,
	previewUpdate,
} from "../src/outdated.ts";
import { installDependencies } from "../src/package-lock.ts";
import { importPackage } from "../src/package-store.ts";
import { resolveInstructions } from "../src/resolve.ts";
import { discoverUpstream } from "../src/upstream.ts";
import {
	decision,
	fixture as promotionFixture,
	put,
	release,
	scope,
	versions as v3Versions,
	writeDecision,
} from "./helpers/promotion-fixture.js";

const cli = fileURLToPath(new URL("../bin/agent-profiles.ts", import.meta.url));
const NAME = "@example/security-review";
const BINDING = "skills.security-review";
const SMALL = { role: "reviewer", model: "fictional-small", host: "codex" };
const LARGE = { role: "reviewer", model: "fictional-large", host: "codex" };

function source(dir, version) {
	const directory = path.join(dir, "sources", version);
	put(
		path.join(directory, "package.yaml"),
		stringify({
			schema_version: 1,
			package: {
				name: NAME,
				version,
				type: "skill",
				description: "Review fictional changes for security defects.",
			},
			entrypoint: "SKILL.md",
			behavior: { delivery: "instruction", hosts: [], effects: [] },
		}),
	);
	put(
		path.join(directory, "SKILL.md"),
		`---\ndescription: Review security.\n---\nReview ${version}.\n`,
	);
	return directory;
}

// A v2 project: a shared default (1.0.0) and a rule for the large model (2.0.0);
// the library also holds 3.0.0.
function v2(t) {
	const dir = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "agent-profiles-outdated-")),
	);
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const root = path.join(dir, "project");
	const store = path.join(dir, "store");
	for (const version of ["1.0.0", "2.0.0", "3.0.0"])
		publishPackage({ storeRoot: store, sourceDirectory: source(dir, version) });
	put(path.join(root, ".agent-profiles/profiles/base.md"), "# Base\n");
	put(path.join(root, ".agent-profiles/roles/reviewer.md"), "# Reviewer\n");
	put(
		path.join(root, ".agent-profiles/agents.yaml"),
		`# Kept across updates.\n${stringify({
			version: 2,
			default_profile: "base",
			default_role: "reviewer",
			models: {
				"fictional-small": { profile: "base" },
				"fictional-large": { profile: "base" },
			},
			families: {},
			profiles: { base: { file: "profiles/base.md" } },
			roles: {
				reviewer: {
					file: "roles/reviewer.md",
					skills: { required: ["security-review"], available: [] },
				},
			},
			skills: { "security-review": { package: NAME, version: "1.0.0" } },
			assignments: {
				"large-review": {
					when: { model: "fictional-large", role: "reviewer" },
					versions: { [BINDING]: "2.0.0" },
				},
			},
		})}`,
	);
	installDependencies({ root, storeRoot: store });
	return { dir, root, store };
}

function tree(directory) {
	const out = {};
	if (!fs.existsSync(directory)) return out;
	const walk = (current) => {
		for (const name of fs.readdirSync(current).sort()) {
			const file = path.join(current, name);
			if (fs.lstatSync(file).isDirectory()) walk(file);
			else
				out[path.relative(directory, file)] = createHash("sha256")
					.update(fs.readFileSync(file))
					.digest("hex");
		}
	};
	walk(directory);
	return out;
}

const selectedVersion = (f, tuple) =>
	resolveInstructions({
		root: f.root,
		storeRoot: f.store ?? f.storeRoot,
		...tuple,
	}).required.find((skill) => skill.package)?.package.version;

test("outdated lists each pin, the tuples it serves, newer versions and evidence", (t) => {
	const f = v2(t);
	const result = outdatedPins({ root: f.root, storeRoot: f.store });
	assert.equal(result.lockState, "valid");
	assert.equal(result.configurationVersion, 2);
	const byRule = Object.fromEntries(
		result.pins.map((pin) => [pin.rule ?? "default", pin]),
	);
	assert.deepEqual(Object.keys(byRule).sort(), ["default", "large-review"]);
	assert.deepEqual(byRule.default.serves, [
		{ role: "reviewer", model: "fictional-small", host: null },
	]);
	assert.deepEqual(byRule["large-review"].serves, [
		{ role: "reviewer", model: "fictional-large", host: null },
	]);
	assert.deepEqual(
		byRule.default.newer.map((n) => [n.version, n.major, n.pinnable]),
		[
			["3.0.0", true, true],
			["2.0.0", true, true],
		],
	);
	assert.deepEqual(
		byRule["large-review"].newer.map((n) => [n.version, n.major]),
		[["3.0.0", true]],
	);
	assert.deepEqual(byRule.default.newer[0].evidence[0].rows, []);
	assert.equal(result.outdated, 2);
	const text = formatOutdated(result);
	assert.match(
		text,
		/skills\.security-review at the default: @example\/security-review@1\.0\.0/,
	);
	assert.match(
		text,
		/Newer: 3\.0\.0 \(major\)\n {4}reviewer × fictional-small: untested/,
	);

	const filtered = outdatedPins({
		root: f.root,
		storeRoot: f.store,
		filter: { model: "fictional-large" },
	});
	assert.deepEqual(
		filtered.pins.map((pin) => pin.rule),
		["large-review"],
	);
});

test("update previews without writing and changes exactly the target tuple", (t) => {
	const f = v2(t);
	const before = [f.root, f.store].map(tree);
	const preview = previewUpdate({
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		version: "3.0.0",
		assignment: SMALL,
	});
	assert.equal(preview.status, "preview");
	assert.equal(preview.rule.action, "add");
	assert.deepEqual(preview.rule.when, SMALL);
	assert.match(preview.rule.id, /^update-[0-9a-f]{16}$/);
	assert.deepEqual(preview.changed, [
		{
			tuple: SMALL,
			binding: BINDING,
			from: `${NAME}@1.0.0`,
			to: `${NAME}@3.0.0`,
		},
	]);
	assert.deepEqual(preview.evidence, []);
	assert.match(preview.previewDigest, /^[0-9a-f]{64}$/);
	assert.match(
		formatUpdate(preview),
		/Preview \(nothing written\)[\s\S]*--apply --expect [0-9a-f]{64}/,
	);
	assert.deepEqual([f.root, f.store].map(tree), before);
});

test("update --apply edits one rule, keeps comments, refreshes the lock and stamps", (t) => {
	const f = v2(t);
	const input = {
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		version: "3.0.0",
		assignment: SMALL,
	};
	const { previewDigest } = previewUpdate(input);
	const applied = applyUpdate({ ...input, expect: previewDigest });
	assert.equal(applied.status, "updated");
	assert.match(applied.stampDigest, /^[0-9a-f]{64}$/);
	const text = fs.readFileSync(
		path.join(f.root, ".agent-profiles/agents.yaml"),
		"utf8",
	);
	assert.ok(text.startsWith("# Kept across updates.\n"), text);
	const config = parse(text);
	assert.deepEqual(config.assignments[applied.rule.id], {
		when: SMALL,
		versions: { [BINDING]: "3.0.0" },
	});
	assert.equal(config.skills["security-review"].version, "1.0.0");
	assert.equal(selectedVersion(f, SMALL), "3.0.0");
	assert.equal(
		selectedVersion(f, { role: "reviewer", model: "fictional-small" }),
		"1.0.0",
	);
	assert.equal(selectedVersion(f, LARGE), "2.0.0");
	assert.equal(
		outdatedPins({ root: f.root, storeRoot: f.store }).lockState,
		"valid",
	);

	// The added rule now pins the exact tuple, so the next update replaces it in place.
	const again = applyUpdate({ ...input, version: "2.0.0" });
	assert.equal(again.rule.action, "replace");
	assert.equal(again.rule.id, applied.rule.id);
	assert.equal(selectedVersion(f, SMALL), "2.0.0");
});

test("already pinned is reported without writing", (t) => {
	const f = v2(t);
	const before = [f.root, f.store].map(tree);
	const result = applyUpdate({
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		version: "2.0.0",
		assignment: LARGE,
	});
	assert.equal(result.status, "already-pinned");
	assert.match(
		formatUpdate(result),
		/already selects @example\/security-review@2\.0\.0; nothing to do/,
	);
	assert.deepEqual([f.root, f.store].map(tree), before);
});

test("update refusals leave the project and store unchanged", (t) => {
	const f = v2(t);
	const input = {
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		version: "3.0.0",
		assignment: SMALL,
	};
	const { previewDigest } = previewUpdate(input);
	const before = [f.root, f.store].map(tree);
	for (const [change, message] of [
		[{ version: "9.9.9" }, /9\.9\.9: not in the library/],
		[{ assignment: { ...SMALL, host: "" } }, /--host is required/],
		[{ binding: "skills.absent" }, /skills\.absent is not selected/],
		[
			{ requireEvidence: true },
			/--require-evidence: .* has no promoted evidence/,
		],
		[{ expect: "0".repeat(64) }, /changed since the preview/],
	])
		assert.throws(() => applyUpdate({ ...input, ...change }), message);
	assert.deepEqual([f.root, f.store].map(tree), before);

	// A configuration edit between preview and apply is refused by the preview digest.
	const config = path.join(f.root, ".agent-profiles/agents.yaml");
	fs.appendFileSync(config, "# edited after the preview\n");
	assert.throws(
		() => applyUpdate({ ...input, expect: previewDigest }),
		/changed since the preview/,
	);
});

test("v3: newer versions need a release label; update pins the revision", (t) => {
	const f = promotionFixture(t);
	// An imported-only version cannot be pinned in v3.
	const unlabeled = path.join(f.dir, "unlabeled");
	put(
		path.join(unlabeled, "package.yaml"),
		stringify({
			schema_version: 1,
			package: { name: release.name, version: "9.0.0", type: "skill" },
			entrypoint: "SKILL.md",
			behavior: { delivery: "instruction", hosts: [], effects: [] },
		}),
	);
	put(path.join(unlabeled, "SKILL.md"), "---\ndescription: x\n---\nx\n");
	importPackage({ sourceDirectory: unlabeled, storeRoot: f.storeRoot });

	const result = outdatedPins({ root: f.root, storeRoot: f.storeRoot });
	assert.equal(result.configurationVersion, 3);
	const pin = result.pins.find((p) => p.rule === "worker-0");
	assert.equal(pin.version, v3Versions[0]);
	const nine = pin.newer.find((n) => n.version === "9.0.0");
	assert.equal(nine.pinnable, false);
	assert.equal(nine.reason, "needs revision record");
	const adopted = pin.newer.find((n) => n.version === v3Versions[2]);
	assert.equal(adopted.source, "adopted");
	assert.equal(adopted.pinnable, true);
	assert.match(
		formatOutdated(result),
		/Newer: 9\.0\.0 \(major\); needs revision record/,
	);

	const opus = { role: "worker", model: "opus", host: "claude" };
	assert.throws(
		() =>
			previewUpdate({
				root: f.root,
				storeRoot: f.storeRoot,
				binding: "skills.reviewer",
				version: "9.0.0",
				assignment: opus,
			}),
		/has no release label; configuration v3 pins a revision/,
	);
	const applied = applyUpdate({
		root: f.root,
		storeRoot: f.storeRoot,
		binding: "skills.reviewer",
		version: v3Versions[2],
		assignment: opus,
	});
	assert.equal(applied.status, "updated");
	// worker-1 already pins exactly opus × worker × claude, so it is replaced in place.
	assert.deepEqual(applied.rule, {
		id: "worker-1",
		when: opus,
		action: "replace",
	});
	const config = parse(fs.readFileSync(f.configFile, "utf8"));
	assert.deepEqual(config.assignments["worker-1"].bindings["skills.reviewer"], {
		package: release.name,
		version: v3Versions[2],
		revision: f.records.get(v3Versions[2]).recordDigest,
	});
	assert.equal(
		config.assignments["worker-0"].bindings["skills.reviewer"].version,
		v3Versions[0],
	);
});

test("v3: after promotion, update reports the promoted tuple as already pinned and shows its evidence", (t) => {
	const f = promotionFixture(t);
	writeDecision(f, decision(f));
	migrations.applyMigrationPromotion({
		root: f.root,
		storeRoot: f.storeRoot,
		decisionFile: f.decisionFile,
	});
	const result = previewUpdate({
		root: f.root,
		storeRoot: f.storeRoot,
		binding: "skills.reviewer",
		version: release.version,
		assignment: scope,
	});
	assert.equal(result.status, "already-pinned");
	assert.deepEqual(
		result.evidence.map((row) => [row.outcome, row.origin]),
		[["promoted", "evaluated here"]],
	);
	// For another model, the promoted version is newer, with evidence for local-llm only.
	const outdated = outdatedPins({
		root: f.root,
		storeRoot: f.storeRoot,
		filter: { model: "opus" },
	});
	const promoted = outdated.pins[0].newer.find(
		(n) => n.version === release.version,
	);
	assert.equal(promoted.source, "promoted");
	assert.deepEqual(promoted.evidence[0].rows, []);
});

test("CLI: outdated and update print text and JSON and validate options", (t) => {
	const f = v2(t);
	const run = (...args) =>
		spawnSync(
			process.execPath,
			[cli, ...args, "--root", f.root, "--store", f.store],
			{
				encoding: "utf8",
			},
		);
	const remote = run("outdated", "--upstream", "--json");
	assert.equal(remote.status, 0, remote.stderr);
	assert.deepEqual(
		JSON.parse(remote.stdout).upstream.map((r) => r.status),
		["untracked", "untracked"],
	);
	assert.notEqual(run("outdated", "--check", "--upstream").status, 0);
	const outdated = run("outdated");
	assert.equal(outdated.status, 0, outdated.stderr);
	assert.match(outdated.stdout, /2 pins with newer versions/);
	const target = [
		"--model",
		SMALL.model,
		"--role",
		SMALL.role,
		"--host",
		SMALL.host,
	];
	const preview = run("update", BINDING, "3.0.0", ...target, "--json");
	assert.equal(preview.status, 0, preview.stderr);
	const { previewDigest, status } = JSON.parse(preview.stdout);
	assert.equal(status, "preview");
	const applied = run(
		"update",
		BINDING,
		"3.0.0",
		...target,
		"--apply",
		"--expect",
		previewDigest,
	);
	assert.equal(applied.status, 0, applied.stderr);
	assert.match(
		applied.stdout,
		/^Updated: skills\.security-review for reviewer × fictional-small × codex/,
	);
	for (const [args, message] of [
		[["outdated", "extra"], /Usage: agent-profiles outdated/],
		[["update", BINDING], /Usage: agent-profiles update/],
		[["outdated", "--apply"], /--apply is not supported by outdated/],
		[
			["update", BINDING, "3.0.0", ...target, "--expect", "x"],
			/--expect is only supported with --apply/,
		],
		[
			[
				"update",
				BINDING,
				"3.0.0",
				"--model",
				"m",
				"--role",
				"a",
				"--role",
				"b",
				"--host",
				"h",
			],
			/accepts one --role/,
		],
	]) {
		const result = run(...args);
		assert.equal(result.status, 1, args.join(" "));
		assert.match(result.stderr, message, args.join(" "));
	}
});

test("pinning the old version stays fixed until inheritance is restored, even at identical versions", (t) => {
	const f = v2(t);
	const file = path.join(f.root, ".agent-profiles/agents.yaml");
	const input = {
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		assignment: SMALL,
	};
	const move = (version) => {
		const preview = previewUpdate({ ...input, version });
		assert.equal(preview.status, "preview");
		return applyUpdate({ ...input, version, expect: preview.previewDigest });
	};
	const setDefault = (version) => {
		const config = parse(fs.readFileSync(file, "utf8"));
		config.skills["security-review"].version = version;
		put(file, stringify(config));
		installDependencies({ root: f.root, storeRoot: f.store });
	};
	move("3.0.0");
	move("pin:1.0.0");
	setDefault("2.0.0");
	assert.equal(selectedVersion(f, SMALL), "1.0.0");
	const restore = { ...input, version: "inherit" };
	const before = tree(f.root);
	const preview = previewUpdate(restore);
	assert.deepEqual(tree(f.root), before);
	assert.equal(preview.after.version, "2.0.0");
	assert.equal(preview.inheritedFrom, "binding-default");
	assert.match(preview.applyCommand, / inherit /);
	setDefault("1.0.0");
	assert.throws(
		() => applyUpdate({ ...restore, expect: preview.previewDigest }),
		/changed since the preview/,
	);
	const restored = move("inherit");
	assert.equal(restored.edits[0].action, "remove-rule");
	assert.deepEqual(
		Object.keys(parse(fs.readFileSync(file, "utf8")).assignments),
		["large-review"],
	);
	setDefault("3.0.0");
	assert.equal(selectedVersion(f, SMALL), "3.0.0");
	assert.equal(selectedVersion(f, LARGE), "2.0.0");
	assert.throws(
		() => previewUpdate({ ...restore, assignment: LARGE }),
		/already inheriting/,
	);
	move("pin:2.0.0");
	assert.equal(move("inherit").after.version, "3.0.0");
});

test("restore one binding in a shared exact rule and fall back to the broader model rule", (t) => {
	const f = v2(t);
	const file = path.join(f.root, ".agent-profiles/agents.yaml");
	const config = parse(fs.readFileSync(file, "utf8"));
	config.skills.other = { ...config.skills["security-review"] };
	config.roles.reviewer.skills.available = ["other"];
	config.assignments.exact = {
		when: LARGE,
		versions: { [BINDING]: "3.0.0", "skills.other": "2.0.0" },
	};
	put(file, stringify(config));
	installDependencies({ root: f.root, storeRoot: f.store });
	const result = applyUpdate({
		root: f.root,
		storeRoot: f.store,
		binding: BINDING,
		assignment: LARGE,
		version: "inherit",
	});
	assert.equal(result.inheritedFrom, "large-review");
	assert.equal(result.edits[0].action, "remove-binding");
	assert.equal(selectedVersion(f, LARGE), "2.0.0");
	assert.deepEqual(
		parse(fs.readFileSync(file, "utf8")).assignments.exact.versions,
		{ "skills.other": "2.0.0" },
	);
});

test("upstream verifies the installed source and compares only its directory without fetching bodies", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ap-upstream-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const storeRoot = path.join(dir, "store");
	const old = "a".repeat(40),
		latest = "b".repeat(40);
	const pins = [];
	for (const version of ["1.0.0", "2.0.0", "3.0.0"]) {
		const root = source(dir, version);
		put(
			path.join(root, "PROVENANCE.md"),
			`Source: https://github.com/example/repo/tree/${version === "3.0.0" ? "main" : old}/skills/foo\n`,
		);
		publishPackage({ storeRoot, sourceDirectory: root });
		pins.push({ binding: BINDING, package: NAME, version });
	}
	const data = fs.readFileSync(path.join(dir, "sources", "1.0.0", "SKILL.md"));
	const sha = createHash("sha1")
		.update(`blob ${data.length}\0`)
		.update(data)
		.digest("hex");
	const skill = {
		path: "skills/foo/SKILL.md",
		type: "blob",
		mode: "100644",
		sha,
	};
	let extra = [];
	const calls = [];
	const request = async (url) => {
		calls.push(url);
		if (url.includes("/commits/"))
			return new Response(url.endsWith("HEAD") ? latest : old);
		return Response.json({
			truncated: false,
			tree: [skill, ...(url.includes(latest) ? extra : [])],
		});
	};
	const before = tree(storeRoot);
	extra = [{ ...skill, path: "skills/foobar/SKILL.md" }];
	const rows = await discoverUpstream([...pins, pins[0]], storeRoot, request);
	assert.deepEqual(
		rows.map((r) => r.status),
		["unchanged", "unknown", "unknown"],
	);
	assert.match(rows[1].reason, /differ/);
	assert.equal(calls.length, 4);
	extra = [{ ...skill, path: "skills/foo/tool.sh" }];
	const [changed] = await discoverUpstream([pins[0]], storeRoot, request);
	assert.deepEqual(changed.changes, [{ file: "tool.sh", kind: "added" }]);
	const [failed] = await discoverUpstream(
		[pins[0]],
		storeRoot,
		async () => new Response(null, { status: 404 }),
	);
	assert.equal(failed.status, "unknown");
	assert.deepEqual(tree(storeRoot), before);
});

test("guided import binds review to bytes and preserves the installed version", async (t) => {
	const { importUpstream } = await import("../src/upstream-import.ts");
	const { readLibraryVersion } = await import("../src/library.ts");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ap-import-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const storeRoot = path.join(dir, "store");
	const root = source(dir, "1.0.0");
	const old = "c".repeat(40),
		head = "d".repeat(40);
	put(
		path.join(root, "PROVENANCE.md"),
		`Source: https://github.com/example/repo/tree/${old}/foo\nRequires review.\n`,
	);
	publishPackage({ storeRoot, sourceDirectory: root });
	const original = fs.readFileSync(path.join(root, "SKILL.md"));
	const next = Buffer.concat([
		original,
		Buffer.from('Call the Skill tool with "helper".\n'),
	]);
	let mode = "100644",
		body = next;
	const request = async (url) => {
		if (url.includes("/commits/"))
			return new Response(url.endsWith(old) ? old : head);
		if (url.startsWith("https://raw.githubusercontent.com/"))
			return new Response(body);
		const data = url.includes(old) ? original : next;
		const sha = createHash("sha1")
			.update(`blob ${data.length}\0`)
			.update(data)
			.digest("hex");
		return Response.json({
			truncated: false,
			tree: [
				{ path: "foo/SKILL.md", type: "blob", mode, sha, size: data.length },
			],
		});
	};
	let confirmations = 0;
	const options = {
		spec: `${NAME}@1.0.0`,
		version: "1.0.1",
		storeRoot,
		confirm: async () => {
			confirmations++;
		},
	};
	const before = tree(storeRoot);
	const preview = await importUpstream(options, request);
	assert.ok(preview.addedSignals.includes("skill reference: helper"));
	const apply = { ...options, apply: true, expect: preview.previewDigest };
	await assert.rejects(
		importUpstream({ ...apply, expect: "0".repeat(64) }, request),
		/preview changed/,
	);
	mode = "100755";
	await assert.rejects(importUpstream(apply, request), /executable/);
	mode = "100644";
	body = original;
	await assert.rejects(importUpstream(apply, request), /does not match/);
	body = next;
	assert.deepEqual(tree(storeRoot), before);
	assert.equal(confirmations, 0);
	const imported = await importUpstream(apply, request);
	assert.equal(confirmations, 1);
	assert.equal(imported.sha256, preview.sha256);
	const read = (version) =>
		readLibraryVersion({ storeRoot, name: NAME, version }).files;
	assert.deepEqual(
		read("1.0.0").find((f) => f.path === "SKILL.md").bytes,
		original,
	);
	assert.deepEqual(
		read("1.0.1").find((f) => f.path === "SKILL.md").bytes,
		next,
	);
	assert.match(
		read("1.0.1")
			.find((f) => f.path === "PROVENANCE.md")
			.bytes.toString(),
		/Requires review/,
	);
});
