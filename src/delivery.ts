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
