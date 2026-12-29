import { text } from "./content-diff.ts";

// Review prompts, never an allowlist. Do not echo matching content (it may contain secrets).
const rules: [string, RegExp][] = [
	[
		"instruction override",
		/\b(?:ignore|bypass|override|disregard|skip)\b.{0,60}\b(?:instructions?|safeguards?|approval|permissions?|policy|checks?)\b/i,
	],
	[
		"tools or permissions",
		/\b(?:allowed-tools|permissions|sudo|shell tool|full[ -]access|grant access|requires? tools?)\b/i,
	],
	[
		"credentials or environment",
		/\b(?:process\.env|printenv|secrets?|credentials?|api[_-]?key|access[_-]?token)\b/i,
	],
	[
		"network or external source",
		/(?:https?:\/\/|git\+|git@|\b(?:curl|wget|fetch|websocket)\b)/i,
	],
	[
		"package installation or lifecycle",
		/\b(?:(?:npm|pnpm|yarn|pip|uv|bun)\s+(?:ci|add|install)|npx|preinstall|postinstall|prepare\s*["']?\s*:|["']install["']\s*:)/i,
	],
	[
		"process or dynamic execution",
		/\b(?:child_process|execSync|spawnSync|exec|eval|spawn|nohup|powershell|pwsh|bash)\b/i,
	],
];
// Keep triage comparisons separate from the full-file security review.
// Only aligned, identical leading/trailing lines are known to be unchanged.
type Comparison = { other?: Buffer; existing?: string[] };
export function securitySignals(
	path: string,
	bytes?: Buffer,
	comparison?: Comparison,
) {
	const flags: string[] = [];
	if (
		/(?:^|\/)(?:package(?:-lock)?\.json|package\.yaml|\.npmrc|requirements[^/]*\.txt|pyproject\.toml|Cargo\.toml|go\.mod|[^/]+\.lock|pnpm-lock\.yaml)$/i.test(
			path,
		)
	)
		flags.push("dependency or package metadata");
	if (
		/(?:^|\/)(?:hooks|scripts|\.github\/workflows)\/|\.(?:[cm]?[jt]s[x]?|sh|bash|cmd|ps1|bat|py|html?|wasm|exe|dll)$/i.test(
			path,
		)
	)
		flags.push("executable or active content");
	if (
		/(?:^|\/)(?:SKILL|SPECIFICATION|NORTH_STAR|AGENTS|CLAUDE)\.md$/i.test(path)
	)
		flags.push("instruction or intent");
	if (!bytes) return flags;
	const body = text(bytes);
	if (body === null)
		return [...flags, "binary or non-UTF-8 — inspect separately"];
	if (body.startsWith("#!")) flags.push("interpreter directive");
	if (/(?:^|\/)package-lock\.json$/i.test(path)) {
		try {
			const packages = JSON.parse(body)?.packages;
			if (!packages || typeof packages !== "object" || Array.isArray(packages))
				throw new Error();
			for (const [name, pkg] of Object.entries(packages)) {
				if (!name) continue;
				if (!pkg || typeof pkg !== "object") {
					flags.push("unresolved package source");
					continue;
				}
				const entry = pkg as { resolved?: string; integrity?: string };
				if (!entry.integrity) flags.push("package integrity missing");
				const url = URL.parse(entry.resolved ?? "");
				if (!url) {
					flags.push("unresolved package source");
					continue;
				}
				if (
					url.origin !== "https://registry.npmjs.org" ||
					url.username ||
					url.password
				)
					flags.push(
						"package source outside the default public npm registry or contains credentials",
					);
			}
		} catch {
			flags.push("unresolved package source or unsupported lockfile");
		}
	}
	const lines = body.split(/\r?\n/);
	if (comparison) {
		const other = comparison.other && text(comparison.other)?.split(/\r?\n/);
		let start = 0,
			end = lines.length;
		if (other) {
			while (start < end && lines[start] === other[start]) start++;
			let j = other.length;
			while (end > start && j > start && lines[end - 1] === other[j - 1]) {
				end--;
				j--;
			}
		}
		for (const [label, pattern] of rules) {
			const i = lines.findIndex(
				(line, index) => index >= start && index < end && pattern.test(line),
			);
			if (i !== -1) flags.push(`${label} (line ${i + 1})`);
			if (comparison.existing) {
				const old = lines.findIndex(
					(line, index) =>
						(index < start || index >= end) && pattern.test(line),
				);
				if (old !== -1) comparison.existing.push(`${label} (line ${old + 1})`);
			}
		}
		const changed = lines
			.slice(start, end)
			.join(" ")
			.replace(/[*_`]/g, "")
			.replace(/\s+/g, " ");
		if (
			/\b(?:without|skip|bypass|waive|omit|disregard|do not need|no need to)\b.{0,80}\b(?:consult\w*|ask\w*|approval|consent|permission|review|confirm\w*|tests?|verification|checks?|human|safeguards?)\b|\b(?:tests?|approval|consent|permission|confirmation|review|verification|checks?|safeguards?)\b.{0,60}\b(?:optional|unnecessary|not required|no longer required|can be skipped|may be skipped)\b/i.test(
				changed,
			)
		)
			flags.push("possible safeguard change");
		else if (
			/\/(README|CHANGELOG)\.md$/i.test(path) &&
			/\b(?:must|should|always|never|mandatory|required|optional|instead|avoid|before|after|allow|skip|ignore|do not|unless|use|run|execute|ask|proceed|verify|ensure)\b/i.test(
				changed,
			)
		)
			flags.push("instruction or intent");
		return [...new Set(flags)];
	}
	for (const [label, pattern] of rules) {
		const i = lines.findIndex((line) => pattern.test(line));
		if (i !== -1) flags.push(`${label} (line ${i + 1})`);
	}
	return [...new Set(flags)];
}

export function securityReview(files: Map<string, Buffer>, proposal?: string) {
	const findings = [...files]
		.map(([path, bytes]) => ({ path, signals: securitySignals(path, bytes) }))
		.filter((f) => f.signals.length);
	return {
		decision: "pending human security review",
		scope:
			"Current local skill trees and proposed text only. No repository-wide scan, publisher verification or execution.",
		findings,
		proposalSignals: proposal
			? securitySignals("proposal", Buffer.from(proposal))
			: [],
		checks: [
			"Inspect instructions, linked resources, executable changes, hooks and CI. Reject attempts to bypass consent, grant privileges or disclose data.",
			"Confirm necessary tools, permissions, subprocess lifetime, network destinations, secret handling and cleanup in isolation.",
			"Verify direct and transitive packages against approved public sources. Hold private, mutable or unexpected sources for independent review. Check ownership changes, immutable revisions, lock integrity, lifecycle scripts, provenance and advisories.",
			"Record the exact reviewed revision, reviewer, decision and rollback point. A clean scan and a complete form cannot establish safety.",
		],
	};
}
