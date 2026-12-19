import { homedir } from "node:os";
import { z } from "zod";
import { applyChanges, readLocal } from "./files.ts";
import {
	formatGithub,
	GithubBatch,
	githubIdentity,
	githubRequest,
	githubSkills,
} from "./github-skills.ts";
import { formatInstall, installPreview } from "./install-preview.ts";
import { safe } from "./skill-preview.ts";

const file = ".agent-profiles/github-sources.json";
const alias = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
const cache = z.strictObject({
	repo: z.string(),
	revision: z.string().regex(/^[a-f0-9]{40}$/),
	method: z.string(),
	refreshed: z.iso.datetime(),
	skills: z
		.array(
			z.strictObject({
				directory: z.string(),
				name: z.string(),
				description: z.string().nullable(),
			}),
		)
		.max(128),
});
const registration = z.strictObject({
	alias,
	source: z.string(),
	enabled: z.boolean(),
	failed: z.boolean(),
	cache: cache.nullable(),
});
type Source = z.infer<typeof registration>;
const registry = z.strictObject({
	schemaVersion: z.literal(1),
	sources: z.array(registration).max(32),
});
const usage =
	"Usage: source list | add <alias> <owner/repo[#cursor:name|#claude:name][@commit]> | enable|disable|remove <alias> | refresh [alias] | search <text> [alias] | preview <alias> <directory>";

function load(before: Buffer | null): Source[] {
	if (!before) return [];
	try {
		const { sources } = registry.parse(JSON.parse(before.toString("utf8")));
		if (new Set(sources.map((s) => s.alias)).size !== sources.length)
			throw new Error();
		for (const s of sources) {
			const { repo, pin } = githubIdentity(s.source);
			if (s.cache && s.cache.repo !== repo) throw new Error();
			if (pin && s.cache && s.cache.revision !== pin) throw new Error();
		}
		return sources;
	} catch {
		throw new Error(
			`Invalid source registry at ${file}. Repair the file before continuing.`,
		);
	}
}

function summary(s: Source) {
	const c = s.cache;
	return {
		alias: s.alias,
		source: s.source,
		enabled: s.enabled,
		failed: s.failed,
		status: !c
			? "not refreshed"
			: s.failed
				? "stale after refresh failure"
				: Date.now() - Date.parse(c.refreshed) >= 86400000
					? "over 24h old"
					: "cached",
		revision: c?.revision ?? null,
		refreshed: c?.refreshed ?? null,
		method: c?.method ?? null,
		count: c?.skills.length ?? 0,
	};
}

export async function runSource(
	args: string[],
	home = homedir(),
	request: typeof fetch = githubRequest,
	project?: string,
) {
	const [action, first, second] = args;
	const before = readLocal(home, file);
	const sources = load(before);
	function lookup(name: string, active = false) {
		const row = sources.find((s) => s.alias === name);
		if (!row) throw new Error("Unknown source. Run source list.");
		if (active && !row.enabled) throw new Error("Source is disabled");
		return row;
	}
	function enabled(name?: string) {
		return name === undefined
			? sources.filter((s) => s.enabled)
			: [lookup(name, true)];
	}
	function save() {
		const after = Buffer.from(
			`${JSON.stringify({ schemaVersion: 1, sources }, null, 2)}\n`,
		);
		if (after.length > 16 * 1024 * 1024)
			throw new Error("Source cache exceeds 16 MiB. Remove unused sources.");
		applyChanges(home, [{ file, before, after }]);
	}
	if (action === "list" && args.length === 1)
		return { action, sources: sources.map(summary) };
	if (action === "add" && args.length === 3) {
		if (!alias.safeParse(first).success)
			throw new Error(
				"Use a lowercase alias starting with a letter, up to 40 letters, digits, hyphens or underscores.",
			);
		githubIdentity(second);
		if (sources.length >= 32) throw new Error("Source limit reached (32)");
		if (
			sources.some(
				(s) =>
					s.alias === first || s.source.toLowerCase() === second.toLowerCase(),
			)
		)
			throw new Error("Source alias or repository revision already registered");
		const row = {
			alias: first,
			source: second,
			enabled: true,
			failed: false,
			cache: null,
		};
		sources.push(row);
		save();
		return { action, sources: [summary(row)] };
	}
	if (["enable", "disable", "remove"].includes(action) && args.length === 2) {
		const row = lookup(first);
		if (action === "remove") sources.splice(sources.indexOf(row), 1);
		else row.enabled = action === "enable";
		save();
		return { action, sources: [summary(row)] };
	}
	if (action === "refresh" && args.length <= 2) {
		const rows = enabled(first);
		const errors: Record<string, string> = Object.create(null);
		const batch = new GithubBatch();
		for (const s of rows) {
			try {
				const result = await githubSkills(
					s.source,
					undefined,
					undefined,
					request,
					batch,
				);
				if (result.kind !== "search")
					throw new Error(
						"Choose a plugin source from library github before refreshing",
					);
				s.cache = cache.parse({
					repo: result.repo,
					revision: result.revision,
					method: result.method,
					skills: result.skills,
					refreshed: new Date().toISOString(),
				});
				s.failed = false;
			} catch (error) {
				s.failed = true;
				errors[s.alias] =
					error instanceof Error
						? safe(error.message).slice(0, 300)
						: "Refresh failed";
			}
		}
		if (rows.length) save();
		return { action, sources: rows.map(summary), errors };
	}
	if (action === "search" && (args.length === 2 || args.length === 3)) {
		const needle = first.trim().toLowerCase();
		if (!needle) throw new Error(usage);
		const rows = enabled(second);
		return {
			action,
			sources: rows.map(summary),
			matches: rows.flatMap((s) => {
				const c = s.cache;
				if (!c) return [];
				return c.skills
					.filter((skill) =>
						[skill.name, skill.directory, skill.description].some((v) =>
							v?.toLowerCase().includes(needle),
						),
					)
					.map((skill) => ({
						...skill,
						alias: s.alias,
						repo: githubIdentity(s.source).repo,
						revision: c.revision,
					}));
			}),
		};
	}
	if (action === "preview" && args.length === 3) {
		const [name, expected, ...rest] = first.split("@");
		const s = lookup(name, true);
		if (
			rest.length ||
			(expected !== undefined && expected !== s.cache?.revision)
		)
			throw new Error(
				"Source revision changed. Search again before previewing.",
			);
		if (!s.cache?.skills.some((skill) => skill.directory === second))
			throw new Error(
				"Choose an exact directory from source search or refresh the source.",
			);
		const pinned = `${githubIdentity(s.source).repo}@${s.cache.revision}`;
		const preview = await githubSkills(pinned, undefined, second, request);
		if (preview.kind !== "preview") throw new Error("Expected pinned preview");
		return {
			action,
			sources: [summary(s)],
			preview,
			installation: installPreview(
				preview.report,
				project,
				enabled().flatMap((other) => {
					const c = other.cache;
					if (!c || other === s) return [];
					return c.skills.map((skill) => ({
						alias: other.alias,
						repo: c.repo,
						revision: c.revision,
						name: skill.name,
						directory: skill.directory,
					}));
				}),
			),
		};
	}
	throw new Error(usage);
}

export function formatSources(result: Awaited<ReturnType<typeof runSource>>) {
	const lines: string[] = [];
	if (!result.sources.length)
		lines.push("No matching sources. Use source list or source add.");
	for (const row of result.sources) {
		if (result.action === "remove") {
			lines.push(
				`Removed ${row.alias} (${row.source}) and its cached metadata.`,
			);
			continue;
		}
		lines.push(
			[
				`${row.alias}  ${row.source}`,
				row.enabled ? "enabled" : "disabled",
				row.status,
				row.refreshed,
				row.revision,
				`${row.count} skills`,
			]
				.filter(Boolean)
				.join(" · "),
		);
		if (row.enabled && !row.revision && !row.failed)
			lines.push(
				`  Run agent-profiles source refresh ${row.alias} to fetch metadata.`,
			);
		if (row.failed)
			lines.push(
				`  Refresh failed for ${row.alias}. ${result.errors?.[row.alias] ?? "Run source refresh to retry."}`,
			);
	}
	if (result.matches) {
		lines.push(
			`${result.matches.length} matches in cached, untrusted metadata`,
		);
		for (const m of result.matches)
			lines.push(
				`${m.alias}  ${safe(m.name)}  [${safe(m.directory)}]  ${safe(m.description ?? "")}`,
			);
		if (result.matches.length)
			lines.push(
				"Preview online: agent-profiles source preview <alias>[@commit] <directory>",
			);
	}
	if (result.preview)
		lines.push(
			formatGithub(result.preview),
			formatInstall(result.installation),
		);
	return lines.join("\n");
}
