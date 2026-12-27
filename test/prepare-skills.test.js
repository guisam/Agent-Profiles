import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { lookupPackage } from "../src/package-store.ts";
import { prepareSkills } from "../src/prepare-skills.ts";

const cli = fileURLToPath(new URL("../bin/agent-profiles.ts", import.meta.url));
function trial(t) {
	const cwd = mkdtempSync(path.join(os.tmpdir(), "ap prepare "));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const directory = path.join(cwd, "source");
	const storeRoot = path.join(cwd, "store");
	function skill(dir, name, body = "Helper") {
		const target = path.join(directory, dir);
		mkdirSync(target, { recursive: true });
		writeFileSync(
			path.join(target, "SKILL.md"),
			`---\nname: ${name}\ndescription: Example\n---\n${body}\n`,
		);
	}
	skill("wrapper", "grill-me", 'Call the Skill tool with "grilling".');
	skill("helper", "grilling");
	const source = `https://github.com/example/skills/tree/${"a".repeat(40)}/skills`;
	const run = (...args) =>
		spawnSync(process.execPath, [cli, ...args], {
			cwd,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: cwd,
				USERPROFILE: cwd,
				AGENT_PROFILES_TRUST: path.join(cwd, "trust.yaml"),
				AGENT_PROFILES_STORE: storeRoot,
			},
		});
	return {
		skill,
		cwd,
		run,
		options: {
			directory,
			id: "grill-me",
			storeRoot,
			source,
			confirm: async () => {},
		},
	};
}

test("prepare previews a helper first, rejects stale approval and upgrades only the stock starter", async (t) => {
	const { cwd, skill, run, options } = trial(t);
	const init = run("init", "--root", cwd, "--agent", "codex");
	// This isolated source fixture has no installed CLI for the generated bootstrap.
	if (init.status !== 0)
		assert.match(init.stderr, /not installed in this repository/);
	const config = path.join(cwd, ".agent-profiles/agents.yaml");
	const original = readFileSync(config);
	const args = [
		"library",
		"prepare",
		options.directory,
		options.id,
		options.source,
		"--starter",
		".",
		"--json",
	];
	const preview = run(...args);
	assert.equal(preview.status, 0, preview.stderr);
	const result = JSON.parse(preview.stdout);
	assert.deepEqual(result.available, ["grilling", "grill-me"]);
	assert.deepEqual(result.skills["grill-me"].requires, ["grilling"]);
	assert.deepEqual(readFileSync(config), original);
	const apply = {
		...options,
		starter: cwd,
		apply: true,
		expect: result.previewDigest,
	};
	skill("helper", "grilling", "Changed");
	await assert.rejects(prepareSkills(apply), /changed/);
	skill("helper", "grilling");
	writeFileSync(config, Buffer.concat([original, Buffer.from("# custom\n")]));
	await assert.rejects(prepareSkills(apply), /unmodified/);
	assert.ok(!existsSync(options.storeRoot));
	writeFileSync(config, original);
	const applied = run(...args, "--apply", "--expect", result.previewDigest);
	assert.equal(applied.status, 0, applied.stderr);
	const installed = parse(readFileSync(config, "utf8"));
	assert.equal(installed.version, 2);
	assert.deepEqual(installed.roles.implementer.skills.available, [
		"testing",
		"grilling",
		"grill-me",
	]);
	assert.ok(
		!existsSync(path.join(options.directory, "helper", "package.yaml")),
	);
	const pkg = lookupPackage({
		...installed.skills.grilling,
		name: installed.skills.grilling.package,
		storeRoot: options.storeRoot,
	});
	assert.equal(
		pkg.files.find((f) => f.path === "PROVENANCE.md").bytes.toString(),
		`Source: ${options.source}/helper\n`,
	);
	const lock = run("install", "--offline");
	assert.equal(lock.status, 0, lock.stderr);
	const denied = run("register", "grill-me", "--agent", "codex:example-model");
	assert.notEqual(denied.status, 0);
	assert.match(denied.stderr, /Signed skill approvals required/);
});

test("prepare stops before import when the dependency graph or source needs manual review", async (t) => {
	const { options, skill } = trial(t);
	skill("helper", "grilling", "!`some-command`");
	await assert.rejects(prepareSkills(options), /package manually/);
	skill("helper", "grilling", "Use skill tool with missing");
	await assert.rejects(prepareSkills(options), /Missing or ambiguous/);
	skill("helper", "grilling", "Use skill tool with grill-me");
	await assert.rejects(prepareSkills(options), /Cyclic/);
	skill("helper", "grilling");
	writeFileSync(
		path.join(options.directory, "helper", "script.sh"),
		"echo unexpected",
	);
	await assert.rejects(prepareSkills(options), /package manually/);
	skill("second", "grilling");
	await assert.rejects(prepareSkills(options), /ambiguous/);
	assert.ok(!existsSync(options.storeRoot));
});
