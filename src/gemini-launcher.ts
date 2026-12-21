// Standalone entry point. Keep all AP dependencies in the worker so that
// missing modules and worker crashes produce a structured Gemini denial.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const limit = 4 * 1024 * 1024;
const deny = (reason: string) => ({
	decision: "deny",
	reason:
		"Agent Profiles: " +
		reason +
		" Start a fresh session after correcting the problem. Do not resume this session.",
});

async function run() {
	const parts: Buffer[] = [];
	let size = 0;
	for await (const part of process.stdin) {
		size += part.length;
		if (size > limit) return deny("Request too large.");
		parts.push(part);
	}
	const event = JSON.parse(Buffer.concat(parts).toString("utf8"));
	if (
		event?.hook_event_name !== "BeforeModel" ||
		typeof event.session_id !== "string" ||
		!event.session_id.trim()
	)
		return deny("Invalid hook event.");
	// Claim before resolving. Failure, interruption or a retained blocked
	// prompt must never silently resume after the store becomes healthy.
	const dir = path.join(
		homedir(),
		".agent-profiles",
		"blocked-gemini-sessions",
	);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const marker = path.join(
		dir,
		createHash("sha256").update(event.session_id).digest("hex"),
	);
	try {
		writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
	} catch {
		return deny("Session blocked or state unavailable.");
	}
	const payload = process.argv[2];
	const { root } = JSON.parse(Buffer.from(payload, "base64url").toString());
	if (
		realpathSync.native(event.cwd) !== root ||
		realpathSync.native(process.cwd()) !== root
	)
		return deny("Project mismatch.");
	const { model, messages } = event.llm_request ?? {};
	if (
		typeof model !== "string" ||
		!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model)
	)
		return deny("Missing or invalid request model.");
	if (
		!Array.isArray(messages) ||
		messages.at(-1)?.role !== "user" ||
		messages.some(
			(m) =>
				!m ||
				typeof m.content !== "string" ||
				!["user", "model", "system"].includes(m.role),
		)
	)
		return deny("Unsupported message format.");
	const worker = fileURLToPath(
		new URL(
			import.meta.url.endsWith(".ts")
				? "./gemini-request.ts"
				: "./gemini-request.js",
			import.meta.url,
		),
	);
	const result = spawnSync(process.execPath, [worker, payload, model], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "ignore"],
		timeout: 8500,
		maxBuffer: limit,
		windowsHide: true,
	});
	if (result.status !== 0)
		return deny(
			"Resolution failed. Check the adapter, exact model, lock and trust policy.",
		);
	const { context } = JSON.parse(result.stdout);
	if (
		typeof context !== "string" ||
		!context.split("\n").at(-1)?.startsWith("End of Agent Profiles context:")
	)
		return deny("Incomplete resolution.");
	const last = messages.at(-1);
	last.content = `${context}\n\nCurrent task:\n${last.content}`;
	const output = { hookSpecificOutput: { llm_request: { messages } } };
	if (Buffer.byteLength(JSON.stringify(output)) > limit)
		return deny("Updated request too large.");
	unlinkSync(marker);
	return output;
}

try {
	console.log(JSON.stringify(await run()));
} catch {
	console.log(JSON.stringify(deny("Unable to prepare this request.")));
}
