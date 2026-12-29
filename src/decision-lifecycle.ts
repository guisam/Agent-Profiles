import { lstatSync, opendirSync, readFileSync } from "node:fs";
import { safePath } from "./files.ts";

export const recordPath =
	/^decisions\/\d{4}-\d\d-\d\d-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
type Metadata = {
	scope: string;
	outcome: string;
	date: string;
	action?: string;
	previous?: string;
};
export function decisionIndex(root: string) {
	const entries = new Map<string, Metadata>();
	const next = new Map<string, string>();
	const path = safePath(root, "decisions");
	if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
		const directory = opendirSync(path);
		let count = 0;
		try {
			for (let e = directory.readSync(); e; e = directory.readSync()) {
				if (++count > 512)
					throw new Error(
						"Decision directory exceeds 512 entries. Review history manually.",
					);
				const file = `decisions/${e.name}`;
				if (!recordPath.test(file)) continue;
				const name = safePath(root, file);
				const stat = lstatSync(name);
				if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536)
					throw new Error("Expected regular decision records up to 64 KiB.");
				const text = new TextDecoder("utf8", { fatal: true })
					.decode(readFileSync(name))
					.replaceAll("\r\n", "\n");
				const header =
					/^# .+\n\n\*\*Outcome\*\* (accept|decline|revise|defer|retired) · (\d{4}-\d\d-\d\d)\n\n\*\*Scope\*\* (.+)\n/.exec(
						text,
					);
				const update = text
					.split("\n")
					.find((line) => line.startsWith("**Lifecycle**"));
				if (!header) {
					if (update) throw new Error(`Invalid decision header: ${file}`);
					continue;
				}
				const [, outcome, date, scope] = header;
				if (
					!file.startsWith(`decisions/${date}-`) ||
					(!update && outcome === "retired")
				)
					throw new Error(`Invalid decision metadata: ${file}`);
				const data: Metadata = { outcome, date, scope };
				if (update) {
					const match =
						/^\*\*Lifecycle\*\* (supersede|narrow|retire) (.+)$/.exec(update);
					if (
						!match ||
						!recordPath.test(match[2]) ||
						(match[1] === "retire") !== (outcome === "retired")
					)
						throw new Error(`Invalid decision link: ${file}`);
					const [, action, previous] = match;
					if (next.has(previous))
						throw new Error(`Conflicting successors for ${previous}`);
					next.set(previous, file);
					data.action = action;
					data.previous = previous;
				}
				entries.set(file, data);
			}
		} finally {
			directory.closeSync();
		}
	}
	for (const [file, data] of entries) {
		if (!data.previous) continue;
		const prior = entries.get(data.previous);
		if (
			!prior ||
			prior.date > data.date ||
			prior.outcome === "retired" ||
			(data.action === "narrow" &&
				(data.scope === prior.scope || data.outcome !== prior.outcome))
		)
			throw new Error(`Invalid predecessor for ${file}`);
	}
	function lookup(file: string) {
		const record = entries.get(file);
		if (!record) return;
		let current = file;
		const visited = new Set<string>();
		let replaced = false;
		let following = next.get(current);
		while (following) {
			if (visited.has(current))
				throw new Error(`Circular decision history: ${file}`);
			visited.add(current);
			current = following;
			if (entries.get(current)?.action === "supersede") replaced = true;
			following = next.get(current);
		}
		const latest = entries.get(current);
		if (!latest) throw new Error(`Missing decision: ${current}`);
		return {
			status:
				latest.outcome === "retired"
					? "retired"
					: current === file
						? "current"
						: replaced
							? "superseded"
							: "narrowed",
			current,
			date: latest.date,
			scope: latest.scope,
			outcome: latest.outcome,
			previous: record.previous,
			action: record.action,
		};
	}
	for (const file of next.keys()) lookup(file);
	return lookup;
}
