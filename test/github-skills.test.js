import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { formatGithub, githubSkills } from "../src/github-skills.ts";
import { hashTree } from "../src/packages.ts";

const revision = "a".repeat(40);
const repo = "demo/tools";
const api = "https://api.github.com/repos/demo/tools";
const catalog = ".agent-profiles/catalog.json";
const wrapper =
	'---\nname: interview\ndescription: Sharpen plans\ndisable-model-invocation: true\n---\nCall the Skill tool with "questions".';
const helper =
	"---\nname: questions\ndescription: Get context\n---\nDispatch a sub-agent.";
const files = {
	"skills/start/SKILL.md": wrapper,
	"skills/ask/SKILL.md": helper,
};
function github(contents, change = () => {}) {
	const tree = Object.entries(contents).map(([path, value]) => {
		const size = Buffer.byteLength(value);
		return {
			path,
			mode: "100644",
			type: "blob",
			size,
			sha: createHash("sha1")
				.update(`blob ${size}\0`)
				.update(value)
				.digest("hex"),
		};
	});
	const data = { truncated: false, tree };
	change(data);
	const calls = [];
	const request = async (url, options) => {
		assert.equal(options.redirect, "error");
		assert.equal(options.credentials, "omit");
		assert.equal(options.headers.authorization, undefined);
		calls.push(url);
		if (url === `${api}/commits/HEAD` || url === `${api}/commits/${revision}`)
			return new Response(revision);
		if (url === `${api}/git/trees/${revision}?recursive=1`)
			return Response.json(data);
		const prefix = `https://raw.githubusercontent.com/${repo}/${revision}/`;
		assert.ok(url.startsWith(prefix));
		const key = url.slice(prefix.length);
		assert.ok(Object.hasOwn(contents, key));
		return new Response(contents[key]);
	};
	return { request, calls };
}
test("publisher catalog restricts discovery and search never fetches supporting code", async () => {
	const { request, calls } = github({
		...files,
		[catalog]: JSON.stringify({
			schemaVersion: 1,
			skills: [{ path: "skills/start" }],
		}),
		"skills/start/run.js": "throw Error()",
	});
	const found = await githubSkills(repo, "PLANS", undefined, request);
	assert.equal(found.method, catalog);
	assert.deepEqual(
		found.skills.map((s) => s.directory),
		["skills/start"],
	);
	assert.match(formatGithub(found), /demo\/tools@a{40}/);
	assert.equal(calls.length, 4);
	await assert.rejects(
		githubSkills(repo, undefined, "skills/ask", request),
		/absent/,
	);
});
test("pinned preview follows local references and retains the local tree digest", async () => {
	const { request, calls } = github({
		...files,
		".claude-plugin/plugin.json": JSON.stringify({
			skills: ["./skills/start", "./skills/ask"],
		}),
	});
	const result = await githubSkills(
		`${repo}@${revision}`,
		undefined,
		"skills/start",
		request,
	);
	assert.equal(calls[0], `${api}/commits/${revision}`);
	assert.equal(result.method, ".claude-plugin/plugin.json");
	const [entry, dependency] = result.report.skills;
	assert.equal(
		entry.sha256,
		hashTree([{ path: "SKILL.md", bytes: Buffer.from(wrapper) }]),
	);
	assert.equal(dependency.match, false);
	assert.deepEqual(dependency.requirements, ["subagents"]);
	assert.match(
		formatGithub(result),
		/codex unverified · verify explicit-only behavior/,
	);
});
test("directory fallback preserves ambiguous names without choosing a winner", async () => {
	const { request } = github({
		...files,
		"packages/another/1.0.0/SKILL.md": helper,
	});
	const result = await githubSkills(repo, undefined, "skills/start", request);
	assert.match(formatGithub(result), /ambiguous in source/);
	assert.equal(result.report.skills.length, 3);
});
test("unsafe sources and untrusted or incomplete trees fail closed", async () => {
	const fail = () => assert.fail("unexpected fetch");
	await assert.rejects(
		githubSkills("https://example.com", undefined, undefined, fail),
		/owner/,
	);
	await assert.rejects(
		githubSkills(repo, undefined, "../outside", fail),
		/invalid path/,
	);
	const bad = github({
		...files,
		[catalog]: '{"schemaVersion":1,"skills":[{"path":"../outside"}]}',
	});
	await assert.rejects(
		githubSkills(repo, undefined, undefined, bad.request),
		/Invalid skill paths/,
	);
	for (const [mutate, error] of [
		[
			(d) => {
				d.truncated = true;
			},
			/truncated/,
		],
		[
			(d) => {
				d.tree[0].mode = "120000";
			},
			/Links/,
		],
		[
			(d) => {
				d.tree[0].sha = "b".repeat(40);
			},
			/does not match/,
		],
		[
			(d) => {
				d.tree[0].size = 2;
			},
			/limits/,
		],
	]) {
		await assert.rejects(
			githubSkills(repo, undefined, undefined, github(files, mutate).request),
			error,
		);
	}
});

const cursorIndex = ".cursor-plugin/marketplace.json";
const nested = {
	[cursorIndex]: JSON.stringify({
		plugins: [{ name: "pstack", source: "pstack" }],
	}),
	".claude-plugin/marketplace.json": JSON.stringify({
		plugins: [{ name: "pstack", source: "./harness/pstack/claude-code" }],
	}),
	"pstack/.cursor-plugin/plugin.json": JSON.stringify({
		name: "pstack",
		skills: "./skills/",
	}),
	"pstack/skills/start/SKILL.md": wrapper,
	"harness/pstack/claude-code/.claude-plugin/plugin.json": JSON.stringify({
		name: "pstack",
	}),
	"harness/pstack/claude-code/skills/ask/SKILL.md": helper,
};
test("pstack marketplace choices pin both variants and scope preview dependencies", async () => {
	const { request, calls } = github(nested);
	const listing = await githubSkills(repo, "pstack", undefined, request);
	assert.equal(listing.kind, "marketplace");
	assert.deepEqual(
		listing.plugins.map((p) => p.source),
		["cursor", "claude"].map((host) => `${repo}#${host}:pstack@${revision}`),
	);
	assert.equal(calls.length, 4);
	const result = await githubSkills(
		listing.plugins[0].source,
		undefined,
		"pstack/skills/start",
		request,
	);
	assert.equal(result.report.skills.length, 1);
	assert.equal(result.discovered, 1);
	assert.ok(!calls.some((url) => url.includes("/harness/")));
	const other = await githubSkills(
		listing.plugins[1].source,
		undefined,
		undefined,
		request,
	);
	assert.deepEqual(
		other.skills.map((s) => s.directory),
		["harness/pstack/claude-code/skills/ask"],
	);
	await assert.rejects(
		githubSkills(
			listing.plugins[1].source,
			undefined,
			"pstack/skills/start",
			request,
		),
		/absent/,
	);
});
test("ambiguous or non-local marketplace entries never fetch a manifest", async () => {
	for (const sources of [
		["pstack", "pstack"],
		["../pstack"],
		["https://example.org/plugin"],
		[{ source: "github", repo: "other/tools" }],
	]) {
		const { request, calls } = github({
			...nested,
			[cursorIndex]: JSON.stringify({
				plugins: sources.map((source) => ({ name: "pstack", source })),
			}),
		});
		await assert.rejects(
			githubSkills(`${repo}#cursor:pstack`, undefined, undefined, request),
		);
		assert.equal(calls.length, 3);
	}
});
test("selected marketplace refuses mismatched manifests and escaping skills", async () => {
	for (const manifest of [
		{ name: "other" },
		{ name: "pstack", skills: "../skills" },
	]) {
		const { request } = github({
			...nested,
			"pstack/.cursor-plugin/plugin.json": JSON.stringify(manifest),
		});
		await assert.rejects(
			githubSkills(`${repo}#cursor:pstack`, undefined, undefined, request),
			/manifest/,
		);
	}
});

test("opt-in credentials reach only GitHub API metadata, without redirects", async (t) => {
	const previous = process.env.AGENT_PROFILES_GITHUB_TOKEN;
	t.after(() => {
		if (previous === undefined) delete process.env.AGENT_PROFILES_GITHUB_TOKEN;
		else process.env.AGENT_PROFILES_GITHUB_TOKEN = previous;
	});
	const { request } = github(files);
	const seen = [];
	t.mock.method(globalThis, "fetch", (url, options) => {
		const headers = new Headers(options.headers);
		seen.push(headers.get("authorization"));
		assert.equal(options.redirect, "error");
		headers.delete("authorization");
		return request(url, { ...options, headers: Object.fromEntries(headers) });
	});
	delete process.env.AGENT_PROFILES_GITHUB_TOKEN;
	await githubSkills(repo);
	assert.deepEqual(seen, [null, null, null, null]);
	seen.length = 0;
	process.env.AGENT_PROFILES_GITHUB_TOKEN = "test-only";
	const result = await githubSkills(repo);
	assert.deepEqual(seen, ["Bearer test-only", "Bearer test-only", null, null]);
	assert.doesNotMatch(JSON.stringify(result), /test-only/);
});
test("rate limit advice distinguishes retry delays from ordinary forbidden responses", async () => {
	for (const [status, headers, expected] of [
		[429, { "retry-after": "42" }, /Retry in 42 seconds/],
		[403, {}, /Check public access/],
	]) {
		await assert.rejects(
			githubSkills(
				repo,
				undefined,
				undefined,
				() => new Response(null, { status, headers }),
			),
			expected,
		);
	}
});

test("bulk refresh shares the pstack commit and tree only within one run", async (t) => {
	const { runSource } = await import("../src/sources.ts");
	const { mkdtempSync, rmSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const home = mkdtempSync(join(tmpdir(), "ap-batch-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const { request, calls } = github(nested);
	for (const host of ["cursor", "claude"])
		await runSource(
			["add", host, `${repo}#${host}:pstack@${revision}`],
			home,
			request,
		);
	for (const count of [2, 4]) {
		const result = await runSource(["refresh"], home, request);
		assert.deepEqual(
			result.sources.map((s) => s.revision),
			[revision, revision],
		);
		assert.equal(calls.filter((url) => url.startsWith(api)).length, count);
	}
});
