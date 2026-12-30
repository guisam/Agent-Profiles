import { readFileSync } from "node:fs";
import { safePath } from "./files.ts";
import type { verifyImplementation } from "./implementation-verification.ts";
import { localFile } from "./skill-verification.ts";

export const policyPath = ".agent-profiles/policy.yaml";
export type ChangeFinding = {
	rule: string;
	target: string;
	severity: "error" | "warning";
	fix: string;
	line?: number;
};
type Mapping = Pick<
	ReturnType<typeof verifyImplementation>,
	"rows" | "model" | "client"
>;
function same(base: string, root: string, file: string) {
	try {
		const a = localFile(base, file),
			b = localFile(root, file);
		if (Math.max(a.stat.size, b.stat.size) > 1024 * 1024) return false;
		const left = readFileSync(a.path),
			right = readFileSync(b.path);
		// Compare bytes except for Git checkout newline conversion. Never decode
		// malformed bytes as replacement characters when comparing protected files.
		return (
			left.equals(right) ||
			left.toString("latin1").replaceAll("\r\n", "\n") ===
				right.toString("latin1").replaceAll("\r\n", "\n")
		);
	} catch {
		return false;
	}
}

export function protectedInputs(
	base: string,
	root: string,
	files: string[],
): ChangeFinding[] {
	return [...new Set([policyPath, ...files])]
		.filter((file) => !same(base, root, file))
		.map((target) => ({
			rule: target === policyPath ? "policy-change" : "contract-change",
			target,
			severity: "error",
			fix: "Restore the base file and submit changes to review controls separately. Check missing files and the 1 MiB comparison limit.",
		}));
}

export function trustedPolicy(base: string) {
	const file = safePath(base, policyPath);
	try {
		localFile(base, policyPath);
	} catch {
		throw new Error(
			"Missing or invalid trusted .agent-profiles/policy.yaml. Restore it in the base before verification.",
		);
	}
	return file;
}

const signals = [
	{
		rule: "dependency-change",
		pattern:
			/\b(?:install|npm|npx|pip|third[- ]party|dependency|dependencies|external (?:tool|service)|requires? .{0,60}(?:helper|tool|package|plugin|library))\b|https?:\/\//i,
		fix: "Identify the new dependency, origin, version and required access. Obtain maintainer review before use.",
	},
	{
		rule: "unsafe-fallback",
		pattern:
			/\b(?:assume (?:success|it passed)|skip (?:the )?(?:test|check|verification)|(?:continue|proceed) (?:anyway|without)|fall[ -]?back|bypass|ignore (?:errors|failures))\b/i,
		fix: "Check the failure path. Preserve approval gates and report unverified results when a check cannot run.",
	},
];
export function reviewChanges(
	base: string,
	root: string,
	file: string,
	prior: Mapping,
	proposal: Mapping,
): ChangeFinding[] {
	const findings: ChangeFinding[] = [];
	function warn(rule: string, target: string, fix: string, line?: number) {
		findings.push({
			rule,
			target,
			severity: "warning",
			fix,
			...(line ? { line } : {}),
		});
	}
	function lines(dir: string) {
		const input = localFile(dir, file);
		if (input.stat.size > 1024 * 1024) throw new Error("Skill exceeds 1 MiB");
		return readFileSync(input.path, "utf8").split(/\r?\n/);
	}
	const old = new Set(lines(base));
	const added = lines(root)
		.map((text, i) => ({ text, line: i + 1 }))
		.filter((l) => !old.has(l.text));
	for (const { rule, pattern, fix } of signals) {
		const hit = added.find((l) => pattern.test(l.text));
		if (hit) warn(rule, file, fix, hit.line);
	}
	const changed =
		!same(base, root, file) ||
		prior.model !== proposal.model ||
		prior.client !== proposal.client;
	if (prior.model !== proposal.model || prior.client !== proposal.client)
		warn(
			"target-change",
			file,
			"Check compatibility and revalidate evidence for the new client and model.",
		);
	const previous = new Map(prior.rows.map((row) => [row.id, row]));
	for (const row of proposal.rows) {
		const original = previous.get(row.id);
		if (row.delegate && row.delegate !== original?.delegate)
			warn(
				"dependency-change",
				row.id,
				"Review the new delegate and its trust and fallback policy.",
			);
		if (original?.strategy === "explicit" && row.strategy !== "explicit")
			warn(
				"strategy-change",
				row.id,
				"Confirm the omitted instruction still has an observable test for this target.",
			);
		if (row.evidence) {
			const reused =
				row.evidence === original?.evidence && same(base, root, row.evidence);
			if (
				!reused ||
				changed ||
				original?.strategy !== row.strategy ||
				original?.delegate !== row.delegate
			)
				warn(
					"evidence-scope",
					row.id,
					reused
						? "Evidence predates a changed implementation or target. Confirm applicability or supply a fresh trace."
						: "Evidence changed or is unavailable. Check the exact revision, model and observed result before relying on it.",
				);
		}
	}
	return findings;
}
