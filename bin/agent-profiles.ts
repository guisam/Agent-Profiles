#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { refuseWithAdapter } from "../src/adapter.ts";
import { readConfiguration } from "../src/configure.ts";
import {
	formatContext,
	formatProof,
	resolutionOutput,
} from "../src/diagnostics.ts";
import { defaultUserRoots } from "../src/external-skills.ts";
import { errorMessage } from "../src/files.ts";
import { formatInventory, inspectRepository } from "../src/inspect.ts";
import { integrations, RESOLVE_INCOMPLETE } from "../src/integrations.ts";
import { mcpSetupLines } from "../src/mcp-setup.ts";
import { installDependencies } from "../src/package-lock.ts";
import {
	storeRoot as effectiveStore,
	importPackage,
	rootPath,
} from "../src/package-store.ts";
import { readPackage, type Untyped } from "../src/packages.ts";
import {
	type ResolveOptions,
	resolveInstructions,
	resolveInteractive,
} from "../src/resolve.ts";
import { retainRevisionManifest } from "../src/revisions.ts";
import { findRoot } from "../src/root.ts";
import { discoverSkills } from "../src/skills.ts";
import { configureRoles, display as displayText } from "../src/wizard.ts";

// Heavy command modules load only for the command that uses them (#53), so the
// per-session `resolve` bootstrap and the notice hook start without them.
// Commands that compose an adapter (#85): resolution, dependency install, checks,
// the library (approve writes to the adapter) and stamp reads that use only the store.
// #97: update edits only the layer that owns the binding, and its lock.
// #98: stamps capture the composed configuration; inspect lists the adapter's files;
// session records name the configuration they ran.
const ADAPTER_COMMANDS = [
	"visualize",
	"resolve",
	"install",
	"doctor",
	"claude-invoke",
	"claude-model",
	"gemini-hook",
	"delivery-hook",
	"notice",
	"library",
	"source",
	"outdated",
	"update",
	"mcp",
	"verify",
	"diff",
	"stamp",
	"inspect",
	"sessions",
	"drift",
	"maintain",
];

let detectAgents!: typeof import("../src/install.ts").detectAgents;
let doctor!: typeof import("../src/install.ts").doctor;
let install!: typeof import("../src/install.ts").install;
let installPackage!: typeof import("../src/install.ts").installPackage;
let uninstall!: typeof import("../src/install.ts").uninstall;
let formatLibrary!: typeof import("../src/library.ts").formatLibrary;
let formatLibraryEvidence!: typeof import("../src/library.ts").formatLibraryEvidence;
let formatLibraryFile!: typeof import("../src/library.ts").formatLibraryFile;
let formatLibraryInfo!: typeof import("../src/library.ts").formatLibraryInfo;
let libraryEvidence!: typeof import("../src/library.ts").libraryEvidence;
let libraryInfo!: typeof import("../src/library.ts").libraryInfo;
let listLibrary!: typeof import("../src/library.ts").listLibrary;
let publishPackage!: typeof import("../src/library.ts").publishPackage;
let readLibraryFile!: typeof import("../src/library.ts").readLibraryFile;
let searchLibrary!: typeof import("../src/library.ts").searchLibrary;
let materializeStamp!: typeof import("../src/materialize.ts").materializeStamp;
let abandonMigration!: typeof import("../src/migrations.ts").abandonMigration;
let acceptMigrationProposal!: typeof import("../src/migrations.ts").acceptMigrationProposal;
let applyMigrationPromotion!: typeof import("../src/migrations.ts").applyMigrationPromotion;
let importMigrationEvaluationResults!: typeof import("../src/migrations.ts").importMigrationEvaluationResults;
let migrationEvaluationReport!: typeof import("../src/migrations.ts").migrationEvaluationReport;
let migrationProposals!: typeof import("../src/migrations.ts").migrationProposals;
let migrationStatus!: typeof import("../src/migrations.ts").migrationStatus;
let planMigrationEvaluation!: typeof import("../src/migrations.ts").planMigrationEvaluation;
let previewMigrationPromotion!: typeof import("../src/migrations.ts").previewMigrationPromotion;
let proposeMigration!: typeof import("../src/migrations.ts").proposeMigration;
let publishMigrationCandidate!: typeof import("../src/migrations.ts").publishMigrationCandidate;
let rejectMigrationProposal!: typeof import("../src/migrations.ts").rejectMigrationProposal;
let startMigration!: typeof import("../src/migrations.ts").startMigration;
let claudeHookOutput!: typeof import("../src/notice.ts").claudeHookOutput;
let noticeLevel!: typeof import("../src/notice.ts").noticeLevel;
let updateNotice!: typeof import("../src/notice.ts").updateNotice;
let updateSummary!: typeof import("../src/notice.ts").updateSummary;
let applyUpdate!: typeof import("../src/outdated.ts").applyUpdate;
let formatOutdated!: typeof import("../src/outdated.ts").formatOutdated;
let formatUpdate!: typeof import("../src/outdated.ts").formatUpdate;
let outdatedPins!: typeof import("../src/outdated.ts").outdatedPins;
let previewUpdate!: typeof import("../src/outdated.ts").previewUpdate;
let runPreset!: typeof import("../src/preset-wizard.ts").runPreset;
let createStamp!: typeof import("../src/stamps.ts").createStamp;
let diffStamps!: typeof import("../src/stamps.ts").diffStamps;
let verifyStamp!: typeof import("../src/stamps.ts").verifyStamp;
let startVisualizer!: typeof import("../src/visualize.ts").startVisualizer;
async function loadCommandModules(command: string | undefined) {
	if (command === "init" || command === "doctor" || command === "uninstall")
		({ detectAgents, doctor, install, installPackage, uninstall } =
			await import("../src/install.ts"));
	if (command === "library")
		({
			formatLibrary,
			formatLibraryEvidence,
			formatLibraryFile,
			formatLibraryInfo,
			libraryEvidence,
			libraryInfo,
			listLibrary,
			publishPackage,
			readLibraryFile,
			searchLibrary,
		} = await import("../src/library.ts"));
	if (command === "materialize")
		({ materializeStamp } = await import("../src/materialize.ts"));
	if (command === "migrate")
		({
			abandonMigration,
			acceptMigrationProposal,
			applyMigrationPromotion,
			importMigrationEvaluationResults,
			migrationEvaluationReport,
			migrationProposals,
			migrationStatus,
			planMigrationEvaluation,
			previewMigrationPromotion,
			proposeMigration,
			publishMigrationCandidate,
			rejectMigrationProposal,
			startMigration,
		} = await import("../src/migrations.ts"));
	if (command === "notice" || command === "outdated")
		({ claudeHookOutput, noticeLevel, updateNotice, updateSummary } =
			await import("../src/notice.ts"));
	if (command === "outdated" || command === "update")
		({
			applyUpdate,
			formatOutdated,
			formatUpdate,
			outdatedPins,
			previewUpdate,
		} = await import("../src/outdated.ts"));
	if (command === "preset")
		({ runPreset } = await import("../src/preset-wizard.ts"));
	if (command === "stamp" || command === "verify" || command === "diff")
		({ createStamp, diffStamps, verifyStamp } = await import(
			"../src/stamps.ts"
		));
	if (command === "visualize")
		({ startVisualizer } = await import("../src/visualize.ts"));
}

const agentChoices = integrations.map((adapter) => adapter.id).join(", ");
const display = (text: unknown) =>
	displayText(text).replace(/[\x80-\x9f]/g, " ");

/**
 * #71: with a trust policy but no signing_key, library-changing commands ask on a
 * terminal for a short code the person types back. An agent's shell has no
 * terminal, so it can't answer; a person can. A speed bump, not a boundary: the
 * signed approvals are the boundary.
 */
async function confirmWithoutKey(
	root: string | undefined,
	what: string,
	makeCode: () => string,
) {
	const { loadTrustPolicy } = await import("../src/trust.ts");
	const policy = loadTrustPolicy({ root });
	if (!policy || policy.signingKey) return;
	if (!stdin.isTTY || !stdout.isTTY)
		throw new Error(
			`${what} needs confirmation on a terminal: your trust policy (${policy.files.join(" + ")}) names no signing_key. Run it yourself in a terminal, or set signing_key; nothing was written`,
		);
	const code = makeCode();
	const reader = createInterface({ input: stdin, output: process.stderr });
	try {
		const typed = await reader.question(
			`${what}: type ${code} to confirm (trust policy without signing_key): `,
		);
		if (typed.trim() !== code)
			throw new Error(`${what}: not confirmed; nothing was written`);
	} finally {
		reader.close();
	}
}

async function question(prompt: string) {
	if (!stdin.isTTY || !stdout.isTTY)
		throw new Error(
			"Interactive input is unavailable; configure requires a terminal, as do preset import/export. For init use --agent; for uninstall omit --delete-config.",
		);
	const reader = createInterface({ input: stdin, output: stdout });
	try {
		return await reader.question(prompt);
	} finally {
		reader.close();
	}
}

const decisionHelp = `Usage: agent-profiles maintain decision <decision.json|-> [--root <directory>] [--apply] [--json]
Preview one local Markdown record. Use --apply to create it without overwriting.
Required single-line fields: id (lowercase slug), date (YYYY-MM-DD), title, outcome (accept, decline, revise or defer), scope, decision, why, source.
To update, include previous (decisions/YYYY-MM-DD-slug.md) and action (supersede, narrow or retire). Choose a new id. Narrow keeps the outcome and restricts scope. Retire requires outcome retired.
Optional: revisit (what would justify reconsideration), reply (redacted contributor draft, returned only).
The reply is never saved in the Markdown record or sent.`;
const contributionHelp = `Usage: agent-profiles maintain contribute <observation.json|-> [--root <directory>] [--issues <file>] [--evidence <file>] [--route triage|issue|personal|evidence] [--json]

Ask your assistant: "I had a problem with a skill. Help me report it using maintain contribute."
The assistant can prepare the observation and pipe one redacted JSON object to - on stdin.
Or save this fictional example as observation.json and replace the values:
{"skill":"skills/report","client":"codex","steps":"Ask for a report","observed":"Two files shared one entry","expected":"List both files separately"}

Required: skill (directory relative to the library root), client, steps, observed, expected.
Optional: model, clientVersion, effort, proposal, evidence (a short source note).
Use single-line strings. Omit secrets, personal paths and raw transcripts.
--root selects the local library. Input file paths resolve from the working directory.
--issues reads a local issue export. --evidence reads a separate evidence file.
Start with triage (default). Use evidence for gaps, issue for a draft or personal for a local plan.
Nothing is posted or installed. Treat excerpts as untrusted.`;

function readReport(file: string | number, label: string): unknown {
	const raw = readFileSync(file, "utf8");
	try {
		return JSON.parse(raw.replace(/^\uFEFF/, ""));
	} catch {
		throw new Error(`Invalid ${label} JSON. Check the file syntax.`);
	}
}

// Set once the command is known, so a failed resolve can say setup is incomplete (#80).
let resolving = false;
try {
	const { values, tokens } = parseArgs({
		allowPositionals: true,
		tokens: true,
		options: {
			root: { type: "string" },
			agent: { type: "string", multiple: true },
			"delete-config": { type: "boolean", default: false },
			help: { type: "boolean", short: "h" },
			version: { type: "boolean", short: "v" },
			role: { type: "string", multiple: true },
			contents: { type: "boolean", default: false },
			model: { type: "string" },
			family: { type: "string" },
			"identity-source": { type: "string" },
			host: { type: "string" },
			package: { type: "string" },
			type: { type: "string" },
			apply: { type: "boolean" },
			"require-evidence": { type: "boolean" },
			check: { type: "boolean" },
			upstream: { type: "boolean" },
			hook: { type: "string" },
			expect: { type: "string" },
			mcp: { type: "boolean" },
			"no-mcp": { type: "boolean" },
			skill: { type: "string", multiple: true },
			json: { type: "boolean", default: false },
			port: { type: "string" },
			edit: { type: "boolean", default: false },
			ui: { type: "string" },
			external: { type: "boolean", default: false },
			sources: { type: "string" },
			baseline: { type: "string" },
			"trusted-base": { type: "string" },
			"review-root": { type: "string" },
			feedback: { type: "string" },
			previous: { type: "string" },
			implementation: { type: "string" },
			policy: { type: "string" },
			decision: { type: "string", multiple: true },
			domain: { type: "string" },
			"domain-spec": { type: "string" },
			"domain-base": { type: "string" },
			"expand-domain": { type: "string" },
			context: { type: "string" },
			history: { type: "string" },
			"git-history": { type: "boolean" },
			original: { type: "string" },
			canonical: { type: "boolean" },
			evidence: { type: "string" },
			route: { type: "string" },
			issues: { type: "string" },
			summary: { type: "boolean" },
			"personal-variant": { type: "boolean" },
			"contributor-opt-in": { type: "boolean" },
			store: { type: "string" },
			source: { type: "string", multiple: true },
			query: { type: "string" },
			path: { type: "string" },
			"source-revision": { type: "string" },
			"include-maintainer-outcomes": { type: "boolean" },
			"include-outcomes": { type: "boolean" },
			"include-claims": { type: "boolean" },
			offline: { type: "boolean", default: false },
			"frozen-lockfile": { type: "boolean", default: false },
			adapter: { type: "string" },
			surface: { type: "string" },
			"output-root": { type: "string" },
			starter: { type: "string" },
			destination: { type: "string" },
			"protect-root": { type: "string", multiple: true },
			sharing: { type: "string" },
			reason: { type: "string" },
			key: { type: "string" },
			share: { type: "boolean" },
			"record-sessions": { type: "boolean" },
			"redact-client": { type: "boolean" },
			"auto-route": { type: "boolean" },
			"invoke-skill": { type: "string", multiple: true },
			"skills-extension": { type: "boolean" },
			"record-session": { type: "boolean" },
			limit: { type: "string" },
			all: { type: "boolean" },
			principal: { type: "string" },
		},
	});
	let positionals = tokens
		.filter((token) => token.kind === "positional")
		.map((token) => token.value);
	const [command] = positionals;
	const comparing = command === "library" && positionals[1] === "compare";
	if (values.feedback !== undefined && !comparing)
		throw new Error("--feedback requires library compare");
	if (
		values["git-history"] &&
		(command !== "maintain" || positionals[1] !== "bootstrap")
	)
		throw new Error("--git-history requires maintain bootstrap");
	const contributing =
		command === "maintain" && positionals[1] === "contribute";
	if (values.route !== undefined && !contributing)
		throw new Error("--route requires maintain contribute");
	resolving = command === "resolve";
	if (
		values.starter !== undefined &&
		(command !== "library" ||
			positionals[1] !== "prepare" ||
			!values.starter.trim())
	)
		throw new Error(
			"--starter requires library prepare and a project directory",
		);
	if (values["auto-route"] && command !== "register")
		throw new Error("--auto-route requires register");
	if (values["invoke-skill"] && command !== "mcp")
		throw new Error("--invoke-skill requires mcp");
	if (
		values["trusted-base"] !== undefined &&
		(command !== "maintain" ||
			positionals[1] !== "verify" ||
			!values.implementation ||
			!values["trusted-base"].trim() ||
			values.policy !== undefined)
	)
		throw new Error(
			"--trusted-base requires maintain verify --implementation and a separate directory, without --policy",
		);
	if (
		values.implementation !== undefined &&
		(command !== "maintain" || !["review", "verify"].includes(positionals[1]))
	)
		throw new Error(
			"--implementation requires maintain verify or maintain review",
		);
	if (
		values.policy !== undefined &&
		!(
			command === "drift" &&
			positionals[1] === "triage" &&
			values.policy.trim()
		) &&
		(command !== "maintain" ||
			!["verify", "review"].includes(positionals[1]) ||
			!values.implementation ||
			!values.policy)
	)
		throw new Error(
			"--policy requires maintain verify or review with --implementation and a policy file, or drift triage with a policy file",
		);
	if (
		values["expand-domain"] !== undefined &&
		(!values["domain-base"] || !/^[1-9][0-9]?$/.test(values["expand-domain"]))
	)
		throw new Error(
			"--expand-domain requires --domain-base and a positive link number",
		);
	if (
		values["domain-base"] !== undefined &&
		(!values.domain || !values["domain-base"].trim())
	)
		throw new Error(
			"--domain-base requires --domain and a separate reviewed directory",
		);
	const domainTriage =
		command === "drift" && ["triage", "reconcile"].includes(positionals[1]);
	if (
		(values["domain-spec"] !== undefined ||
			(domainTriage && values.domain !== undefined)) &&
		(!domainTriage ||
			!values.domain ||
			!values["domain-spec"] ||
			!values.baseline ||
			values["domain-base"] !== undefined)
	)
		throw new Error(
			"Domain triage requires drift triage --baseline <directory> --domain <map.json> --domain-spec <specification path>. Use maintain review for excerpts.",
		);
	if (
		((values.domain !== undefined && !domainTriage) ||
			values.context !== undefined ||
			values.decision !== undefined) &&
		(command !== "maintain" || positionals[1] !== "review")
	)
		throw new Error(
			values.decision
				? "--decision requires maintain review"
				: values.domain !== undefined
					? "--domain requires maintain review"
					: "--context requires maintain review",
		);
	if (
		(values.history !== undefined || values.original !== undefined) &&
		(command !== "maintain" || positionals[1] !== "review")
	)
		throw new Error(
			values.original !== undefined
				? "--original requires maintain review"
				: "--history requires maintain review",
		);
	if (values.upstream && (command !== "outdated" || values.check))
		throw new Error("Use --upstream only with outdated, without --check");
	if (
		(values.query !== undefined ||
			values["source-revision"] !== undefined ||
			values.path !== undefined) &&
		command !== "library"
	)
		throw new Error(
			"--query, --path and --source-revision require a library command",
		);
	if (
		values.issues !== undefined &&
		!contributing &&
		(command !== "maintain" || positionals[1] !== "guidance")
	)
		throw new Error(
			"--issues requires maintain guidance or maintain contribute",
		);
	if (values["personal-variant"] && !values.summary)
		throw new Error("--personal-variant requires drift review --summary");
	if (
		((values.summary &&
			!(command === "maintain" && positionals[1] === "init")) ||
			(values.evidence !== undefined && !contributing && !comparing) ||
			values["contributor-opt-in"]) &&
		(command !== "drift" || positionals[1] !== "review")
	)
		throw new Error(
			values.summary
				? "--summary requires drift review or maintain init"
				: "--evidence and --contributor-opt-in require drift review",
		);
	if (
		values.canonical &&
		(command !== "drift" || positionals[1] !== "feedback")
	)
		throw new Error("--canonical is only supported by drift feedback");
	if (
		values.previous !== undefined &&
		(command !== "drift" ||
			positionals[1] !== "triage" ||
			!values.previous.trim())
	)
		throw new Error(
			"--previous requires drift triage and a previous proposal directory",
		);

	if (
		values["review-root"] !== undefined &&
		(!comparing || !values["review-root"].trim())
	)
		throw new Error("--review-root requires library compare and a directory");
	if (
		values.baseline !== undefined &&
		((command !== "drift" &&
			!(command === "library" && positionals[1] === "evaluation-summary") &&
			!(comparing && values["review-root"])) ||
			!values.baseline.trim())
	)
		throw new Error(
			"--baseline requires a directory and drift, library evaluation-summary or library compare with --review-root",
		);
	if (
		(values["include-maintainer-outcomes"] ||
			values["include-claims"] ||
			values["include-outcomes"]) &&
		!(
			command === "library" &&
			positionals[1] === "evaluation-summary" &&
			values.baseline
		)
	)
		throw new Error(
			"Sharing outcomes requires library evaluation-summary with --baseline. For local maintainer ratings use library outcome-guide <directory> <evaluation-id> and library preview. --include-outcomes is for code review.",
		);
	if (values.share && command !== "sessions")
		throw new Error("--share is only supported by sessions");
	await loadCommandModules(command);
	// #85: while an adapter is configured, commands that don't compose it refuse
	// rather than read or write only the committed layer.
	if (
		command &&
		!values.help &&
		!values.version &&
		!ADAPTER_COMMANDS.includes(command)
	) {
		let root: string | undefined;
		try {
			root = realpathSync(values.root ?? findRoot());
		} catch {}
		if (root) refuseWithAdapter(root, command);
	}
	const packageCommands = [
		"add",
		"install",
		"stamp",
		"verify",
		"diff",
		"materialize",
		"migrate",
		"revision",
	];
	const sources: { name: string; version: string; directory: string }[] = [];
	// The exact version/directory tokens consumed by --source, excluded from positionals.
	const sourceOperands = new Set<(typeof tokens)[number]>();
	const seen = new Set<string>();
	for (const [index, token] of tokens.entries()) {
		if (token.kind !== "option") continue;
		if (
			![
				"agent",
				"role",
				"skill",
				"source",
				"protect-root",
				"decision",
			].includes(token.name) &&
			seen.has(token.name)
		)
			throw new Error(`--${token.name} may not repeat; use it once`);
		seen.add(token.name);
		if (token.name === "source" && command === "install") {
			const version = tokens[index + 1],
				directory = tokens[index + 2];
			if (version?.kind !== "positional" || directory?.kind !== "positional")
				throw new Error(
					"--source requires three operands: name version directory",
				);
			sources.push({
				name: token.value,
				version: version.value,
				directory: directory.value,
			});
			sourceOperands.add(version);
			sourceOperands.add(directory);
		}
	}
	if (command === "install")
		positionals = tokens.flatMap((token) =>
			token.kind === "positional" && !sourceOperands.has(token)
				? [token.value]
				: [],
		);
	if (values.version) {
		// Sources run from bin/; the published build runs from dist/bin/.
		const manifest = ["../package.json", "../../package.json"]
			.map((up) => new URL(up, import.meta.url))
			.find((url) => existsSync(url));
		if (!manifest)
			throw new Error(
				"Cannot locate the agent-profiles package root (package.json)",
			);
		console.log(JSON.parse(readFileSync(manifest, "utf8")).version);
	} else if (
		command === "maintain" &&
		positionals[1] === "decision" &&
		!values.version
	) {
		if (values.help) console.log(decisionHelp);
		else {
			if (
				positionals.length !== 3 ||
				[...seen].some((k) => !["root", "apply", "json"].includes(k)) ||
				(positionals[2] === "-" && stdin.isTTY)
			)
				throw new Error(decisionHelp);
			const { recordDecision } = await import("../src/maintainer-decisions.ts");
			const result = recordDecision(
				values.root ?? process.cwd(),
				readReport(positionals[2] === "-" ? 0 : positionals[2], "decision"),
				values.apply,
			);
			console.log(
				values.json
					? JSON.stringify(result, null, 2)
					: `${(result.written ? "Created " : "Preview ") + result.file}\n\n${result.markdown}${result.summaryReminder ? `\n${result.summaryReminder}\n` : ""}${result.replyDraft ? `\nContributor reply draft (not sent)\n${result.replyDraft}` : ""}`,
			);
		}
	} else if (contributing && values.help) {
		console.log(contributionHelp);
	} else if (values.help || !command) {
		console.log(`Usage: agent-profiles <command> [--root <directory>]

Commands:
  inspect     Inventory repository and machine metadata, even before init (read-only)
  init        Install bootstrap integrations and example configuration
  resolve     Print the resolved instructions for an agent to follow (read-only)
  configure   Create, edit, or delete roles and select skills (interactive)
  skills      Inspect bounded skill metadata and source availability (read-only)
  doctor      Validate configuration and report integration status (read-only)
  register <skill> --agent <host:model> ... [--role <id>] [--store <directory>] [--apply] [--json]
  register --auto-route   Share apinvoke between Claude and Codex and install the Claude hook with --apply
  unregister <skill> [--apply] [--json]       Preview or remove managed native registrations
  uninstall   Remove managed bootstrap blocks; retain configuration
  persona configure <directory> --root <project> [--role <id>]  Guide a local role import with confirmation
  persona preview <directory> [--root <project>] [--json]  Review local persona and skill relationships without writes
  preset      Inspect, import, or export a local preset directory
  proof       Measure resolved instruction bytes and characters (read-only)
  visualize   Serve a local context explorer (read-only; Ctrl+C to stop)
  add         Import one @namespace/name@version from --source <local-directory>
  install     Install declared dependencies from repeatable --source <name> <version> <directory>
  stamp       Capture resolved instructions with the resolve selectors
  verify      Verify one full lowercase SHA-256 stamp digest in the store
  diff        Compare two full stamp digests
  materialize Export a stamp using --adapter filesystem-v1|harness2-tree --output-root <absolute-root>
              Harness² requires --surface codex|opencode; the harness root is <destination>/content
              --destination <absolute-new-child> [--protect-root <absolute-path> ...]
  source      Manage machine-local public GitHub sources and search cached metadata
  library     Search public GitHub sources, preview skills and manage the local store
  maintain contribute <observation.json|-> [--route triage|issue|personal|evidence] [--issues <file>] [--evidence <file>] [--root <directory>] [--json]  Plan a local contribution
  maintain guidance <topic> [--issues <issues.json>] [--root <directory>] [--json]  Find existing rules and related decisions
  maintain decision <decision.json|-> [--root <directory>] [--apply] [--json]  Record a maintainer decision
  maintain review [SPECIFICATION.md] --implementation <directory> [--original <path/to/SKILL.md>] [--policy <file>] [--history <file.json>] [--context <file.json>] [--domain <map.json> [--domain-base <reviewed-directory> [--expand-domain <link-number>]]] [--decision <file.md> ...] [--root <directory>] [--json]  Prepare a semantic review packet
  maintain verify [SPECIFICATION.md] [--implementation <directory> [--policy <file> | --trusted-base <directory>]] [--root <directory>] [--json]  Check mappings without running tests. Use --trusted-base for submission findings against a separate maintainer checkout
  maintain author-skill [remove] [--root <directory>] [--apply] [--json]  Preview or install the bundled authoring skill
  maintain bootstrap <path/to/SKILL.md> [--git-history] [--root <directory>] [--json]  Prepare a read-only specification interview
  maintain summary [--root <directory>] [--check | --apply --expect <digest>] [--json]  Preview or verify the README decision table
  maintain init [targets.json] [--summary] [--root <directory>] [--apply --expect <digest>] [--json]  Prepare skill drift review
  drift [--root <directory>] [--baseline <directory>] [--json]  Compare skill-drift.json with local skills (read-only)
  drift reconcile [decisions.json] --baseline <directory> --domain <map.json> --domain-spec <path> [--root <directory>] [--apply --expect <digest>] [--json]  Preview or record a domain review
  drift triage [--baseline <directory> [--domain <map.json> --domain-spec <path>]] [--previous <directory>] [--policy <file.json>] [--root <directory>] [--json]  Preview grouped drift tickets without posting
  drift feedback <observation.json> [--canonical] [--root <directory>]  Draft local feedback as JSON
  drift evidence <feedback.json> [--root <directory>]  Draft a requirement-level execution report as JSON
  drift review <feedback.json> [--summary [--personal-variant]] [--evidence <file.json>] [--contributor-opt-in] [--root <directory>] [--json]
  outdated    Check local pins, or use --upstream to compare GitHub skill sources (read-only)
  update      Preview a version, pin:<version> or inherit for one role × model × host, then use --apply
              to another version, or (configuration v3) to @namespace/name@version
  gemini-hook --root <project> [--model <id>]  Print Gemini BeforeModel settings or check a request model
  delivery-hook <claude|codex|gemini> [server]  Print opt-in startup verification settings
  claude-invoke   Read the Claude PreToolUse event for automatic skill routing
  claude-model    Read a Claude Code PreToolUse event on stdin for MCP model selection
  notice      The once-a-day update notice; --hook claude for the SessionStart hook
  migrate     Develop isolated migration workspaces and review evidence-linked proposals
  revision    Adopt metadata for an existing immutable legacy release
  mcp         Serve the read-only tools over MCP (stdio) for agent hosts

Release metadata (declarations only; no workflow activation):
  revision record <manifest-file> [--store <directory>] [--json]

Migration workspaces (bounded task-only candidates, offline paired evidence and single-tuple promotion supported; provider execution not implemented):
  migrate start --role <id> --model <id> --host <id> --sharing fork|shared [--json]
  migrate status [<migration-id>] [--json]
  migrate abandon <migration-id> --reason <text> [--json]
  migrate propose <migration-id> <proposal-file> [--store <directory>] [--json]
  migrate proposals <migration-id> [--json]
  migrate accept <migration-id> <proposal-id> [--store <directory>] [--json]
  migrate reject <migration-id> <proposal-id> --reason <text> [--store <directory>] [--json]
  migrate candidate <migration-id> <candidate-file> [--store <directory>] [--json]
  migrate plan <candidate-id> <plan-file> [--store <directory>] [--json]
  migrate results <plan-id> <result-file> [--store <directory>] [--json]
  migrate report <result-id> [--store <directory>] [--json]
  migrate preview <decision-file> [--store <directory>] [--json]
  migrate promote <decision-file> [--store <directory>] [--json]

Agent context:
  resolve [--host <id>] [--model <id>] [--family <id>] [--identity-source host|host-stated|user]
          [--role <id>] [--skill <id> ...] [--json [--contents]]

Context proof:
  proof [--host <id>] [--model <id>] [--family <id>] [--role <id>] [--skill <id> ...]
        [--json [--contents]]

Sources (only refresh and preview contact GitHub; all support --json):
  source add <alias> <owner/repo[#cursor:name|#claude:name][@commit]>    Register a public source without fetching it
  source list                                 Show enabled state and cache status
  source enable|disable|remove <alias>         Manage a source without changing installed skills
  source refresh [alias]                      Refresh one or all enabled sources
  source search <text> [alias]                Search cached names, descriptions and paths offline
  source preview <alias>[@commit] <directory> [--root <project>]  Preview pinned content and optional project conflicts

Library (local unless you explicitly use github):
  library github <owner/repo[#cursor:name|#claude:name][@commit]> [--query <text> | --path <skill-directory>] [--json]
                                               Search public GitHub or preview one pinned skill
  library prepare <directory> <skill> <github-tree-url> [--starter <fresh-project>] [--apply --expect <digest>] [--json]
              Preview first local packages for a skill and referenced helpers at a pinned GitHub directory
  library compare <skill-id> --host <id> --model <id> [--role <id>] [--root <project>] [--review-root <library> [--baseline <reviewed>] [--feedback <file> --evidence <file>]] [--store <directory>] [--json]
                                               Compare the default and configured skill pins without activating
  library outcome-guide <directory> <evaluation-id>  Draft maintainer definitions or private ratings with fingerprints (read-only). Verify with library preview.
  --include-maintainer-outcomes shares paired custom counts. --include-outcomes is only for code review.
  library evaluation-summary <directory> <evaluation-id> --model <executor> [--baseline <directory> [--include-claims | --include-outcomes | --include-maintainer-outcomes]]  Print a shareable JSON summary
  library preview <directory> [--query <text>] [--source-revision <label>] [--json]
                                               Discover local skills and review compatibility before import
  library list [--type skill|instruction]     Every package and its versions, newest first
  library search <text>                        Match package names and descriptions
  library info <@namespace/name>[@<version>] [--root <directory>]
                                               Verified details and evidence; --root marks that
                                               project's pins and which evidence it produced
  library approve <@namespace/name>@<version> [--key <file>] [--principal <id>] [--root <directory>]
                                               Sign an approval of that version's exact bytes with
                                               your SSH key (ssh-keygen -Y sign); see docs/trust.md
  library lint <@namespace/name>@<version>
                                               Heuristic warnings for text that looks like prompt
                                               injection (never blocks); also shown by publish and
                                               update previews
  library read <@namespace/name>@<version> <path>
                                               One package file, verified first (agents: use this,
                                               not the store folder)
  library evidence <@namespace/name>[@<version>] [--model <id>] [--role <id>] [--host <id>] [--root <directory>]
                                               Retained evaluations per role × model × host;
                                               with a filter, lists untested versions too
  library import <@namespace/name>@<installed> <new-version> [--apply --expect <digest>]
                                               Review GitHub changes or import into the local library
  library publish <directory>                  Import a package directory, identity from package.yaml

MCP service (stdio; stdout carries the protocol):
  mcp [--root <directory>] [--store <directory>] [--host <id>] [--model <id>] [--family <id>]
      [--identity-source host|host-stated|user] [--role <id>]
      [--record-sessions [--redact-client]] [--skills-extension]
      Tools: resolve, explain, verify, diff, report (all read-only). With --model or --role,
      the server's instructions carry the resolved profile for that session. With
      --record-sessions, each resolution is recorded under ~/.agent-profiles/sessions/.
      --redact-client omits the client name and version from new session records.
      --skills-extension (prototype, off by default; needs --model or --role) also serves
      the session's packaged skills over the MCP Skills extension (docs/mcp.md).
  mcp --root <directory> --host <id> --invoke-skill <id> ... [--model <id>] [--record-sessions [--redact-client]]
      Invocation only: resolve one allowed skill and its signed dependencies.
      --record-sessions logs prepared responses and recovery pages, not client receipt.
      Requires require_approval. Bind a model or use Codex turn metadata.
      --host auto uses Codex turn metadata or a matching Claude invocation hook.

Session records (machine-local; see docs/sessions.md):
  sessions [--root <directory>] [--all] [--limit <n>] [--json] [--share]
      --share prints only aggregate JSON counts for sharing.
      Which stamp, model, role, host and package versions each recorded session ran.
      resolve --record-session records a CLI resolution the same way.

Setup inventory (works before init, including an empty/non-Git --root):
  inspect [--json] [--external] [--sources <approved-roots-json>]

Visualizer:
  visualize [--host <id>] [--model <id>] [--family <id>] [--role <id>] [--skill <id> ...]
            [--port <0-65535>]  (default: an available local port)
            [--edit]  (allow role, model, family and role-skill edits from the page)
            [--ui auto|builtin]  (auto: serve an installed @guisam/agent-profiles-visualizer)

Presets:
  preset inspect <directory> [--contents] [--role <id> ...]
  preset import <directory> [--role <id> ...]  (interactive confirmation)
  preset export <new-directory> [--role <id> ...]  (interactive selection)

Options:
  --root <directory>  Target repository (default: nearest Git root)
  --store <directory> Operational package/stamp store (overrides AGENT_PROFILES_STORE)
  --offline           For install: use local bytes only (no remote acquisition is supported)
  --frozen-lockfile   For install: require and preserve the current complete lock
  --agent <id>        Select ${agentChoices} for init; repeat for multiple agents
  --package <spec>    For init: install this agent-profiles package or tarball as a
                      dev dependency so the bootstrap command can run
  --mcp, --no-mcp     For init: write (or remove) the block's MCP handoff for the
                      selected agents; otherwise each block keeps its variant
  --external          Include external native skill inventory in inspect/skills/configure/doctor
  --sources <file>    Machine-local skill roots JSON; implies --external
  --delete-config     Also delete .agent-profiles during uninstall; asks to confirm
  -h, --help          Show this help
  -v, --version       Print the installed version

Examples:
  agent-profiles init --agent claude --agent codex
  agent-profiles init --agent claude --mcp
  agent-profiles configure
  agent-profiles doctor`);
	} else if (command === "persona" && positionals[1] === "configure") {
		if (
			positionals.length !== 3 ||
			!positionals[2].trim() ||
			!values.root?.trim() ||
			(values.role?.length ?? 0) > 1 ||
			[...seen].some((k) => !["root", "role"].includes(k))
		)
			throw new Error(
				"Usage: agent-profiles persona configure <directory> --root <project> [--role <id>]",
			);
		if (!stdin.isTTY || !stdout.isTTY)
			throw new Error(
				"Persona configuration requires an interactive terminal. Use persona preview for read-only discovery.",
			);
		const { configurePersona } = await import("../src/persona-configure.ts");
		await configurePersona({
			source: positionals[2],
			root: values.root,
			role: values.role?.[0],
			ask: question,
			write: console.log,
		});
	} else if (command === "persona") {
		if (
			positionals[1] !== "preview" ||
			positionals.length !== 3 ||
			!positionals[2].trim() ||
			values.root?.trim() === "" ||
			[...seen].some((k) => k !== "json" && k !== "root")
		)
			throw new Error(
				"Usage: agent-profiles persona preview <directory> [--root <project>] [--json]",
			);
		const { previewPersonas, formatPersonas } = await import(
			"../src/persona-preview.ts"
		);
		const report = previewPersonas(positionals[2], values.root);
		console.log(
			values.json ? JSON.stringify(report, null, 2) : formatPersonas(report),
		);
	} else if (command === "register" || command === "unregister") {
		const remove = command === "unregister";
		const allowed = [
			"root",
			"apply",
			"json",
			...(remove ? [] : ["agent", "role", "store", "auto-route"]),
		];
		for (const key of seen)
			if (!allowed.includes(key))
				throw new Error(`--${key} is not supported by ${command}`);
		if (
			positionals.length !== 2 ||
			(!remove && !values.agent?.length) ||
			(values.role?.length ?? 0) > 1
		)
			throw new Error(
				"Usage: register <skill> --agent <host:model> ... [--role <id>] or unregister <skill> [--apply]",
			);
		const { nativeRegistration, formatRegistration } = await import(
			"../src/registration.ts"
		);
		const root = realpathSync(values.root ?? findRoot());
		const shared = values["auto-route"] && values.json;
		const storeRoot = shared ? effectiveStore(values.store) : values.store;
		const result = nativeRegistration({
			root,
			id: positionals[1],
			agents: values.agent,
			autoRoute: values["auto-route"],
			role: values.role?.[0],
			storeRoot,
			apply: values.apply,
			remove,
		});
		if (shared && storeRoot) {
			const { machineTrustFile } = await import("../src/trust.ts");
			const server = (args: string[]) => ({
				command: process.execPath,
				args: [fileURLToPath(import.meta.url), ...args],
				env: { AGENT_PROFILES_TRUST: path.resolve(machineTrustFile()) },
			});
			const mcpServers = {
				"agent-profiles": server(["mcp", "--root", root, "--store", storeRoot]),
				apinvoke: server(result.servers[0].args),
			};
			console.log(JSON.stringify({ ...result, mcpServers }, null, 2));
		} else
			console.log(
				values.json
					? JSON.stringify(result, null, 2)
					: formatRegistration(result),
			);
	} else if (command === "mcp") {
		if (positionals.length !== 1)
			throw new Error(
				"Usage: agent-profiles mcp accepts no positional arguments",
			);
		const allowed = [
			"root",
			"store",
			"host",
			"model",
			"family",
			"identity-source",
			"role",
			"record-sessions",
			"redact-client",
			"invoke-skill",
			"skills-extension",
		];
		for (const option of seen)
			if (!allowed.includes(option))
				throw new Error(`--${option} is not supported by mcp`);
		if (
			values["skills-extension"] &&
			values.model === undefined &&
			values.role === undefined
		)
			throw new Error(
				"--skills-extension needs a bound session: pass --model or --role",
			);
		if (values["redact-client"] && !values["record-sessions"])
			throw new Error("--redact-client requires --record-sessions");
		if ((values.role?.length ?? 0) > 1)
			throw new Error("mcp accepts one --role");
		for (const option of ["root", "store"] as const)
			if (values[option] !== undefined && !values[option].trim())
				throw new Error(`--${option} requires a directory`);
		// Loaded only here, so other commands never import the MCP SDK.
		const { startMcpServer } = await import("../src/mcp.ts");
		startMcpServer({
			root: values.root === undefined ? undefined : realpathSync(values.root),
			storeRoot: values.store,
			host: values.host,
			model: values.model,
			family: values.family,
			identitySource: values["identity-source"] as
				| "host"
				| "host-stated"
				| "user"
				| undefined,
			role: values.role?.[0],
			recordSessions: values["record-sessions"] === true,
			redactClient: values["redact-client"] === true,
			invokeSkills: values["invoke-skill"],
			skillsExtension: values["skills-extension"] === true,
		});
	} else if (command === "delivery-hook") {
		const { deliveryHook } = await import("../src/delivery-hook.ts");
		if (seen.size || positionals.length > 4)
			throw new Error(
				"Usage: agent-profiles delivery-hook <claude|codex|gemini> [server] [run|check]",
			);
		await deliveryHook(positionals.slice(1), fileURLToPath(import.meta.url));
	} else if (command === "gemini-hook") {
		if (
			positionals.length !== 1 ||
			!values.root?.trim() ||
			(values.role?.length ?? 0) > 1 ||
			[...seen].some(
				(flag) => !["root", "role", "skill", "model", "store"].includes(flag),
			)
		)
			throw new Error(
				"Usage: agent-profiles gemini-hook --root <project> [--model <id>] [--store <directory>] [--role <id>] [--skill <id> ...]",
			);
		const { geminiHook } = await import("../src/gemini-request.ts");
		console.log(
			JSON.stringify(
				geminiHook(
					{
						root: values.root,
						storeRoot: values.store,
						role: values.role?.[0],
						skills: values.skill,
					},
					values.model,
				),
				null,
				2,
			),
		);
	} else if (command === "claude-model" || command === "claude-invoke") {
		if (positionals.length !== 1 || seen.size || stdin.isTTY)
			throw new Error(`Usage: agent-profiles ${command} < event.json`);
		const { readClaudeModelHook } = await import("../src/claude-model.ts");
		console.log(
			JSON.stringify(await readClaudeModelHook(command === "claude-invoke")),
		);
	} else if (command === "notice") {
		// Session-start notice. With --hook claude it never fails and prints only a
		// SessionStart hook's user-facing systemMessage (or nothing).
		if (positionals.length !== 1)
			throw new Error(
				"Usage: agent-profiles notice [--hook claude] [--root <directory>] [--store <directory>] [--json]",
			);
		for (const option of seen)
			if (!["root", "store", "json", "hook"].includes(option))
				throw new Error(`--${option} is not supported by notice`);
		if (values.hook !== undefined && values.hook !== "claude")
			throw new Error("--hook: only claude is supported");
		const run = () =>
			updateNotice({
				root: realpathSync(values.root ?? findRoot()),
				storeRoot: values.store,
			});
		if (values.hook === "claude") {
			let input = "";
			try {
				input = stdin.isTTY ? "" : readFileSync(0, "utf8");
			} catch {}
			const output = claudeHookOutput(input, run);
			if (output) console.log(output);
		} else {
			const result = run();
			console.log(
				values.json
					? JSON.stringify(result, null, 2)
					: result.lines.join("\n") || `No notice (${result.reason}).`,
			);
		}
	} else if (command === "sessions") {
		// #38 phase 7: machine-local session records (read-only).
		if (positionals.length !== 1)
			throw new Error(
				"Usage: agent-profiles sessions [--root <directory>] [--all] [--limit <n>] [--json] [--share]",
			);
		for (const option of seen)
			if (!["root", "json", "limit", "all", "share"].includes(option))
				throw new Error(`--${option} is not supported by sessions`);
		const limit = values.limit === undefined ? 20 : Number(values.limit);
		if (!Number.isInteger(limit) || limit < 1)
			throw new Error("--limit expects a positive whole number");
		const { formatSessions, listSessions, sessionSummary } = await import(
			"../src/sessions.ts"
		);
		const result = listSessions({
			root: values.all ? undefined : realpathSync(values.root ?? findRoot()),
			limit,
		});
		console.log(
			values.share
				? JSON.stringify(sessionSummary(result), null, 2)
				: values.json
					? JSON.stringify(result, null, 2)
					: formatSessions(result),
		);
	} else if (contributing) {
		if (
			positionals.length !== 3 ||
			[...seen].some(
				(k) => !["issues", "root", "json", "route", "evidence"].includes(k),
			)
		)
			throw new Error(contributionHelp);
		if (positionals[2] === "-" && stdin.isTTY)
			throw new Error(`Pipe an observation to stdin.\n${contributionHelp}`);
		const { contribute, formatContribution } = await import(
			"../src/contributor-workflow.ts"
		);
		const result = contribute(
			values.root ?? process.cwd(),
			readReport(positionals[2] === "-" ? 0 : positionals[2], "feedback"),
			{
				route: values.route,
				issues: values.issues,
				evidence:
					values.evidence === undefined
						? undefined
						: readReport(values.evidence, "contributor evidence"),
			},
		);
		console.log(
			values.json
				? JSON.stringify(result, null, 2)
				: formatContribution(result),
		);
	} else if (command === "maintain" && positionals[1] === "summary") {
		if (
			positionals.length !== 2 ||
			[...seen].some(
				(k) => !["root", "json", "apply", "expect", "check"].includes(k),
			)
		)
			throw new Error(
				"Usage: maintain summary [--root <directory>] [--check | --apply --expect <digest>] [--json]",
			);
		const { maintainSummary } = await import("../src/maintain-summary.ts");
		const result = maintainSummary(values.root ?? process.cwd(), values);
		console.log(
			values.json
				? JSON.stringify(result, null, 2)
				: values.check
					? "README summary matches."
					: result.block +
						"\n" +
						(result.applied
							? "Updated README.md"
							: result.changed
								? `Apply with --apply --expect ${result.digest}`
								: "No changes."),
		);
	} else if (command === "maintain" && positionals[1] === "bootstrap") {
		if (
			positionals.length !== 3 ||
			[...seen].some((k) => !["root", "json", "git-history"].includes(k))
		)
			throw new Error(
				"Usage: agent-profiles maintain bootstrap <path/to/SKILL.md> [--git-history] [--root <directory>] [--json]",
			);
		const { bootstrapSpecification, formatBootstrap } = await import(
			"../src/maintain.ts"
		);
		const packet = bootstrapSpecification(
			values.root ?? process.cwd(),
			positionals[2],
			values["git-history"],
		);
		console.log(
			values.json ? JSON.stringify(packet, null, 2) : formatBootstrap(packet),
		);
	} else if (command === "maintain" && positionals[1] === "guidance") {
		if (
			positionals.length !== 3 ||
			[...seen].some((k) => !["issues", "root", "json"].includes(k))
		)
			throw new Error(
				"Usage: agent-profiles maintain guidance <topic> [--issues <issues.json>] [--root <directory>] [--json]",
			);
		const { guidance, formatGuidance } = await import(
			"../src/contribution-guidance.ts"
		);
		const result = guidance(
			values.root ?? process.cwd(),
			positionals[2],
			values.issues,
		);
		console.log(
			values.json ? JSON.stringify(result, null, 2) : formatGuidance(result),
		);
	} else if (command === "maintain" && positionals[1] === "review") {
		if (
			!values.implementation ||
			positionals.length > 3 ||
			[...seen].some(
				(k) =>
					![
						"root",
						"json",
						"implementation",
						"history",
						"context",
						"domain",
						"domain-base",
						"expand-domain",
						"decision",
						"original",
						"policy",
					].includes(k),
			)
		)
			throw new Error(
				"Usage: agent-profiles maintain review [SPECIFICATION.md] --implementation <directory> [--original <path/to/SKILL.md>] [--policy <file>] [--history <file.json>] [--context <file.json>] [--domain <map.json> [--domain-base <reviewed-directory> [--expand-domain <link-number>]]] [--decision <file.md> ...] [--root <directory>] [--json]",
			);
		const { implementationReview, formatImplementationReview } = await import(
			"../src/implementation-review.ts"
		);
		const packet = implementationReview(
			values.root ?? process.cwd(),
			values.implementation,
			positionals[2],
			values.history,
			values.original,
			values.policy,
			values.context,
			values.decision,
			values.domain,
			values["domain-base"],
			values["expand-domain"] === undefined
				? undefined
				: Number(values["expand-domain"]),
		);
		console.log(
			values.json
				? JSON.stringify(packet, null, 2)
				: formatImplementationReview(packet),
		);
		if (!packet.structural.complete) process.exitCode = 1;
	} else if (command === "maintain" && positionals[1] === "verify") {
		if (
			positionals.length > 3 ||
			[...seen].some(
				(k) =>
					![
						"root",
						"json",
						"implementation",
						"policy",
						"trusted-base",
					].includes(k),
			)
		)
			throw new Error(
				"Usage: agent-profiles maintain verify [SPECIFICATION.md] [--implementation <directory> [--policy <file> | --trusted-base <directory>]] [--root <directory>] [--json]",
			);
		const { verifySpecification, formatVerification } = await import(
			"../src/skill-verification.ts"
		);
		const root = values.root ?? process.cwd();
		if (values.implementation !== undefined) {
			const { verifyImplementation, verifySubmission, formatImplementation } =
				await import("../src/implementation-verification.ts");
			const report = values["trusted-base"]
				? verifySubmission(
						root,
						values.implementation,
						positionals[2],
						values["trusted-base"],
					)
				: verifyImplementation(
						root,
						values.implementation,
						verifySpecification(root, positionals[2]),
						undefined,
						{ policy: values.policy },
					);
			console.log(
				values.json
					? JSON.stringify(report, null, 2)
					: formatImplementation(report),
			);
			if (!report.complete) process.exitCode = 1;
		} else {
			const spec = verifySpecification(root, positionals[2]);
			console.log(
				values.json ? JSON.stringify(spec, null, 2) : formatVerification(spec),
			);
			if (!spec.complete) process.exitCode = 1;
		}
	} else if (command === "maintain" && positionals[1] === "author-skill") {
		if (
			positionals.length > 3 ||
			(positionals.length === 3 && positionals[2] !== "remove") ||
			[...seen].some((k) => !["root", "apply", "json"].includes(k))
		)
			throw new Error(
				"Usage: agent-profiles maintain author-skill [remove] [--root <directory>] [--apply] [--json]",
			);
		const { authorSkill } = await import("../src/maintain.ts");
		const result = authorSkill(
			values.root ?? process.cwd(),
			positionals[2] === "remove",
			!!values.apply,
		);
		console.log(
			values.json
				? JSON.stringify(result, null, 2)
				: [
						result.applied
							? "Applied."
							: "Preview only. Repeat with --apply to write changes.",
						...result.files.map((f) => `${f.action} ${f.file}`),
						...(!result.files.length ? ["No changes."] : []),
					].join("\n"),
		);
	} else if (command === "maintain") {
		if (
			positionals[1] !== "init" ||
			positionals.length > 3 ||
			[...seen].some(
				(k) => !["root", "json", "apply", "expect", "summary"].includes(k),
			)
		)
			throw new Error(
				"Usage: agent-profiles maintain init [targets.json] [--summary] [--root <directory>] [--apply --expect <digest>] [--json]",
			);
		const { maintainInit, formatMaintenance } = await import(
			"../src/maintain.ts"
		);
		const result = maintainInit({
			root: values.root ?? process.cwd(),
			targets: positionals[2],
			summary: values.summary,
			apply: values.apply,
			expect: values.expect,
		});
		console.log(
			values.json ? JSON.stringify(result, null, 2) : formatMaintenance(result),
		);
	} else if (command === "drift" && positionals[1] === "reconcile") {
		if (
			!values.baseline ||
			!values.domain ||
			!values["domain-spec"] ||
			positionals.length > 3 ||
			[...seen].some(
				(k) =>
					![
						"baseline",
						"domain",
						"domain-spec",
						"root",
						"apply",
						"expect",
						"json",
					].includes(k),
			)
		)
			throw new Error(
				"Usage: drift reconcile [decisions.json] --baseline DIR --domain MAP --domain-spec SPEC [--apply --expect DIGEST]",
			);
		const { reconcile } = await import("../src/domain-reconcile.ts");
		const result = reconcile(
			values.root ?? process.cwd(),
			values.baseline,
			{ map: values.domain, specification: values["domain-spec"] },
			positionals[2]
				? readReport(positionals[2], "maintainer decisions")
				: undefined,
			values.apply,
			values.expect,
		);
		console.log(JSON.stringify(result, null, 2));
	} else if (command === "drift" && positionals[1] === "triage") {
		if (positionals.length !== 2)
			throw new Error(
				"Usage: agent-profiles drift triage [--baseline <directory> [--domain <map.json> --domain-spec <path>]] [--previous <directory>] [--policy <file.json>] [--root <directory>] [--json]",
			);
		const { triageDrift, formatTriage } = await import(
			"../src/drift-triage.ts"
		);
		const report = triageDrift(
			values.root ?? process.cwd(),
			values.baseline,
			values.policy ? readReport(values.policy, "triage policy") : {},
			values.previous,
			values.domain && values["domain-spec"]
				? { map: values.domain, specification: values["domain-spec"] }
				: undefined,
		);
		console.log(
			values.json ? JSON.stringify(report, null, 2) : formatTriage(report),
		);
	} else if (command === "drift" && positionals.length > 1) {
		const [, action, file] = positionals;
		if (
			!file ||
			positionals.length !== 3 ||
			!["feedback", "review", "evidence"].includes(action) ||
			values.baseline !== undefined
		)
			throw new Error(
				"Usage: agent-profiles drift <feedback|review|evidence> <file.json> [--root <directory>] [--json]",
			);
		const {
			draftFeedback,
			prepareReview,
			formatReview,
			reviewSummary,
			formatSummary,
		} = await import("../src/skill-feedback.ts");
		const root = values.root ?? process.cwd();
		const input = readReport(file, "feedback");
		if (action === "feedback")
			console.log(
				JSON.stringify(draftFeedback(root, input, values.canonical), null, 2),
			);
		else if (action === "evidence") {
			const { executionTemplate } = await import(
				"../src/contributor-evidence.ts"
			);
			const { evidence } = prepareReview(root, input);
			console.log(JSON.stringify(executionTemplate(evidence), null, 2));
		} else {
			const evidence =
				values.evidence === undefined
					? undefined
					: readReport(values.evidence, "contributor evidence");
			const review = prepareReview(root, input, {
				evidence,
				optedIn: values["contributor-opt-in"],
			});
			if (values.summary) {
				const summary = reviewSummary(review, values["personal-variant"]);
				console.log(
					values.json
						? JSON.stringify(summary, null, 2)
						: formatSummary(summary),
				);
			} else
				console.log(
					values.json ? JSON.stringify(review, null, 2) : formatReview(review),
				);
		}
	} else if (command === "drift") {
		if (positionals.length !== 1)
			throw new Error(
				"Usage: agent-profiles drift [--root <directory>] [--baseline <directory>] [--json]",
			);
		const { skillDrift, formatDrift } = await import("../src/skill-drift.ts");
		const rows = skillDrift(values.root ?? process.cwd(), values.baseline);
		console.log(
			values.json ? JSON.stringify(rows, null, 2) : formatDrift(rows),
		);
	} else if (command === "outdated" || command === "update") {
		const update = command === "update";
		if (positionals.length !== (update ? 3 : 1))
			throw new Error(
				update
					? "Usage: agent-profiles update <binding> <version|@namespace/name@version|pin:version|inherit> --model <id> --role <id> --host <id> [--apply [--expect <previewDigest>]] [--require-evidence] [--root <directory>] [--store <directory>] [--json]"
					: "Usage: agent-profiles outdated [--check | --upstream] [--model <id>] [--role <id>] [--host <id>] [--root <directory>] [--store <directory>] [--json]",
			);
		const allowed = [
			"root",
			"store",
			"json",
			"model",
			"role",
			"host",
			...(update
				? ["apply", "require-evidence", "expect"]
				: ["check", "upstream"]),
		];
		for (const option of seen)
			if (!allowed.includes(option))
				throw new Error(`--${option} is not supported by ${command}`);
		if ((values.role?.length ?? 0) > 1)
			throw new Error(`${command} accepts one --role`);
		const root = realpathSync(values.root ?? findRoot());
		const print = (result: unknown, text: () => string) =>
			console.log(values.json ? JSON.stringify(result, null, 2) : text());
		if (!update && values.check) {
			// For CI and scheduled jobs: exit 1 when something is actionable.
			const summary = updateSummary({
				root,
				storeRoot: values.store,
				level: noticeLevel(),
			});
			print(summary, () =>
				summary.lines.length
					? summary.lines.join("\n")
					: "No library updates for this project.",
			);
			if (summary.actionable.length) process.exitCode = 1;
		} else if (!update) {
			const result = outdatedPins({
				root,
				storeRoot: values.store,
				filter: {
					model: values.model,
					role: values.role?.[0],
					host: values.host,
				},
			});
			if (values.upstream) {
				const { discoverUpstream, formatUpstream } = await import(
					"../src/upstream.ts"
				);
				const upstream = await discoverUpstream(result.pins, values.store);
				print(
					{ ...result, upstream },
					() => `${formatOutdated(result)}\n\n${formatUpstream(upstream)}`,
				);
			} else print(result, () => formatOutdated(result));
		} else {
			const input = {
				root,
				storeRoot: values.store,
				binding: positionals[1],
				version: positionals[2],
				assignment: {
					role: values.role?.[0] as string,
					model: values.model as string,
					host: values.host as string,
				},
				requireEvidence: values["require-evidence"] === true,
				expect: values.expect,
			};
			if (values.expect !== undefined && !values.apply)
				throw new Error("--expect is only supported with --apply");
			if (values.apply)
				await confirmWithoutKey(
					root,
					`update ${input.binding} ${input.version}`,
					() => previewUpdate(input).previewDigest.slice(0, 8),
				);
			const result = values.apply ? applyUpdate(input) : previewUpdate(input);
			print(result, () => formatUpdate(result));
		}
	} else if (command === "source") {
		for (const flag of seen)
			if (flag !== "json" && !(flag === "root" && positionals[1] === "preview"))
				throw new Error(`--${flag} is not supported by source`);
		const { runSource, formatSources } = await import("../src/sources.ts");
		const result = await runSource(
			positionals.slice(1),
			undefined,
			undefined,
			values.root,
		);
		console.log(
			values.json ? JSON.stringify(result, null, 2) : formatSources(result),
		);
		if (result.action === "refresh" && result.sources.some((row) => row.failed))
			process.exitCode = 1;
	} else if (command === "library") {
		const action = positionals[1];
		const shapes: Record<string, { count: number; options: string[] }> = {
			compare: {
				count: 3,
				options: [
					"host",
					"model",
					"role",
					"root",
					"review-root",
					"baseline",
					"store",
					"json",
					"feedback",
					"evidence",
				],
			},
			github: { count: 3, options: ["json", "query", "path"] },
			prepare: {
				count: 5,
				options: ["starter", "store", "json", "apply", "expect"],
			},
			"outcome-guide": { count: 4, options: ["json"] },
			"evaluation-summary": {
				count: 4,
				options: [
					"model",
					"json",
					"baseline",
					"include-claims",
					"include-outcomes",
					"include-maintainer-outcomes",
				],
			},
			preview: { count: 3, options: ["json", "query", "source-revision"] },
			list: { count: 2, options: ["store", "json", "type"] },
			search: { count: 3, options: ["store", "json"] },
			info: { count: 3, options: ["store", "json", "root"] },
			read: { count: 4, options: ["store", "json"] },
			lint: { count: 3, options: ["store", "json"] },
			approve: {
				count: 3,
				options: ["store", "json", "root", "key", "principal"],
			},
			evidence: {
				count: 3,
				options: ["store", "json", "root", "model", "role", "host"],
			},
			import: { count: 4, options: ["store", "json", "apply", "expect"] },
			publish: { count: 3, options: ["store", "json"] },
		};
		const shape = Object.hasOwn(shapes, action) ? shapes[action] : undefined;
		if (!shape || positionals.length !== shape.count)
			throw new Error(
				"Usage: agent-profiles library list [--type skill|instruction] | compare <skill-id> --host <id> --model <id> | github <owner/repo[#cursor:name|#claude:name][@commit]> [--query <text> | --path <skill-directory>] | prepare <directory> <skill> <github-tree-url> [--starter <fresh-project>] [--apply --expect <digest>] | evaluation-summary <directory> <evaluation-id> --model <executor> [--baseline <directory> [--include-claims | --include-outcomes | --include-maintainer-outcomes]] | preview <directory> [--query <text>] [--source-revision <label>] | search <text> | info <@namespace/name>[@<version>] [--root <directory>] | read <@namespace/name>@<version> <path> | lint <@namespace/name>@<version> | approve <@namespace/name>@<version> [--key <file>] [--principal <id>] [--root <directory>] | evidence <@namespace/name>[@<version>] [--model <id>] [--role <id>] [--host <id>] [--root <directory>] | import <@namespace/name>@<installed> <new-version> [--apply --expect <digest>] | publish <directory> [--store <directory>] [--json]",
			);
		for (const option of seen)
			if (!shape.options.includes(option))
				throw new Error(`--${option} is not supported by library ${action}`);
		const storeRoot = values.store;
		const print = (result: unknown, text: () => string) =>
			console.log(values.json ? JSON.stringify(result, null, 2) : text());
		if (action === "compare") {
			if (
				!values.host ||
				!values.model?.trim() ||
				(values.role?.length ?? 0) > 1
			)
				throw new Error(
					"Usage: library compare <skill-id> --host <id> --model <id> [--role <id>]",
				);
			if (
				(values.feedback !== undefined || values.evidence !== undefined) &&
				(!values.feedback || !values.evidence || !values["review-root"])
			)
				throw new Error(
					"Supply --review-root, --feedback and --evidence together",
				);
			const { comparePins, formatPins } = await import(
				"../src/consumer-verification.ts"
			);
			const result = comparePins({
				root: values.root ?? findRoot(),
				storeRoot,
				host: values.host,
				model: values.model,
				role: values.role?.[0],
				id: positionals[2],
				reviewRoot: values["review-root"],
				baseline: values.baseline,
				feedback: values.feedback
					? readReport(values.feedback, "feedback")
					: undefined,
				evidence: values.evidence
					? readReport(values.evidence, "execution evidence")
					: undefined,
			});
			print(result, () => formatPins(result));
		} else if (action === "github") {
			const { githubSkills, formatGithub } = await import(
				"../src/github-skills.ts"
			);
			const result = await githubSkills(
				positionals[2],
				values.query,
				values.path,
			);
			print(result, () => formatGithub(result));
		} else if (action === "prepare") {
			const { prepareSkills, formatPreparation } = await import(
				"../src/prepare-skills.ts"
			);
			const result = await prepareSkills({
				directory: positionals[2],
				id: positionals[3],
				source: positionals[4],
				starter: values.starter,
				storeRoot,
				apply: values.apply,
				expect: values.expect,
				confirm: () =>
					confirmWithoutKey(
						values.starter,
						"library prepare",
						() => positionals[3],
					),
			});
			print(result, () => formatPreparation(result));
		} else if (action === "outcome-guide") {
			const { outcomeGuide } = await import("../src/outcome-guide.ts");
			console.log(
				JSON.stringify(outcomeGuide(positionals[2], positionals[3]), null, 2),
			);
		} else if (action === "evaluation-summary") {
			const { evaluationSummary } = await import(
				"../src/evaluation-summary.ts"
			);
			const { previewSkills } = await import("../src/skill-preview.ts");
			const name = positionals[3];
			console.log(
				JSON.stringify(
					evaluationSummary(
						previewSkills(positionals[2], name, undefined, "evaluation"),
						name,
						values.model,
						values.baseline,
						values["include-claims"],
						values["include-outcomes"],
						values["include-maintainer-outcomes"],
					),
					null,
					2,
				),
			);
		} else if (action === "preview") {
			const { previewSkills, formatPreview } = await import(
				"../src/skill-preview.ts"
			);
			const result = previewSkills(
				positionals[2],
				values.query,
				values["source-revision"],
			);
			print(result, () => formatPreview(result));
		} else if (action === "list") {
			const result = listLibrary({
				storeRoot,
				type: values.type as "skill" | "instruction" | undefined,
			});
			print(result, () => formatLibrary(result));
		} else if (action === "search") {
			const result = searchLibrary({ storeRoot, text: positionals[2] });
			print(result, () => formatLibrary(result));
		} else if (action === "import") {
			const { importUpstream, formatImport } = await import(
				"../src/upstream-import.ts"
			);
			const result = await importUpstream({
				spec: positionals[2],
				version: positionals[3],
				storeRoot,
				apply: values.apply,
				expect: values.expect,
				confirm: () =>
					confirmWithoutKey(
						undefined,
						"library import",
						() => `${positionals[2]} → ${positionals[3]}`,
					),
			});
			print(result, () => formatImport(result));
		} else if (action === "approve") {
			const spec = positionals[2];
			const split = spec.lastIndexOf("@");
			if (split <= 0)
				throw new Error(
					"library approve needs an exact version: <@namespace/name>@<version>",
				);
			const { approvePackage, formatApproval } = await import(
				"../src/approvals.ts"
			);
			const result = approvePackage({
				root: realpathSync(values.root ?? findRoot()),
				storeRoot,
				name: spec.slice(0, split),
				version: spec.slice(split + 1),
				key: values.key,
				principal: values.principal,
			});
			print(result, () => formatApproval(result));
		} else if (action === "lint") {
			const spec = positionals[2];
			const split = spec.lastIndexOf("@");
			if (split <= 0)
				throw new Error(
					"library lint needs an exact version: <@namespace/name>@<version>",
				);
			const { lintLibraryVersion } = await import("../src/library.ts");
			const { formatLint } = await import("../src/lint.ts");
			const result = lintLibraryVersion({
				storeRoot,
				name: spec.slice(0, split),
				version: spec.slice(split + 1),
			});
			print(result, () =>
				[
					`${result.name}@${result.version} sha256 ${result.sha256}`,
					...formatLint(result.findings),
				].join("\n"),
			);
		} else if (action === "read") {
			const spec = positionals[2];
			const split = spec.lastIndexOf("@");
			if (split <= 0)
				throw new Error(
					"library read needs an exact version: <@namespace/name>@<version> <path>",
				);
			const result = readLibraryFile({
				storeRoot,
				name: spec.slice(0, split),
				version: spec.slice(split + 1),
				path: positionals[3],
			});
			if (values.json) console.log(JSON.stringify(result, null, 2));
			else if (result.encoding === "utf8") process.stdout.write(result.text);
			else console.log(formatLibraryFile(result));
		} else if (action === "info" || action === "evidence") {
			// "@ns/name@1.2.3": the version follows the last "@" after the scope.
			const spec = positionals[2];
			const split = spec.lastIndexOf("@");
			const [name, version] =
				split > 0
					? [spec.slice(0, split), spec.slice(split + 1)]
					: [spec, undefined];
			const root =
				values.root === undefined ? undefined : realpathSync(values.root);
			if (action === "info") {
				const result = libraryInfo({ storeRoot, name, version, root });
				print(result, () => formatLibraryInfo(result));
			} else {
				if ((values.role?.length ?? 0) > 1)
					throw new Error("library evidence accepts one --role");
				const result = libraryEvidence({
					storeRoot,
					name,
					version,
					root,
					filter: {
						model: values.model,
						role: values.role?.[0],
						host: values.host,
					},
				});
				print(result, () => formatLibraryEvidence(result));
			}
		} else {
			await confirmWithoutKey(undefined, "library publish", () => {
				const { manifest } = readPackage({ root: positionals[2] });
				return `${manifest.package.name}@${manifest.package.version}`;
			});
			const result = publishPackage({
				storeRoot,
				sourceDirectory: positionals[2],
			});
			const { formatLint } = await import("../src/lint.ts");
			print(result, () =>
				[
					`${result.status === "reused" ? "Already in the library" : "Published"}: ${result.identity.name}@${result.identity.version} sha256 ${result.sha256}`,
					...formatLint(result.lint),
				].join("\n"),
			);
		}
	} else {
		if (command === "preset") {
			if (
				positionals.length !== 3 ||
				!["inspect", "import", "export"].includes(positionals[1])
			)
				throw new Error(
					"Usage: agent-profiles preset <inspect|import|export> <directory>",
				);
		} else if (command === "revision") {
			if (positionals.length !== 3 || positionals[1] !== "record")
				throw new Error(
					"Usage: revision record <manifest-file> [--root <directory>] [--store <directory>] [--json]",
				);
			for (const option of seen)
				if (!["root", "store", "json"].includes(option))
					throw new Error(`--${option} is not supported by revision record`);
		} else if (command === "migrate") {
			const action = positionals[1];
			const counts: Record<string, number[]> = {
				start: [2],
				status: [2, 3],
				abandon: [3],
				propose: [4],
				proposals: [3],
				accept: [4],
				reject: [4],
				candidate: [4],
				plan: [4],
				results: [4],
				report: [3],
				preview: [3],
				promote: [3],
			};
			if (
				!Object.hasOwn(counts, action) ||
				!counts[action].includes(positionals.length)
			)
				throw new Error(
					"Usage: migrate start | status [id] | abandon <id> --reason <text> | propose <id> <proposal-file> | proposals <id> | accept <id> <proposal-id> | reject <id> <proposal-id> --reason <text> | candidate <id> <candidate-file> | plan <candidate-id> <plan-file> | results <plan-id> <result-file> | report <result-id> | preview <decision-file> | promote <decision-file>; provider execution is not implemented",
				);
			const allowed =
				action === "start"
					? ["root", "store", "role", "model", "host", "sharing", "json"]
					: [
							"root",
							"json",
							...(action === "proposals" ? [] : ["store"]),
							...(["abandon", "reject"].includes(action) ? ["reason"] : []),
						];
			for (const option of seen)
				if (!allowed.includes(option))
					throw new Error(`--${option} is not supported by migrate ${action}`);
		} else if (packageCommands.includes(command)) {
			// packageCommands lists exactly these commands.
			const count = (
				{
					add: 2,
					install: 1,
					stamp: 1,
					verify: 2,
					diff: 3,
					materialize: 2,
				} as Record<string, number>
			)[command];
			if (positionals.length !== count)
				throw new Error(
					`Usage: ${command} accepts exactly ${count - 1} positional argument(s)${command === "diff" ? ": two digests, before and after" : ""}`,
				);
		} else if (
			positionals.length !== 1 ||
			![
				"inspect",
				"init",
				"configure",
				"skills",
				"doctor",
				"uninstall",
				"resolve",
				"proof",
				"visualize",
			].includes(command)
		)
			throw new Error(
				"Choose one command: inspect, register, unregister, init, configure, skills, doctor, uninstall, resolve, preset, proof, visualize, add, install, stamp, verify, diff, materialize, library, maintain, drift, outdated, update, notice, claude-model, claude-invoke, gemini-hook, mcp, sessions",
			);
		if (values.package !== undefined && command !== "init")
			throw new Error("--package is only supported by init");
		if (values["record-session"] && command !== "resolve")
			throw new Error("--record-session is only supported by resolve");
		if ((values.mcp || values["no-mcp"]) && command !== "init")
			throw new Error("--mcp and --no-mcp are only supported by init");
		if (values.mcp && values["no-mcp"])
			throw new Error("Choose --mcp or --no-mcp, not both");
		if (values.agent && command !== "init")
			throw new Error("--agent is only supported by init");
		if (values["delete-config"] && command !== "uninstall")
			throw new Error("--delete-config is only supported by uninstall");
		if (
			(values.sharing !== undefined || values.reason !== undefined) &&
			command !== "migrate"
		)
			throw new Error("--sharing and --reason are only supported by migrate");
		const resolving = ["resolve", "proof", "visualize", "stamp"].includes(
			command,
		);
		if (
			values.role &&
			!resolving &&
			command !== "preset" &&
			command !== "migrate"
		)
			throw new Error(
				"--role is only supported by preset, resolve, proof, visualize, stamp, or migrate start",
			);
		if (resolving && (values.role?.length ?? 0) > 1)
			throw new Error(`${command} accepts one --role`);
		if (command === "migrate" && (values.role?.length ?? 0) > 1)
			throw new Error("migrate start accepts one --role");
		if (
			(values.model !== undefined ||
				values.family !== undefined ||
				values.skill) &&
			!resolving &&
			command !== "migrate"
		)
			throw new Error(
				"--model, --family, and --skill are only supported by resolve, proof, or visualize",
			);
		if (
			values.host !== undefined &&
			!["resolve", "proof", "stamp", "migrate", "visualize"].includes(command)
		)
			throw new Error(
				"--host is only supported by resolve, proof, visualize, stamp, or migrate start",
			);
		if (
			values["identity-source"] !== undefined &&
			!["resolve", "stamp"].includes(command)
		)
			throw new Error(
				"--identity-source is only supported by resolve or stamp",
			);
		if (
			values.json &&
			!["inspect", "resolve", "proof", "skills", ...packageCommands].includes(
				command,
			)
		)
			throw new Error(
				"--json is only supported by inspect, resolve, proof, skills, or package commands",
			);
		if (values.source && !["add", "install"].includes(command))
			throw new Error("--source is only supported by add or install");
		if ((values.offline || values["frozen-lockfile"]) && command !== "install")
			throw new Error(
				"--offline and --frozen-lockfile are only supported by install",
			);
		if (
			(values.adapter !== undefined ||
				values.surface !== undefined ||
				values["output-root"] !== undefined ||
				values.destination !== undefined ||
				values["protect-root"]) &&
			command !== "materialize"
		)
			throw new Error(
				"--adapter, --surface, --output-root, --destination, and --protect-root are only supported by materialize",
			);
		if (values.store !== undefined && !values.store.trim())
			throw new Error("--store requires a directory");
		if (values.store !== undefined && command === "uninstall")
			throw new Error(
				"--store is only supported by commands using package or stamp context",
			);
		if (command === "add" && values.source?.length !== 1)
			throw new Error(
				"--source requires exactly one local directory and may not repeat",
			);
		if (
			command === "add" &&
			!/^@[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*@(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(
				positionals[1],
			)
		)
			throw new Error(
				"package identity: expected @namespace/name@exact-version",
			);
		if (["verify", "diff", "materialize"].includes(command)) {
			for (const digest of positionals.slice(1))
				if (!/^[0-9a-f]{64}$/.test(digest))
					throw new Error(
						"digest: expected 64 lowercase hexadecimal characters",
					);
		}
		if (command === "materialize") {
			if (
				values.adapter === "harness2-tree" &&
				!["codex", "opencode"].includes(values.surface ?? "")
			)
				throw new Error("harness2-tree requires --surface codex|opencode");
			if (values.adapter !== "harness2-tree" && values.surface !== undefined)
				throw new Error("--surface requires --adapter harness2-tree");
			for (const name of ["adapter", "output-root", "destination"] as const)
				if (values[name] === undefined || !values[name].trim())
					throw new Error(
						`--${name} is required for materialize${name === "adapter" ? "; use filesystem-v1" : ""}`,
					);
		}
		if (
			(values.external || values.sources !== undefined) &&
			!["inspect", "skills", "configure", "doctor"].includes(command)
		)
			throw new Error(
				"--external and --sources are only supported by inspect, skills, configure, or doctor",
			);
		if (values.sources !== undefined && !values.sources.trim())
			throw new Error("--sources requires a file");
		const discoveryOptions = {
			external: values.external || values.sources !== undefined,
			sourceOptions:
				values.sources === undefined
					? undefined
					: { sourcesFile: values.sources },
		};
		if (values.edit && command !== "visualize")
			throw new Error("--edit is only supported by visualize");
		if (
			values.ui !== undefined &&
			(command !== "visualize" || !["auto", "builtin"].includes(values.ui))
		)
			throw new Error(
				"--ui requires auto or builtin and is only supported by visualize",
			);
		if (
			values.port !== undefined &&
			(command !== "visualize" || !/^\d+$/.test(values.port))
		)
			throw new Error(
				"--port requires an integer from 0 to 65535 and is only supported by visualize",
			);
		if (
			values.contents &&
			!(command === "preset" && positionals[1] === "inspect") &&
			!(["resolve", "proof"].includes(command) && values.json)
		)
			throw new Error(
				"--contents requires preset inspect, or resolve or proof with --json",
			);
		if (values.root !== undefined && !values.root.trim())
			throw new Error("--root requires a directory");
		let target = values.root;
		if (
			target === undefined &&
			(["add", "verify", "diff", "revision"].includes(command) ||
				(command === "migrate" && positionals[1] === "report"))
		)
			target = process.cwd();
		if (target === undefined) {
			try {
				target = findRoot();
			} catch (error) {
				if (
					command !== "inspect" &&
					(command !== "preset" || positionals[1] !== "inspect")
				)
					throw error;
				target = process.cwd();
			}
		}
		const root = realpathSync(target);
		const storeRoot = values.store;
		const selectors = {
			root,
			storeRoot,
			host: values.host,
			model: values.model,
			family: values.family,
			// resolveCore rejects anything but host, host-stated or user.
			identitySource: values[
				"identity-source"
			] as ResolveOptions["identitySource"],
			role: values.role?.[0],
			skills: values.skill,
		};
		const report = (result: unknown, label: string) =>
			console.log(
				values.json
					? JSON.stringify(result, null, 2)
					: `${display(label)}\n${JSON.stringify(result, null, 2).replace(/[\x7f-\x9f]/g, " ")}`,
			);
		if (
			!(command === "proof" && values.json) &&
			command !== "resolve" &&
			command !== "inspect" &&
			!(command === "skills" && values.json) &&
			!packageCommands.includes(command)
		)
			console.log(`Agent Profiles\nRepository: ${root}`);
		if (command === "revision") {
			report(
				retainRevisionManifest({ storeRoot, manifestFile: positionals[2] }),
				"Revision metadata recorded (declarations only)",
			);
		} else if (command === "migrate") {
			let result: unknown;
			switch (positionals[1]) {
				case "start":
					result = startMigration({
						root,
						storeRoot,
						role: values.role?.[0],
						model: values.model,
						host: values.host,
						sharing: values.sharing,
					});
					break;
				case "status":
					result = migrationStatus({ root, id: positionals[2] });
					break;
				case "abandon":
					result = abandonMigration({
						root,
						id: positionals[2],
						reason: values.reason,
					});
					break;
				case "propose":
					result = proposeMigration({
						root,
						storeRoot,
						id: positionals[2],
						proposalFile: positionals[3],
					});
					break;
				case "proposals":
					result = migrationProposals({ root, id: positionals[2] });
					break;
				case "accept":
					result = acceptMigrationProposal({
						root,
						storeRoot,
						id: positionals[2],
						proposalId: positionals[3],
					});
					break;
				case "reject":
					result = rejectMigrationProposal({
						root,
						storeRoot,
						id: positionals[2],
						proposalId: positionals[3],
						reason: values.reason,
					});
					break;
				case "candidate":
					result = publishMigrationCandidate({
						root,
						storeRoot,
						id: positionals[2],
						manifestFile: positionals[3],
					});
					break;
				case "plan":
					result = planMigrationEvaluation({
						root,
						storeRoot,
						candidateId: positionals[2],
						planFile: positionals[3],
					});
					break;
				case "results":
					result = importMigrationEvaluationResults({
						root,
						storeRoot,
						planId: positionals[2],
						resultFile: positionals[3],
					});
					break;
				case "report":
					result = migrationEvaluationReport({ storeRoot, id: positionals[2] });
					break;
				case "preview":
					result = previewMigrationPromotion({
						root,
						storeRoot,
						decisionFile: positionals[2],
					});
					break;
				case "promote":
					result = applyMigrationPromotion({
						root,
						storeRoot,
						decisionFile: positionals[2],
					});
					break;
			}
			const notes: Record<string, string> = {
				report: ` ${positionals[2]} — external claims; runtime unverified; promotion not authorized`,
				preview:
					" (read-only; nothing applied) — correctness is an external claim; runtime unverified",
				promote:
					" — exact evaluated tuple only; correctness is an external claim; runtime unverified",
			};
			report(
				result,
				`Migration ${positionals[1]}${notes[positionals[1]] ?? ""}`,
			);
		} else if (command === "add") {
			// Validated above: add takes exactly one --source.
			const sourceDirectory = rootPath(values.source?.[0], "source");
			const inspected = readPackage({ root: sourceDirectory });
			const identity = inspected.manifest.package;
			if (`${identity.name}@${identity.version}` !== positionals[1])
				throw new Error(
					"package identity mismatch: source manifest differs from supplied identity",
				);
			report(
				importPackage({
					sourceDirectory,
					storeRoot,
					expectedDigest: inspected.sha256,
				}),
				`Package ${positionals[1]}`,
			);
		} else if (command === "install") {
			// #71: the trust policy can refuse pinned versions before anything is written.
			const { refuseUntrusted, trustBlockers } = await import(
				"../src/approvals.ts"
			);
			const { declaredIdentities } = await import("../src/package-lock.ts");
			refuseUntrusted(
				trustBlockers({
					root,
					storeRoot,
					packages: declaredIdentities(root, storeRoot),
				}),
				"install",
			);
			installDependencies({
				root,
				storeRoot,
				sources,
				frozen: values["frozen-lockfile"],
				offline: values.offline,
			});
			report(
				{ lockState: "valid", installRequired: false },
				"Dependencies installed; lock valid",
			);
		} else if (command === "stamp") {
			report(createStamp(selectors), "Captured stamp");
		} else if (command === "verify") {
			const result = verifyStamp({ digest: positionals[1], storeRoot });
			report(result, `Stamp ${positionals[1]}`);
			if (
				!result.managedReproducible ||
				result.configuration?.configurationReproducible === false
			)
				process.exitCode = 1;
		} else if (command === "diff") {
			const result = diffStamps({
				before: positionals[1],
				after: positionals[2],
				storeRoot,
			});
			report(result, `Stamps ${positionals[1]} -> ${positionals[2]}`);
			if (!result.complete) process.exitCode = 1;
		} else if (command === "materialize") {
			const { claudeConfig, codexSkills } = defaultUserRoots();
			const receipt = materializeStamp({
				stampDigest: positionals[1],
				storeRoot,
				adapterId: values.adapter,
				adapterContractVersion: 1,
				options:
					values.surface === undefined ? {} : { surface: values.surface },
				destination: values.destination,
				outputRoot: values["output-root"],
				deniedRoots: [
					root,
					claudeConfig,
					codexSkills,
					...(values["protect-root"] ?? []),
				],
			});
			const unmapped = receipt.mappings.filter(
				(row: Untyped) => row.operation === "unmapped",
			);
			report(
				receipt,
				[
					`Materialized stamp ${positionals[1]}`,
					...unmapped.map(
						(row: Untyped) =>
							`Unmapped ${display(row.binding ?? row.source?.path ?? "source")}: ${display(row.reason)}`,
					),
				].join("\n"),
			);
		} else if (command === "inspect") {
			const result = inspectRepository({ root, ...discoveryOptions });
			console.log(
				values.json ? JSON.stringify(result, null, 2) : formatInventory(result),
			);
		} else if (command === "visualize") {
			const { server, url, ui } = await startVisualizer({
				root,
				host: values.host,
				storeRoot,
				port: values.port === undefined ? 0 : Number(values.port),
				model: values.model,
				family: values.family,
				role: values.role?.[0],
				skills: values.skill,
				allowEdits: values.edit,
				ui: values.ui === "builtin" ? "builtin" : "auto",
			});
			if (ui.kind === "app") {
				console.log(`Serving ${ui.name} ${ui.version} (${ui.directory})`);
				if (ui.warning) console.error(`Warning: ${ui.warning}`);
			} else
				console.log(
					`Serving the built-in page${ui.note ? ` (${ui.note})` : ""}`,
				);
			console.log(
				`Context explorer: ${url}\nOpen this local URL in your browser. ${values.edit ? "Edits from the page write your configuration and refresh locks" : "Read-only"}; press Ctrl+C to stop.`,
			);
			const stop = () => {
				server.close();
				server.closeAllConnections();
			};
			process.once("SIGINT", stop);
			process.once("SIGTERM", stop);
		} else if (command === "resolve") {
			const result =
				stdin.isTTY && stdout.isTTY && !values.json
					? await resolveInteractive(selectors, async (message) =>
							/^y(es)?$/i.test((await question(`${message} [y/N] `)).trim()),
						)
					: resolveInstructions(selectors);
			if (values["record-session"]) {
				const { createSessionRecorder } = await import("../src/sessions.ts");
				const { ownVersion } = await import("../src/install.ts");
				createSessionRecorder({
					source: "cli",
					agentProfiles: ownVersion,
				}).record("cli", { ...selectors, root }, result);
			}
			console.log(
				values.json
					? JSON.stringify(resolutionOutput(result, values.contents), null, 2)
					: formatContext(
							result,
							storeRoot === undefined
								? undefined
								: { root, storeRoot: rootPath(storeRoot, "store") },
						),
			);
		} else if (command === "proof") {
			const result = resolveInstructions({
				root,
				storeRoot,
				host: values.host,
				model: values.model,
				family: values.family,
				role: values.role?.[0],
				skills: values.skill,
			});
			console.log(
				values.json
					? JSON.stringify(resolutionOutput(result, values.contents), null, 2)
					: formatProof(result),
			);
		} else if (command === "preset") {
			await runPreset({
				command: positionals[1],
				location: positionals[2],
				root,
				storeRoot,
				roles: values.role,
				contents: values.contents,
				ask: question,
			});
		} else if (command === "init") {
			let agents = values.agent;
			if (!agents) {
				const detected = detectAgents(root);
				if (detected.some((agent) => agent.installed)) {
					console.log(
						"Existing integrations: " +
							detected
								.filter((agent) => agent.installed)
								.map((agent) => agent.id)
								.join(", "),
					);
				}
				const defaults = detected
					.filter((agent) => agent.detected)
					.map((agent) => agent.id);
				const answer = await question(
					`Which coding agents? ${agentChoices}${defaults.length ? ` [${defaults.join(", ")}]` : ""}: `,
				);
				agents = answer.trim() ? answer.trim().split(/[\s,]+/) : defaults;
			}
			const result = install({
				root,
				agents,
				storeRoot,
				mcp: values.mcp ? true : values["no-mcp"] ? false : undefined,
			});
			for (const file of result.modified) console.log(`Updated ${file}`);
			if (!result.modified.length)
				console.log("Already installed. No changes required.");
			// The installer never writes host MCP configuration; it says what to add.
			for (const agent of result.agents.filter(
				(item) => item.mcp && agents?.includes(item.id),
			))
				for (const line of mcpSetupLines(root, agent.id)) console.log(line);
			console.log(
				`Configuration validated. Default profile: ${result.profile}; default role: ${result.role}.`,
			);
			// The block is only useful once its command runs; install the package when asked to.
			// An explicit --package always installs: a matching version string does not prove matching code.
			let { availability } = result;
			let spec = values.package;
			if (
				spec === undefined &&
				!availability.runnable &&
				stdin.isTTY &&
				stdout.isTTY
			) {
				console.log(`The bootstrap cannot run yet: ${availability.reason}.`);
				spec =
					(
						await question(
							`Install agent-profiles as a dev dependency now? Package spec or tarball [@guisam/agent-profiles@${result.ownVersion}], or "skip": `,
						)
					).trim() || `@guisam/agent-profiles@${result.ownVersion}`;
				if (spec === "skip") spec = undefined;
			}
			if (spec !== undefined) availability = installPackage(root, spec);
			const report = doctor(root, { storeRoot });
			for (const problem of report.bootstrap)
				console.error(`Bootstrap: ${problem}`);
			if (report.bootstrap.length) {
				console.error(
					"The bootstrap is not runnable yet. Fix the items above, then run agent-profiles doctor.",
				);
				process.exitCode = 1;
			} else
				console.log(
					`Bootstrap runnable with agent-profiles ${availability.version}. Run agent-profiles doctor to inspect the installation.`,
				);
		} else if (command === "configure") {
			await configureRoles({
				root,
				storeRoot,
				ask: question,
				...discoveryOptions,
			});
		} else if (command === "skills") {
			const found = discoverSkills(
				root,
				readConfiguration(root, { storeRoot }).configuration,
				discoveryOptions,
			);
			if (values.json) console.log(JSON.stringify(found, null, 2));
			else {
				for (const skill of found.skills)
					console.log(
						`${display(skill.id)} — ${display(skill.name ?? skill.id)}\n  ${display(skill.description ?? "(no description)")}\n  ` +
							(skill.package
								? `Package ${display(skill.package.name)}@${display(skill.package.version)}; ${display(skill.availability)}; ${display(skill.verification)}`
								: `${display(skill.source)}; ${display(skill.host ?? "instruction")}/${display(skill.scope ?? "repository")}; ${display(skill.availability ?? "local metadata")}; ${display(skill.path ?? "(host-provided)")}`) +
							`${skill.resources?.length ? `\n  Resources: ${skill.resources.map(display).join(", ")}` : ""}`,
					);
				for (const warning of found.warnings)
					console.log(`Inventory: ${display(warning)}`);
				console.log(
					"Metadata is not proof of host enablement or native invocation.",
				);
			}
		} else if (command === "doctor") {
			const result = doctor(root, { storeRoot });
			if (result.profile)
				console.log(
					`Default profile: ${result.profile}; default role: ${result.role}`,
				);
			for (const agent of result.agents)
				console.log(
					`${agent.name}: ${agent.installed ? `bootstrap installed${agent.mcp ? " with MCP handoff" : ""}` : "not installed"} (${agent.file})`,
				);
			for (const note of result.notes) console.log(note);
			// Three independent questions: is the configuration valid, can the bootstrap run, can each host satisfy each role?
			const section = (title: string, problems: string[], ok: string) => {
				console.log(
					`\n${title}: ${problems.length ? `${problems.length} problem${problems.length === 1 ? "" : "s"}` : ok}`,
				);
				for (const problem of problems) console.error(`  ${problem}`);
			};
			section("Configuration", result.errors, "valid");
			section(
				"Bootstrap availability",
				result.bootstrap,
				`runnable (agent-profiles ${result.availability.version})`,
			);
			section(
				"Host compatibility",
				result.capabilities,
				"no cross-host required-skill conflicts; native invocation not verified",
			);
			if (result.updates) {
				const { actionable, informational } = result.updates;
				console.log(
					`\nUpdates: ${actionable.length || informational ? `${actionable.length} actionable, ${informational} without evidence for their tuples; run agent-profiles outdated` : "none in the library"}`,
				);
				for (const line of actionable) console.log(`  ${line}`);
			}
			console.log(
				result.valid
					? result.notes.some((note) => note.startsWith("Task resources:"))
						? "\nAP routing is ready. Task resources need review."
						: "\nInstallation is ready."
					: "\nInstallation needs attention.",
			);
			if (discoveryOptions.external) {
				const found = discoverSkills(
					root,
					readConfiguration(root, { storeRoot }).configuration,
					discoveryOptions,
				);
				console.log(
					"\nExternal inventory (metadata only; native invocation unverified)",
				);
				for (const skill of found.skills.filter(
					(skill) => skill.host && skill.scope !== "project",
				))
					console.log(
						`  ${display(skill.id)}: ${display(skill.availability)} (${display(skill.host)}/${display(skill.scope)}; ${display(skill.path ?? "host-provided")})`,
					);
				for (const warning of found.warnings)
					console.log(`Inventory: ${display(warning)}`);
			}
			if (!result.valid) process.exitCode = 1;
		} else {
			let confirmed = false;
			if (values["delete-config"]) {
				confirmed =
					(await question(
						'Delete all user-authored files in .agent-profiles? Type "delete .agent-profiles" to confirm: ',
					)) === "delete .agent-profiles";
				if (!confirmed) throw new Error("Cancelled; no files changed");
			}
			const result = uninstall({
				root,
				deleteConfig: values["delete-config"],
				confirmed,
			});
			for (const file of result.modified) console.log(`Updated ${file}`);
			if (!result.modified.length)
				console.log("No managed integration blocks found.");
			console.log(
				result.configurationRetained
					? "Integration removed. Configuration retained in .agent-profiles/."
					: "Integration removed. No .agent-profiles/ directory remains.",
			);
		}
	}
} catch (error) {
	console.error(`Agent Profiles: ${display(errorMessage(error))}`);
	if (resolving) console.error(RESOLVE_INCOMPLETE);
	process.exitCode = 1;
}
