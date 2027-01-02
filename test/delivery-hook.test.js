import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deliveryText, fingerprint } from "../src/delivery.ts";
import { checkHook } from "../src/delivery-hook.ts";

const body =
	"private instructions\nEnd of Agent Profiles context: 1 section(s): base.";
const initial = deliveryText(body, undefined, "context");
const token = initial.source.sha256 + ":1";
const page = deliveryText(body, token, "context");

function event(host, payload, observed = payload.text) {
	const gemini = host === "gemini";
	const content = [{ type: "text", text: observed }];
	return {
		hook_event_name: gemini ? "AfterTool" : "PostToolUse",
		tool_name: gemini ? "mcp_probe_resolve" : "mcp__probe__resolve",
		tool_input: payload.page ? { retrieve: token } : {},
		tool_response: gemini
			? {
					llmContent: [
						{ text: `<untrusted_context>\n${observed}\n</untrusted_context>` },
					],
					returnDisplay: observed,
				}
			: host === "claude"
				? content
				: {
						content,
						_meta: {
							"agent-profiles/delivery": {
								stage: "context",
								schema: 1,
								...fingerprint(payload.text),
								source: payload.source,
								page: payload.page,
							},
						},
					},
	};
}
for (const host of ["claude", "codex", "gemini"])
	test(`${host} verifies startup, requests recovery and withholds damaged pages`, () => {
		const check = (...args) => checkHook(host, "probe", event(host, ...args));
		for (const response of [initial, page]) {
			const ok = check(response);
			assert.equal(
				ok.diagnostic.proof,
				host === "codex" ? "receipt" : "embedded-digest",
			);
			assert.deepEqual(ok.output, {});
		}
		for (const damaged of [
			initial.text.slice(0, -22),
			initial.text.replace("private", "PRIVATE"),
		]) {
			const result = check(initial, damaged);
			const output = JSON.stringify(result.output);
			assert.ok(output.includes(token));
			assert.doesNotMatch(output, /private instructions/i);
			if (host === "claude")
				assert.ok(result.output.hookSpecificOutput.updatedToolOutput);
			else
				assert.equal(
					result.output.decision,
					host === "codex" ? "block" : "deny",
				);
		}
		const lost = check(page, page.text.replace("private", "PRIVATE"));
		assert.equal(lost.diagnostic.status, "mismatched");
		assert.doesNotMatch(JSON.stringify(lost.output), /private|retrieve set/i);
		assert.deepEqual(checkHook(host, "other", event(host, initial)).output, {});
	});

test("missing receipt and divergent model-facing text cannot pass", () => {
	const long = deliveryText("🌱".repeat(5000) + body, undefined, "context");
	assert.equal(
		checkHook("claude", "probe", event("claude", long)).diagnostic.status,
		"paging-required",
	);
	const codex = event("codex", initial);
	delete codex.tool_response._meta;
	assert.equal(
		checkHook("codex", "probe", codex).diagnostic.status,
		"unobserved",
	);
	const gemini = event("gemini", initial);
	gemini.tool_response.llmContent[0].text = "different";
	assert.equal(checkHook("gemini", "probe", gemini).output.decision, "deny");
});

test("opt-in CLI prints scoped settings, diagnoses without content and rejects invalid input", () => {
	const cli = fileURLToPath(
		new URL("../bin/agent-profiles.ts", import.meta.url),
	);
	const run = (args, input = "") =>
		JSON.parse(
			spawnSync(
				process.execPath,
				[cli, "delivery-hook", "claude", "probe", ...args],
				{ input, encoding: "utf8" },
			).stdout,
		);
	const rule = run([]).hooks.PostToolUse[0];
	assert.equal(rule.matcher, "^mcp__probe__resolve$");
	assert.match(rule.hooks[0].command, /delivery-hook claude probe run$/);
	if (process.platform === "win32") {
		for (const host of ["codex", "gemini"]) {
			const settings = JSON.parse(
				spawnSync(process.execPath, [cli, "delivery-hook", host], {
					encoding: "utf8",
				}).stdout,
			);
			assert.match(
				Object.values(settings.hooks)[0][0].hooks[0].command,
				/^& "/,
			);
		}
	}
	assert.deepEqual(run(["check"], JSON.stringify(event("claude", initial))), {
		status: "verified",
		proof: "embedded-digest",
	});
	assert.match(JSON.stringify(run(["run"], "{")), /withheld/);
});
