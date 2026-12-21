import { createHash } from "node:crypto";
import {
	GithubBatch,
	githubIdentity,
	githubRequest,
	githubTree,
} from "./github-skills.ts";
import { readLibraryVersion } from "./library.ts";
import { validateMembers } from "./packages.ts";
import { safe } from "./skill-preview.ts";

type Pin = { binding: string; package: string; version: string };
type Snapshot = Awaited<ReturnType<typeof githubTree>>;
function members(tree: Snapshot, directory: string) {
	const prefix = `${directory}/`;
	const files = new Map<string, string>();
	for (const item of tree.files.values()) {
		if (!item.path.startsWith(prefix) || item.type === "tree") continue;
		if (item.type !== "blob" || !["100644", "100755"].includes(item.mode))
			throw new Error("Unsupported link or submodule");
		files.set(item.path.slice(prefix.length), `${item.mode}:${item.sha}`);
		if (files.size > 128) throw new Error("Too many skill files");
	}
	if (!files.has("SKILL.md")) throw new Error("Skill missing or moved");
	return files;
}

export async function discoverUpstream(
	pins: Pin[],
	storeRoot?: string,
	request = githubRequest,
	batch = new GithubBatch(),
) {
	const signal = AbortSignal.timeout(60000);
	let remaining = 64;
	const boundedRequest: typeof fetch = (url, options) => {
		signal.throwIfAborted();
		if (--remaining < 0) throw new Error("Upstream request limit reached");
		return request(url, options);
	};
	const results = [];
	const seen = new Set<string>();
	for (const pin of pins) {
		if (!pin.binding.startsWith("skills.")) continue;
		const id = `${pin.package}@${pin.version}`;
		if (seen.has(id)) continue;
		seen.add(id);
		let source = "";
		try {
			const local = readLibraryVersion({
				name: pin.package,
				version: pin.version,
				storeRoot,
			});
			const provenance = local.files
				.find((f) => f.path === "PROVENANCE.md")
				?.bytes.toString("utf8");
			if (!provenance) {
				results.push({ id, status: "untracked" as const });
				continue;
			}
			const lines = provenance
				.split(/\r?\n/)
				.filter((l) => l.startsWith("Source:"));
			const match =
				/^Source: https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/tree\/([a-f0-9]{40})\/([^\s?#]+)$/.exec(
					lines[0] ?? "",
				);
			if (lines.length !== 1 || !match)
				throw new Error("Expected one pinned GitHub Source line");
			const [, repo, installed, path] = match;
			githubIdentity(repo);
			validateMembers([{ path, type: "directory" }]);
			source = `${repo}/${path}`;
			const base = members(
				await githubTree(`${repo}@${installed}`, boundedRequest, batch, signal),
				path,
			);
			const bytes = new Map(local.files.map((f) => [f.path, f.bytes]));
			for (const [file, signature] of base) {
				const data = bytes.get(file);
				if (
					!data ||
					!signature.endsWith(
						":" +
							createHash("sha1")
								.update(`blob ${data.length}\0`)
								.update(data)
								.digest("hex"),
					)
				)
					throw new Error("Installed files differ from pinned GitHub source");
			}
			const head = await githubTree(repo, boundedRequest, batch, signal);
			const current = members(head, path);
			const changes = [...new Set([...base.keys(), ...current.keys()])]
				.sort()
				.filter((file) => base.get(file) !== current.get(file))
				.map((file) => ({
					file,
					kind: !base.has(file)
						? "added"
						: !current.has(file)
							? "removed"
							: "modified",
				}));
			results.push({
				id,
				source,
				repo,
				path,
				installed,
				latest: head.revision,
				localDigest: local.sha256,
				status: changes.length ? ("changed" as const) : ("unchanged" as const),
				changes,
			});
		} catch (error) {
			results.push({
				id,
				source,
				status: "unknown" as const,
				reason: error instanceof Error ? error.message : "Source unavailable",
			});
		}
	}
	return results;
}

export function formatUpstream(
	rows: Awaited<ReturnType<typeof discoverUpstream>>,
) {
	const lines = ["GitHub upstream (read-only, changes require review)"];
	for (const row of rows) {
		lines.push(`${row.id} — ${row.status}`);
		if (row.status === "untracked") lines.push("  No PROVENANCE.md");
		else if (row.status === "unknown")
			lines.push(`  ${row.source} ${row.reason}`);
		else {
			lines.push(`  ${row.source} ${row.installed} → ${row.latest}`);
			for (const change of row.changes)
				lines.push(`  ${change.kind} ${change.file}`);
			if (row.changes.length)
				lines.push(
					"  Review https://github.com/" +
						row.repo +
						"/tree/" +
						row.latest +
						"/" +
						row.path.split("/").map(encodeURIComponent).join("/"),
					`  Preview: agent-profiles library import ${row.id} <new-version>`,
				);
		}
	}
	return lines.map(safe).join("\n");
}
