import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { invocationEntries } from "../src/invocation.ts";
import { publishPackage } from "../src/library.ts";
import { installDependencies } from "../src/package-lock.ts";
import { resolveInstructions } from "../src/resolve.ts";
import { approve, fixture, noKeygen, put } from "./helpers/trust-fixture.js";

test("brainstorming hands off to an approved planner for the current Codex model", {
	skip: noKeygen,
}, (t) => {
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
	const call = (model) => invocationEntries({ ...opts, model }, owner);
	assert.match(call(other)[0].content, /Canonical planner/);
	assert.deepEqual(
		resolveInstructions({ ...opts, model: other, skills: [owner] }).skillLinks,
		[
			{
				owner,
				dependency: dep,
				policy: "canonical",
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
	delete config.assignments.tailored.when.host;
	install();
	assert.throws(() => call(exact), /strict/);
	config.skills[owner].dependency_fallback = { [dep]: "native" };
	assert.throws(install, /expected canonical or strict/);
	config.skills[owner].dependency_fallback = { typo: "strict" };
	assert.throws(install, /undeclared dependency/);
});
