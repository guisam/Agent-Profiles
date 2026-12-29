import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseDocument } from "yaml";
import * as z from "zod";
import { safePath } from "./files.ts";

const severity = z.enum(["warning", "error"]);
const criterion = z.strictObject({
	id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/),
	severity,
	instruction: z
		.string()
		.trim()
		.min(1)
		.max(2000)
		.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
});
const schema = z
	.strictObject({
		version: z.literal(1),
		rules: z
			.strictObject({
				max_skill_lines: z
					.strictObject({ limit: z.number().int().positive(), severity })
					.optional(),
				require_explicit_rationale: severity.optional(),
			})
			.refine((r) => Object.keys(r).length > 0)
			.optional(),
		review_criteria: z
			.array(criterion)
			.min(1)
			.max(32)
			.refine((items) => new Set(items.map((c) => c.id)).size === items.length)
			.optional(),
	})
	.refine((p) => p.rules || p.review_criteria);
type Finding = {
	rule: keyof NonNullable<z.infer<typeof schema>["rules"]>;
	target: string;
	severity: z.infer<typeof severity>;
	fix: string;
};
export function checkPolicy(
	root: string,
	override: string | undefined,
	skill: string,
	body: string,
	rows: { id: string; strategy: string; rationale?: string }[],
) {
	const local = ".agent-profiles/policy.yaml";
	const file =
		override === undefined
			? safePath(realpathSync(root), local)
			: resolve(override);
	const stat = lstatSync(file, { throwIfNoEntry: false });
	if (!stat && override === undefined) return;
	if (!stat?.isFile() || stat.size > 65536)
		throw new Error("Expected a regular policy file of at most 64 KiB");
	const doc = parseDocument(
		new TextDecoder("utf8", { fatal: true }).decode(readFileSync(file)),
		{ prettyErrors: false, strict: true, uniqueKeys: true },
	);
	if (doc.errors.length || doc.warnings.length)
		throw new Error("Invalid policy YAML");
	const parsed = schema.safeParse(doc.toJS({ maxAliasCount: 0 }));
	if (!parsed.success)
		throw new Error(
			"Expected version 1 with nonempty rules or review_criteria. Each criterion needs a unique ID, warning or error severity and a one-line instruction.",
		);
	const { max_skill_lines: max, require_explicit_rationale: rationale } =
		parsed.data.rules ?? {};
	const findings: Finding[] = [];
	if (max) {
		const lines = body
			.replace(/(?:\r\n|\r|\n)$/, "")
			.split(/\r\n|\r|\n/).length;
		if (lines > max.limit)
			findings.push({
				rule: "max_skill_lines",
				target: skill,
				severity: max.severity,
				fix: `Reduce ${lines} lines to at most ${max.limit} including front matter.`,
			});
	}
	if (rationale)
		for (const row of rows) {
			if (row.strategy === "explicit" && !row.rationale)
				findings.push({
					rule: "require_explicit_rationale",
					target: row.id,
					severity: rationale,
					fix: "Explain this explicit mapping in IMPLEMENTATION.yaml using rationale.",
				});
		}
	return {
		source: override ?? local,
		findings,
		...(parsed.data.review_criteria
			? {
					reviewCriteria: parsed.data.review_criteria.map((c) => ({
						...c,
						assessment: "pending" as const,
					})),
				}
			: {}),
	};
}
