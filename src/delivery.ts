import { createHash } from "node:crypto";

export function fingerprint(payload: string) {
	const bytes = Buffer.from(payload, "utf8");
	return {
		bytes: bytes.length,
		sha256: createHash("sha256").update(bytes).digest("hex"),
	};
}

/** Compare an independently observed MCP text block before any normalization. */
export function verifyDelivery(receipt: unknown, observed: string | undefined) {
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
	return actual.bytes === receipt.bytes && actual.sha256 === receipt.sha256
		? "matched"
		: "mismatched";
}

export const retrievalPattern = /^[a-f0-9]{64}:[1-9][0-9]{0,8}$/;

// Rebuild from the freshly approved selection. No cached bodies or bearer grants.
export function deliveryText(payload: string, retrieve?: string) {
	const source = fingerprint(payload);
	const token = (page: number) => `${source.sha256}:${page}`;
	if (retrieve === undefined)
		return {
			source,
			text:
				`AP recovery token: ${token(1)}. Only if the skill end marker is missing, repeat resolve with the same skills and this retrieve value. Discard the partial response.\n` +
				payload,
		};
	if (!retrievalPattern.test(retrieve)) throw new Error("Invalid retrieval");
	const page = Number(retrieve.split(":")[1]);
	if (retrieve !== token(page)) throw new Error("Delivery changed");
	const bytes = Buffer.from(payload);
	let start = 0;
	for (let index = 1; start < bytes.length; index++) {
		let end = Math.min(start + 16000, bytes.length);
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
				text: `AP page ${retrieve}\n${part}\n${trailer}`,
			};
		}
		start = end;
	}
	throw new Error("No such delivery page");
}
