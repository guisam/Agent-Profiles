import { createHash } from "node:crypto";
import { z } from "zod";
import { validateMembers } from "./packages.ts";
import { skillMetadata } from "./resolve.ts";
import {
	formatPreview,
	inspectSkillFiles,
	previewReport,
	safe,
} from "./skill-preview.ts";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const treeSchema = z.object({
	truncated: z.literal(false),
	tree: z
		.array(
			z.object({
				path: z.string(),
				mode: z.string(),
				type: z.string(),
				sha,
				size: z.int().nonnegative().optional(),
			}),
		)
		.max(20000),
});
type Item = z.infer<typeof treeSchema>["tree"][number];
const catalog = ".agent-profiles/catalog.json";
const plugin = ".claude-plugin/plugin.json";

function validatePath(path: string) {
	if (path !== ".") validateMembers([{ path, type: "directory" }]);
}
function curatedPaths(file: string, bytes: Buffer) {
	const data: unknown = JSON.parse(
		new TextDecoder("utf8", { fatal: true }).decode(bytes),
	);
	const paths =
		file === catalog
			? z
					.object({
						schemaVersion: z.literal(1),
						skills: z.array(z.object({ path: z.string() })),
					})
					.parse(data)
					.skills.map((s) => s.path)
			: z
					.object({
						skills: z.union([z.string(), z.array(z.string())]).optional(),
					})
					.parse(data).skills;
	if (paths === undefined) return;
	const dirs = [paths]
		.flat()
		.map((p) => p.replace(/^\.\//, "").replace(/\/$/, ""));
	for (const dir of dirs) validatePath(dir);
	if (new Set(dirs).size !== dirs.length)
		throw new Error("Duplicate catalog path");
	return dirs;
}

export function githubIdentity(source: string) {
	const match =
		/^([a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100})(?:#(cursor|claude):([a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}))?(?:@([a-f0-9]{40}))?$/.exec(
			source,
		);
	if (!match || [".", ".."].includes(match[1].split("/")[1]))
		throw new Error(
			"Use owner/repo with optional #cursor:name or #claude:name and optional @full-lowercase-commit",
		);
	return {
		repository: match[1],
		repo: source.split("@")[0],
		host: match[2],
		name: match[3],
		pin: match[4],
	};
}

function localRoot(source: unknown) {
	if (typeof source !== "string" || !source || source.startsWith("/"))
		throw new Error("Expected a local plugin directory");
	const root = source.replace(/^\.\//, "").replace(/\/$/, "");
	if (!root) throw new Error("Empty plugin directory");
	validatePath(root);
	return root;
}
const prefix = (dir: string) => (dir === "." ? "" : `${dir}/`);
const marketplaceSchema = z.object({
	plugins: z
		.array(z.object({ name: z.string(), source: z.unknown() }))
		.max(2000),
});
async function marketplace(
	files: Map<string, Item>,
	blob: (item: Item) => Promise<Buffer>,
	host: string,
) {
	const path = `.${host}-plugin/marketplace.json`;
	const index = files.get(path);
	if (!index) throw new Error(`Missing ${path}`);
	const bytes = await blob(index);
	try {
		return marketplaceSchema.parse(
			JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes)),
		).plugins;
	} catch {
		throw new Error(`Invalid ${path}`);
	}
}
async function pluginSkills(
	files: Map<string, Item>,
	blob: (item: Item) => Promise<Buffer>,
	host: string,
	name: string,
) {
	const matches = (await marketplace(files, blob, host)).filter(
		(p) => p.name === name,
	);
	if (matches.length !== 1)
		throw new Error("Missing or ambiguous marketplace plugin");
	const root = localRoot(matches[0].source);
	const path = `${prefix(root)}.${host}-plugin/plugin.json`;
	const manifest = files.get(path);
	if (!manifest) throw new Error("Missing plugin manifest");
	const bytes = await blob(manifest);
	let roots: string[];
	try {
		const data = JSON.parse(
			new TextDecoder("utf8", { fatal: true }).decode(bytes),
		);
		if (data.name !== name) throw new Error();
		roots = curatedPaths(path, bytes) ?? ["skills"];
	} catch {
		throw new Error("Invalid or mismatched plugin manifest");
	}
	const dirs: string[] = [];
	for (const relative of roots) {
		const base = relative === "." ? root : prefix(root) + relative;
		const start = prefix(base);
		if (files.has(`${start}SKILL.md`)) dirs.push(base);
		else {
			const children = [...files.keys()].filter(
				(p) =>
					p.startsWith(start) &&
					/^[^/]+\/SKILL\.md$/.test(p.slice(start.length)),
			);
			if (!children.length) throw new Error("Missing plugin skills");
			dirs.push(...children.map((p) => p.slice(0, -9)));
		}
	}
	if (new Set(dirs).size !== dirs.length)
		throw new Error("Duplicate plugin skill");
	return { dirs, method: `.${host}-plugin/marketplace.json → ${path}` };
}

async function listPlugins(
	files: Map<string, Item>,
	blob: (item: Item) => Promise<Buffer>,
	hosts: string[],
	repo: string,
	revision: string,
	query?: string,
) {
	const plugins = [];
	let skipped = 0;
	for (const client of hosts) {
		const entries = await marketplace(files, blob, client);
		const names = new Set<string>(),
			duplicates = new Set<string>();
		for (const p of entries) {
			if (names.has(p.name)) duplicates.add(p.name);
			names.add(p.name);
		}
		for (const entry of entries) {
			const source = `${repo}#${client}:${entry.name}@${revision}`;
			if (duplicates.has(entry.name)) {
				skipped++;
				continue;
			}
			try {
				githubIdentity(source);
				const root = localRoot(entry.source);
				plugins.push({ source, root, name: entry.name, host: client });
			} catch {
				skipped++;
			}
		}
	}
	const needle = query?.trim().toLowerCase() ?? "";
	return {
		kind: "marketplace" as const,
		repo,
		revision,
		method: "Plugin marketplaces",
		skipped,
		plugins: plugins.filter((p) =>
			[p.name, p.root, p.host].some((v) => v.toLowerCase().includes(needle)),
		),
	};
}

export function githubRequest(
	url: Parameters<typeof fetch>[0],
	options?: RequestInit,
) {
	const token = process.env.AGENT_PROFILES_GITHUB_TOKEN?.trim();
	if (
		!token ||
		typeof url !== "string" ||
		new URL(url).origin !== "https://api.github.com"
	)
		return fetch(url, options);
	const headers = new Headers(options?.headers);
	headers.set("authorization", `Bearer ${token}`);
	return fetch(url, { ...options, headers, redirect: "error" });
}

// Shared only by sources in one refresh. Never persist responses or credentials.
export class GithubBatch {
	readonly metadata = new Map<string, Buffer>();
	remaining = 8 * 1024 * 1024;
	limited?: Error;
}
function rateLimit(response: Response) {
	const { status, headers } = response;
	const retry = headers.get("retry-after");
	const exhausted = headers.get("x-ratelimit-remaining") === "0";
	if (status !== 429 && !(status === 403 && (exhausted || retry !== null)))
		return;
	const reset = headers.get("x-ratelimit-reset");
	let advice = "Wait at least a minute before retrying.";
	if (retry && /^\d{1,9}$/.test(retry)) advice = `Retry in ${retry} seconds.`;
	else if (exhausted && reset && /^\d{1,11}$/.test(reset))
		advice = `Retry after ${new Date(Number(reset) * 1000).toISOString()}.`;
	return new Error(
		`GitHub HTTP ${status} rate limit. ${advice} Cached source search remains available.`,
	);
}

export async function githubTree(
	source: string,
	request: typeof fetch,
	batch: GithubBatch,
	parent: AbortSignal,
) {
	const { repository, pin } = githubIdentity(source);
	const api = `https://api.github.com/repos/${repository}`;

	const signal = AbortSignal.any([parent, AbortSignal.timeout(60000)]);
	let remaining = 16 * 1024 * 1024,
		requests = 256;
	async function get(
		url: string,
		limit: number,
		accept = "application/vnd.github+json",
	) {
		if (batch.limited) throw batch.limited;
		const metadata = url.startsWith(`${api}/`);
		const cached = batch.metadata.get(url);
		if (cached) {
			remaining -= cached.length;
			return cached;
		}
		if (--requests < 0) throw new Error("GitHub request limit exceeded");
		const response = await request(url, {
			redirect: "error",
			credentials: "omit",
			headers: { accept },
			signal,
		});
		if (!response.ok) {
			const error = rateLimit(response);
			if (error) {
				batch.limited = error;
				throw error;
			}
		}
		if (!response.ok || !response.body)
			throw new Error(
				`GitHub HTTP ${response.status}. Check public access, revision and rate limits.`,
			);
		const parts: Buffer[] = [];
		for await (const chunk of response.body) {
			limit -= chunk.length;
			remaining -= chunk.length;
			if (limit < 0 || remaining < 0)
				throw new Error("GitHub response exceeds preview limits");
			parts.push(Buffer.from(chunk));
		}
		const bytes = Buffer.concat(parts);
		if (metadata && bytes.length <= batch.remaining) {
			batch.metadata.set(url, bytes);
			batch.remaining -= bytes.length;
		}
		return bytes;
	}
	const revision = (
		await get(
			`${api}/commits/${pin ?? "HEAD"}`,
			128,
			"application/vnd.github.sha",
		)
	)
		.toString()
		.trim();
	if (!sha.safeParse(revision).success || (pin && pin !== revision))
		throw new Error("Unexpected GitHub revision");
	const tree = treeSchema.safeParse(
		JSON.parse(
			(
				await get(`${api}/git/trees/${revision}?recursive=1`, 5 * 1024 * 1024)
			).toString(),
		),
	);
	if (!tree.success)
		throw new Error("Invalid, oversized or truncated GitHub tree");
	const files = new Map(tree.data.tree.map((item) => [item.path, item]));
	if (files.size !== tree.data.tree.length)
		throw new Error("Duplicate GitHub tree paths");
	return { revision, files, get };
}
export async function githubSkills(
	source: string,
	query?: string,
	directory?: string,
	request: typeof fetch = githubRequest,
	batch = new GithubBatch(),
) {
	const { repository, repo, host, name } = githubIdentity(source);
	if (directory !== undefined) {
		if (query !== undefined) throw new Error("Choose --path or --query");
		validatePath(directory);
	}

	const controller = new AbortController();
	try {
		const { revision, files, get } = await githubTree(
			source,
			request,
			batch,
			controller.signal,
		);
		async function blob(item: Item) {
			validatePath(item.path);
			if (
				item.type !== "blob" ||
				!["100644", "100755"].includes(item.mode) ||
				item.size === undefined ||
				item.size > 1024 * 1024
			)
				throw new Error(
					"Expected regular GitHub files up to 1 MiB. Links and submodules are unsupported.",
				);
			const bytes = await get(
				`https://raw.githubusercontent.com/${repository}/${revision}/${item.path}`,
				item.size,
				"application/octet-stream",
			);
			const id = createHash("sha1")
				.update(`blob ${bytes.length}\0`)
				.update(bytes)
				.digest("hex");
			if (id !== item.sha || bytes.length !== item.size)
				throw new Error("GitHub blob does not match pinned tree");
			return bytes;
		}
		const index = files.get(catalog) ?? files.get(plugin);
		let paths: string[] | undefined;
		if (!host && index) {
			const bytes = await blob(index);
			try {
				paths = curatedPaths(index.path, bytes);
			} catch {
				throw new Error(`Invalid skill paths or metadata in ${index.path}`);
			}
		}
		let method = paths && index ? index.path : "SKILL.md scan";
		let dirs =
			paths ??
			[...files.keys()]
				.filter(
					(p) =>
						p === "SKILL.md" || /^(skills|packages)\/.*\/SKILL\.md$/.test(p),
				)
				.map((p) => (p === "SKILL.md" ? "." : p.slice(0, -9)));

		if (host && name) {
			({ dirs, method } = await pluginSkills(files, blob, host, name));
		} else if (!paths && !dirs.length) {
			const hosts = ["cursor", "claude"].filter((h) =>
				files.has(`.${h}-plugin/marketplace.json`),
			);
			if (hosts.length) {
				if (directory !== undefined)
					throw new Error("Select a marketplace plugin first");
				return await listPlugins(files, blob, hosts, repo, revision, query);
			}
		}
		if (dirs.length > 128)
			throw new Error("More than 128 skills. Use a smaller catalog.");

		const entries = dirs.map((dir) => {
			validatePath(dir);
			const item = files.get(`${prefix(dir)}SKILL.md`);
			if (!item) throw new Error(`Catalog skill has no SKILL.md: ${safe(dir)}`);
			return { directory: dir, item };
		});
		if (directory !== undefined && !dirs.includes(directory))
			throw new Error("Skill directory is absent from this catalog");
		const cache = new Map<string, Buffer>();
		async function describe({ directory, item }: (typeof entries)[number]) {
			const bytes = await blob(item);
			cache.set(item.path, bytes);
			try {
				const { name, description } = skillMetadata(
					"unused",
					"github",
					bytes,
					`${repo}/${item.path}`,
				);
				return { directory, name, description };
			} catch {
				throw new Error(`Invalid skill metadata at ${safe(item.path)}`);
			}
		}
		const rows = [];
		for (let i = 0; i < entries.length; i += 6)
			rows.push(...(await Promise.all(entries.slice(i, i + 6).map(describe))));
		const identity = { repo, revision, method, discovered: rows.length };
		if (directory === undefined) {
			const needle = query?.trim().toLowerCase() ?? "";
			return {
				...identity,
				kind: "search" as const,
				skills: rows.filter((row) =>
					Object.values(row).some((v) => v?.toLowerCase().includes(needle)),
				),
			};
		}
		const byName = new Map<string, typeof rows>();
		for (const row of rows) {
			const group = byName.get(row.name) ?? [];
			group.push(row);
			byName.set(row.name, group);
		}
		const queue = new Set([directory]);
		const selected = new Set<ReturnType<typeof inspectSkillFiles>>();
		for (const dir of queue) {
			const start = prefix(dir);
			const members = [...files.values()].filter(
				(f) => f.path.startsWith(start) && f.type !== "tree",
			);
			if (members.length > 128) throw new Error("Too many skill files");
			const content = [];
			for (const item of members)
				content.push({
					path: item.path.slice(start.length),
					bytes: cache.get(item.path) ?? (await blob(item)),
				});
			let skill: ReturnType<typeof inspectSkillFiles>;
			try {
				skill = inspectSkillFiles(dir, content, `${repo}/${start}SKILL.md`);
			} catch {
				throw new Error(
					`Cannot preview skill metadata or package at ${safe(dir)}`,
				);
			}
			selected.add(skill);
			for (const name of skill.references)
				for (const peer of byName.get(name) ?? []) queue.add(peer.directory);
		}
		const report = previewReport(
			repo,
			revision,
			rows.length,
			[...selected].slice(0, 1),
			selected,
			byName,
		);
		report.scope =
			"Static GitHub preview. Untrusted source. No installation, execution or client probes.";
		return { ...identity, kind: "preview" as const, report };
	} finally {
		controller.abort();
	}
}

export function formatGithub(result: Awaited<ReturnType<typeof githubSkills>>) {
	const header = `GitHub ${result.repo}@${result.revision} · ${result.method}`;
	if (result.kind === "marketplace")
		return [
			header,
			"Choose a plugin with library github <source> or source add <alias> <source>. Unverified listings. Skipped: " +
				result.skipped,
			...result.plugins.map((p) => `${p.source}  [${safe(p.root)}]`),
		].join("\n");
	if (result.kind === "preview")
		return `${header}\n${formatPreview(result.report)}`;
	return [
		header,
		`${result.skills.length} matched of ${result.discovered} discovered. Untrusted metadata only.`,
		...result.skills.map(
			(s) =>
				`${safe(s.name)}  [${safe(s.directory)}]  ${safe(s.description ?? "")}`,
		),
		`Preview: agent-profiles library github ${result.repo}@${result.revision} --path <directory>`,
	].join("\n");
}
