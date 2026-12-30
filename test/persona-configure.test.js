import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { configurePersona } from "../src/persona-configure.ts";
import { resolveInstructions } from "../src/resolve.ts";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "onboard-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	function put(file, value) {
		const p = join(root, file);
		mkdirSync(dirname(p), { recursive: true });
		writeFileSync(p, value);
	}
	const base = ".agent-profiles/";
	const config = `${base}agents.yaml`;
	const before =
		"version: 1\ndefault_profile: general\ndefault_role: developer\nmodels: {}\nfamilies: {}\nroles:\n  developer:\n    file: roles/developer.md\n    skills: {required: [], available: []}\n";
	put(config, before);
	put(`${base}profiles/general.md`, "General");
	put(`${base}roles/developer.md`, "Developer");
	put("source/agents/tester.md", "Test all changes.");
	put("draft.md", "Test only server changes.");
	for (const id of ["audit", "verify"])
		put(
			`source/skills/${id}/SKILL.md`,
			`---\nname: ${id}\ndescription: Test\n---\nInstructions`,
		);
	const output = [];
	function run(decide, draft = "draft.md") {
		const answers = [
			"tester",
			"audit",
			"verify",
			draft,
			...(draft ? ["Server project"] : []),
		];
		return configurePersona({
			root,
			source: join(root, "source"),
			write: (l) => output.push(l),
			ask: async (q) => answers.shift() ?? decide(q, q.match(/"([^"]+)"/)?.[1]),
		});
	}
	function unchanged() {
		assert.equal(readFileSync(join(root, config), "utf8"), before);
		for (const path of [
			"roles/tester.md",
			"skills/audit/SKILL.md",
			"personas/tester.json",
		])
			assert.ok(!existsSync(join(root, base + path)));
	}
	return { run, root, output, put, unchanged };
}
test("both approvals are required, and a draft edit invalidates the reviewed plan", async (t) => {
	const { run, put, unchanged } = fixture(t);
	assert.equal(await run(() => "yes"), false);
	unchanged();
	assert.equal(
		await run((q, code) => (q.startsWith("Accept") ? code : "")),
		false,
	);
	unchanged();
	await assert.rejects(
		run((_q, code) => {
			if (code.startsWith("apply")) put("draft.md", "Different");
			return code;
		}),
		/changed after preview/,
	);
	unchanged();
});
test("confirmed role preserves default and records rationale, assignments and source", async (t) => {
	const { run, root, output } = fixture(t);
	assert.ok(await run((_, code) => code));
	assert.match(output.join("\n"), /\+Test only server/);
	assert.equal(resolveInstructions({ root }).role, "developer");
	const r = resolveInstructions({ root, role: "tester" });
	assert.deepEqual(
		r.loaded.map((x) => x.id),
		["general", "tester", "audit"],
	);
	assert.deepEqual(
		r.available.map((x) => x.id),
		["verify"],
	);
	const record = JSON.parse(
		readFileSync(join(root, ".agent-profiles/personas/tester.json"), "utf8"),
	);
	assert.equal(record.reason, "Server project");
	assert.notEqual(record.installed, record.original);
	await assert.rejects(
		run(() => ""),
		/already configured/,
	);
});
test("unchanged persona needs only project confirmation and conflicts preserve user files", async (t) => {
	const a = fixture(t);
	assert.ok(
		await a.run((_, code) => {
			assert.match(code, /^apply /);
			return code;
		}, ""),
	);
	const b = fixture(t);
	b.put(".agent-profiles/roles/tester.md", "mine");
	await assert.rejects(
		b.run((_, code) => code),
		/Existing file/,
	);
	assert.equal(
		readFileSync(join(b.root, ".agent-profiles/roles/tester.md"), "utf8"),
		"mine",
	);
});

test("changes to the source after approval invalidate the plan", async (t) => {
	const { run, put, unchanged } = fixture(t);
	await assert.rejects(
		run((_, code) => {
			if (code.startsWith("apply"))
				put("source/skills/verify/SKILL.md", "Revised");
			return code;
		}),
		/changed after preview/,
	);
	unchanged();
});
test("v2 reuses identical local text but never replaces a modified skill", async (t) => {
	const { root, run, put } = fixture(t);
	const config = ".agent-profiles/agents.yaml";
	put(
		config,
		readFileSync(join(root, config), "utf8").replace(
			"version: 1",
			"version: 2\nprofiles:\n  general: { file: profiles/general.md }",
		),
	);
	const skill = ".agent-profiles/skills/verify/SKILL.md";
	put(skill, "Private changes");
	await assert.rejects(
		run((_, code) => code),
		/Conflicting skill/,
	);
	assert.equal(readFileSync(join(root, skill), "utf8"), "Private changes");
	put(skill, readFileSync(join(root, "source/skills/verify/SKILL.md")));
	assert.ok(await run((_, code) => code));
	assert.equal(
		resolveInstructions({ root, role: "tester" }).available[0].id,
		"verify",
	);
});
