import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fingerprint, verifyDelivery } from "../src/delivery.ts";
import { formatContext } from "../src/diagnostics.ts";
import { geminiHook } from "../src/gemini-request.ts";
import { install } from "../src/install.ts";
import { resolveInstructions } from "../src/resolve.ts";

const cli = fileURLToPath(new URL("../bin/agent-profiles.ts", import.meta.url));
function fixture(t) {
	const home = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "ap-gemini-")),
	);
	t.after(() => fs.rmSync(home, { recursive: true, force: true }));
	const root = path.join(home, "test project");
	fs.mkdirSync(path.join(root, ".git"), { recursive: true });
	install({ root, agents: ["gemini"] });
	assert.throws(() => geminiHook({ root }), /GEMINI.md/);
	fs.unlinkSync(path.join(root, "GEMINI.md"));
	const config = path.join(root, ".agent-profiles/agents.yaml");
	fs.writeFileSync(
		config,
		fs
			.readFileSync(config, "utf8")
			.replace("models:", "models:\n  alternate:\n    profile: scaffolded"),
	);
	const env = {
		...process.env,
		HOME: home,
		USERPROFILE: home,
		AGENT_PROFILES_STORE: path.join(home, "store"),
	};
	const result = spawnSync(
		process.execPath,
		[cli, "gemini-hook", "--root", root, "--skill", "testing"],
		{ env, encoding: "utf8" },
	);
	assert.equal(result.status, 0, result.stderr);
	const { command } = JSON.parse(result.stdout).hooks.BeforeModel[0].hooks[0];
	assert.equal(fs.existsSync(path.join(root, ".gemini/settings.json")), false);
	const invoke = (model, session = "same", cwd = root) => {
		const input = JSON.stringify({
			hook_event_name: "BeforeModel",
			cwd,
			session_id: session,
			transcript_path: "private-path",
			llm_request: {
				model,
				messages: [
					{ role: "model", content: "previous" },
					{ role: "user", content: "private query" },
				],
			},
		});
		const [shell, args] =
			process.platform === "win32"
				? ["pwsh", ["-NoProfile", "-NonInteractive", "-Command", command]]
				: ["/bin/sh", ["-c", command]];
		const run = spawnSync(shell, args, {
			input,
			cwd: root,
			env,
			encoding: "utf8",
		});
		assert.equal(run.status, 0, run.stderr);
		assert.doesNotMatch(run.stdout, /private-path/);
		return JSON.parse(run.stdout);
	};
	return { root, home, invoke };
}

test("Gemini request delivery refreshes profile and selected skills without duplicating the bootstrap", (t) => {
	const { root, home, invoke } = fixture(t);
	const preview = geminiHook({ root, skills: ["testing"] }, "example-model");
	assert.equal(preview.profile, "autonomous");
	assert.ok(preview.loaded.some((s) => s.id === "testing"));
	for (const [model, profile] of [
		["example-model", "autonomous"],
		["alternate", "scaffolded"],
		["example-model", "autonomous"],
	]) {
		const expected = formatContext(
			resolveInstructions({
				root,
				host: "gemini",
				model,
				identitySource: "host",
				lockMode: "required",
				skills: ["testing"],
				storeRoot: path.join(home, "store"),
			}),
			{ invocation: "gemini-hook" },
		);
		const receipt = { schema: 1, ...fingerprint(expected) };
		const reply = invoke(model);
		assert.ok(reply.hookSpecificOutput, JSON.stringify(reply));
		const { messages } = reply.hookSpecificOutput.llm_request;
		assert.deepEqual(messages[0], { role: "model", content: "previous" });
		const suffix = "\n\nCurrent task:\nprivate query";
		assert.ok(messages[1].content.endsWith(suffix));
		const observed = messages[1].content.slice(0, -suffix.length);
		assert.equal(verifyDelivery(receipt, observed), "matched");
		assert.equal(verifyDelivery(receipt, observed.slice(0, -1)), "mismatched");
		assert.equal(
			verifyDelivery(receipt, observed.replace("Profile:", "profile:")),
			"mismatched",
		);
		assert.equal(verifyDelivery(receipt, undefined), "unobserved");
		assert.ok(messages[1].content.includes(`Profile: ${profile}`));
		assert.match(messages[1].content, /Requested skill: testing/);
		assert.match(
			messages[1].content,
			/End of Agent Profiles context:[^\n]+\n\nCurrent task:\nprivate query$/,
		);
		assert.doesNotMatch(messages[1].content, /## Run again/);
	}
});

test("Gemini denies failed requests without prompt disclosure and blocks replay until a new session", (t) => {
	const { root, home, invoke } = fixture(t);
	for (const reply of [
		invoke("unknown"),
		invoke("example-model"),
		invoke(undefined, "missing"),
		invoke("example-model", "wrong", home),
	]) {
		assert.equal(reply.decision, "deny");
		assert.doesNotMatch(JSON.stringify(reply), /private query|private-path/);
	}
	// PowerShell may return the same Windows drive with different casing.
	const cwd =
		process.platform === "win32"
			? root.replace(/^[a-z]/i, (drive) =>
					drive === drive.toUpperCase()
						? drive.toLowerCase()
						: drive.toUpperCase(),
				)
			: root;
	const fresh = invoke("example-model", "fresh", cwd);
	assert.ok(fresh.hookSpecificOutput, JSON.stringify(fresh));
	const dir = path.join(home, ".agent-profiles/blocked-gemini-sessions");
	for (const name of fs.readdirSync(dir)) {
		assert.match(name, /^[a-f0-9]{64}$/);
		assert.equal(fs.statSync(path.join(dir, name)).size, 0);
	}
	assert.throws(() => geminiHook({ root }, "unknown"), /exact request model/);
});
