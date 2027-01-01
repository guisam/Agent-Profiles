import {
	contextPage,
	deliveryText,
	diagnoseDelivery,
	pageBytes,
	retrievalPattern,
} from "./delivery.ts";

type Data = Record<string, unknown>;
function object(value: unknown): Data {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Data)
		: {};
}
function single(value: unknown) {
	if (!Array.isArray(value) || value.length !== 1) return;
	const block = object(value[0]);
	if (block.type === undefined || block.type === "text")
		return typeof block.text === "string" ? block.text : undefined;
}

function inspect(host: string, event: Data) {
	const response = object(event.tool_response);
	const input = object(event.tool_input);
	const page = input.retrieve;
	const receipt = object(object(response._meta)["agent-profiles/delivery"]);
	let text: string | undefined;
	if (host === "gemini") {
		const model = single(response.llmContent);
		if (response.error || typeof response.returnDisplay !== "string" || !model)
			return { status: "unobserved" };
		text = response.returnDisplay;
		if (
			model !== text &&
			model !== `<untrusted_context>\n${text}\n</untrusted_context>`
		)
			return { status: "mismatched" };
	} else
		text = single(host === "claude" ? event.tool_response : response.content);
	if (!text || response.isError) return { status: "unobserved" };
	const token = /^AP recovery token: ([a-f0-9]{64}:1)\./.exec(text)?.[1];
	if (host === "codex") {
		const status = diagnoseDelivery(receipt, text);
		if (receipt.stage !== "context" || status === "unobserved")
			return { status: "unobserved" };
		if (status !== "verified") {
			const digest = object(receipt.source).sha256;
			return {
				status,
				retry:
					page === undefined &&
					typeof digest === "string" &&
					/^[a-f0-9]{64}$/.test(digest)
						? digest + ":1"
						: undefined,
			};
		}
	}
	const proof = host === "codex" ? "receipt" : "embedded-digest";
	if (page !== undefined) {
		if (typeof page !== "string" || !retrievalPattern.test(page))
			return { status: "unobserved" };
		const [hash, index] = page.split(":");
		const part = text.slice(text.indexOf("\n") + 1, text.lastIndexOf("\n"));
		const trailer = text.slice(text.lastIndexOf("\n") + 1);
		const last = trailer === `Retrieval complete: ${page}`;
		if (
			!part ||
			text !== contextPage(page, part, trailer) ||
			(!last && trailer !== `Next retrieve: ${hash}:${Number(index) + 1}`)
		)
			return { status: "mismatched" };
		return { status: "verified", proof };
	}
	if (!token) return { status: "unobserved" };
	const body = text.slice(text.indexOf("\n") + 1);
	if (!body.split("\n").at(-1)?.startsWith("End of Agent Profiles context:"))
		return { status: "suspected-truncation", retry: token };
	if (deliveryText(body, undefined, "context").text !== text)
		return { status: "mismatched", retry: token };
	// Some hosts verify the full result here but only forward a preview later.
	if (Buffer.byteLength(body) > pageBytes)
		return { status: "paging-required", proof, retry: token };
	return { status: "verified", proof };
}

export function checkHook(host: string, server: string, value: unknown) {
	const gemini = host === "gemini";
	const name = gemini ? "AfterTool" : "PostToolUse";
	const tool = gemini ? `mcp_${server}_resolve` : `mcp__${server}__resolve`;
	const event = object(value);
	const config = { name, tool };
	if (event.tool_name !== undefined && event.tool_name !== tool)
		return { config, diagnostic: { status: "unrelated" }, output: {} };
	const diagnostic =
		event.tool_name === tool && event.hook_event_name === name
			? inspect(host, event)
			: { status: "unobserved" };
	if (diagnostic.status === "verified")
		return { config, diagnostic, output: {} };
	const reason =
		`Agent Profiles delivery ${diagnostic.status}. Instructions withheld. ` +
		(diagnostic.retry
			? `Repeat resolve with the same arguments plus retrieve set to ${diagnostic.retry}. Follow Next retrieve in order until Retrieval complete. Stop on error.`
			: "Stop. Do not perform role work or retry this failed delivery.");
	const output =
		host === "claude"
			? {
					hookSpecificOutput: {
						hookEventName: name,
						updatedToolOutput: [{ type: "text", text: reason }],
					},
				}
			: { decision: gemini ? "deny" : "block", reason };
	return { config, diagnostic, output };
}

export async function deliveryHook(
	[host, server = "agent-profiles", mode]: string[],
	cli: string,
) {
	if (
		!["codex", "claude", "gemini"].includes(host) ||
		!/^[a-zA-Z0-9_-]+$/.test(server) ||
		(mode !== undefined && !["run", "check"].includes(mode))
	)
		throw new Error(
			"Usage: agent-profiles delivery-hook <claude|codex|gemini> [server] [run|check]",
		);
	if (!mode) {
		const {
			config: { name, tool },
		} = checkHook(host, server, null);
		for (const file of [process.execPath, cli])
			if (!/^[a-zA-Z0-9_ .:/\\@()+-]+$/.test(file))
				throw new Error(
					"Use installation paths without shell special characters.",
				);
		const prefix =
			host !== "claude" && process.platform === "win32" ? "& " : "";
		const command = `${prefix}"${process.execPath}" "${cli}" delivery-hook ${host} ${server} run`;
		console.log(
			JSON.stringify(
				{
					hooks: {
						[name]: [
							{ matcher: `^${tool}$`, hooks: [{ type: "command", command }] },
						],
					},
				},
				null,
				2,
			),
		);
		return;
	}
	let value: unknown;
	try {
		const parts: Buffer[] = [];
		let size = 0;
		for await (const part of process.stdin) {
			size += part.length;
			if (size > 8 * 1024 * 1024) throw new Error();
			parts.push(part);
		}
		value = JSON.parse(Buffer.concat(parts).toString("utf8"));
	} catch {
		value = null;
	}
	const { diagnostic, output } = checkHook(host, server, value);
	console.log(
		JSON.stringify(
			mode === "check"
				? { status: diagnostic.status, proof: diagnostic.proof }
				: output,
		),
	);
}
