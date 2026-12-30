import { realpathSync } from "node:fs";
import { decisionIndex, recordPath } from "./decision-lifecycle.ts";
import { applyChanges, readLocal } from "./files.ts";
import { hashRecord } from "./packages.ts";
import { compareTargets } from "./skill-drift.ts";

const start = "<!-- agent-profiles:summary:start -->";
const end = "<!-- agent-profiles:summary:end -->";
const file = "README.md";

function cell(value: string) {
	return value
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
		.replace(/[^\p{L}\p{N} ./-]/gu, (c) => `&#${c.codePointAt(0)};`);
}

// Only expose the public fields in maintain decision's single-line record format.
function decisionDetails(record: string) {
	const fields =
		/^# .+\n\n\*\*Outcome\*\* .+\n\n\*\*Scope\*\* .+\n\n(?:\*\*Lifecycle\*\* .+\n\n)?(.+)\n\n## Why\n\n(.+)\n\n\*\*Source\*\* (.+?)(?:\n\n## Revisit when\n\n(.+))?\n?$/.exec(
			record.replaceAll("\r\n", "\n"),
		);
	if (!fields) return;
	const decode = (s: string) =>
		cell(
			s
				.replace(/\\([[\]`*_~])/g, "$1")
				.replaceAll("&lt;", "<")
				.replaceAll("&gt;", ">")
				.replaceAll("&amp;", "&"),
		);
	return {
		terms: decode(fields[1]),
		why: decode(fields[2]),
		source: decode(fields[3]),
		revisit: fields[4] ? decode(fields[4]) : undefined,
	};
}

function render(root: string) {
	const manifest = readLocal(root, "skill-drift.json");
	if (!manifest)
		throw new Error("Expected skill-drift.json. Run maintain init first.");
	const entries = JSON.parse(manifest.toString());
	const rows = compareTargets(root, entries);
	const lookup = decisionIndex(root);
	const lines = rows.map((row, i) => {
		if (!row.current)
			throw new Error(
				`Cannot summarize ${row.skill}: ${row.reasons.join(", ")}`,
			);
		const path = entries[i].decision;
		const issues = [...row.reasons];
		if (!row.current.specification) issues.push("missing specification");
		let decision = "No decision linked";
		let record = "";
		let basis = "";
		const evidence = row.rationale?.evidence
			? [`Mapping · ${cell(row.rationale.evidence)}`]
			: [];
		if (path !== undefined) {
			if (typeof path !== "string" || !recordPath.test(path))
				throw new Error(`Invalid decision path for ${row.skill}`);
			const d = lookup(path);
			if (!d) throw new Error(`Missing or invalid decision: ${path}`);
			record = readLocal(root, d.current)?.toString() ?? "";
			const link = `[${d.date}](${d.current})`;
			const details = decisionDetails(record);
			if (details) {
				evidence.push(`Decision source · ${details.source}`);
				basis = `Reason · ${details.why}${details.revisit ? `<br>Revisit when · ${details.revisit}` : ""}`;
			}
			const label =
				d.status === "retired"
					? "retired · stop use"
					: d.status !== "current"
						? `${d.status} · review successor (${d.outcome})`
						: !details
							? "Review required · incomplete record"
							: (issues.length ? "Historical only · " : "") + d.outcome;
			decision = [`${label} · ${link}`, cell(d.scope), details?.terms]
				.filter(Boolean)
				.join("<br>");
		}
		const status = issues.length
			? `Review required · ${cell(issues.join(", "))}`
			: "Baseline matches";
		const fingerprint = hashRecord("agent-profiles/summary/v1", {
			current: row.current,
			record,
			path: path ?? null,
		});
		return (
			"| " +
			[
				cell(row.skill),
				cell(row.model ? `${row.client} / ${row.model}` : row.client),
				cell(row.adaptation),
				status,
				decision,
				cell(row.rationale?.why ?? "Unspecified"),
				basis || (path ? "See record" : "No decision linked"),
				evidence.join("<br>") || "No source listed",
			].join(" | ") +
			" <!-- " +
			fingerprint +
			" --> |"
		);
	});
	return [
		start,
		"## Skill implementations",
		"",
		"**Snapshot only.** Before use, run `agent-profiles maintain summary --check` at this revision. Stop if it fails.",
		...(entries.some(
			(entry: { decision?: string }) => entry.decision !== undefined,
		)
			? [
					"On GitHub, check [all decisions](decisions/) for later retirements, replacements or narrower limits referencing the linked record. If you cannot confirm the latest decision, hold off.",
				]
			: []),
		"Match the exact decision scope and verify local trust. A matching baseline only measures file drift. AP has not independently verified the reported sources.",
		"",
		"| Original | Client mapping | Implementation | Drift | Decision scope and limits | Adaptation rationale | Decision rationale | Reported sources (unverified) |",
		"| --- | --- | --- | --- | --- | --- | --- | --- |",
		...lines,
		"",
		end,
	].join("\n");
}

function plan(root: string) {
	const before = readLocal(root, file);
	const text = new TextDecoder("utf-8", {
		fatal: true,
		ignoreBOM: true,
	}).decode(before ?? new Uint8Array());
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const block = render(root).replaceAll("\n", eol);
	const a = text.indexOf(start),
		b = text.indexOf(end);
	let next: string;
	if (!text.includes("<!-- agent-profiles:summary")) {
		next =
			text +
			(text ? (text.endsWith("\n") ? eol : eol + eol) : "") +
			block +
			eol;
	} else {
		if (
			a < 0 ||
			b < a ||
			text.split("<!-- agent-profiles:summary").length !== 3 ||
			(a && text[a - 1] !== "\n") ||
			!/^(?:\r?\n|$)/.test(text.slice(b + end.length))
		)
			throw new Error("Malformed or duplicate README summary markers");
		next = text.slice(0, a) + block + text.slice(b + end.length);
	}
	const digest = hashRecord("agent-profiles/summary-edit/v1", {
		root,
		text,
		next,
	});
	return {
		before,
		after: Buffer.from(next),
		block,
		digest,
		changed: text !== next,
	};
}

export function maintainSummary(
	directory: string,
	options: { apply?: boolean; check?: boolean; expect?: string } = {},
) {
	const root = realpathSync(directory);
	const { before, after, block, digest, changed } = plan(root);
	if (options.check && options.apply)
		throw new Error("Choose --check or --apply");
	if (options.expect !== undefined && !options.apply)
		throw new Error("--expect requires --apply");
	if (options.check && changed)
		throw new Error(
			"Missing or stale README summary. Preview maintain summary and regenerate with --apply --expect <digest>.",
		);
	if (options.apply) {
		if (options.expect !== digest)
			throw new Error("Preview again and pass the matching --expect digest");
		if (changed)
			applyChanges(root, [{ file, before, after }], () => {
				if (plan(root).changed)
					throw new Error("Summary inputs changed during update");
			});
	}
	return { block, digest, changed, applied: !!options.apply && changed };
}
