import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { readConfiguration, yamlText } from "./configure.ts";
import { unifiedDiff } from "./content-diff.ts";
import { applyChanges, type FileChange, readLocal } from "./files.ts";
import { previewPersonas } from "./persona-preview.ts";
import { reviewResources } from "./persona-resources.ts";
import { parseYaml, resolveInstructions } from "./resolve.ts";
import { localFile } from "./skill-verification.ts";
import { type Ask, display, type Write } from "./wizard.ts";

const digest = (data: Buffer | string) =>
	createHash("sha256").update(data).digest("hex");
const configFile = ".agent-profiles/agents.yaml";
type Options = {
	source: string;
	root: string;
	role?: string;
	ask: Ask;
	write: Write;
};

function roleText(bytes: Buffer) {
	const value = new TextDecoder("utf-8", { fatal: true })
		.decode(bytes)
		.replaceAll("\r\n", "\n");
	if (
		!value.trim() ||
		/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)
	)
		throw new Error(
			"Expected readable role Markdown without control characters",
		);
	if (value.split("\n").length > 2000)
		throw new Error("Role exceeds 2000 lines for interactive review");
	return value;
}

export async function configurePersona({
	source,
	root,
	role,
	ask,
	write,
}: Options) {
	source = realpathSync(source);
	const state = readConfiguration(root);
	root = state.root;
	const { configuration, before } = state;
	if (![1, 2].includes(configuration.get("version")))
		throw new Error(
			"Guided setup supports project configuration v1 and v2 only.",
		);
	const capture = new Map<string, Buffer>();
	const report = previewPersonas(source, undefined, capture);
	if (!role)
		write(`Personas: ${report.personas.map((p) => p.name).join(", ")}`);
	const name = role ?? (await ask("Which persona ID should be added? ")).trim();
	const persona = report.personas.find((p) => p.name === name);
	if (!persona) throw new Error("Select a listed persona ID");
	if (configuration.get("roles").has(name))
		throw new Error(
			"Role already configured. Existing roles are never replaced.",
		);
	write(`Role: ${name} (${display(source)}/${persona.path})`);
	for (const f of [...persona.findings, ...persona.suggestions])
		write(`  ${f.skill} - ${f.status}: ${f.reason} (${f.source})`);
	for (const f of persona.commandContext)
		write(`  Parent command only: ${f.skill}`);
	if (persona.toolOrPermissionHints.length)
		write(`Review tool hints at ${persona.toolOrPermissionHints.join(", ")}`);
	for (const warning of report.warnings) write(warning);
	write(
		"Review the original role and skills. Enter comma-separated IDs, ? for catalog, Enter for none. No tools or scripts installed.",
	);
	const selected = new Set<string>();
	async function choose(prompt: string) {
		let input = (await ask(prompt)).trim();
		while (input === "?") {
			write(report.skills.join(", "));
			input = (await ask(prompt)).trim();
		}
		if (!input) return [];
		const list = input.split(",").map((x) => x.trim());
		for (const skill of list) {
			if (!report.skills.includes(skill) || selected.has(skill))
				throw new Error("Select each catalog skill at most once");
			selected.add(skill);
		}
		return list;
	}
	const required = await choose("Required on every assignment? ");
	const available = await choose("Available only on request? ");
	const original = capture.get(persona.path) as Buffer;
	const dependencies = report.dependencies.filter((d) => selected.has(d.skill));
	const support = await reviewResources(
		source,
		dependencies.flatMap((d) =>
			d.supportingFiles.map((file) => `skills/${d.skill}/${file}`),
		),
		ask,
		write,
	);
	function cancel() {
		write("Cancelled. Nothing written.");
		return false;
	}
	let previous = "";
	let reviewRound = 0;
	while (true) {
		const { document, before: currentConfig } = readConfiguration(root);
		if (!before.equals(currentConfig))
			throw new Error("Project changed. Start again.");
		let draft = (
			await ask(
				previous
					? `Edit your draft, then Enter reloads ${display(previous)}. Or enter another path, upstream, or cancel: `
					: "Project-relative draft path (Enter keeps upstream, cancel to exit): ",
			)
		).trim();
		if (draft === "cancel") return cancel();
		if (!draft) draft = previous;
		if (draft === "upstream") draft = "";
		previous = draft;
		function readDraft() {
			if (!draft) return original;
			if (!draft.endsWith(".md"))
				throw new Error("Expected a project-relative .md file");
			const file = localFile(root, draft);
			if (file.stat.size > 1024 * 1024)
				throw new Error("Role draft exceeds 1 MiB");
			return readFileSync(file.path);
		}
		const proposed = readDraft();
		const diff = unifiedDiff(roleText(original), roleText(proposed), {
			from: persona.path,
			to: "proposed role",
		});
		if (!diff && !original.equals(proposed))
			throw new Error(
				"Only encoding or newline changes detected. Leave the draft blank to use upstream.",
			);
		const changes: FileChange[] = [];
		function create(file: string, after: Buffer) {
			if (readLocal(root, file) !== null)
				throw new Error(`Existing file: ${file}. Nothing replaced.`);
			changes.push({ file, before: null, after });
		}
		const rolePath = `roles/${name}.md`;
		create(`.agent-profiles/${rolePath}`, proposed);
		document.setIn(
			["roles", name],
			document.createNode({ file: rolePath, skills: { required, available } }),
		);
		const reused = new Map<string, Buffer>();
		for (const skill of selected) {
			const src = `skills/${skill}/SKILL.md`;
			const file = `.agent-profiles/${src}`;
			const bytes = capture.get(src) as Buffer;
			const binding = configuration.get("skills")?.get(skill);
			if (binding && binding.get("file") !== file)
				throw new Error(
					`Existing binding for ${skill}. Preserve it and configure this role manually.`,
				);
			const current = readLocal(root, file);
			if (current) {
				if (!current.equals(bytes))
					throw new Error(
						`Conflicting skill ${skill}. Review the local adaptation separately.`,
					);
				reused.set(file, current);
			} else create(file, bytes);
			if (!binding)
				document.setIn(["skills", skill], document.createNode({ file }));
		}
		for (const [src, bytes] of support.files) {
			const file = `.agent-profiles/${src}`;
			const current = readLocal(root, file);
			if (!current) create(file, bytes);
			else if (current.equals(bytes)) reused.set(file, current);
			else
				throw new Error(
					`Conflicting supporting file: ${file}. Nothing replaced.`,
				);
		}
		const after = Buffer.from(yamlText(document, before));
		const preview = new Map(
			changes.map((c) => [path.resolve(root, c.file), c.after as Buffer]),
		);
		const options = {
			root,
			role: name,
			skills: available,
			lockMode: "validation" as const,
		};
		resolveInstructions({
			...options,
			configuration: parseYaml(after.toString()),
			preview,
		});
		write(
			`Project ${display(root)}\nAdd ${name} | required: ${required.join(", ") || "none"} | available: ${available.join(", ") || "none"}\nDefault role unchanged.`,
		);
		for (const f of persona.findings)
			if (f.status === "required" && !required.includes(f.skill))
				write(
					`Warning: upstream declares ${f.skill} required. Your selection differs.`,
				);
		for (const d of dependencies) {
			if (d.toolHints.length) {
				write(`${d.skill} tool mentions (verify in context):`);
				for (const hint of d.toolHints.slice(0, 4)) write(`  ${hint}`);
				if (d.toolHints.length > 4)
					write(`  ${d.toolHints.length - 4} more in persona preview --json`);
			}
			const omitted = d.relatedSkills.filter((skill) => !selected.has(skill));
			if (omitted.length)
				write(
					`Referenced, not assigned: ${omitted.join(", ")}. Check whether the role needs them.`,
				);
		}
		if (support.skipped.length)
			write(
				`Task resources need review. Not included: ${support.skipped.join(", ")}`,
			);
		for (const file of reused.keys()) write(`Reuse identical ${file}`);
		let reason: string | undefined;
		if (diff) {
			write("Upstream to proposed role (untrusted text, review every change):");
			write(
				diff
					.split("\n")
					.map((l) => `| ${l}`)
					.join("\n"),
			);
			reason = (
				await ask(
					"Rationale (no secrets), revise to edit, or Enter to cancel: ",
				)
			).trim();
			if (reason === "revise") continue;
			if (!reason || reason === "cancel") return cancel();
			if (reason.length > 1000 || display(reason) !== reason)
				throw new Error("Supply a plain-text rationale of 1-1000 characters");
		}
		const record = `.agent-profiles/personas/${name}.json`;
		const receipt = {
			adaptation: diff ? "explicitly-confirmed" : "unchanged",
			role: name,
			source: persona.path,
			sourceDigest: report.sourceDigest,
			resources: support.records,
			skippedResources: support.skipped,
			original: digest(original),
			installed: digest(proposed),
			required,
			available,
			reason,
			skills: [...selected].map((id) => ({
				id,
				sha256: digest(capture.get(`skills/${id}/SKILL.md`) as Buffer),
			})),
		};
		create(record, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
		changes.push({ file: configFile, before, after });
		for (const change of changes)
			write(`${change.before ? "Update" : "Create"} ${change.file}`);
		const token = digest(
			JSON.stringify([
				root,
				digest(before),
				digest(after),
				receipt,
				++reviewRound,
			]),
		).slice(0, 12);
		if (diff) {
			write(`Rationale: ${reason}`);
			const approval = `approve ${name} ${token}`;
			const answer = await ask(
				`Accept this exact role adaptation? Type "${approval}", revise, or Enter to cancel: `,
			);
			if (answer === "revise") continue;
			if (answer !== approval) return cancel();
		}
		const save = await ask(
			`Type "apply ${token}" to save, revise to edit the role, or Enter to cancel: `,
		);
		if (save === "revise") continue;
		if (save !== `apply ${token}`) return cancel();
		if (
			previewPersonas(source).sourceDigest !== report.sourceDigest ||
			!support.unchanged() ||
			!readDraft().equals(proposed) ||
			!readLocal(root, configFile)?.equals(before) ||
			[...reused].some(([file, bytes]) => !readLocal(root, file)?.equals(bytes))
		)
			throw new Error("Inputs changed after preview. Start again.");
		applyChanges(root, changes, () => resolveInstructions(options));
		write(
			`Saved ${name}. Review ${record}, run agent-profiles doctor and verify the role before use.`,
		);
		return true;
	}
}
