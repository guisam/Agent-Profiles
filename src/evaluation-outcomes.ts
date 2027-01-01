import { createHash } from "node:crypto";
import { readBounded } from "./files.ts";
import { parseSpecification } from "./skill-verification.ts";

function record(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === "object" && !Array.isArray(v);
}
function text(v: unknown): v is string {
	return typeof v === "string" && v.trim().length > 0;
}
function identifier(v: unknown): v is string {
	return typeof v === "string" && /^[a-z][a-z0-9_-]{0,47}$/.test(v);
}
function definitions(value: unknown, requirements: Set<string>) {
	if (!Array.isArray(value) || !value.length || value.length > 32) return;
	const rows = [];
	const ids = new Set<string>();
	for (const item of value) {
		if (
			!record(item) ||
			!identifier(item.id) ||
			ids.has(item.id) ||
			!text(item.definition) ||
			!text(item.requirement) ||
			item.requirement.length > 64 ||
			!requirements.has(item.requirement) ||
			!Array.isArray(item.labels) ||
			item.labels.length < 2 ||
			item.labels.length > 16
		)
			return;
		ids.add(item.id);
		const counts: Record<string, number> = Object.create(null);
		for (const label of item.labels) {
			if (
				!record(label) ||
				!identifier(label.id) ||
				!text(label.example) ||
				["inapplicable", "unassessed"].includes(label.id) ||
				Object.hasOwn(counts, label.id)
			)
				return;
			counts[label.id] = 0;
		}
		rows.push({
			id: item.id,
			requirement: item.requirement,
			counts,
			sources: { elicited: 0, volunteered: 0, observed: 0 },
			assessed: 0,
			unassessed: 0,
			inapplicable: 0,
			invalid: 0,
			stale: 0,
		});
	}
	return rows;
}

// Only aggregate IDs and counts. Never return the source objects or reviewer prose.
export function summarizeOutcomes(
	root: string,
	directory: string,
	value: unknown,
	suiteSha256: string,
	cases: number,
	reviews: { model: string; review: unknown }[],
	budget: { bytes: number },
) {
	let bytes: Buffer;
	try {
		if (budget.bytes <= 0) return { status: "limit reached" } as const;
		bytes = readBounded(
			root,
			directory === "." ? "SPECIFICATION.md" : `${directory}/SPECIFICATION.md`,
		);
		if (bytes.length > budget.bytes) {
			budget.bytes = 0;
			return { status: "limit reached" } as const;
		}
		budget.bytes -= bytes.length;
	} catch {
		return { status: "specification unavailable" } as const;
	}
	const spec = parseSpecification(bytes.toString("utf8"));
	if (spec.errors.length) return { status: "invalid specification" } as const;
	const rows = definitions(value, new Set(spec.requirements.map((r) => r.id)));
	if (!rows) return { status: "invalid definitions" } as const;
	const specSha256 = createHash("sha256").update(bytes).digest("hex");
	const models = new Set(reviews.map((r) => r.model));
	if (models.size > 1 || models.has("unknown"))
		return { status: "mixed or unknown executors" } as const;
	for (const { review } of reviews) {
		if (review === undefined) continue;
		const ratings = record(review) ? review.ratings : null;
		const valid =
			record(ratings) &&
			Object.keys(ratings).every((k) => rows.some((row) => row.id === k));
		for (const row of rows) {
			if (
				!record(review) ||
				!valid ||
				!text(review.specSha256) ||
				!text(review.suiteSha256)
			) {
				row.invalid++;
				continue;
			}
			if (
				review.specSha256 !== specSha256 ||
				review.suiteSha256 !== suiteSha256
			) {
				row.stale++;
				continue;
			}
			if (!Object.hasOwn(ratings, row.id)) continue;
			const rating = ratings[row.id];
			if (!record(rating)) {
				row.invalid++;
				continue;
			}
			const { label, source } = rating;
			if (label === "unassessed" || label === "inapplicable") {
				if (source !== undefined) row.invalid++;
				else if (label === "inapplicable") row.inapplicable++;
				continue;
			}
			if (
				!identifier(label) ||
				!Object.hasOwn(row.counts, label) ||
				(source !== "elicited" &&
					source !== "volunteered" &&
					source !== "observed")
			) {
				row.invalid++;
				continue;
			}
			row.assessed++;
			row.counts[label]++;
			row.sources[source]++;
		}
	}
	for (const row of rows)
		row.unassessed =
			cases - row.assessed - row.inapplicable - row.invalid - row.stale;
	return {
		status: "available",
		specSha256,
		model: reviews[0]?.model ?? null,
		rows,
	} as const;
}
