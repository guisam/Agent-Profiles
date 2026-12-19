import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatSources, runSource } from "../src/sources.ts";

const rev = "a".repeat(40);
const next = "b".repeat(40);
const skill =
	"---\nname: plan\ndescription: Interview about requirements\n---\nPRIVATE BODY";
const size = Buffer.byteLength(skill);
const sha = createHash("sha1")
	.update(`blob ${size}\0`)
	.update(skill)
	.digest("hex");
function setup(t) {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "ap-src-"));
	t.after(() => fs.rmSync(home, { recursive: true, force: true }));
	const file = path.join(home, ".agent-profiles", "github-sources.json");
	const calls = [];
	let head = rev;
	const request = async (url) => {
		calls.push(url);
		if (url.includes("/commits/"))
			return new Response(url.endsWith("/HEAD") ? head : url.split("/").at(-1));
		if (url.includes("/git/trees/"))
			return Response.json({
				truncated: false,
				tree: [
					{
						path: "skills/plan/SKILL.md",
						type: "blob",
						mode: "100644",
						size,
						sha,
					},
				],
			});
		return new Response(skill);
	};
	return {
		home,
		file,
		calls,
		request,
		advance: () => {
			head = next;
		},
		run: (...args) => runSource(args, home, request),
	};
}
test("registration and combined search stay offline and preserve publisher identity", async (t) => {
	const { home, file, run, calls } = setup(t);
	assert.deepEqual((await run("list")).sources, []);
	assert.deepEqual(fs.readdirSync(home), []);
	await run("add", "first", "one/tools");
	await run("add", "second", "two/tools");
	await assert.rejects(run("add", "first", "two/more"), /already/);
	await assert.rejects(run("add", "more", "ONE/TOOLS"), /already/);
	await assert.rejects(run("add", "url", "https://example.org"), /owner/);
	assert.equal((await run("search", "plan")).matches.length, 0);
	assert.equal(calls.length, 0);
	await run("refresh");
	assert.doesNotMatch(fs.readFileSync(file, "utf8"), /PRIVATE BODY/);
	calls.length = 0;
	const results = await run("search", "REQUIREMENTS");
	assert.deepEqual(
		results.matches.map((m) => m.repo),
		["one/tools", "two/tools"],
	);
	assert.equal((await run("search", "plan", "second")).matches.length, 1);
	await run("disable", "first");
	assert.equal((await run("search", "plan")).matches[0].alias, "second");
	await assert.rejects(run("preview", "first", "skills/plan"), /disabled/);
	await run("enable", "first");
	await run("remove", "second");
	assert.doesNotMatch(fs.readFileSync(file, "utf8"), /two\/tools/);
	assert.equal(calls.length, 0);
});
test("refresh failures retain old metadata, successful peers advance and preview checks the search revision", async (t) => {
	const { home, run, request, advance, calls } = setup(t);
	await run("add", "first", "one/tools");
	await run("add", "second", "two/tools");
	await run("refresh");
	advance();
	const result = await runSource(["refresh"], home, (url) =>
		url.includes("one/tools")
			? new Response("", { status: 503 })
			: request(url),
	);
	assert.deepEqual(
		result.sources.map((s) => s.revision),
		[rev, next],
	);
	assert.match(formatSources(result), /503/);
	assert.match(
		formatSources(await run("search", "plan")),
		/stale after refresh failure/,
	);
	calls.length = 0;
	const r = await run("preview", `first@${rev}`, "skills/plan");
	assert.equal(r.preview.revision, rev);
	assert.ok(calls.every((url) => url.includes(rev)));
	await run("refresh", "first");
	await assert.rejects(
		run("preview", `first@${rev}`, "skills/plan"),
		/changed/,
	);
	assert.equal((await run("list")).sources[0].failed, false);
});
test("pinned sources stay fixed and invalid or concurrently edited registries are preserved", async (t) => {
	const { file, run, advance, request, home } = setup(t);
	await run("add", "fixed", `one/tools@${rev}`);
	advance();
	assert.equal((await run("refresh")).sources[0].revision, rev);
	await assert.rejects(
		runSource(["refresh"], home, async (url) => {
			if (url.includes("/commits/")) await run("disable", "fixed");
			return request(url);
		}),
		/changed during/,
	);
	assert.equal((await run("list")).sources[0].enabled, false);
	fs.writeFileSync(file, "invalid");
	await assert.rejects(run("remove", "fixed"), /Invalid source registry/);
	assert.equal(fs.readFileSync(file, "utf8"), "invalid");
});

test("quota exhaustion stops bulk requests and keeps both cached sources searchable", async (t) => {
	const { run, home } = setup(t);
	await run("add", "first", "one/tools");
	await run("add", "second", "two/tools");
	await run("refresh");
	let requests = 0;
	const result = await runSource(["refresh"], home, () => {
		requests++;
		return new Response(null, {
			status: 403,
			headers: {
				"x-ratelimit-remaining": "0",
				"x-ratelimit-reset": "1800000000",
			},
		});
	});
	assert.equal(requests, 1);
	assert.match(result.errors.first, /2027-01-15T08:00:00.000Z/);
	assert.equal(result.errors.second, result.errors.first);
	assert.deepEqual(
		result.sources.map((s) => s.revision),
		[rev, rev],
	);
	assert.match(formatSources(await run("search", "plan")), /2 matches/);
});
