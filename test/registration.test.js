import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { uninstall } from "../src/install.ts";
import { nativeRegistration } from "../src/registration.ts";
import { approve, fixture, noKeygen, put } from "./helpers/trust-fixture.js";

const cli = fileURLToPath(new URL("../bin/agent-profiles.ts", import.meta.url));
test("native CLI previews, registers once for three clients, and removes only managed files", {
	skip: noKeygen,
}, (t) => {
	const f = fixture(t, { policy: { require_approval: true } });
	const run = (...args) =>
		spawnSync(process.execPath, [cli, ...args, "--root", f.root, "--json"], {
			encoding: "utf8",
		});
	const args = [
		"register",
		"review",
		"--store",
		f.store,
		...["codex", "gemini", "claude"].flatMap((host) => [
			"--agent",
			`${host}:fictional-small`,
		]),
	];
	const shared = path.join(f.root, ".agents/skills/review/SKILL.md");
	const claude = path.join(f.root, ".claude/skills/review/SKILL.md");
	assert.notEqual(run(...args, "--apply").status, 0);
	assert.ok(!existsSync(shared));
	approve(f, "1.0.0");
	const preview = run(...args);
	assert.equal(preview.status, 0, preview.stderr);
	const result = JSON.parse(preview.stdout);
	assert.equal(result.files.length, 4);
	assert.equal(result.servers.length, 3);
	assert.ok(!result.servers[0].args.includes("--model"));
	assert.ok(result.servers[1].args.includes("fictional-small"));
	assert.ok(!existsSync(shared));
	const applied = run(...args, "--apply");
	assert.equal(applied.status, 0, applied.stderr);
	assert.deepEqual(JSON.parse(applied.stdout).files, result.files);
	assert.match(readFileSync(claude, "utf8"), /disable-model-invocation: true/);
	assert.match(readFileSync(shared, "utf8"), /apinvoke.*"skills":\["review"\]/);
	assert.doesNotMatch(readFileSync(shared, "utf8"), /fictional-small|1\.0\.0/);
	const updated = readFileSync(shared, "utf8");
	assert.match(updated, /Next retrieve/);
	writeFileSync(
		shared,
		updated.replace(
			/^If "End of Agent Profiles skill:.*$/m,
			`If it fails, is unavailable, or the response does not end with "End of Agent Profiles skill: review", stop and report that the skill is unavailable.`,
		),
	);
	assert.equal(run(...args, "--apply").status, 0);
	assert.equal(readFileSync(shared, "utf8"), updated);
	assert.deepEqual(JSON.parse(run(...args, "--apply").stdout).files, []);
	assert.equal(run("unregister", "review", "--apply").status, 0);
	assert.ok(!existsSync(shared) && !existsSync(claude));
	assert.equal(run(...args, "--apply").status, 0);
	uninstall({ root: f.root });
	assert.ok(!existsSync(shared) && !existsSync(claude));
});

test("foreign and edited registrations block the whole operation", {
	skip: noKeygen,
}, (t) => {
	const f = fixture(t, { policy: { require_approval: true } });
	approve(f, "1.0.0");
	const opts = {
		root: f.root,
		storeRoot: f.store,
		id: "review",
		agents: ["claude:fictional-small", "codex:fictional-small"],
		apply: true,
	};
	const shared = path.join(f.root, ".agents/skills/review/SKILL.md");
	const claude = path.join(f.root, ".claude/skills/review/SKILL.md");
	put(shared, "personal");
	assert.throws(() => nativeRegistration(opts), /existing/);
	assert.ok(!existsSync(claude));
	assert.equal(readFileSync(shared, "utf8"), "personal");
	rmSync(shared);
	nativeRegistration(opts);
	writeFileSync(shared, "edited");
	assert.throws(
		() =>
			nativeRegistration({
				root: f.root,
				id: "review",
				remove: true,
				apply: true,
			}),
		/edited/,
	);
	assert.ok(existsSync(claude));
	assert.equal(readFileSync(shared, "utf8"), "edited");
	assert.throws(
		() => nativeRegistration({ ...opts, id: "../other" }),
		/portable/,
	);
});

test("auto-route previews and removes only its own Claude hook", {
	skip: noKeygen,
}, (t) => {
	const f = fixture(t, { policy: { require_approval: true } });
	approve(f, "1.0.0");
	const settings = path.join(f.root, ".claude/settings.local.json");
	const existing = { hooks: { PreToolUse: [{ matcher: "Other", hooks: [] }] } };
	put(settings, JSON.stringify(existing));
	const options = {
		root: f.root,
		storeRoot: f.store,
		id: "review",
		agents: ["claude:fictional-small", "codex:fictional-small"],
		autoRoute: true,
	};
	const configured = spawnSync(
		process.execPath,
		[
			cli,
			"register",
			"review",
			"--auto-route",
			"--json",
			"--root",
			f.root,
			"--store",
			f.store,
			...options.agents.flatMap((a) => ["--agent", a]),
		],
		{ encoding: "utf8" },
	);
	assert.equal(configured.status, 0, configured.stderr);
	const { mcpServers } = JSON.parse(configured.stdout);
	for (const name of ["agent-profiles", "apinvoke"]) {
		const { args, env } = mcpServers[name];
		assert.equal(args[args.indexOf("--store") + 1], f.store);
		assert.equal(env.AGENT_PROFILES_TRUST, f.trust);
		assert.equal(args.includes("--invoke-skill"), name === "apinvoke");
	}
	const preview = nativeRegistration(options);
	assert.deepEqual(
		preview.servers.map((s) => s.host),
		["auto"],
	);
	assert.deepEqual(JSON.parse(readFileSync(settings)), existing);
	const apply = () => nativeRegistration({ ...options, apply: true });
	apply();
	assert.equal(JSON.parse(readFileSync(settings)).hooks.PreToolUse.length, 2);
	assert.deepEqual(apply().files, []);
	nativeRegistration({ root: f.root, id: "review", remove: true, apply: true });
	assert.deepEqual(JSON.parse(readFileSync(settings)), existing);
});
