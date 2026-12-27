import { stdin } from "node:process";
import { recordInvocation } from "./claude-invocation.ts";

// A Claude hook can replace all tool arguments. Never grant tool permission,
// forward the hook envelope, or retain information between calls.
export const claudeModelMatcher = "^mcp__agent-profiles__(resolve|explain)$";
const tools = new RegExp(claudeModelMatcher);
function deny(permissionDecisionReason: string) {
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
			permissionDecisionReason,
		},
	};
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function claudeModelHook(input: unknown) {
	if (
		!record(input) ||
		input.hook_event_name !== "PreToolUse" ||
		typeof input.tool_name !== "string" ||
		!tools.test(input.tool_name)
	)
		return {};
	const { model, tool_input: args } = input;
	if (model === undefined || model === null) return {};
	if (
		typeof model !== "string" ||
		!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model) ||
		!record(args)
	)
		return deny(
			"Invalid Claude model or tool input. Check the selected model and retry.",
		);
	if (args.host !== undefined && args.host !== "claude")
		return deny(
			"This Claude Code call targets another host. Check the Agent Profiles server.",
		);
	if (args.model !== undefined && args.model !== model)
		return deny(
			"Claude Code reported a different model. Omit the model argument and resolve again.",
		);
	if (args.model === model && args.identitySource !== undefined) return {};
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			updatedInput: { ...args, model, identitySource: "host" },
		},
	};
}

export async function readClaudeModelHook(invoke = false) {
	const parts: Buffer[] = [];
	let size = 0;
	try {
		for await (const chunk of stdin) {
			size += chunk.length;
			if (size > 1024 * 1024) return deny("Claude hook input exceeds 1 MiB.");
			parts.push(chunk);
		}
		const event = JSON.parse(Buffer.concat(parts).toString("utf8"));
		if (!invoke) return claudeModelHook(event);
		if (
			!record(event) ||
			event.hook_event_name !== "PreToolUse" ||
			event.tool_name !== "mcp__apinvoke__resolve" ||
			!record(event.tool_input)
		)
			return deny("Invalid Claude invocation event.");
		recordInvocation(event, event.tool_input);
		return {};
	} catch {
		return deny("Unable to read Claude hook input.");
	}
}
