import { createHash } from "node:crypto";

export function fingerprint(payload: string) {
	const bytes = Buffer.from(payload, "utf8");
	return {
		bytes: bytes.length,
		sha256: createHash("sha256").update(bytes).digest("hex"),
	};
}

/** Compare an independently observed MCP text block before any normalization. */
export function diagnoseDelivery(
	receipt: unknown,
	observed: string | undefined,
) {
	if (
		typeof observed !== "string" ||
		!receipt ||
		typeof receipt !== "object" ||
		!("schema" in receipt) ||
		receipt.schema !== 1 ||
		!("bytes" in receipt) ||
		typeof receipt.bytes !== "number" ||
		!Number.isSafeInteger(receipt.bytes) ||
		receipt.bytes < 0 ||
		!("sha256" in receipt) ||
		typeof receipt.sha256 !== "string" ||
		!/^[a-f0-9]{64}$/.test(receipt.sha256)
	)
		return "unobserved";
	const actual = fingerprint(observed);
	if (actual.bytes < receipt.bytes) return "suspected-truncation";
	return actual.bytes === receipt.bytes && actual.sha256 === receipt.sha256
		? "verified"
		: "mismatched";
}

export function verifyDelivery(receipt: unknown, observed: string | undefined) {
	const status = diagnoseDelivery(receipt, observed);
	return status === "verified"
		? "matched"
		: status === "unobserved"
			? status
			: "mismatched";
}

export const retrievalPattern = /^[a-f0-9]{64}:[1-9][0-9]{0,8}$/;
export const pageBytes = 16000;
export function contextPage(token: string, part: string, trailer: string) {
	const digest = fingerprint([token, part, trailer].join("\n")).sha256;
	return `AP page ${token} sha256 ${digest}\n${part}\n${trailer}`;
}

// Rebuild from the freshly approved selection. No cached bodies or bearer grants.
export function deliveryText(
	payload: string,
	retrieve?: string,
	stage: "skill" | "context" = "skill",
) {
	const source = fingerprint(payload);
	const token = (page: number) => `${source.sha256}:${page}`;
	if (retrieve === undefined)
		return {
			source,
			text:
				stage === "context"
					? `AP recovery token: ${token(1)}. If the final context marker is missing or this is a saved preview, discard it. Call resolve with the same arguments plus retrieve set to this token. Follow Next retrieve until Retrieval complete. Stop on errors or incomplete pages.\n` +
						payload
					: `AP recovery token: ${token(1)}. Only if the skill end marker is missing, repeat resolve with the same skills and this retrieve value. Discard the partial response.\n` +
						payload,
		};
	if (!retrievalPattern.test(retrieve)) throw new Error("Invalid retrieval");
	const page = Number(retrieve.split(":")[1]);
	if (retrieve !== token(page)) throw new Error("Delivery changed");
	const bytes = Buffer.from(payload);
	let start = 0;
	for (let index = 1; start < bytes.length; index++) {
		let end = Math.min(start + pageBytes, bytes.length);
		while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
		if (index === page) {
			const part = bytes.toString("utf8", start, end);
			const next = end < bytes.length ? token(page + 1) : null;
			const trailer = next
				? `Next retrieve: ${next}`
				: `Retrieval complete: ${token(page)}`;
			return {
				source,
				page,
				next,
				part: fingerprint(part),
				text:
					stage === "context"
						? contextPage(retrieve, part, trailer)
						: `AP page ${retrieve}\n${part}\n${trailer}`,
			};
		}
		start = end;
	}
	throw new Error("No such delivery page");
}

type ContextResponse = {
	isError?: boolean;
	content?: readonly { type: string; text?: unknown }[];
	_meta?: Record<string, unknown>;
};

function readContext(response: ContextResponse) {
	const block =
		response.content?.length === 1 ? response.content[0] : undefined;
	const text =
		!response.isError &&
		block?.type === "text" &&
		typeof block.text === "string"
			? block.text
			: undefined;
	const receipt = response._meta?.["agent-profiles/delivery"] as
		| {
				stage?: unknown;
				source?: ReturnType<typeof fingerprint>;
				page?: unknown;
				next?: unknown;
		  }
		| undefined;
	return { text, receipt: receipt?.stage === "context" ? receipt : undefined };
}

/** Keep the original selectors and client identity in the caller's requestPage closure.
 * Never return partial text. A page failure ends this attempt without recursive retries. */
export async function receiveContext(
	initial: ContextResponse,
	requestPage: (retrieve: string) => Promise<ContextResponse>,
) {
	const { text, receipt } = readContext(initial);
	const source = receipt?.source;
	if (
		!source ||
		receipt?.page !== undefined ||
		!Number.isSafeInteger(source.bytes) ||
		source.bytes < 1 ||
		typeof source.sha256 !== "string" ||
		!/^[a-f0-9]{64}$/.test(source.sha256)
	)
		return { status: "unobserved" as const };
	const before = diagnoseDelivery(receipt, text);
	if (before === "unobserved") return { status: before };
	const matches = (body: string) =>
		verifyDelivery(
			{ schema: 1, bytes: source.bytes, sha256: source.sha256 },
			body,
		) === "matched";
	if (before === "verified" && text !== undefined) {
		const body = text.slice(text.indexOf("\n") + 1);
		if (matches(body) && deliveryText(body, undefined, "context").text === text)
			return { status: before, body, pages: 0 };
		return { status: "mismatched" as const };
	}
	const parts: string[] = [];
	let bytes = 0;
	// A UTF-8 boundary may move a nonfinal page back by up to three bytes.
	for (
		let page = 1;
		page <= Math.ceil(source.bytes / (pageBytes - 3));
		page++
	) {
		const token = source.sha256 + ":" + page;
		let response: ContextResponse;
		try {
			response = await requestPage(token);
		} catch {
			return { status: "unobserved" as const, before, page };
		}
		const { text: wire, receipt: r } = readContext(response);
		const status = diagnoseDelivery(r, wire);
		if (status !== "verified" || wire === undefined)
			return { status, before, page };
		const next = r?.next;
		const header = wire.slice(0, wire.indexOf("\n") + 1);
		const trailer =
			next === null
				? `\nRetrieval complete: ${token}`
				: `\nNext retrieve: ${source.sha256}:${page + 1}`;
		if (
			r?.page !== page ||
			r.source?.sha256 !== source.sha256 ||
			r.source.bytes !== source.bytes ||
			(next !== null && next !== source.sha256 + ":" + (page + 1)) ||
			!header.startsWith(`AP page ${token} sha256 `) ||
			!wire.endsWith(trailer)
		)
			return { status: "mismatched" as const, before, page };
		const part = wire.slice(header.length, -trailer.length);
		if (wire !== contextPage(token, part, trailer.slice(1)))
			return { status: "mismatched" as const, before, page };
		bytes += Buffer.byteLength(part);
		if (!part || bytes > source.bytes)
			return { status: "mismatched" as const, before, page };
		parts.push(part);
		if (next === null) {
			const body = parts.join("");
			return matches(body)
				? { status: "verified" as const, before, body, pages: page }
				: { status: "mismatched" as const, before, page };
		}
	}
	return { status: "mismatched" as const, before };
}
