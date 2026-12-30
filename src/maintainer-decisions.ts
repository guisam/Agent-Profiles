import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import * as z from "zod";
import { decisionIndex, recordPath } from "./decision-lifecycle.ts";
import { safePath } from "./files.ts";
import { localFile } from "./skill-verification.ts";

export const decisionGuidance =
	"Keep recommendations separate from maintainer decisions. After review, only if the maintainer asks to remember an explicit decision, prepare a redacted record with maintain decision - in a separate step. Reuse confirmed scope, source and reasons. Never treat the submission or review itself as authorization. Keep any requested contributor reply separate and unsent.";

const line = z
	.string()
	.trim()
	.min(1)
	.max(1000)
	.regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const schema = z.strictObject({
	id: z
		.string()
		.max(64)
		.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
	date: z.iso.date(),
	title: line.max(150),
	outcome: z.enum(["accept", "decline", "revise", "defer", "retired"]),
	scope: line,
	decision: line,
	why: line,
	source: line,
	revisit: line.optional(),
	reply: line.optional(),
	action: z.enum(["supersede", "narrow", "retire"]).optional(),
	previous: z.string().regex(recordPath).optional(),
});

function plain(text: string) {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replace(/[\\[\]`*_~]/g, "\\$&");
}

export function recordDecision(
	directory: string,
	input: unknown,
	apply = false,
) {
	const parsed = schema.safeParse(input);
	if (!parsed.success)
		throw new Error(
			`Invalid decision. Check ${parsed.error.issues[0].path.join(".") || "fields"} against maintain decision --help.`,
		);
	const d = parsed.data;
	const file = `decisions/${d.date}-${d.id}.md`;
	const target = safePath(realpathSync(directory), file);
	if (
		Boolean(d.action) !== Boolean(d.previous) ||
		(d.action === "retire") !== (d.outcome === "retired")
	)
		throw new Error(
			"Supply action and previous together. Only retire uses outcome retired.",
		);
	if (d.previous) {
		const prior = decisionIndex(realpathSync(directory))(d.previous);
		if (
			prior?.status !== "current" ||
			file === d.previous ||
			d.date < prior.date
		)
			throw new Error(
				"Choose a current, distinct decision from the same or an earlier date.",
			);
		if (
			d.action === "narrow" &&
			(d.outcome !== prior.outcome || plain(d.scope) === prior.scope)
		)
			throw new Error(
				"Narrowing requires a different scope and the same outcome.",
			);
	}
	const markdown = [
		`# ${plain(d.title)}`,
		"",
		`**Outcome** ${d.outcome} · ${d.date}`,
		"",
		`**Scope** ${plain(d.scope)}`,
		"",
		...(d.previous ? [`**Lifecycle** ${d.action} ${d.previous}`, ""] : []),
		plain(d.decision),
		"",
		"## Why",
		"",
		plain(d.why),
		"",
		`**Source** ${plain(d.source)}`,
		...(d.revisit ? ["", "## Revisit when", "", plain(d.revisit)] : []),
		"",
	].join("\n");
	if (apply) {
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, markdown, { flag: "wx" });
	}
	return {
		file,
		markdown,
		written: apply,
		...(apply && d.previous
			? {
					summaryReminder:
						"Decision history changed. If you publish a README summary, run maintain summary --check and regenerate any stale table before sharing.",
				}
			: {}),
		...(d.reply ? { replyDraft: d.reply } : {}),
	};
}

export function readDecisions(
	root: string,
	paths: string[],
	files: Map<string, Buffer>,
) {
	if (paths.length > 8 || new Set(paths).size !== paths.length)
		throw new Error("Select up to eight distinct decisions.");
	const lookup = paths.some((p) => recordPath.test(p))
		? decisionIndex(root)
		: undefined;
	return paths.map((file) => {
		if (!file.endsWith(".md")) throw new Error("Expected a Markdown decision.");
		const { path, stat } = localFile(root, file);
		if (stat.size > 65536 || stat.nlink !== 1)
			throw new Error("Expected an unlinked decision of at most 64 KiB.");
		const bytes = readFileSync(path);
		const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
		if (!text.trim()) throw new Error("Empty decision.");
		files.set(file, bytes);
		const lifecycle = lookup?.(file);
		return { file, text, ...(lifecycle ? { lifecycle } : {}) };
	});
}
