import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { hashRecord, hashTree, readSkillTree } from "./packages.ts";

const fields = ["canonical", "northStar", "adaptation", "target"] as const;
type Fingerprints = Record<(typeof fields)[number], string | null>;
type Target = {
	skill: string;
	client: string;
	model?: string;
	adaptation: string;
};
type Row = Target & { current: Fingerprints | null; reasons: string[] };

function directory(value: unknown): asserts value is string {
	if (
		typeof value !== "string" ||
		!value
			.split("/")
			.every(
				(part) =>
					/^[a-zA-Z0-9_.@-]+$/.test(part) && part !== "." && part !== "..",
			)
	)
		throw new Error("Expected a relative skill directory using / separators");
}

class InvalidInput extends Error {}

function snapshot(root: string, target: Target): Fingerprints {
	function tree(dir: string) {
		let files: ReturnType<typeof readSkillTree>;
		try {
			files = readSkillTree({
				root: path.resolve(root, dir),
				approvedRoot: root,
			});
		} catch (error) {
			const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
			throw new InvalidInput(
				`${dir}: ${missing ? "missing input" : "invalid or unreadable tree"}`,
			);
		}
		if (!files.some((f) => f.path === "SKILL.md" && f.bytes.toString().trim()))
			throw new InvalidInput(`${dir}: missing or empty SKILL.md`);
		return files;
	}
	const source = tree(target.skill);
	const star = source.find((f) => f.path === "NORTH_STAR.md");
	if (star && !star.bytes.toString().trim())
		throw new InvalidInput("empty NORTH_STAR.md");
	return {
		target: hashRecord("agent-profiles/drift-target/v1", [
			target.skill,
			target.client,
			target.model ?? null,
			target.adaptation,
		]),
		canonical: hashTree(source.filter((f) => f !== star)),
		northStar: star ? hashTree([star]) : null,
		adaptation: hashTree(tree(target.adaptation)),
	};
}

export function skillDrift(root: string): Row[] {
	const file = path.join(root, "skill-drift.json");
	if (!lstatSync(file).isFile())
		throw new Error("Expected a regular skill-drift.json");
	const entries: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (!Array.isArray(entries) || !entries.length)
		throw new Error("Expected a nonempty array in skill-drift.json");
	const seen = new Set<string>();
	return entries.map((entry, i) => {
		const { skill, client, model, adaptation, reviewed } = entry ?? {};
		directory(skill);
		directory(adaptation);
		const label = (s: unknown) =>
			typeof s === "string" && /^[a-zA-Z0-9_.-]+$/.test(s);
		if (!label(client) || (model !== undefined && !label(model)))
			throw new Error(`Invalid client or model in row ${i + 1}`);
		const key = JSON.stringify([skill, client, model]);
		if (seen.has(key)) throw new Error(`Duplicate target in row ${i + 1}`);
		seen.add(key);
		const [a, b] = [skill, adaptation].map((s) => `${s.toLowerCase()}/`);
		if (a.startsWith(b) || b.startsWith(a))
			throw new Error("Use separate skill and adaptation trees");
		if (
			reviewed !== undefined &&
			!fields.every(
				(k) =>
					(k === "northStar" && reviewed?.[k] === null) ||
					(typeof reviewed?.[k] === "string" &&
						/^[0-9a-f]{64}$/.test(reviewed[k])),
			)
		)
			throw new Error(`Invalid reviewed fingerprints in row ${i + 1}`);
		const target = { skill, client, model, adaptation };
		try {
			const current = snapshot(root, target);
			const reasons =
				reviewed === undefined
					? ["unreviewed"]
					: fields
							.filter((k) => current[k] !== reviewed[k])
							.map((k) =>
								k === "northStar" ? "North Star changed" : `${k} changed`,
							);
			return { ...target, current, reasons };
		} catch (error) {
			if (!(error instanceof InvalidInput)) throw error;
			return { ...target, current: null, reasons: [error.message] };
		}
	});
}

export function formatDrift(rows: Row[]) {
	return [
		"Skill drift • matching fingerprints do not establish behavior",
		...rows.map((r) =>
			[
				r.client,
				r.model,
				r.skill,
				"->",
				r.adaptation,
				r.reasons.length ? `REVIEW — ${r.reasons.join(", ")}` : "unchanged",
			]
				.filter(Boolean)
				.join(" "),
		),
	].join("\n");
}
