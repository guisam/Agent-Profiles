import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { parse } from "yaml";
import { safePath } from "./files.ts";
import { references } from "./persona-resources.ts";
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

type Comparison = {
	source: string;
	local: string;
	state: "adapted" | "unchanged" | "absent";
	firstDifference?: number;
	sourceLines?: number;
	localLines?: number;
};
export function previewPersonas(
	directory: string,
	project?: string,
	capture?: Map<string, Buffer>,
) {
	const target = project === undefined ? undefined : realpathSync(project);
	if (target && !existsSync(safePath(target, ".agent-profiles/agents.yaml")))
		throw new Error("Expected an initialized AP project at --root");
	const comparisons: Comparison[] = [];
	const dependencies: {
		skill: string;
		supportingFiles: string[];
		relatedSkills: string[];
		toolHints: string[];
	}[] = [];
	const skillText = new Map<string, string[]>();
	const root = realpathSync(directory);
	const hash = createHash("sha256");
	let remaining = 16 * 1024 * 1024;
	function read(path: string, local = false) {
		const f = localFile(local && target ? target : root, path);
		remaining -= f.stat.size;
		if (f.stat.size > 1024 * 1024 || remaining < 0)
			throw new Error("Preview limit exceeded (1 MiB per file, 16 MiB total)");
		const bytes = readFileSync(f.path);
		if (!local) capture?.set(path, bytes);
		const text = new TextDecoder("utf-8", {
			fatal: true,
			ignoreBOM: true,
		}).decode(bytes);
		if (!local) hash.update(JSON.stringify([path, text]));
		return text.replace(/^\uFEFF/, "").split(/\r?\n/);
	}
	function compare(source: string, local: string, lines: string[]) {
		if (!target) return;
		if (!existsSync(safePath(target, local))) {
			comparisons.push({ source, local, state: "absent" });
			return;
		}
		const copy = read(local, true);
		let i = 0;
		while (i < lines.length && lines[i] === copy[i]) i++;
		const changed = i !== lines.length || i !== copy.length;
		comparisons.push({
			source,
			local,
			state: changed ? "adapted" : "unchanged",
			...(changed
				? {
						firstDifference: i + 1,
						sourceLines: lines.length,
						localLines: copy.length,
					}
				: {}),
		});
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
		const text = read(path);
		const { meta } = header(text, path);
		if (meta.name !== undefined && meta.name !== name) {
			warnings.push(`Conflicting skill name in ${path}`);
			continue;
		}
		catalog.add(name);
		skillText.set(name, text);
		compare(path, `.agent-profiles/${path}`, text);
	}
	for (const [skill, lines] of skillText) {
		const supportingFiles = new Set<string>(),
			relatedSkills = new Set<string>(),
			toolHints: string[] = [];
		lines.forEach((line, i) => {
			const source = `skills/${skill}/SKILL.md:${i + 1}`;
			const tools = new Set(
				[
					...line.matchAll(
						/\b(?:MCP|npx|(?:p?npm|yarn) audit|API_KEY|curl)\b|^allowed-tools:/gi,
					),
				].map((m) => m[0].toLowerCase()),
			);
			if (tools.size) {
				reserve(1);
				toolHints.push(`${source} (${[...tools].join(", ")})`);
			}
			for (const ref of references(line)) {
				reserve(1);
				supportingFiles.add(ref);
			}
			for (const m of line.matchAll(/`([a-z0-9_-]+)`/gi)) {
				if (m[1] !== skill && catalog.has(m[1])) {
					reserve(1);
					relatedSkills.add(m[1]);
				}
			}
		});
		if (supportingFiles.size || relatedSkills.size || toolHints.length)
			dependencies.push({
				skill,
				supportingFiles: [...supportingFiles],
				relatedSkills: [...relatedSkills],
				toolHints,
			});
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
		compare(path, `.agent-profiles/roles/${name}.md`, lines);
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
					reason = /does not spawn|main session/i.test(line)
						? "Separate workflow. This reference belongs to another context."
						: "Negative reference. Confirm exclusions.";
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
		// A shared topic is a question for the owner, never a dependency.
		const suggestions: Finding[] = [];
		if (!findings.length) {
			const topics = name
				.split(/[-_]/)
				.filter(
					(t) =>
						t.length >= 4 &&
						![
							"agent",
							"reviewer",
							"auditor",
							"engineer",
							"specialist",
						].includes(t),
				);
			for (const skill of catalog) {
				const topic = topics.find((t) => skill.split(/[-_]/).includes(t));
				if (topic && !context.some((f) => f.skill === skill)) {
					reserve(1);
					suggestions.push({
						skill,
						status: "recommended",
						source: `skills/${skill}/SKILL.md`,
						reason: `Shared topic "${topic}" only. Offer on request?`,
					});
				}
			}
		}
		return {
			suggestions,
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
		dependencies,
		comparisons,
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
		for (const f of p.suggestions)
			out.push(`  owner suggestion  ${f.skill} - ${f.reason} (${f.source})`);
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
	const relevant = new Set(
		report.personas.flatMap((p) =>
			[...p.suggestions, ...p.findings, ...p.commandContext].map(
				(f) => f.skill,
			),
		),
	);
	for (const c of report.comparisons)
		if (c.state !== "absent") relevant.add(c.source.split("/")[1]);
	out.push(
		"",
		"Before setup: required loads every time. Available loads on request. Review permissions separately.",
	);
	for (const d of report.dependencies) {
		if (!relevant.has(d.skill)) continue;
		out.push(
			`  Check ${d.skill}: ${d.supportingFiles.length} file references, ${d.toolHints.length} tool hints, related skills: ${d.relatedSkills.join(", ") || "none"} (see --json for details)`,
		);
	}
	if (report.comparisons.length) {
		out.push(
			"",
			"Standard project copies only. Review changes before accepting. Use git diff --no-index with the two paths.",
		);
		for (const c of report.comparisons) {
			if (c.state === "absent") continue;
			out.push(
				`  ${c.state}  ${c.source} -> ${c.local}${c.firstDifference ? ` (first difference at line ${c.firstDifference}, ${c.sourceLines} to ${c.localLines} lines)` : ""}`,
			);
		}
		out.push(
			`  ${report.comparisons.filter((c) => c.state === "absent").length} source files without standard copies (see --json).`,
		);
	}
	return out.join("\n");
}
