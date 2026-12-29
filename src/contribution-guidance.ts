import { lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import * as z from "zod";
import { decisionIndex } from "./decision-lifecycle.ts";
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
const commentSchema = z.object({
	body: z.string(),
	author: z.object({ login: z.string().optional() }).nullish().catch(undefined),
	authorAssociation: z.string().nullish().catch(undefined),
});
function cleanComment(c: z.infer<typeof commentSchema>) {
	return {
		author: c.author?.login ? excerpt(c.author.login, 64) : undefined,
		association: c.authorAssociation
			? excerpt(c.authorAssociation, 32)
			: undefined,
		body: c.body.split(/\r?\n/).map(safe).join("\n"),
	};
}
type Comment = ReturnType<typeof cleanComment>;
function preferredComment(comments: Comment[]) {
	return (
		comments.findLast((c) => c.association === "OWNER") ??
		comments.findLast(
			(c) => c.association === "MEMBER" || c.association === "COLLABORATOR",
		) ??
		comments.at(-1)
	);
}
function describeComment(c: Comment) {
	const label =
		[c.author, c.association].filter(Boolean).join(" / ") || "author unknown";
	const body = c.body.replace(/\s+/g, " ").trim();
	return `Snapshot comment (${label}): ${body.length > 900 ? `${body.slice(0, 360)} … [full comment in --json] … ${body.slice(-480)}` : body}`;
}
const issues = z
	.array(
		z.object({
			number: z.number().int().positive(),
			title: z.string(),
			state: z.enum(["OPEN", "CLOSED", "open", "closed"]),
			body: z.string().nullish(),
			comments: z.array(commentSchema).optional(),
		}),
	)
	.max(1000);
const stop = new Set(
	"the for and are with from have this that when skill skills should add use how can what does before after into issue request change".split(
		" ",
	),
);
function words(text: string) {
	// Keep compound skill names and the named Skill tool distinct from generic words.
	const lower = text.toLowerCase();
	const terms = new Set(
		(lower.match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !stop.has(w)),
	);
	for (const phrase of lower.match(
		/(?<![\p{L}\p{N}])[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+|\bskill tool\b/gu,
	) ?? [])
		terms.add(phrase);
	return terms;
}
// Keep source line offsets while excluding example commands and link destinations.
function policyLines(markdown: string) {
	let fence = "";
	return markdown.split(/\r?\n/).map((line) => {
		const marker = /^\s*(```+|~~~+)/.exec(line)?.[1];
		if (fence) {
			if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
			return "";
		}
		if (marker) {
			fence = marker;
			return "";
		}
		return line.replace(/\[([^\]\n]*)\]\([^)]*\)/g, "$1");
	});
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
	lifecycle?: ReturnType<ReturnType<typeof decisionIndex>>;
	score: number;
	terms: string[];
	title: string;
	detail: string;
	file?: string;
	issue?: number;
	state?: string;
	references?: string[];
	comments?: Comment[];
	selectedComment?: number;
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
	// Keep issue and PR thresholds separate. Never excerpt unrelated moderation rows.
	const pr = /\b(?:prs?|pull requests?)\b/i.test(topic);
	const issue = /\bissues?\b/i.test(topic);
	const testing = /\b(?:testing|tests?|evidence|checklist)\b/i.test(topic);
	const volume =
		/\b(?:how many|limits?|caps?|burst|moderation|at once|volume)\b/i.test(
			topic,
		);
	const extra = new Map<string, RegExp>();
	const limits =
		/^\s*\|\s*(?:burst allowance|severe burst|open[- ](?:issue|pr) cap|trusted contributors)\s*\|/i;
	if (pr && volume) extra.set(".github/PR_MODERATION.md", limits);
	if (issue && volume) extra.set(".github/ISSUE_MODERATION.md", limits);
	if (testing && !issue)
		extra.set(
			".github/PULL_REQUEST_TEMPLATE.md",
			/^\s*[-*]\s*\[.\].*\b(?:testing|tests?|tested)\b/i,
		);
	for (const file of [...extra.keys(), ...policies]) {
		const path = safePath(root, file);
		if (!lstatSync(path, { throwIfNoEntry: false })) continue;
		sources.push(file);
		const lines = policyLines(read(path, 131072));
		const filter = extra.get(file);
		if (filter) {
			let inTests = false;
			const entries = lines.flatMap((line, i) => {
				if (/^#+ /.test(line))
					inTests = /^#+ (?:testing|tests|verification)\b/i.test(line);
				return (filter === limits || inTests) && filter.test(line)
					? [{ file, line: i + 1, text: excerpt(line, 210) }]
					: [];
			});
			rules.push(...entries.slice(0, 6));
			if (!entries.length)
				notices.push(`Inspect ${file} directly. No matching excerpts found.`);
			continue;
		}
		if (volume && rules.some((r) => extra.get(r.file) === limits)) continue;
		const selected = new Set<number>();
		// Keep the applicability of a rule visible and give the closest heading priority.
		const normalize = (w: string) =>
			w.replace(/^documentation$/, "docs").replace(/s$/, "");
		const topicWords = new Set([...terms].map(normalize));
		const relevance = (line: string) => {
			const tokens = new Set(
				[...words(line.replace(/`[^`]*`/g, " "))].map(normalize),
			);
			return [...tokens].filter((w) => topicWords.has(w)).length;
		};
		let heading = -1;
		const sections = lines.map((line, index) => {
			if (/^#{2,6}\s/.test(line)) heading = index;
			return heading;
		});
		for (const [i, h] of sections.entries()) {
			if (
				h >= 0 &&
				i !== h &&
				(/^#+ +table of contents/i.test(lines[h]) ||
					(!issue && /^#+ +issue submission/i.test(lines[h])))
			)
				lines[i] = "";
		}

		for (const cue of [
			/pull requests?|collaborators? only|open an issue|submit.*issue/i,
			/observed failure|real session|actual behavio[u]?r/i,
			/out.of.scope|personal preference|own workflow|past rejection/i,
			/repro(?:duce|duction)?\b/i,
			/one problem|one issue/i,
			/no pasted|do not include/i,
			/(?:merge|require|must|need|show).*benchmark/i,
			/(?:don't|do not|doesn't|does not|no) (?:need |require )?(?:a )?benchmark/i,
			/link the issue|one change/i,
			...(/\b(?:duplicates?|similar|overlap)\b/i.test(topic)
				? [/\bduplicates?\b/i]
				: []),
			...(testing ? [/\btested with\b/i, /\btests? (?:pass|before)\b/i] : []),
		]) {
			const i = lines.findIndex((l) => cue.test(l) && !/^\s*#/.test(l));
			if (i >= 0) selected.add(i);
		}
		// Numbers, regression checks and exceptions often live in a separate list.
		for (const [i, line] of lines.entries()) {
			if (selected.size >= 14) break;
			if (
				/^\s*(?:[-*]|\d+[.)])\s+/.test(line) &&
				/\b(?:baseline|runs per|regressions?|existing task|a task|break|per arm)\b/i.test(
					line,
				)
			) {
				selected.add(i);
				if (/^\s*\d+[.)]/.test(line)) {
					for (
						let j = i + 1;
						j < lines.length && j <= i + 4 && /^\s*\d+[.)]/.test(lines[j]);
						j++
					)
						selected.add(j);
				}
			}
		}
		// Include a topic-specific rule even when it uses unfamiliar policy language.
		let best = -1,
			overlap = 1;
		for (const [index, line] of lines.entries()) {
			if (/^\s*#/.test(line)) continue;
			const score = relevance(line);
			if (score > overlap) {
				best = index;
				overlap = score;
			}
		}
		if (best >= 0) selected.add(best);
		if (!selected.size && extra.size && rules.length) continue;
		if (!selected.size) {
			const i = lines.findIndex((l) => l.trim() && !/^\s*#/.test(l));
			if (i >= 0) selected.add(i);
		}
		const rank = new Map<number, number>();
		for (const i of selected) {
			const section = sections[i];
			if (section < 0) continue;
			selected.add(section);
			rank.set(section, Math.max(rank.get(section) ?? 0, relevance(lines[i])));
		}
		if (selected.size && ![...selected].some((i) => relevance(lines[i])))
			notices.push(
				`${file}: general guidance only. No topic words matched the excerpts.`,
			);
		const priority = (i: number) => rank.get(sections[i]) ?? 0;
		for (const i of [...selected].sort(
			(a, b) => priority(b) - priority(a) || a - b,
		)) {
			let text = lines[i];
			if (/^\s*(?:[-*]|\d+[.)])\s+/.test(text)) {
				for (
					let j = i + 1;
					j < lines.length &&
					/^ {2,}(?![-*]\s)\S/.test(lines[j]) &&
					text.length < 210;
					j++
				)
					text += ` ${lines[j].trim()}`;
			}
			rules.push({ file, line: i + 1, text: excerpt(text, 210) });
		}
	}
	const lookup = decisionIndex(root);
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
				const lifecycle = lookup(file);
				const title = body.match(/^#\s+(.+)$/m)?.[1] ?? e.name;
				const reason =
					body.match(
						/^## +(?:why|reason|decision|rationale)[^\n]*\n+([^\n]+)/im,
					)?.[1] ??
					body.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) ??
					"";
				consider(title, body, {
					file: safe(file),
					lifecycle,
					detail:
						lifecycle && lifecycle.status !== "current"
							? `Historical rationale: ${excerpt(reason)}`
							: excerpt(reason),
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
			const comments = i.comments?.map(cleanComment) ?? [];
			const comment = preferredComment(comments);
			consider(i.title, i.body ?? "", {
				issue: i.number,
				state: i.state,
				...(comment
					? { comments, selectedComment: comments.indexOf(comment) }
					: {}),
				detail: comment ? describeComment(comment) : excerpt(i.body ?? ""),
			});
		}
	} else notices.push("No issue export supplied. GitHub was not searched.");
	// Favor distinctive words and titles. Discount incidental matches in long reports.
	const matches = candidates.map(({ match, titleTerms, size }) => {
		const weight = match.terms.reduce(
			(sum, word) =>
				sum +
				(titleTerms.has(word)
					? (/[ -]/.test(word) ? 5 : 2) / Math.sqrt(50)
					: 1 / Math.sqrt(50 + size)) *
					Math.log(1 + (scanned + count) / (frequencies.get(word) ?? 1)),
			0,
		);
		return {
			...match,
			score: Math.round(100 * weight),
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
			...(m.lifecycle
				? [
						safe(
							`${m.lifecycle.status} | latest: ${m.lifecycle.current} | ${m.lifecycle.outcome} | ${m.lifecycle.scope}`,
						),
					]
				: []),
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
