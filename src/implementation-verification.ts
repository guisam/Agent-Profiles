import { readFileSync, realpathSync } from "node:fs";
import { parseDocument } from "yaml";
import * as z from "zod";
import { checkPolicy } from "./maintainer-policy.ts";
import { safe } from "./skill-preview.ts";
import {
	formatVerification,
	localFile,
	type verifySpecification,
} from "./skill-verification.ts";

const line = z
	.string()
	.trim()
	.min(1)
	.max(1000)
	.refine((v) => safe(v) === v);
const manifest = z.strictObject({
	specification: line,
	client: line,
	model: line.optional(),
	requirements: z.record(
		z.string().regex(/^[A-Z][A-Z0-9]*-\d{3,}$/),
		z.unknown(),
	),
});
const mapping = z.strictObject({
	strategy: z.enum([
		"explicit",
		"model-native",
		"harness-native",
		"delegated",
		"unsupported",
	]),
	section: line.optional(),
	rationale: line.optional(),
	evidence: line.optional(),
	delegate: line.optional(),
});
type Specification = ReturnType<typeof verifySpecification>;

function headings(body: string) {
	const counts = new Map<string, number>();
	body = body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
	let fence = "";
	let comment = false;
	for (const raw of body.split(/\r?\n/)) {
		const text = raw.trim();
		if (fence) {
			if (text.startsWith(fence) && [...text].every((c) => c === fence[0]))
				fence = "";
			continue;
		}
		if (comment || text.startsWith("<!--")) {
			comment = !text.includes("-->");
			continue;
		}
		if (/^(?: {4}|\t)/.test(raw)) continue;
		const marker = /^(`{3,}|~{3,})/.exec(text);
		if (marker) {
			fence = marker[1];
			continue;
		}
		const title = /^#{1,6}\s+(.+)$/.exec(text)?.[1];
		if (title) counts.set(title, (counts.get(title) ?? 0) + 1);
	}
	return counts;
}

export function verifyImplementation(
	directory: string,
	implementation: string,
	specification: Specification,
	capture?: Map<string, Buffer>,
	validation?: { policy?: string },
) {
	const root = realpathSync(directory);
	const prefix = implementation === "." ? "" : `${implementation}/`;
	const errors: string[] = [];
	let policy: ReturnType<typeof checkPolicy>;
	const rows: {
		id: string;
		strategy: string;
		issues: string[];
		evidence?: string;
		section?: string;
		delegate?: string;
		rationale?: string;
	}[] = [];
	let client: string | undefined, model: string | undefined;
	const excluded = new Set<string>();
	function document(name: string) {
		const { path, stat } = localFile(root, name);
		if (stat.size > 1024 * 1024) throw new Error("Document exceeds 1 MiB");
		excluded.add(realpathSync(path));
		const bytes = readFileSync(path);
		const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
		capture?.set(name, bytes);
		if (!text.trim()) throw new Error("Empty document");
		return text;
	}
	let reading = `${prefix}IMPLEMENTATION.yaml`;
	try {
		const yaml = parseDocument(document(reading), {
			prettyErrors: false,
			strict: true,
			uniqueKeys: true,
		});
		const problem = yaml.errors[0] ?? yaml.warnings[0];
		if (problem) throw new Error(`Invalid YAML (${problem.code})`);
		const data = manifest.safeParse(yaml.toJS({ maxAliasCount: 0 }));
		if (!data.success)
			throw new Error(
				"Expected specification, client, optional model and requirements keyed by stable IDs",
			);
		client = data.data.client;
		model = data.data.model;
		if (data.data.specification !== specification.file)
			errors.push("Manifest specification does not match the selected path");
		reading = `${prefix}SKILL.md`;
		const skill = reading;
		const body = document(reading);
		const sections = headings(body);
		reading = "Specification references";
		for (const rule of specification.requirements)
			for (const test of rule.tests)
				excluded.add(realpathSync(localFile(root, test).path));
		if (!specification.errors.length)
			excluded.add(realpathSync(localFile(root, specification.file).path));
		const ids = new Set(specification.requirements.map((r) => r.id));
		for (const id of Object.keys(data.data.requirements))
			if (!ids.has(id)) errors.push(`Unknown requirement ${id}`);
		for (const { id } of specification.requirements) {
			const raw = data.data.requirements[id];
			const parsed = mapping.safeParse(raw);
			if (!parsed.success) {
				rows.push({
					id,
					strategy: raw === undefined ? "missing" : "invalid",
					issues: [
						raw === undefined
							? "Add a mapping"
							: "Check strategy and mapping fields",
					],
				});
				continue;
			}
			const entry = parsed.data;
			const issues: string[] = [];
			const { strategy, section, rationale, evidence, delegate } = entry;
			if (strategy === "unsupported") issues.push("Unsupported requirement");
			if (delegate && strategy !== "delegated")
				issues.push("Use delegate only with the delegated strategy");
			if (strategy === "explicit" && !section)
				issues.push("Specify a SKILL.md heading");
			if (section && sections.get(section) !== 1)
				issues.push(`Expected one SKILL.md heading named "${section}"`);
			if (strategy !== "explicit" && !rationale)
				issues.push("Explain the strategy");
			if (strategy === "model-native" && !model)
				issues.push("Identify the model");
			if (strategy === "delegated" && !delegate)
				issues.push("Identify the delegated skill or tool");
			if (strategy !== "explicit" && strategy !== "unsupported" && !evidence)
				issues.push("Provide a local evidence reference");
			if (evidence) {
				try {
					const path = realpathSync(localFile(root, evidence).path);
					if (excluded.has(path))
						issues.push(
							"Reference separate evidence, not instructions or a test definition",
						);
				} catch {
					issues.push(
						"Expected a nonempty local evidence file inside the repository",
					);
				}
			}
			rows.push({ id, ...entry, issues });
		}
		if (validation) {
			reading = "Validation policy";
			policy = checkPolicy(root, validation.policy, skill, body, rows);
		}
	} catch (error) {
		errors.push(
			`${reading}: ${error instanceof Error ? error.message : "invalid document"}`,
		);
	}
	return {
		specification,
		implementation,
		client,
		model,
		rows,
		errors,
		...(policy ? { policy } : {}),
		complete:
			!policy?.findings.some((f) => f.severity === "error") &&
			specification.complete &&
			!errors.length &&
			rows.every((r) => !r.issues.length),
	};
}

export function formatImplementation(
	r: ReturnType<typeof verifyImplementation>,
) {
	return [
		...formatVerification(r.specification).split("\n"),
		`Implementation: ${r.implementation}  ${r.client ?? ""} ${r.model ?? ""}`,
		...r.errors.map((e) => `ERROR ${e}`),
		...r.rows.map(
			(row) =>
				`${row.id}  ${row.strategy}  ${row.issues.join(", ") || "mapped"}`,
		),
		...(r.policy
			? [
					`Policy: ${r.policy.source}`,
					...(r.policy.reviewCriteria ?? []).map(
						(c) => `Pending review (${c.severity}): ${c.id}`,
					),
					...r.policy.findings.map((f) =>
						[f.severity.toUpperCase(), f.rule, f.target, f.fix].join(" "),
					),
				]
			: []),
		r.complete
			? "Structural checks complete. Behavior and evidence require review."
			: r.policy
				? "Needs work. Resolve errors before submission."
				: "Needs work. Resolve the structural gaps before submission.",
	]
		.map(safe)
		.join("\n");
}
