import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import * as z from "zod";
import { sideBySide, text } from "./content-diff.ts";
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

function readDocument(root: string, file: string) {
	try {
		const { path, stat } = localFile(root, file);
		if (stat.nlink !== 1 || stat.size > 1024 * 1024) return null;
		const bytes = readFileSync(path);
		const body = text(bytes);
		if (body === null) return null;
		return { body, digest: createHash("sha256").update(bytes).digest("hex") };
	} catch {
		// Missing and unsafe documents provide no evidence. Never expose local errors.
		return null;
	}
}

type DocumentSnapshot = ReturnType<typeof readDocument>;
function compare(
	previous: DocumentSnapshot,
	current: DocumentSnapshot,
	pin: string | undefined,
	link: number,
	expanded: boolean,
) {
	if (!pin)
		return {
			status: "unreviewed",
			recovery:
				"Ask the maintainer to review and pin the intended baseline before comparing.",
		};
	const recovery =
		"Locate the trusted commit that recorded this pin. Restore its map and document in a separate clean checkout. Check line endings and SHA-256 against sha256, then rerun with --domain-base pointing there. If unavailable, request the original bytes. Do not replace the pin.";
	if (!previous) return { status: "baseline-unavailable", recovery };
	if (previous.digest !== pin)
		return {
			status: "baseline-mismatch",
			recovery,
			previousSha256: previous.digest,
		};
	if (!current) return { status: "current-unavailable" };
	if (current.digest === pin) return { status: "identical" };
	// Bound the quadratic alignment table and the amount of untrusted text emitted.
	const count = (s: string) => (s.match(/\n/g)?.length ?? 0) + 1;
	const a = count(previous.body),
		b = count(current.body);
	if (a > 4000 || b > 4000 || a * b > 2000000) return { status: "too-large" };
	const changes = sideBySide(previous.body, current.body).filter(
		(row) => row.kind !== "same",
	);
	if (!changes.length) return { status: "encoding-or-line-endings" };
	const limit = expanded ? Infinity : 300;
	const clipped = !expanded && changes.length > 12;
	const excerpt = (entry: [number, string] | null) =>
		entry && {
			line: entry[0],
			text: safe(entry[1].slice(0, limit)),
			truncated: entry[1].length > limit,
		};
	return {
		status: "compared",
		expanded,
		...(!expanded &&
		(clipped ||
			changes.some(
				(r) =>
					(r.left?.[1].length ?? 0) > limit ||
					(r.right?.[1].length ?? 0) > limit,
			))
			? {
					expand: `Repeat this review with --expand-domain ${link} to include all changed lines for this link. Check for private text before sharing.`,
				}
			: {}),
		omittedRows: clipped ? changes.length - 12 : 0,
		...(clipped ? { gapAfterRow: 6 } : {}),
		rows: (clipped
			? [...changes.slice(0, 6), ...changes.slice(-6)]
			: changes
		).map((row) => ({
			previous: excerpt(row.left),
			current: excerpt(row.right),
		})),
	};
}

export function reviewDomain(
	root: string,
	file: string,
	ids: Set<string>,
	base?: string,
	expand?: number,
	metadataOnly = false,
) {
	const reviewed = base === undefined ? undefined : realpathSync(base);
	if (reviewed === root)
		throw new Error("Use a separate reviewed directory for --domain-base.");
	const { path, stat } = localFile(reviewed ?? root, file);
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
	if (
		expand !== undefined &&
		(!reviewed ||
			!Number.isInteger(expand) ||
			expand < 1 ||
			expand > parsed.data.length)
	)
		throw new Error(
			"Choose an existing domain link number starting at 1 with --domain-base.",
		);
	const seen = new Set<string>();
	const snapshots = new Map<
		string,
		{ current: DocumentSnapshot; previous: DocumentSnapshot }
	>();
	return parsed.data.map(({ id, path, sha256 }, index) => {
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
		let pair = snapshots.get(path);
		if (!pair) {
			pair = {
				current: readDocument(root, path),
				previous: reviewed ? readDocument(reviewed, path) : null,
			};
			snapshots.set(path, pair);
		}
		const currentSha256 = pair.current?.digest ?? null;
		const comparison =
			reviewed && !metadataOnly
				? compare(
						pair.previous,
						pair.current,
						sha256,
						index + 1,
						expand === index + 1,
					)
				: undefined;
		return {
			id,
			path,
			sha256,
			currentSha256,
			...(comparison ? { comparison } : {}),
			...(metadataOnly
				? { baselineSha256: pair.previous?.digest ?? null }
				: {}),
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
