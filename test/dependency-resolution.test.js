import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { parse, stringify } from "yaml";
import { comparePins } from "../src/consumer-verification.ts";
import { invocationBodies } from "../src/invocation.ts";
import { publishPackage } from "../src/library.ts";
import { installDependencies } from "../src/package-lock.ts";
import {
	previewInvocation,
	resolveInstructions,
	resolveInteractive,
} from "../src/resolve.ts";
import { approve, fixture, noKeygen, put } from "./helpers/trust-fixture.js";

test("brainstorming hands off to an approved planner for the current Codex model", {
	skip: noKeygen,
}, async (t) => {
	const f = fixture(t, { policy: { require_approval: true } });
	const file = path.join(f.root, ".agent-profiles/agents.yaml");
	const config = parse(readFileSync(file, "utf8"));
	const owner = "brainstorming",
		dep = "writing-plans";
	const exact = "fictional-small",
		other = "fictional-large";
	config.models[other] = { profile: "base" };
	config.roles.reviewer.skills.available = [owner, dep];
	config.skills[owner] = {
		package: "@example/brainstorming",
		version: "1.0.0",
		requires: [dep],
	};
	config.skills[dep] = { package: "@example/writing-plans", version: "1.0.0" };
	config.assignments = {
		tailored: {
			when: { host: "codex", model: exact, role: "reviewer" },
			versions: { "skills.writing-plans": "1.1.0" },
		},
	};
	for (const [id, version, text] of [
		[owner, "1.0.0", "Use writing-plans after approval."],
		[dep, "1.0.0", "Canonical planner"],
		[dep, "1.1.0", "Codex planner"],
	]) {
		const sourceDirectory = path.join(f.dir, id, version);
		put(
			path.join(sourceDirectory, "package.yaml"),
			stringify({
				schema_version: 1,
				package: { name: config.skills[id].package, version, type: "skill" },
				entrypoint: "SKILL.md",
				behavior: { delivery: "instruction", hosts: [], effects: [] },
			}),
		);
		put(
			path.join(sourceDirectory, "SKILL.md"),
			`---\nname: ${id}\ndescription: Test\n---\n${text}\n`,
		);
		publishPackage({ storeRoot: f.store, sourceDirectory });
	}
	const opts = {
		root: f.root,
		storeRoot: f.store,
		host: "codex",
		identitySource: "user",
		model: exact,
	};
	const install = () => {
		put(file, stringify(config));
		installDependencies({ root: f.root, storeRoot: f.store });
	};
	install();
	approve(f, "1.0.0");
	for (const id of [owner, dep])
		approve(f, "1.0.0", { name: config.skills[id].package });
	const call = (model) =>
		invocationBodies(
			resolveInstructions({
				...opts,
				model,
				skills: [owner],
				requireSignedSkills: true,
			}),
			owner,
		);
	assert.match(call(other)[0].content, /Canonical planner/);
	assert.deepEqual(
		resolveInstructions({ ...opts, model: other, skills: [owner] }).skillLinks,
		[
			{
				owner,
				dependency: dep,
				policy: "canonical",
				source: "default",
				route: "package",
				selectedBy: "binding-default",
				version: "1.0.0",
			},
		],
	);
	assert.throws(() => call(exact), /blocked|approval|approved/);
	approve(f, "1.1.0", { name: config.skills[dep].package });
	const result = call(exact);
	assert.deepEqual(
		result.map((e) => e.id),
		[dep, owner],
	);
	assert.match(result[0].content, /Codex planner/);
	config.skills[owner].dependency_fallback = { [dep]: "strict" };
	install();
	assert.match(call(exact)[0].content, /Codex planner/);
	assert.throws(() => call(other), /strict/);
	assert.throws(
		() => resolveInstructions({ ...opts, host: "claude", skills: [owner] }),
		/strict/,
	);
	assert.match(call(exact)[0].content, /Codex planner/);
	const choose = (mode) => {
		config.skills[owner].dependency_fallback = { [dep]: mode };
		install();
	};
	choose("confirm");
	assert.match(call(exact)[0].content, /Codex planner/);
	assert.throws(() => call(other), /confirmation required/);
	const selected = {
		...opts,
		model: other,
		skills: [owner],
		requireSignedSkills: true,
	};
	const preview = previewInvocation(selected, owner);
	assert.equal(preview.routes[0].route, "confirm");
	const comparison = comparePins({ ...selected, id: owner });
	assert.deepEqual(comparison.configured.routes, preview.routes);
	assert.deepEqual(comparison.original.routes, preview.routes);
	assert.doesNotMatch(JSON.stringify(comparison), /Canonical planner/);
	assert.equal(
		comparePins({ ...opts, id: owner }).configured.routes[0].version,
		"1.1.0",
	);
	assert.doesNotMatch(JSON.stringify(preview), /Canonical planner/);
	await assert.rejects(
		resolveInteractive(selected, async () => false),
		/not confirmed/,
	);
	const ok = await resolveInteractive(selected, async (msg) => {
		assert.match(msg, /writing-plans@1.0.0/);
		return true;
	});
	assert.deepEqual(ok.skillLinks, preview.routes);
	await assert.rejects(
		resolveInteractive(selected, async () => {
			choose("canonical");
			return true;
		}),
		/changed during/,
	);
	choose("confirm");

	for (const modern of [false, true]) {
		const client = new Client(
			{ name: "codex-mcp-client", version: "1" },
			{
				capabilities: { elicitation: { form: {} } },
				...(modern
					? {
							versionNegotiation: { mode: { pin: "2026-07-28" } },
							inputRequired: { autoFulfill: true },
						}
					: {}),
			},
		);
		let prompts = 0,
			consent = false;
		client.setRequestHandler("elicitation/create", async () => {
			prompts++;
			return consent
				? { action: "accept", content: { approve: true } }
				: { action: "decline" };
		});
		await client.connect(
			new StdioClientTransport({
				command: process.execPath,
				args: [
					path.resolve("bin/agent-profiles.ts"),
					"mcp",
					"--root",
					f.root,
					"--store",
					f.store,
					"--host",
					"codex",
					"--invoke-skill",
					owner,
				],
				env: process.env,
				stderr: "pipe",
			}),
		);
		try {
			const request = (model) =>
				client.callTool({
					name: "resolve",
					arguments: { skills: [owner] },
					_meta: { "x-codex-turn-metadata": { model } },
				});
			assert.equal((await request(other)).isError, true);
			assert.equal(prompts, 1);
			consent = true;
			assert.match(JSON.stringify(await request(other)), /Canonical planner/);
			const delivered = await request(exact);
			assert.match(JSON.stringify(delivered), /Codex planner/);
			assert.deepEqual(
				delivered._meta["agent-profiles/delivery"].packages.map((p) => p.id),
				[dep, owner],
			);
			assert.equal(prompts, 2);
		} finally {
			await client.close();
		}
	}

	// A nested package must not be delivered through native delegation.
	config.roles.reviewer.skills.required = [];
	config.roles.reviewer.skills.available.push("review");
	config.skills[dep].requires = ["review"];
	choose("canonical");
	assert.deepEqual(
		call(other).map((x) => x.id),
		["review", dep, owner],
	);
	config.skills.review.requires = [owner];
	assert.throws(install, /cyclic skill dependency/);
	delete config.skills.review.requires;
	choose("native");
	assert.throws(() => call(other), /native capability unavailable/);
	const trust = parse(readFileSync(f.trust, "utf8"));
	trust.native_dependencies = [
		`codex/${other}/reviewer/${dep}`,
		`codex/${exact}/reviewer/${dep}`,
	];
	put(f.trust, stringify(trust));
	assert.match(call(exact)[1].content, /Codex planner/);
	assert.deepEqual(
		call(other).map((x) => x.id),
		[owner],
	);
	assert.equal(previewInvocation(selected, owner).routes[0].route, "native");
	assert.throws(
		() => resolveInstructions({ ...selected, skills: [owner, dep] }),
		/conflicting native/,
	);
	put(
		path.join(f.root, ".agent-profiles/trust.yaml"),
		"version: 1\nnative_dependencies: []\n",
	);
	assert.throws(() => call(other), /native capability unavailable/);
	put(
		path.join(f.root, ".agent-profiles/trust.yaml"),
		"version: 1\nallowed_dependency_fallbacks: [strict]\n",
	);
	assert.throws(() => call(other), /trust policy forbids/);
	choose("strict");
	delete config.assignments.tailored.when.host;
	install();
	assert.throws(() => call(exact), /strict/);
	config.skills[owner].dependency_fallback = { [dep]: "unknown" };
	assert.throws(install, /expected canonical, strict/);
	config.skills[owner].dependency_fallback = { typo: "strict" };
	assert.throws(install, /undeclared dependency/);
});
