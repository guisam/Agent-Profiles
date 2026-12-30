import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { parse } from "yaml";
import { safePath } from "./files.ts";
import { localFile } from "./skill-verification.ts";

type Status = "required" | "recommended" | "conditional" | "unresolved";
type Finding = {
	skill: string;
	status: Status;
	reason: string;
	source: string;
};
const id = /^[a-z0-9][a-z0-9_-]{0,99}$/;

function header(lines: string[], path: string) {
	if (lines[0] !== "---") return { body: 0, meta: {} };
	const end = lines.indexOf("---", 1);
	if (end < 0) throw new Error(`Unclosed front matter in ${path}`);
	try {
		const meta =
			parse(lines.slice(1, end).join("\n"), {
				maxAliasCount: 0,
				logLevel: "error",
			}) ?? {};
		if (typeof meta !== "object" || Array.isArray(meta)) throw new Error();
		return { body: end + 1, meta };
	} catch {
		throw new Error(`Invalid front matter in ${path}`);
	}
}

export function previewPersonas(directory: string) {
	const root = realpathSync(directory);
	const hash = createHash("sha256");
	let remaining = 16 * 1024 * 1024;
	function read(path: string) {
		const f = localFile(root, path);
		remaining -= f.stat.size;
		if (f.stat.size > 1024 * 1024 || remaining < 0)
			throw new Error("Preview limit exceeded (1 MiB per file, 16 MiB total)");
		const text = new TextDecoder("utf-8", {
			fatal: true,
			ignoreBOM: true,
		}).decode(readFileSync(f.path));
		hash.update(JSON.stringify([path, text]));
		return text.replace(/^\uFEFF/, "").split(/\r?\n/);
	}
	const warnings: string[] = [];
	// Bound fan-out when many personas refer to the same command.
	let budget = 10000;
	function reserve(count: number) {
		budget -= count;
		if (budget < 0) throw new Error("Preview exceeds 10000 references");
	}
	function files(dir: string, suffix: string) {
		const folder = safePath(root, dir);
		if (!existsSync(folder)) return [];
		const entries = readdirSync(folder).sort();
		if (entries.length > 500)
			throw new Error(`Too many entries in ${dir} (maximum 500)`);
		const result: string[] = [];
		for (const entry of entries) {
			if (!entry.endsWith(suffix)) continue;
			const name = entry.slice(0, entry.length - suffix.length);
			if (id.test(name)) result.push(name);
			else warnings.push(`Skipped unsupported name in ${dir}`);
		}
		return result;
	}
	const catalog = new Set<string>();
	for (const name of files("skills", "")) {
		const path = `skills/${name}/SKILL.md`;
		if (!existsSync(safePath(root, path))) {
			warnings.push(`Missing ${path}`);
			continue;
		}
		const { meta } = header(read(path), path);
		if (meta.name !== undefined && meta.name !== name) {
			warnings.push(`Conflicting skill name in ${path}`);
			continue;
		}
		catalog.add(name);
	}
	const commands = new Map<string, Finding[]>();
	for (const suffix of [".toml", ".md"]) {
		for (const name of files("commands", suffix)) {
			const path = `commands/${name}${suffix}`;
			const items = commands.get(name) ?? [];
			read(path).forEach((line, i) => {
				const skill = line.match(
					/^\s*Invoke the [`]?([a-z0-9_-]+)[`]? skill\b/i,
				)?.[1];
				if (skill && id.test(skill))
					items.push({
						skill,
						status: "unresolved",
						source: `${path}:${i + 1}`,
						reason: catalog.has(skill)
							? "Parent command invokes this skill. Confirm who needs it."
							: "Parent command references a missing skill.",
					});
			});
			reserve(items.length);
			commands.set(name, items);
		}
	}
	const personas = files("agents", ".md").map((name) => {
		const path = `agents/${name}.md`;
		const lines = read(path);
		const { meta, body } = header(lines, path);
		const findings: Finding[] = [];
		const context: (Finding & { via: string })[] = [];
		const linkedCommands = new Set<string>();
		const signals: string[] = [];
		if (meta.name !== undefined && meta.name !== name)
			throw new Error(`Conflicting persona name in ${path}`);
		if (meta.skills !== undefined) {
			const source = `${path}:${Math.max(1, lines.findIndex((l) => /^skills:/.test(l)) + 1)}`;
			if (
				!Array.isArray(meta.skills) ||
				!meta.skills.every((s: unknown) => typeof s === "string" && id.test(s))
			)
				warnings.push(`Unsupported skills declaration at ${source}`);
			else
				for (const skill of new Set<string>(meta.skills)) {
					reserve(1);
					const found = catalog.has(skill);
					findings.push({
						skill,
						status: found ? "required" : "unresolved",
						source,
						reason: found
							? "Declared in persona skills."
							: "Declared skill missing from catalog.",
					});
				}
		}
		const seen = new Set<string>();
		const negative = new Set<string>();
		lines.forEach((line, i) => {
			const source = `${path}:${i + 1}`;
			if (line.length > 16384) throw new Error(`Line too long at ${source}`);
			if (
				/^(?:tools|allowed-tools|permissionMode|mcpServers):|\b(?:MCP server|requires? .*API_KEY|permissions? required)\b/i.test(
					line,
				)
			) {
				reserve(1);
				signals.push(source);
			}
			if (i < body) return;
			const command = line.match(
				/Invoke via:\*{0,2}\s*`?\/([a-z0-9_-]+)/i,
			)?.[1];
			if (command && !linkedCommands.has(command)) {
				linkedCommands.add(command);
				reserve(commands.get(command)?.length ?? 1);
				const items = commands.get(command);
				if (!items) warnings.push(`Missing command /${command} at ${source}`);
				else context.push(...items.map((item) => ({ ...item, via: source })));
			}
			const refs = new Set(
				[
					...line.matchAll(
						/\bskills\/([a-z0-9_-]+)|`([a-z0-9_-]+)`|\b([a-z0-9_-]+) skill\b/gi,
					),
				]
					.filter((m) => m[1] || catalog.has(m[2] ?? m[3]))
					.map((m) => m[1] ?? m[2] ?? m[3])
					.filter((s) => id.test(s)),
			);
			for (const skill of refs) {
				let status: Status = "unresolved",
					reason = "Mention only. Confirm intent.";
				if (!catalog.has(skill))
					reason = "Referenced path missing from catalog.";
				else if (
					/does not spawn|main session|\b(?:not|never|avoid|without)\b/i.test(
						line,
					)
				) {
					negative.add(skill);
					reason = "Separate workflow or negative reference.";
				} else if (/\bdelegate\b/i.test(line)) {
					status = "conditional";
					reason = "Delegated work only.";
				} else if (/\b(?:if|when|only|MCP|requires?)\b/i.test(line)) {
					status = "conditional";
					reason = "Conditional or tool-specific reference.";
				} else if (/\b(?:recommend|use|invoke|consult)\b/i.test(line)) {
					status = "recommended";
					reason = "Suggested by persona wording.";
				}
				const key = `${skill}:${reason}`;
				if (!seen.has(key)) {
					reserve(1);
					seen.add(key);
					findings.push({ skill, status, source, reason });
				}
			}
		});
		for (const f of findings) {
			if (negative.has(f.skill) && f.status !== "unresolved") {
				f.status = "unresolved";
				f.reason =
					"Conflicting signals. Check the negative reference before assigning.";
			}
		}
		return {
			name,
			unresolved:
				!findings.length || findings.some((f) => f.status === "unresolved"),
			path,
			findings,
			commandContext: context,
			toolOrPermissionHints: signals,
		};
	});
	if (!personas.length)
		throw new Error("No supported agents/*.md personas found");
	return {
		readOnly: true,
		sourceDigest: hash.digest("hex"),
		skills: [...catalog],
		personas,
		warnings,
	};
}

export function formatPersonas(report: ReturnType<typeof previewPersonas>) {
	const out = [
		`Read-only preview - ${report.personas.length} personas - ${report.skills.length} skills`,
		`Scanned files SHA-256: ${report.sourceDigest}`,
		"Review suggestions before assignment. No tools granted or scripts run.",
		...report.warnings.map((w) => `Warning: ${w}`),
	];
	for (const p of report.personas) {
		out.push("", `${p.name} (${p.path})`);
		if (!p.findings.length)
			out.push("  unresolved - no direct skill references");
		for (const f of p.findings)
			out.push(`  ${f.status}  ${f.skill} - ${f.reason} (${f.source})`);
		for (const f of p.commandContext)
			out.push(
				`  command only  ${f.skill} - ${f.reason} (${f.via} -> ${f.source})`,
			);
		if (p.toolOrPermissionHints.length)
			out.push(
				`  Review tools or permissions: ${p.toolOrPermissionHints.join(", ")}`,
			);
	}
	return out.join("\n");
}
