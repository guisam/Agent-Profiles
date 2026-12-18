import { appendFileSync } from "node:fs";
import { basename } from "node:path";
import { finished } from "node:stream/promises";
import { run } from "node:test";

// Reuse the actual regression cases. A renamed or skipped case must not
// silently turn a filtered run into a successful empty selection.
const core = [
	["package-files", "package files list each shipped template explicitly"],
	["package-files", "npm pack excludes local data placed beside the templates"],
	[
		"protocol",
		"init replaces an outdated managed block in place and stays idempotent across integrations",
	],
	[
		"package-cli",
		"#90 required and requested skill text identifies the selected package without store paths",
	],
];
const launcher = [
	[
		"review-regressions",
		"review #2: availability follows the ancestor executable instead of unrelated metadata",
	],
	[
		"review-regressions",
		"review #3: the installed bootstrap resolves its non-Git installation",
	],
];

const group = process.argv[2] ?? "all";
const cases = new Map([
	["core", core],
	["launcher", launcher],
	["all", [...core, ...launcher]],
]).get(group);
if (!cases) throw new Error("Expected core, launcher or all");
const pending = new Map(cases.map(([file, name]) => [name, `${file}.test.js`]));
const started = performance.now();
const stream = run({
	files: [...new Set(pending.values())].map((file) => `test/${file}`),
	testNamePatterns: [...pending.keys()].map(
		(name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
	),
});
let failed = false;
stream.on("test:stderr", ({ message }) => process.stderr.write(message));
stream.on("test:fail", ({ name, details }) => {
	failed = true;
	console.error(name, details.error);
});
stream.on("test:pass", ({ name, file, skip, todo }) => {
	if (skip || todo || !file || pending.get(name) !== basename(file)) return;
	pending.delete(name);
	console.log("PASS", name);
});
await finished(stream.resume());
for (const name of pending.keys())
	console.error("Missing, skipped or failed:", name);
const ok = !failed && pending.size === 0;
const elapsed = ((performance.now() - started) / 1000).toFixed(1);
const result = `Fast feedback (${group}) ${ok ? "passed" : "failed"} · ${cases.length - pending.size}/${cases.length} passed in ${elapsed}s · ${new Date().toISOString()}`;
console.log(result);
if (process.env.GITHUB_STEP_SUMMARY) {
	appendFileSync(
		process.env.GITHUB_STEP_SUMMARY,
		`### ${result}\n\nFull verification runs separately in this job.\n`,
	);
	console.log(`::${ok ? "notice" : "error"}::${result}`);
}
if (!ok) process.exitCode = 1;
