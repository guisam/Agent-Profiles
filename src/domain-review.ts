import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod";
import { safe } from "./preview-text.ts";
import { localFile } from "./skill-verification.ts";

const links = z
	.array(
		z.strictObject({
			id: z.string().min(1).max(128),
			path: z
				.string()
				.max(512)
				.refine(
					(p) =>
						p === safe(p) &&
						p.endsWith(".md") &&
						!/[:\\]/.test(p) &&
						p
							.split("/")
							.every(
								(segment) => segment && segment !== "." && segment !== "..",
							),
				),
			sha256: z
				.string()
				.regex(/^[a-f0-9]{64}$/)
				.optional(),
		}),
	)
	.min(1)
	.max(32);

function fingerprint(root: string, file: string) {
	try {
		const { path, stat } = localFile(root, file);
		if (stat.nlink !== 1 || stat.size > 1024 * 1024) return null;
		const bytes = readFileSync(path);
		new TextDecoder("utf8", { fatal: true }).decode(bytes);
		return createHash("sha256").update(bytes).digest("hex");
	} catch {
		// Missing and unsafe documents provide no evidence. Never expose local errors.
		return null;
	}
}

export function reviewDomain(root: string, file: string, ids: Set<string>) {
	const { path, stat } = localFile(root, file);
	if (stat.nlink !== 1 || stat.size > 65536)
		throw new Error("Expected a domain map up to 64 KiB without hard links.");
	let data: unknown;
	try {
		data = JSON.parse(
			new TextDecoder("utf8", { fatal: true }).decode(readFileSync(path)),
		);
	} catch {
		throw new Error("Expected UTF-8 domain map JSON.");
	}
	const parsed = links.safeParse(data);
	if (!parsed.success)
		throw new Error(
			"Expected 1–32 domain links with id, repository-relative Markdown path and optional lowercase sha256.",
		);
	const seen = new Set<string>();
	const digests = new Map<string, string | null>();
	return parsed.data.map(({ id, path, sha256 }) => {
		if (!ids.has(id))
			throw new Error(
				"Unknown domain requirement. Check IDs against the specification.",
			);
		const key = JSON.stringify([id, path]);
		if (seen.has(key))
			throw new Error(
				"Duplicate domain link for the same requirement and path.",
			);
		seen.add(key);
		if (!digests.has(path)) digests.set(path, fingerprint(root, path));
		const currentSha256 = digests.get(path);
		return {
			id,
			path,
			sha256,
			currentSha256,
			status: !currentSha256
				? "unavailable"
				: !sha256
					? "unreviewed"
					: currentSha256 === sha256
						? "unchanged"
						: "changed",
		};
	});
}
