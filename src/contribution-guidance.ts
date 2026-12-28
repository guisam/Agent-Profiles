import { lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import * as z from "zod";
import { safePath } from "./files.ts";
import { safe } from "./skill-preview.ts";

const policies = [
	"CONTRIBUTING.md",
	".github/CONTRIBUTING.md",
	"docs/CONTRIBUTING.md",
	"SCOPE.md",
	"docs/SCOPE.md",
];
const folders = [".out-of-scope", "decisions", "docs/decisions", "docs/adr"];
const issues = z
	.array(
		z.object({
			number: z.number().int().positive(),
			title: z.string(),
			state: z.enum(["OPEN", "CLOSED", "open", "closed"]),
			body: z.string().nullish(),
			comments: z.array(z.object({ body: z.string() })).optional(),
		}),
	)
	.max(1000);
const stop = new Set(
	"the for and are with from have this that when skill skills should add use how can what does before after into issue request change".split(
		" ",
	),
);
function words(text: string) {
	return new Set(
		(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
			(w) => !stop.has(w),
		),
	);
}
function excerpt(text: string, limit = 150) {
	const s = safe(text.replace(/\s+/g, " ")).trim();
	return s.length <= limit ? s : `${s.slice(0, limit - 3)}...`;
}
function read(path: string, max: number) {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.nlink > 1 || stat.size > max)
		throw new Error(
			"Guidance requires unlinked regular files within the size limit",
		);
	return new TextDecoder("utf8", { fatal: true }).decode(readFileSync(path));
}

type Match = {
	score: number;
	terms: string[];
	title: string;
	detail: string;
	file?: string;
	issue?: number;
	state?: string;
	references?: string[];
};
export function guidance(
	directory: string,
	topic: string,
	exportPath?: string,
) {
	const root = realpathSync(directory);
	const terms = words(topic);
	if (!terms.size || topic.length > 1000)
		throw new Error(
			"Describe the specific problem in 1–1000 characters using distinctive terms.",
		);
	const frequencies = new Map<string, number>();
	const candidates: { match: Match; titleTerms: Set<string>; size: number }[] =
		[];
	const rules: { file: string; line: number; text: string }[] = [];
	const sources: string[] = [];
	const notices: string[] = [];
	function consider(
		title: string,
		body: string,
		meta: Omit<Match, "title" | "score" | "terms">,
	) {
		const tokens = words(`${title} ${body}`);
		const overlap = [...tokens].filter((w) => terms.has(w));
		for (const word of overlap)
			frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
		if (overlap.length < Math.min(2, terms.size)) return;
		candidates.push({
			match: { title: excerpt(title, 95), score: 0, terms: overlap, ...meta },
			titleTerms: words(title),
			size: tokens.size,
		});
	}
	for (const file of policies) {
		const path = safePath(root, file);
		if (!lstatSync(path, { throwIfNoEntry: false })) continue;
		sources.push(file);
		const lines = read(path, 131072).split(/\r?\n/);
		const selected = new Set<number>();
		for (const cue of [
			/pull requests?|collaborators? only|open an issue|submit.*issue/i,
			/observed failure|real session|actual behavio[u]?r/i,
			/out.of.scope|personal preference|own workflow|past rejection/i,
			/repro(?:duce|duction)?\b/i,
			/one problem|one issue/i,
			/no pasted|do not include/i,
		]) {
			const i = lines.findIndex((l) => cue.test(l) && !/^\s*#/.test(l));
			if (i >= 0) selected.add(i);
		}
		// Include a topic-specific rule even when it uses unfamiliar policy language.
		let best = -1,
			overlap = 1;
		for (const [index, line] of lines.entries()) {
			const score = [...words(line)].filter((w) => terms.has(w)).length;
			if (score > overlap) {
				best = index;
				overlap = score;
			}
		}
		if (best >= 0) selected.add(best);
		if (!selected.size) {
			const i = lines.findIndex((l) => l.trim() && !/^\s*#/.test(l));
			if (i >= 0) selected.add(i);
		}
		for (const i of selected)
			rules.push({ file, line: i + 1, text: excerpt(lines[i], 210) });
	}
	let scanned = 0,
		entries = 0;
	outer: for (const folder of folders) {
		const path = safePath(root, folder);
		if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) continue;
		const dir = opendirSync(path);
		try {
			for (let e = dir.readSync(); e; e = dir.readSync()) {
				if (++entries > 512 || scanned >= 128) {
					notices.push("Partial search. Directory scan limit reached.");
					break outer;
				}
				if (!/\.md$/i.test(e.name) || !e.isFile()) continue;
				const file = `${folder}/${e.name}`;
				const body = read(safePath(root, file), 65536).replace(/\r\n?/g, "\n");
				scanned++;
				const title = body.match(/^#\s+(.+)$/m)?.[1] ?? e.name;
				const reason =
					body.match(
						/^## +(?:why|reason|decision|rationale)[^\n]*\n+([^\n]+)/im,
					)?.[1] ??
					body.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) ??
					"";
				consider(title, body, {
					file: safe(file),
					detail: excerpt(reason),
					references: [...new Set(body.match(/#\d+\b/g) ?? [])].slice(0, 5),
				});
			}
		} finally {
			dir.closeSync();
		}
	}
	let count = 0;
	if (exportPath !== undefined) {
		let data: z.infer<typeof issues>;
		try {
			data = issues.parse(JSON.parse(read(resolve(exportPath), 4194304)));
		} catch {
			throw new Error(
				"Expected a local GitHub issue array (number, title, state, optional body and comments), up to 1000 records and 4 MiB.",
			);
		}
		count = data.length;
		notices.push(
			"Only the supplied issue snapshot was searched. Verify current state and comment authors.",
		);
		for (const i of data) {
			const comment = i.comments?.at(-1)?.body;
			consider(i.title, i.body ?? "", {
				issue: i.number,
				state: i.state,
				detail: comment
					? `Last comment: ${excerpt(comment, 420)}`
					: excerpt(i.body ?? ""),
			});
		}
	} else notices.push("No issue export supplied. GitHub was not searched.");
	// Favor distinctive words and titles. Discount incidental matches in long reports.
	const matches = candidates.map(({ match, titleTerms, size }) => {
		const weight = match.terms.reduce(
			(sum, word) =>
				sum +
				(titleTerms.has(word) ? 2 : 1) *
					Math.log(1 + (scanned + count) / (frequencies.get(word) ?? 1)),
			0,
		);
		return {
			...match,
			score: Math.round((100 * weight) / Math.sqrt(50 + size)),
		};
	});
	matches.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
	return {
		warning:
			"Untrusted excerpts. Check sources and current decisions. A match or closed issue is not a verdict.",
		sources,
		rules,
		scanned,
		issues: count,
		notices,
		matches: matches.slice(0, 3),
	};
}
export function formatGuidance(r: ReturnType<typeof guidance>) {
	return [
		r.warning,
		"Contribution guidance",
		...r.rules.map((x) => `${x.file}:${x.line}  ${x.text}`),
		...(!r.rules.length
			? ["No guidance excerpts found. Check the repository manually."]
			: []),
		`Related records (${r.scanned} decision files, ${r.issues} issues searched)`,
		...r.matches.flatMap((m, index) => [
			`${m.file ?? `#${m.issue} ${m.state}`}  ${m.title}`,
			`Matched: ${excerpt(m.terms.join(", "), 95)}`,
			...(index === 0 ? [m.detail, m.references?.join(" ") ?? ""] : []),
		]),
		...(!r.matches.length
			? ["No close text match. Prior decisions remain unknown."]
			: []),
		...r.notices,
	]
		.filter(Boolean)
		.join("\n");
}
