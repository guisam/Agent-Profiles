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
// Keep case-level applicability out of JSON while checking aligned, complete suites.
const excluded = Symbol("excluded");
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
			[excluded]: [] as number[],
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
	for (const [index, { review }] of reviews.entries()) {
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
				else if (label === "inapplicable") {
					row.inapplicable++;
					row[excluded].push(index);
				}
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

type Review =
	| ReturnType<typeof summarizeOutcomes>
	| { status: "numbered cases required" };
type Row = Extract<Review, { status: "available" }>["rows"][number];
function totals(row: Row) {
	return { counts: row.counts, sources: row.sources };
}
export function compareOutcomes(left?: Review, right?: Review) {
	if (
		left?.status !== "available" ||
		right?.status !== "available" ||
		left.specSha256 !== right.specSha256
	)
		throw new Error(
			"Require valid outcome definitions and a matching SPECIFICATION.md in both directories. Run library outcome-guide on each.",
		);
	const outcomes = left.rows.map((row, index) => {
		const other = right.rows[index];
		if (
			!other ||
			other.id !== row.id ||
			[row, other].some(
				(r) => r.invalid || r.stale || r.unassessed || !r.assessed,
			)
		)
			throw new Error(
				`Complete both reviews for ${row.id} with current fingerprints and at least one applicable case.`,
			);
		if (row[excluded].join(",") !== other[excluded].join(","))
			throw new Error(
				`Match inapplicable cases for ${row.id} before comparing.`,
			);
		return {
			id: row.id,
			requirement: row.requirement,
			assessed: row.assessed,
			inapplicable: row.inapplicable,
			skill: totals(row),
			baseline: totals(other),
		};
	});
	return { specSha256: left.specSha256, maintainerOutcomes: outcomes };
}

function exact(
	value: unknown,
	keys: string[],
): value is Record<string, unknown> {
	return (
		record(value) &&
		Object.keys(value).length === keys.length &&
		keys.every((k) => Object.hasOwn(value, k))
	);
}
function breakdown(value: unknown, total: number) {
	return (
		record(value) &&
		Object.values(value).every(
			(n) =>
				typeof n === "number" &&
				Number.isSafeInteger(n) &&
				n >= 0 &&
				n <= total,
		) &&
		Object.values(value).reduce<number>((a, b) => a + Number(b), 0) === total
	);
}
export function validComparison(value: unknown, cases: number) {
	if (!Array.isArray(value) || !value.length || value.length > 32) return false;
	const seen = new Set<string>();
	return value.every((row) => {
		if (
			!exact(row, [
				"id",
				"requirement",
				"assessed",
				"inapplicable",
				"skill",
				"baseline",
			]) ||
			!identifier(row.id) ||
			seen.has(row.id) ||
			!text(row.requirement) ||
			row.requirement.length > 64 ||
			!/^[A-Z][A-Z0-9]*-[0-9]{3,}$/.test(row.requirement)
		)
			return false;
		seen.add(row.id);
		const { assessed, inapplicable, skill, baseline } = row;
		if (
			typeof assessed !== "number" ||
			!Number.isSafeInteger(assessed) ||
			assessed < 1 ||
			inapplicable !== cases - assessed ||
			assessed > cases ||
			!exact(skill, ["counts", "sources"]) ||
			!exact(baseline, ["counts", "sources"]) ||
			!record(skill.counts)
		)
			return false;
		const keys = Object.keys(skill.counts);
		return (
			keys.length >= 2 &&
			keys.length <= 16 &&
			keys.every(
				(id) => identifier(id) && !["unassessed", "inapplicable"].includes(id),
			) &&
			exact(baseline.counts, keys) &&
			[skill, baseline].every(
				(side) =>
					breakdown(side.counts, assessed) &&
					exact(side.sources, ["elicited", "volunteered", "observed"]) &&
					breakdown(side.sources, assessed),
			)
		);
	});
}
