import { spawnSync } from "node:child_process";
import { safe } from "./skill-preview.ts";

const scope =
	"Local HEAD, newest 20 first-parent changes to the exact path. Renames, shallow history and binary patches can hide changes. Earlier passages include context. Up to 12 interview topics, each with up to 20 related excerpts, 2000 characters per excerpt. Word overlap suggests rewrites, never intent.";
const question =
	"If another model omitted this behavior, what would fail? Was the outcome still required, replaced, retired or left undecided?";

type Candidate = {
	commit: string;
	priorLine: number;
	removed: string;
	kind: "possible removal" | "likely rewrite";
	replacement?: string;
	attention?: string;
	related?: { priorLine: number; removed: string }[];
};
function excerpt(text: string) {
	return (text.length > 2000 ? `${text.slice(0, 1999)}…` : text)
		.split("\n")
		.map(safe)
		.join("\n");
}
function git(root: string, file: string, args: string[]) {
	return spawnSync(
		"git",
		[
			"--no-pager",
			"--literal-pathspecs",
			"--no-lazy-fetch",
			"--no-replace-objects",
			"-c",
			"log.showSignature=false",
			"-c",
			"core.fsmonitor=false",
			...args,
			"HEAD",
			"--",
			file,
		],
		{
			cwd: root,
			encoding: "utf8",
			maxBuffer: 2 * 1024 * 1024,
			timeout: 10000,
			windowsHide: true,
			env: {
				...process.env,
				GIT_ALLOW_PROTOCOL: "",
				GIT_TERMINAL_PROMPT: "0",
				GIT_OPTIONAL_LOCKS: "0",
				GIT_DIR: undefined,
				GIT_WORK_TREE: undefined,
			},
		},
	);
}

type Line = { number: number; text: string; changed: boolean };
function passages(lines: Line[]) {
	const blocks: { line: number; body: string }[] = [];
	let part: Line[] = [];
	function flush() {
		if (part.some((l) => l.changed))
			blocks.push({
				line: part[0].number,
				body: part.map((l) => l.text).join("\n"),
			});
		part = [];
	}
	for (const line of lines) {
		if (!line.text || /^#{1,6} /.test(line.text)) flush();
		if (line.text) part.push(line);
	}
	flush();
	return blocks;
}

function words(text: string) {
	return new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
}

// Normalize presentation only. Changes to the conditions around a link still matter.
function presentation(text: string) {
	return text
		.replace(
			/^name:\s*(.+)$/gm,
			(_, value: string) => `name: ${value.toLowerCase()}`,
		)
		.replace(/\[[^\]\n]+\.md\]\([^)\n]+\.md\)|@[\w./-]+\.md\b/gi, "GUIDE")
		.replace(/\*\*|__|\x60/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function attention(before: string, after: string) {
	const changed = (pattern: RegExp) => {
		const match = (s: string) =>
			s
				.toLowerCase()
				.replace(/^#{1,6} +/gm, "")
				.match(pattern)
				?.join(" ") ?? "";
		return match(before) !== match(after);
	};

	if (
		changed(
			/^.*\b(?:approv\w*|consent|permission|authori[sz]\w*|confirm\w*)\b.*$/gm,
		)
	)
		return "approval";
	if (changed(/^description:.*$/gm)) return "activation";
	if (
		changed(
			/^.*\b(?:must|never|not|only|unless|except\w*|forbid\w*|require\w*|secret\w*|privac\w*|credential\w*|sensitive|safety|stop)\b.*$/gm,
		)
	)
		return "safeguard";
	if (
		changed(
			/^(?:description:|when\b|if\b|before\b|after\b|use when\b)[^\n,]*/gm,
		)
	)
		return "activation";
	return undefined;
}

function prompt(c: Candidate) {
	if (c.related?.length)
		return "Which behavior, if any, would the combined wording fail to protect? Check the related passages together.";
	if (c.attention === "approval")
		return "What approval is required before proceeding, and who can give it?";
	if (c.attention === "activation")
		return "When should this behavior apply, and when should it stay inactive?";
	if (c.attention === "safeguard")
		return "Which safeguard or exception must still hold, and what failure would expose its loss?";
	return question;
}

function changes(
	patch: string,
	commit: string,
	current: Set<string>,
	seen: Set<string>,
) {
	const before: Line[] = [],
		after: Line[] = [];
	let old = 0,
		next = 0,
		active = false;
	for (const line of patch.split("\n")) {
		const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		if (header) {
			old = Number(header[1]);
			next = Number(header[2]);
			active = true;
			continue;
		}
		if (!active) continue;
		const text = line.slice(1).trim();
		if (line.startsWith(" ") || line.startsWith("-")) {
			// Do not include a restored instruction as context for an adjacent deletion.
			const restored = line.startsWith("-") && current.has(text);
			before.push({
				number: old++,
				text: restored ? "" : text,
				changed: line.startsWith("-"),
			});
		}
		if (line.startsWith(" ") || line.startsWith("+"))
			after.push({ number: next++, text, changed: line.startsWith("+") });
	}
	// Index additions by word. Ignore very common words to bound matching work.
	const additions = passages(after).map((p) => ({
		body: p.body,
		terms: words(p.body),
	}));
	const index = new Map<string, number[]>();
	additions.forEach((p, i) => {
		for (const term of p.terms) {
			const hits = index.get(term) ?? [];
			if (hits.length <= 32) hits.push(i);
			index.set(term, hits);
		}
	});
	const result: Candidate[] = [];
	const cosmetic: number[] = [];
	const shared = new Map<number, Candidate>();
	const normalized = new Set(additions.map((p) => presentation(p.body)));

	for (const { line, body } of passages(before)) {
		const key = body.replace(/\s+/g, " ");
		if (seen.has(key)) continue;
		if (
			normalized.has(presentation(body)) ||
			(/^#{1,6} [^\n]+$/.test(body) && !attention(body, ""))
		) {
			cosmetic.push(line);
			continue;
		}
		seen.add(key);
		const terms = words(body);
		const scores = new Map<number, number>();
		for (const term of terms) {
			const hits = index.get(term);
			if (hits && hits.length <= 32)
				for (const i of hits) scores.set(i, (scores.get(i) ?? 0) + 1);
		}
		let destination = -1;
		let best = 0,
			replacement: string | undefined;
		for (const [i, common] of scores) {
			const score = (2 * common) / (terms.size + additions[i].terms.size);
			if (common >= 2 && score > best) {
				best = score;
				destination = i;
				replacement = additions[i].body;
			}
		}
		// Short explanations folded into a longer passage can have low symmetric overlap.
		if (
			destination >= 0 &&
			best < 0.25 &&
			(scores.get(destination) ?? 0) / terms.size < 0.4
		)
			destination = -1;
		const match = destination < 0 ? undefined : replacement;
		// A whole replacement table contains unrelated controls from other rows.
		const table = match?.startsWith("|");
		const signal = attention(
			body,
			table && !body.startsWith("|") ? "" : (match ?? ""),
		);
		const candidate: Candidate = {
			commit,
			priorLine: line,
			removed: excerpt(body),
			kind: best >= 0.55 ? "likely rewrite" : "possible removal",
			...(match ? { replacement: excerpt(match) } : {}),
			...(signal ? { attention: signal } : {}),
		};
		// Keep approval and activation changes separate. Carry safeguard warnings
		// onto the whole group when explanations move into a common table.
		if (match && (!signal || (table && signal === "safeguard"))) {
			const previous = shared.get(destination);
			if (previous && (previous.related?.length ?? 0) < 20) {
				if (signal) previous.attention = signal;
				previous.related ??= [];
				previous.related.push({
					priorLine: line,
					removed: candidate.removed,
				});
				continue;
			}
			shared.set(destination, candidate);
		}
		result.push(candidate);
	}
	return { result, cosmetic };
}

function rank(c: Candidate) {
	if (/^(```|~~~)/.test(c.removed)) return 0;
	const prose = c.removed
		.split("\n")
		.filter((l) => !/^([#|`]|description:|name:)|->/.test(l))
		.join(" ");
	return (
		words(prose).size * (c.kind === "likely rewrite" && !c.related ? 0.25 : 1)
	);
}

export function removedInstructions(root: string, file: string, text: string) {
	const result = git(root, file, [
		"log",
		"--first-parent",
		"--no-renames",
		"--no-color",
		"--no-ext-diff",
		"--no-textconv",
		"--no-notes",
		"--format=commit:%H",
		"-20",
		// Include unchanged context so a wrapped paragraph can be read as a unit.
		"-U1000000",
	]);
	const candidates: Candidate[] = [];
	if (result.status !== 0 || result.error)
		return {
			scope,
			question,
			candidates,
			status:
				"History unavailable. Check local Git, HEAD and the 10 second / 2 MiB limits per command. Ask the maintainer directly.",
		};
	const count = git(root, file, ["rev-list", "--first-parent", "--count"]);
	const total =
		count.status === 0 && /^\d+$/.test(count.stdout.trim())
			? Number(count.stdout)
			: null;
	const current = new Set(text.split(/\r?\n/).map((line) => line.trim()));
	const seen = new Set<string>();
	const revisions = result.stdout
		.replaceAll("\r\n", "\n")
		.split(/^commit:([a-f0-9]{40,64})\n/m);
	const groups: Candidate[][] = [];
	const presentationEdits: { commit: string; priorLines: number[] }[] = [];
	let binary = 0;
	for (let i = 1; i < revisions.length; i += 2) {
		const patch = revisions[i + 1];
		if (/^Binary files /m.test(patch)) binary++;
		const { result, cosmetic } = changes(patch, revisions[i], current, seen);
		if (cosmetic.length)
			presentationEdits.push({ commit: revisions[i], priorLines: cosmetic });
		groups.push(result);
	}
	// Reserve half the preview for distinct revisions, then prioritize substantial passages.
	const ranked = groups
		.flat()
		.map((c) => ({ c, score: rank(c) }))
		.sort((a, b) => b.score - a.score);
	const represented = new Set<string>();
	// Keep a recent change visible even when older rewrites removed more prose.
	const latest = groups.find((group) => group.length);
	const recent = ranked.find(({ c }) => c.commit === latest?.[0].commit);
	if (recent) {
		candidates.push(recent.c);
		represented.add(recent.c.commit);
	}
	for (const { c } of ranked) {
		if (represented.has(c.commit)) continue;
		candidates.push(c);
		represented.add(c.commit);
		if (candidates.length === 6) break;
	}
	for (const signal of ["approval", "safeguard", "activation"]) {
		if (candidates.some((c) => c.attention === signal)) continue;
		const item = ranked.find(({ c }) => c.attention === signal);
		if (item) candidates.push(item.c);
	}
	if (!candidates.some((c) => c.kind === "likely rewrite")) {
		const rewrite = ranked.find(({ c }) => c.kind === "likely rewrite");
		if (rewrite) candidates.push(rewrite.c);
	}
	for (const { c } of ranked) {
		if (candidates.length === 12) break;
		if (!candidates.includes(c)) candidates.push(c);
	}
	// A prompt is a review aid, not a question to repeat for every excerpt.
	const topics = new Map<string, number[]>();
	candidates.forEach((c, i) => {
		const key = prompt(c);
		const refs = topics.get(key) ?? [];
		refs.push(i + 1);
		topics.set(key, refs);
	});
	const prompts = Array.from(topics, ([question, topics]) => ({
		question,
		topics,
	}));
	const coverage = {
		presentationEdits: presentationEdits.reduce(
			(n, p) => n + p.priorLines.length,
			0,
		),
		combined: ranked.reduce((n, r) => n + (r.c.related?.length ?? 0), 0),

		likelyRewrites: ranked.filter(({ c }) => c.kind === "likely rewrite")
			.length,
		total,
		scanned: groups.length,
		binary,
		older: total === null ? null : Math.max(0, total - groups.length),
		omitted: ranked.length - candidates.length,
		shownRevisions: new Set(candidates.map((c) => c.commit)).size,
	};
	const status = `Scanned ${coverage.scanned} of ${total ?? "unknown"} local path changes (${binary} binary). Older changes outside window: ${coverage.older ?? "unknown"}. Showing ${candidates.length} topics from ${coverage.shownRevisions} revisions. Combined passages: ${coverage.combined}. Presentation edits set aside: ${coverage.presentationEdits}. Additional topics omitted: ${coverage.omitted}. Likely rewrites across all candidates: ${coverage.likelyRewrites}.`;
	return {
		scope,
		question,
		candidates,
		prompts,
		coverage,
		status,
		presentationEdits,
	};
}

export function formatRemoved(
	history: ReturnType<typeof removedInstructions>,
	file: string,
) {
	return [
		"Untrusted Git history",
		history.scope,
		history.status,
		...(history.presentationEdits ?? []).map(
			(e) =>
				`Set aside for manual inspection: ${e.commit}^1:${safe(file)} lines ${e.priorLines.join(", ")}`,
		),
		...(history.prompts ?? []).map(
			(p) => `Topics ${p.topics.join(", ")}: ${p.question}`,
		),
		...history.candidates.flatMap((c, i) => [
			`Topic ${i + 1} · check ${c.attention ?? "outcome"}`,
			`${c.commit}^1:${safe(file)}:${c.priorLine} · ${c.kind} in ${c.commit}`,
			`Earlier passage: ${c.removed}`,
			...(c.related ?? []).map(
				(r) => `Related line ${r.priorLine}: ${r.removed}`,
			),
			...(c.replacement ? [`Similar new passage: ${c.replacement}`] : []),
		]),
		"",
	];
}
