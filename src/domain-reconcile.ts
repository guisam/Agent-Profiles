import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import * as z from "zod";
import { triageDrift } from "./drift-triage.ts";
import { applyChanges, readLocal } from "./files.ts";
import { hashRecord } from "./packages.ts";
import { safe } from "./preview-text.ts";
import { skillDrift } from "./skill-drift.ts";

const reason = z
	.string()
	.trim()
	.min(1)
	.max(1000)
	.refine((s) => safe(s) === s);
const decision = z.strictObject({
	target: z.string(),
	outcome: z.enum(["keep", "updated"]),
	why: reason,
});
const response = z.strictObject({
	decisions: z.array(decision),
	securityResolution: reason.optional(),
});
const encode = (value: unknown) =>
	Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

export function reconcile(
	directory: string,
	previous: string,
	selection: { map: string; specification: string },
	input?: unknown,
	apply = false,
	expect?: string,
) {
	const root = realpathSync(directory),
		baseline = realpathSync(previous);
	const manifest = "skill-drift.json";
	const { map, specification } = selection;
	const report = triageDrift(root, baseline, {}, undefined, selection);
	const groups = report.findings.filter((g) => g.canonical);
	if (!groups.length) throw new Error("No domain changes to reconcile.");
	const affected = groups[0].canonical?.domain ?? [];
	if (affected.some((link) => link.status !== "changed" || !link.currentSha256))
		throw new Error(
			"Resolve unavailable, unreviewed or mismatched domain evidence before reconciliation.",
		);
	function unchanged(file: string) {
		const bytes = readLocal(root, file);
		if (!bytes?.equals(readLocal(baseline, file) ?? Buffer.alloc(0)))
			throw new Error(
				"Restore the reviewed manifest and domain map before reconciliation. Review mapping changes separately.",
			);
		return bytes;
	}
	const manifestBytes = unchanged(manifest),
		mapBytes = unchanged(map);
	const entries = JSON.parse(manifestBytes.toString());
	const links = JSON.parse(mapBytes.toString());
	for (const link of affected)
		links.find(
			(l: { id: string; path: string }) =>
				l.id === link.id && l.path === link.path,
		).sha256 = link.currentSha256;
	const rows = skillDrift(root),
		old = skillDrift(baseline);
	const targets = new Map<string, string>();
	type Snapshot = NonNullable<(typeof rows)[number]["current"]>;
	const snapshots: { index: number; previous: Snapshot; current: Snapshot }[] =
		[];
	for (const [i, row] of rows.entries()) {
		if (
			(row.specificationPath ??
				`${row.skill}/${specification.split("/").at(-1)}`) !== specification
		)
			continue;
		const prior = old[i];
		if (
			!prior.current ||
			prior.reasons.length ||
			!row.current ||
			row.current.specification !== prior.current.specification
		)
			throw new Error(
				"Reconcile existing skill or specification drift separately before recording domain decisions.",
			);
		targets.set(
			`canonical ${row.skill}`,
			row.current.canonical === prior.current.canonical ? "keep" : "updated",
		);
		targets.set(
			`variant ${row.client} ${row.model ?? "*"} ${row.adaptation} (for ${row.skill})`,
			row.current.adaptation === prior.current.adaptation ? "keep" : "updated",
		);
		snapshots.push({ index: i, previous: prior.current, current: row.current });
		entries[i].reviewed = row.current;
	}
	const holds = groups.flatMap((g) => g.holds);
	const draft = {
		decisions: Array.from(targets, ([target, outcome]) => ({
			target,
			outcome,
			why: "",
		})),
		...(holds.length ? { securityResolution: "" } : {}),
	};
	if (input === undefined) {
		if (apply || expect)
			throw new Error(
				"Supply maintainer decisions and preview before applying.",
			);
		return {
			step: "Review every target. Keep means unchanged bytes, updated means edited. Fill each reason and resolve every hold. If any issue remains, stop. Save only draft as decisions.json and preview again.",
			affected,
			holds,
			draft,
		};
	}
	const parsed = response.safeParse(input);
	if (!parsed.success)
		throw new Error(
			"Expected decisions with target, keep or updated outcome and nonempty why. Include a nonempty securityResolution for holds.",
		);
	const answers = parsed.data;
	if (holds.length && !answers.securityResolution)
		throw new Error("Resolve security holds explicitly before recording.");
	for (const item of answers.decisions) {
		if (targets.get(item.target) !== item.outcome)
			throw new Error(
				"Unexpected, duplicate or stale decision. Preview again.",
			);
		targets.delete(item.target);
	}
	if (targets.size)
		throw new Error("Record a decision for every canonical skill and variant.");
	const record = { specification, map, affected, holds, ...answers, snapshots };
	const digest = hashRecord("agent-profiles/domain-reconcile/v1", {
		root,
		baseline,
		record: JSON.stringify(record),
		manifest: manifestBytes.toString(),
		map: mapBytes.toString(),
	});
	const file = `domain-reviews/${digest}.json`;
	if (apply) {
		if (expect !== digest)
			throw new Error("Preview again and pass the matching --expect digest.");
		applyChanges(
			root,
			[
				{ file: manifest, before: manifestBytes, after: encode(entries) },
				{ file: map, before: mapBytes, after: encode(links) },
				{ file, before: null, after: encode(record) },
			],
			() => {
				const checked = skillDrift(root);
				for (const s of snapshots)
					if (
						checked[s.index].reasons.length ||
						JSON.stringify(checked[s.index].current) !==
							JSON.stringify(s.current)
					)
						throw new Error("Skill inputs changed while recording.");
				for (const link of affected)
					if (hashBytes(readLocal(root, link.path)) !== link.currentSha256)
						throw new Error("Domain evidence changed while recording.");
			},
		);
	}
	return {
		applied: apply,
		digest,
		file,
		record,
		step: apply
			? "Review the local diff. After acceptance recheck against a fresh reviewed checkout before retiring the ticket."
			: "Inspect the record. Only after maintainer approval repeat with --apply --expect and this digest.",
	};
}
function hashBytes(bytes: Buffer | null) {
	return bytes && createHash("sha256").update(bytes).digest("hex");
}
