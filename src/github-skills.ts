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
		/^([a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100})(?:@([a-f0-9]{40}))?$/.exec(
			source,
		);
	if (!match || [".", ".."].includes(match[1].split("/")[1]))
		throw new Error("Use owner/repo with an optional @full-lowercase-commit");
	return { repo: match[1], pin: match[2] };
}

export async function githubSkills(
	source: string,
	query?: string,
	directory?: string,
	request: typeof fetch = fetch,
) {
	const { repo, pin } = githubIdentity(source);
	if (directory !== undefined) {
		if (query !== undefined) throw new Error("Choose --path or --query");
		validatePath(directory);
	}

	const api = `https://api.github.com/repos/${repo}`;
	const controller = new AbortController();
	const signal = AbortSignal.any([
		controller.signal,
		AbortSignal.timeout(60000),
	]);
	let remaining = 16 * 1024 * 1024,
		requests = 256;
	async function get(
		url: string,
		limit: number,
		accept = "application/vnd.github+json",
	) {
		if (--requests < 0) throw new Error("GitHub request limit exceeded");
		const response = await request(url, {
			redirect: "error",
			credentials: "omit",
			headers: { accept },
			signal,
		});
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
		return Buffer.concat(parts);
	}
	try {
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
				`https://raw.githubusercontent.com/${repo}/${revision}/${item.path}`,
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
		if (index) {
			const bytes = await blob(index);
			try {
				paths = curatedPaths(index.path, bytes);
			} catch {
				throw new Error(`Invalid skill paths or metadata in ${index.path}`);
			}
		}
		const method = paths && index ? index.path : "SKILL.md scan";
		const dirs =
			paths ??
			[...files.keys()]
				.filter(
					(p) =>
						p === "SKILL.md" || /^(skills|packages)\/.*\/SKILL\.md$/.test(p),
				)
				.map((p) => (p === "SKILL.md" ? "." : p.slice(0, -9)));
		if (dirs.length > 128)
			throw new Error("More than 128 skills. Use a smaller catalog.");
		const prefix = (dir: string) => (dir === "." ? "" : `${dir}/`);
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
