import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { safePath } from "./files.ts";
import { safe } from "./skill-preview.ts";

function checkPath(name: string) {
	if (
		!name ||
		name !== safe(name) ||
		/[:\\]/.test(name) ||
		name.split("/").some((p) => !p || p === ".." || p === ".")
	)
		throw new Error("Use a repository-relative path with forward slashes");
}
export function localFile(root: string, name: string) {
	checkPath(name);
	const path = safePath(root, name);
	// Windows file IDs can differ only in bits lost by JavaScript numbers.
	const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!stat?.isFile() || !stat.size)
		throw new Error("Expected a nonempty regular file");
	return {
		path,
		stat: {
			dev: stat.dev,
			ino: stat.ino,
			size: Number(stat.size),
			nlink: Number(stat.nlink),
		},
	};
}

export type Requirement = { id: string; description: string; tests: string[] };
type Problem = { line?: number; message: string };

export function verifySpecification(
	directory: string,
	file = "SPECIFICATION.md",
	capture?: Map<string, Buffer>,
) {
	const root = realpathSync(directory);
	let source: string;
	let spec: ReturnType<typeof localFile>;
	try {
		spec = localFile(root, file);
		if (spec.stat.size > 1024 * 1024)
			throw new Error("Specification exceeds 1 MiB");
		const bytes = readFileSync(spec.path);
		source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		capture?.set(file, bytes);
	} catch (e) {
		return {
			file,
			errors: [
				{
					message: e instanceof Error ? e.message : "Cannot read specification",
				},
			] as Problem[],
			requirements: [] as Requirement[],
			unmapped: [] as string[],
			complete: false,
		};
	}
	return {
		file,
		...parseSpecification(source, (path) => {
			const { stat } = localFile(root, path);
			if (stat.dev === spec.stat.dev && stat.ino === spec.stat.ino)
				throw new Error("A specification cannot test itself");
		}),
	};
}

// Drift uses only the captured specification bytes. Mapped tests may live outside the reviewed snapshot.
export function parseSpecification(
	source: string,
	validateTest?: (path: string) => void,
) {
	const errors: Problem[] = [];
	const rules = new Map<string, Requirement>();
	const links: { id: string; path: string; line: number }[] = [];
	const sections = new Set<string>();
	const content = new Set<string>();
	let section = "";
	// This is an opt-in line format. Examples in code blocks must never become rules.
	let fence = "";
	let comment = false;
	for (const [index, raw] of source.split(/\r?\n/).entries()) {
		const line = index + 1;
		const text = raw.trim();
		if (fence) {
			if (text.startsWith(fence) && [...text].every((c) => c === fence[0]))
				fence = "";
			continue;
		}
		if (comment || text.startsWith("<!--")) {
			comment = !text.includes("-->");
			continue;
		}
		if (!text || /^(?: {4}|\t)/.test(raw)) continue;
		const marker = /^(`{3,}|~{3,})/.exec(text);
		if (marker) {
			fence = marker[1];
			continue;
		}

		if (/^#{1,2}\s/.test(text)) {
			section = text.startsWith("## ") ? text.slice(3).trim() : "";
			if (section && sections.has(section))
				errors.push({ line, message: `Duplicate section: ${section}` });
			sections.add(section);
			continue;
		}
		if (section !== "Required behavior" && section !== "Tests") {
			if (/^- [A-Z][A-Z0-9]*-\d+:/.test(text))
				errors.push({
					line,
					message: "Place IDs under ## Required behavior or ## Tests",
				});
			if (!text.startsWith("#")) content.add(section);
			continue;
		}
		const match = /^- ([A-Z][A-Z0-9]*-[0-9]{3,}):[ \t]+(.+)$/.exec(text);
		if (!match) {
			errors.push({
				line,
				message:
					section === "Tests"
						? "Expected - ID-001: tests/path"
						: "Expected - ID-001: required behavior",
			});
			continue;
		}
		const [, id, value] = match;
		if (section === "Tests") links.push({ id, path: value, line });
		else if (rules.has(id))
			errors.push({ line, message: `Duplicate requirement ${id}` });
		else rules.set(id, { id, description: value, tests: [] });
	}
	if (comment) errors.push({ message: "Unclosed comment" });
	if (fence) errors.push({ message: "Unclosed code block" });
	for (const name of ["Purpose", "Acceptance criteria"])
		if (!content.has(name))
			errors.push({ message: `Add content under ## ${name}` });
	if (!rules.size)
		errors.push({ message: "Add at least one ID under ## Required behavior" });
	for (const { id, path, line } of links) {
		const rule = rules.get(id);
		if (!rule) {
			errors.push({ line, message: `Unknown requirement ${id}` });
			continue;
		}
		try {
			if (validateTest) validateTest(path);
			else checkPath(path);
			if (rule.tests.includes(path)) throw new Error("Duplicate mapping");
			rule.tests.push(path);
		} catch (e) {
			errors.push({
				line,
				message: `${id} ${path} — ${e instanceof Error ? e.message : "Invalid reference"}`,
			});
		}
	}
	const requirements = [...rules.values()];
	const unmapped = requirements.filter((r) => !r.tests.length).map((r) => r.id);
	return {
		requirements,
		errors,
		unmapped,
		complete: !errors.length && !unmapped.length,
	};
}

export function formatVerification(
	report: ReturnType<typeof verifySpecification>,
) {
	return [
		`Specification: ${safe(report.file)}`,
		...report.requirements.map(
			(r) =>
				`${r.id}  ${r.tests.length ? safe(r.tests.join(", ")) : "UNMAPPED"}`,
		),
		...report.errors.map(
			(e) => `ERROR ${e.line ? `line ${e.line} — ` : ""}${safe(e.message)}`,
		),
		`${report.requirements.length - report.unmapped.length}/${report.requirements.length} requirements mapped. No tests executed.`,
	].join("\n");
}
