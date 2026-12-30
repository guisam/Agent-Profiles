import { createHash } from "node:crypto";
import {
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { retrievalPattern } from "./delivery.ts";

// The hook and the MCP server are separate processes. Never cache a "current"
// model by session: parallel calls and model changes can overlap.
function location(session: unknown, tool: unknown, skill: unknown) {
	if (
		typeof session !== "string" ||
		!session ||
		typeof tool !== "string" ||
		!tool ||
		typeof skill !== "string" ||
		!skill
	)
		throw new Error("Missing Claude invocation identity");
	const dir = path.join(homedir(), ".agent-profiles", "invocations");
	const key = createHash("sha256")
		.update(JSON.stringify([session, tool, skill]))
		.digest("hex");
	return { dir, file: path.join(dir, key) };
}
const ttl = 60000;
function valid(model: unknown): model is string {
	return (
		typeof model === "string" &&
		/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)
	);
}
export function recordInvocation(
	event: Record<string, unknown>,
	args: Record<string, unknown>,
) {
	if (
		!valid(event.model) ||
		Object.keys(args).some((k) => k !== "skills" && k !== "retrieve") ||
		("retrieve" in args &&
			(typeof args.retrieve !== "string" ||
				!retrievalPattern.test(args.retrieve))) ||
		!Array.isArray(args.skills) ||
		args.skills.length !== 1
	)
		throw new Error("Invalid invocation");
	const { dir, file } = location(
		event.session_id,
		event.tool_use_id,
		args.skills[0],
	);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (!lstatSync(dir).isDirectory())
		throw new Error("Invalid invocation directory");
	// A cancelled tool call can leave a ticket behind.
	for (const name of readdirSync(dir)) {
		if (!/^[0-9a-f]{64}$/.test(name)) continue;
		const stale = path.join(dir, name);
		try {
			if (Date.now() - lstatSync(stale).mtimeMs > ttl) unlinkSync(stale);
		} catch {
			/* Another request may have consumed it. */
		}
	}
	writeFileSync(
		file,
		JSON.stringify({ model: event.model, time: Date.now() }),
		{ flag: "wx", mode: 0o600 },
	);
}
export function consumeInvocation(tool: unknown, skill: string) {
	const { dir, file } = location(
		process.env.CLAUDE_CODE_SESSION_ID,
		tool,
		skill,
	);
	if (!lstatSync(dir).isDirectory() || !lstatSync(file).isFile())
		throw new Error("Invalid invocation ticket");
	const bytes = readFileSync(file, "utf8");
	unlinkSync(file);
	const { model, time } = JSON.parse(bytes);
	if (
		!valid(model) ||
		!Number.isSafeInteger(time) ||
		time > Date.now() ||
		Date.now() - time > ttl
	)
		throw new Error("Invalid or expired invocation");
	return model;
}
