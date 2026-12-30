import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { safePath } from "./files.ts";
import { localFile } from "./skill-verification.ts";
import type { Ask, Write } from "./wizard.ts";

export function references(text: string) {
	return [
		...new Set(
			[
				...text.matchAll(/\b(?:references|scripts|assets)\/[a-z0-9_./-]+/gi),
			].map((m) => m[0].replace(/\.+$/, "")),
		),
	];
}

function markdown(ref: string) {
	return /^(references|assets)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.md$/.test(
		ref,
	);
}

function load(root: string, file: string) {
	const input = localFile(root, file);
	if (input.stat.size > 1024 * 1024)
		throw new Error("Supporting file exceeds 1 MiB");
	const bytes = readFileSync(input.path);
	if (bytes.includes(0)) throw new Error("Expected text");
	new TextDecoder("utf8", { fatal: true }).decode(bytes);
	return bytes;
}

export async function reviewResources(
	source: string,
	paths: string[],
	ask: Ask,
	write: Write,
) {
	const choices = new Map<string, Buffer>();
	const skipped: string[] = [];
	let total = 0;
	for (const file of paths) {
		const ref = file.split("/").slice(2).join("/");
		if (!markdown(ref)) {
			skipped.push(file);
			write(`Manual review only: ${file}`);
			continue;
		}
		if (!existsSync(safePath(source, file))) {
			skipped.push(file);
			write(`Missing upstream: ${file}`);
			continue;
		}
		const bytes = load(source, file);
		total += bytes.length;
		if (total > 16 * 1024 * 1024)
			throw new Error("Supporting files exceed 16 MiB");
		choices.set(file, bytes);
		write(`[${choices.size}] ${file} (${bytes.length} bytes)`);
	}
	const files = new Map<string, Buffer>();
	if (choices.size) {
		const answer = (
			await ask(
				"Review these files in the source. Include Markdown by number (comma-separated), all, or Enter for none: ",
			)
		).trim();
		const names = [...choices.keys()];
		const picks =
			answer === "all"
				? names
				: answer
					? answer.split(",").map((token) => {
							const file = names[Number(token.trim()) - 1];
							if (!file || !/^\d+$/.test(token.trim()))
								throw new Error("Choose listed resource numbers only");
							return file;
						})
					: [];
		for (const [file, bytes] of choices) {
			if (picks.includes(file)) files.set(file, bytes);
			else skipped.push(file);
		}
	}
	return {
		files,
		skipped,
		records: [...files].map(([file, bytes]) => ({
			file,
			sha256: createHash("sha256").update(bytes).digest("hex"),
		})),
		unchanged: () =>
			[...files].every(([file, bytes]) => load(source, file).equals(bytes)),
	};
}

// Routing can be valid while a referenced checklist is absent.
export function resourceNotes(root: string, ids: string[]) {
	const notes: string[] = [];
	for (const id of ids) {
		if (!/^[a-z0-9_-]+$/.test(id)) continue;
		const dir = `.agent-profiles/skills/${id}`;
		try {
			const file = `${dir}/SKILL.md`;
			if (!existsSync(safePath(root, file))) continue;
			for (const ref of references(load(root, file).toString())) {
				if (!markdown(ref)) {
					notes.push(`Task resources: review ${id}/${ref} manually`);
					continue;
				}
				if (!existsSync(safePath(root, `${dir}/${ref}`)))
					notes.push(`Task resources: missing ${id}/${ref}`);
				else localFile(root, `${dir}/${ref}`);
			}
		} catch {
			notes.push(`Task resources: could not verify ${id}`);
		}
	}
	return notes;
}
