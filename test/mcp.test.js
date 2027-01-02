import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
	deliveryText,
	receiveContext,
	verifyDelivery,
} from "../src/delivery.ts";
import { formatContext } from "../src/diagnostics.ts";
import {
	bootstrapBlock,
	integrations,
	RESOLVE_INCOMPLETE,
} from "../src/integrations.ts";
import { resolveInstructions } from "../src/resolve.ts";
import {
	approve,
	noKeygen,
	fixture as signedFixture,
} from "./helpers/trust-fixture.js";

const project = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(project, "bin/agent-profiles.ts");
const version = JSON.parse(
	readFileSync(path.join(project, "package.json"), "utf8"),
).version;
const TOOLS = [
	"diff",
	"explain",
	"library_evidence",
	"library_info",
	"library_list",
	"library_read",
	"library_search",
	"outdated",
	"report",
	"resolve",
	"update_preview",
	"verify",
];

// A disposable repository (a copy of this project's example configuration),
// store and home, so nothing outside the temporary directory can change.
// Cleanup closes every server before removing the directory: Windows refuses to
// delete a directory that a running process uses as its working directory, and
// `t.after` hooks run in registration order.
function fixture(t) {
	const base = mkdtempSync(path.join(os.tmpdir(), "agent-profiles-mcp-"));
	const clients = [];
	t.after(async () => {
		for (const client of clients) await client.close();
		rmSync(base, {
			recursive: true,
			force: true,
			maxRetries: 10,
			retryDelay: 100,
		});
	});
	const root = path.join(base, "repo");
	const store = path.join(base, "store");
	const home = path.join(base, "home");
	mkdirSync(root);
	mkdirSync(home);
	cpSync(
		path.join(project, "starter/.agent-profiles"),
		path.join(root, ".agent-profiles"),
		{ recursive: true },
	);
	const env = {
		...process.env,
		HOME: home,
		USERPROFILE: home,
		AGENT_PROFILES_STORE: path.join(home, "ambient-store"),
	};
	return { base, root, store, home, env, clients };
}

function run(f, ...args) {
	const result = spawnSync(process.execPath, [cli, ...args], {
		cwd: f.root,
		env: f.env,
		encoding: "utf8",
	});
	return result;
}

// `roots`: directories the client offers as workspace roots (declares the capability).
// `era: "modern"` pins protocol 2026-07-28; the default is the 2025 handshake.
async function connect(
	f,
	args = [],
	cwd = f.root,
	{ roots, era, clientName = "agent-profiles-test" } = {},
) {
	const client = new Client(
		{ name: clientName, version: "1" },
		{
			...(roots ? { capabilities: { roots: {} } } : {}),
			...(era === "modern"
				? {
						versionNegotiation: { mode: { pin: "2026-07-28" } },
						inputRequired: { autoFulfill: true },
					}
				: {}),
		},
	);
	if (roots)
		client.setRequestHandler("roots/list", async () => ({
			roots: roots.map((directory) => ({
				uri: pathToFileURL(directory).href,
				name: path.basename(directory),
			})),
		}));
	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [cli, "mcp", ...args],
			cwd,
			env: f.env,
			stderr: "pipe",
		}),
	);
	f.clients.push(client);
	return client;
}

function tree(directory) {
	const out = {};
	if (!existsSync(directory)) return out;
	const walk = (dir) => {
		for (const name of readdirSync(dir).sort()) {
			const file = path.join(dir, name);
			if (statSync(file).isDirectory()) walk(file);
			else
				out[path.relative(directory, file)] = createHash("sha256")
					.update(readFileSync(file))
					.digest("hex");
		}
	};
	walk(directory);
	return out;
}

const textOf = (result) => result.content.map((part) => part.text).join("");

function stamp(f, model, role) {
	const result = run(
		f,
		"stamp",
		"--root",
		f.root,
		"--store",
		f.store,
		"--model",
		model,
		"--identity-source",
		"user",
		"--role",
		role,
		"--json",
	);
	assert.equal(result.status, 0, result.stderr);
	return JSON.parse(result.stdout).digest;
}

test("lists exactly the read-only tools and reports the package version", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root]);
	assert.deepEqual(client.getServerVersion(), {
		name: "agent-profiles",
		version,
	});
	const { tools } = await client.listTools();
	assert.deepEqual(tools.map((tool) => tool.name).sort(), TOOLS);
	for (const tool of tools) {
		assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
		assert.equal(tool.annotations?.destructiveHint, false, tool.name);
	}
});

test("unbound instructions point to the resolve tool", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root]);
	const instructions = client.getInstructions();
	assert.match(instructions, /Call the `resolve` tool/);
	assert.match(instructions, /do not contain your profile/);
	assert.doesNotMatch(instructions, /# Agent Profiles context/);
});

// #80: hosts truncate server instructions (Claude Code cut a bound payload inside its
// first skill), so bound instructions stay a short bootstrap however large the profile.
test("bound instructions stay compact, embed no resolved text and require resolve", async (t) => {
	const f = fixture(t);
	const role = path.join(f.root, ".agent-profiles/roles/reviewer.md");
	const tail = "Final reviewer sentence: report every verification step.";
	writeFileSync(
		role,
		`${readFileSync(role, "utf8")}\n${"Check each claim against the code.\n".repeat(700)}${tail}\n`,
	);
	const args = [
		"--root",
		f.root,
		"--model",
		"example-model",
		"--role",
		"reviewer",
	];
	const client = await connect(f, args);
	const instructions = client.getInstructions();
	assert.ok(
		Buffer.byteLength(instructions) < 2048,
		`${Buffer.byteLength(instructions)} bytes`,
	);
	assert.match(
		instructions,
		/^# Agent Profiles \(bound: model example-model, role reviewer\)/,
	);
	assert.doesNotMatch(
		instructions,
		/# Agent Profiles context|Check each claim|do not call it again/,
	);
	assert.match(
		instructions,
		/Call `resolve` before any role work, and again after `\/clear`/,
	);
	assert.match(
		instructions,
		/lacks its final `End of Agent Profiles context:` line/,
	);

	// Delivery is the resolve output: complete, and ending with its checkable final line.
	const result = await client.callTool({ name: "resolve", arguments: {} });
	assert.ok(!result.isError, textOf(result));
	const body = textOf(result);
	assert.ok(body.length > 20000, String(body.length));
	assert.ok(body.includes(tail));
	assert.match(
		body.split("\n").at(-1),
		/^End of Agent Profiles context: \d+ section\(s\): .* reviewer,/,
	);
});

// #80 portable fixture: two required skills sized like the original report, each
// ending with a FIXTURE-FINAL line, with no store, trust policy or private package.
test("portable #80 fixture: bound instructions stay compact while resolve delivers every section", async (t) => {
	const f = fixture(t);
	const root = path.join(f.base, "issue-80");
	cpSync(
		fileURLToPath(new URL("./fixtures/issue-80/project", import.meta.url)),
		root,
		{ recursive: true },
	);
	const finals = [
		"FIXTURE-FINAL review-depth:",
		"FIXTURE-FINAL shared-language:",
	];
	const marker =
		"End of Agent Profiles context: 4 section(s): base, reviewer, review-depth, shared-language.";
	const selection = {
		root,
		host: "claude",
		model: "claude-opus-5-5",
		role: "reviewer",
	};

	// Large enough to expose truncation: the payload 0.19.2 embedded is several times the bound bootstrap.
	const full = formatContext(resolveInstructions(selection), {
		invocation: "mcp",
	});
	assert.ok(Buffer.byteLength(full) > 8192, String(Buffer.byteLength(full)));

	const client = await connect(f, [
		"--root",
		root,
		"--host",
		"claude",
		"--model",
		"claude-opus-5-5",
		"--role",
		"reviewer",
	]);
	const instructions = client.getInstructions();
	assert.ok(
		Buffer.byteLength(instructions) < 2048,
		String(Buffer.byteLength(instructions)),
	);
	for (const line of [...finals, "## 1. Scope"])
		assert.ok(!instructions.includes(line), line);

	const result = await client.callTool({ name: "resolve", arguments: {} });
	assert.ok(!result.isError, textOf(result));
	const body = textOf(result);
	assert.equal(body, deliveryText(full, undefined, "context").text);
	const receipt = result._meta["agent-profiles/delivery"];
	assert.equal(receipt.stage, "context");
	assert.equal(receipt.host, selection.host);
	assert.equal(receipt.model, selection.model);
	assert.equal(receipt.role, selection.role);
	assert.deepEqual(receipt.packages, []);
	assert.equal(verifyDelivery(receipt, body), "matched");
	assert.equal(verifyDelivery(receipt, body.slice(0, -1)), "mismatched");
	assert.equal(
		verifyDelivery(receipt, body.replace("Scope", "scope")),
		"mismatched",
	);
	assert.equal(verifyDelivery(receipt, undefined), "unobserved");
	assert.ok(!JSON.stringify(receipt).includes(root));
	assert.ok(!JSON.stringify(receipt).includes(finals[0]));
	for (const line of finals) assert.ok(body.includes(line), line);
	assert.ok(body.indexOf(finals[0]) < body.indexOf(finals[1]));
	assert.equal(body.split("\n").at(-1), marker);
	const replay = (text) => ({ ...result, content: [{ type: "text", text }] });
	const page = (retrieve) =>
		client.callTool({ name: "resolve", arguments: { retrieve } });
	assert.deepEqual(await receiveContext(result, assert.fail), {
		status: "verified",
		body: full,
		pages: 0,
	});
	assert.deepEqual(
		await receiveContext({ ...result, _meta: {} }, assert.fail),
		{ status: "unobserved" },
	);
	const cut = replay(body.slice(0, -1));
	for (const [input, before] of [
		[cut, "suspected-truncation"],
		[replay(body.replace("Scope", "scope")), "mismatched"],
	]) {
		const recovered = await receiveContext(input, page);
		assert.equal(recovered.before, before);
		assert.equal(recovered.status, "verified");
		assert.equal(recovered.body, full);
	}
	const damaged = await receiveContext(cut, async (token) => {
		const response = await page(token);
		response.content[0].text = textOf(response).slice(0, -1);
		return response;
	});
	assert.equal(damaged.status, "suspected-truncation");
	assert.equal(damaged.body, undefined);

	// The shell fallback renders the same bodies and the same final line.
	const shell = run(
		f,
		"resolve",
		"--root",
		root,
		"--host",
		"claude",
		"--identity-source",
		"host-stated",
		"--model",
		"claude-opus-5-5",
		"--role",
		"reviewer",
	);
	assert.equal(shell.status, 0, shell.stderr);
	for (const line of finals) assert.ok(shell.stdout.includes(line), line);
	assert.equal(
		shell.stdout,
		`${formatContext(resolveInstructions({ ...selection, identitySource: "host-stated" }))}\n`,
	);

	// A different local revision can retain the same final marker.
	const roleFile = path.join(root, ".agent-profiles/roles/reviewer.md");
	writeFileSync(
		roleFile,
		`${readFileSync(roleFile, "utf8")}\nSecond revision.\n`,
	);
	const next = await client.callTool({ name: "resolve", arguments: {} });
	const changed = next._meta["agent-profiles/delivery"];
	assert.notEqual(changed.eventId, receipt.eventId);
	assert.notEqual(changed.sha256, receipt.sha256);
	assert.equal(verifyDelivery(changed, textOf(next)), "matched");
	assert.equal(verifyDelivery(receipt, textOf(next)), "mismatched");
	assert.ok(textOf(next).endsWith(marker));
	const stale = await page(`${receipt.source.sha256}:1`);
	assert.equal(stale.isError, true);
	assert.match(textOf(stale), /Delivery changed/);
	assert.equal((await receiveContext(cut, page)).status, "unobserved");
	// Exercise reassembly with repeated, multibyte content across page boundaries.
	writeFileSync(roleFile, "🌱".repeat(9100));
	const large = await client.callTool({ name: "resolve", arguments: {} });
	assert.ok(!large.isError);
	const recovered = await receiveContext(
		{
			...large,
			content: [{ type: "text", text: textOf(large).slice(0, 500) }],
		},
		page,
	);
	assert.ok(recovered.pages >= 3);
	assert.equal(recovered.body, textOf(large).split("\n").slice(1).join("\n"));
});

// #80 controlled failure: in T3 an agent reported a resolver ENOENT and then reviewed
// anyway. Every surface an agent can see must say any failure stops role work.
test("any resolver failure says setup is incomplete on every surface", async (t) => {
	const f = fixture(t);
	const root = path.join(f.base, "issue-80-missing");
	cpSync(
		fileURLToPath(new URL("./fixtures/issue-80/project", import.meta.url)),
		root,
		{ recursive: true },
	);
	rmSync(path.join(root, ".agent-profiles/skills/shared-language/SKILL.md"));
	const flat = (value) => value.replace(/\s+/g, " ");
	const rule = (value) => {
		assert.match(flat(value), /fails in any way/);
		assert.match(
			flat(value),
			/Do no role work \(no review, edits or analysis\) until a later resolve succeeds; reporting the error does not complete setup/,
		);
	};

	// The managed block, both variants, every host.
	for (const host of integrations.map((adapter) => adapter.id))
		for (const mcp of [false, true])
			rule(bootstrapBlock(host, "\n", mcp).toString("utf8"));
	assert.ok(
		RESOLVE_INCOMPLETE.includes("reporting the error does not complete setup"),
	);

	// MCP: unbound instructions, bound instructions whose start-up resolution failed, and the tool error.
	const unbound = await connect(f, ["--root", root]);
	rule(unbound.getInstructions());
	const bound = await connect(f, [
		"--root",
		root,
		"--host",
		"claude",
		"--model",
		"claude-opus-5-5",
		"--role",
		"reviewer",
	]);
	rule(bound.getInstructions());
	assert.match(
		bound.getInstructions(),
		/Resolution at server start failed: .*ENOENT/,
	);
	const result = await bound.callTool({ name: "resolve", arguments: {} });
	assert.ok(result.isError);
	assert.match(textOf(result), /ENOENT/);
	assert.ok(textOf(result).endsWith(RESOLVE_INCOMPLETE), textOf(result));
	assert.doesNotMatch(textOf(result), /End of Agent Profiles context/);

	// Shell fallback: nonzero exit, nothing on stdout, the rule on stderr after the error.
	const shell = run(
		f,
		"resolve",
		"--root",
		root,
		"--host",
		"claude",
		"--identity-source",
		"host-stated",
		"--model",
		"claude-opus-5-5",
		"--role",
		"reviewer",
	);
	assert.equal(shell.status, 1);
	assert.equal(shell.stdout, "");
	assert.match(shell.stderr, /ENOENT/);
	assert.equal(
		shell.stderr.trimEnd().split(/\r?\n/).at(-1),
		RESOLVE_INCOMPLETE,
	);

	// Other commands keep their plain error.
	const other = run(f, "doctor", "--root", root);
	assert.ok(!other.stderr.includes(RESOLVE_INCOMPLETE));
});

test("a bound server refuses selectors that conflict with its binding", async (t) => {
	const f = fixture(t);
	const client = await connect(f, [
		"--root",
		f.root,
		"--model",
		"example-model",
		"--role",
		"reviewer",
	]);
	for (const name of ["resolve", "explain"]) {
		const same = await client.callTool({
			name,
			arguments: { model: "example-model", role: "reviewer" },
		});
		assert.ok(!same.isError, textOf(same));
		const other = await client.callTool({
			name,
			arguments: { role: "implementer" },
		});
		assert.ok(other.isError, name);
		assert.match(textOf(other), /bound to role "reviewer"; omit role/);
	}
	// An unbound selector stays the agent's to supply.
	const roleOnly = await connect(f, ["--root", f.root, "--role", "reviewer"]);
	const supplied = await roleOnly.callTool({
		name: "resolve",
		arguments: { model: "example-model" },
	});
	assert.ok(!supplied.isError, textOf(supplied));
});

test("a failed bound resolution is reported in the instructions, not a crash", async (t) => {
	const f = fixture(t);
	const client = await connect(f, [
		"--root",
		f.root,
		"--model",
		"example-model",
		"--role",
		"no-such-role",
	]);
	assert.match(client.getInstructions(), /Resolution at server start failed/);
	assert.deepEqual((await client.listTools()).tools.length, TOOLS.length);
});

test("resolve returns the MCP rendering and never shell commands", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root]);
	const result = await client.callTool({
		name: "resolve",
		arguments: { model: "example-model", role: "reviewer" },
	});
	assert.ok(!result.isError, textOf(result));
	const expected = formatContext(
		resolveInstructions({
			root: f.root,
			model: "example-model",
			role: "reviewer",
		}),
		{ invocation: "mcp" },
	);
	assert.equal(
		textOf(result),
		deliveryText(expected, undefined, "context").text,
	);
	assert.doesNotMatch(textOf(result), /Command \(/);
	assert.match(textOf(result), /Call the Agent Profiles `resolve` tool again/);
});

test("the CLI rendering of resolve is unchanged", () => {
	const root = project;
	const cliText = formatContext(
		resolveInstructions({ root, model: "example-model" }),
	);
	assert.match(cliText, /Command \(/);
	assert.doesNotMatch(cliText, /Agent Profiles `resolve` tool/);
});

test("explain matches resolve --json", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root]);
	const result = await client.callTool({
		name: "explain",
		arguments: { model: "example-model", role: "reviewer" },
	});
	assert.ok(!result.isError, textOf(result));
	const cliResult = run(
		f,
		"resolve",
		"--root",
		f.root,
		"--model",
		"example-model",
		"--role",
		"reviewer",
		"--json",
	);
	assert.equal(cliResult.status, 0, cliResult.stderr);
	assert.deepEqual(result.structuredContent, JSON.parse(cliResult.stdout));
	assert.deepEqual(JSON.parse(textOf(result)), JSON.parse(cliResult.stdout));
});

test("verify and diff match the CLI on real stamps", async (t) => {
	const f = fixture(t);
	const first = stamp(f, "example-model", "reviewer");
	const second = stamp(f, "other-model", "implementer");
	const client = await connect(f, ["--root", f.root, "--store", f.store]);

	const verified = await client.callTool({
		name: "verify",
		arguments: { digest: first },
	});
	const cliVerify = run(f, "verify", first, "--store", f.store, "--json");
	assert.deepEqual(verified.structuredContent, JSON.parse(cliVerify.stdout));

	const diffed = await client.callTool({
		name: "diff",
		arguments: { before: first, after: second },
	});
	const cliDiff = run(f, "diff", first, second, "--store", f.store, "--json");
	assert.deepEqual(diffed.structuredContent, JSON.parse(cliDiff.stdout));
	assert.ok(diffed.structuredContent.changes.length > 0);
});

test("report errors match the CLI", async (t) => {
	const f = fixture(t);
	stamp(f, "example-model", "reviewer");
	const client = await connect(f, ["--root", f.root, "--store", f.store]);
	const result = await client.callTool({
		name: "report",
		arguments: { resultId: "missing-result" },
	});
	assert.equal(result.isError, true);
	const cliReport = run(
		f,
		"migrate",
		"report",
		"missing-result",
		"--store",
		f.store,
		"--json",
	);
	assert.equal(cliReport.status, 1);
	assert.equal(textOf(result), cliReport.stderr.trim());
});

test("invalid arguments are rejected before any operation runs", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root, "--store", f.store]);
	const result = await client.callTool({
		name: "verify",
		arguments: { digest: "not-a-digest" },
	});
	assert.equal(result.isError, true);
	assert.match(textOf(result), /SHA-256/);
});

test("no tool writes to the repository, store or home", async (t) => {
	const f = fixture(t);
	const first = stamp(f, "example-model", "reviewer");
	const second = stamp(f, "other-model", "implementer");
	const before = {
		repo: tree(f.root),
		store: tree(f.store),
		home: tree(f.home),
	};
	const client = await connect(f, [
		"--root",
		f.root,
		"--store",
		f.store,
		"--model",
		"example-model",
	]);
	const calls = [
		["resolve", { model: "example-model", role: "reviewer" }],
		["explain", { model: "other-model" }],
		["verify", { digest: first }],
		["diff", { before: first, after: second }],
		["report", { resultId: "missing-result" }],
	];
	for (const [name, args] of calls)
		await client.callTool({ name, arguments: args });
	await client.close();
	assert.deepEqual(
		{ repo: tree(f.root), store: tree(f.store), home: tree(f.home) },
		before,
	);
	assert.ok(!existsSync(path.join(f.home, "ambient-store")));
});

test("roots: a tool argument overrides --root; missing roots are refused", async (t) => {
	const f = fixture(t);
	const outside = path.join(f.base, "not-a-repo");
	mkdirSync(outside);
	const client = await connect(f, [], outside);

	const noRoot = await client.callTool({
		name: "resolve",
		arguments: { model: "example-model" },
	});
	assert.equal(noRoot.isError, true);
	assert.match(textOf(noRoot), /--root/);

	const missing = await client.callTool({
		name: "resolve",
		arguments: { model: "example-model", root: path.join(f.base, "absent") },
	});
	assert.equal(missing.isError, true);
	assert.match(textOf(missing), /root is not a directory/);

	const explicit = await client.callTool({
		name: "resolve",
		arguments: { model: "example-model", root: f.root },
	});
	assert.ok(!explicit.isError, textOf(explicit));
});

test("the mcp command validates its options", (t) => {
	const f = fixture(t);
	const redaction = run(f, "mcp", "--redact-client");
	assert.equal(redaction.status, 1);
	assert.match(redaction.stderr, /requires --record-sessions/);
	const extra = run(f, "mcp", "extra");
	assert.equal(extra.status, 1);
	assert.match(extra.stderr, /accepts no positional arguments/);
	const json = run(f, "mcp", "--json");
	assert.equal(json.status, 1);
	assert.match(json.stderr, /--json is not supported by mcp/);
	const twoRoles = run(f, "mcp", "--role", "a", "--role", "b");
	assert.equal(twoRoles.status, 1);
	assert.match(twoRoles.stderr, /one --role/);
});

test("bound instructions carry the session's stamp digest without writing it", async (t) => {
	const f = fixture(t);
	const args = [
		"--root",
		f.root,
		"--store",
		f.store,
		"--model",
		"example-model",
		"--role",
		"reviewer",
	];
	const before = tree(f.store);
	const first = await connect(f, args);
	const line = first.getInstructions().split("\n")[1];
	const match = /^Stamp: sha256 ([0-9a-f]{64}) \(not retained;/.exec(line);
	assert.ok(match, line);
	assert.deepEqual(tree(f.store), before);

	// The same selectors captured through the CLI record exactly that digest.
	const captured = run(
		f,
		"stamp",
		"--root",
		f.root,
		"--store",
		f.store,
		"--model",
		"example-model",
		"--role",
		"reviewer",
		"--json",
	);
	assert.equal(captured.status, 0, captured.stderr);
	assert.equal(JSON.parse(captured.stdout).digest, match[1]);

	const second = await connect(f, args);
	assert.equal(
		second.getInstructions().split("\n")[1],
		`Stamp: sha256 ${match[1]} (retained in the store; the \`verify\` tool reads it).`,
	);
	const verified = await second.callTool({
		name: "verify",
		arguments: { digest: match[1] },
	});
	assert.ok(!verified.isError, textOf(verified));
});

test("unbound instructions carry no stamp line", async (t) => {
	const f = fixture(t);
	const client = await connect(f, ["--root", f.root]);
	assert.doesNotMatch(client.getInstructions(), /^Stamp:/m);
});

for (const era of ["legacy", "modern"]) {
	test(`roots (${era} protocol): the configured workspace root selects the project`, async (t) => {
		const f = fixture(t);
		const outside = path.join(f.base, "elsewhere");
		const plain = path.join(f.base, "plain");
		mkdirSync(outside);
		mkdirSync(plain);
		const client = await connect(f, [], outside, {
			roots: [plain, f.root],
			era,
		});
		const result = await client.callTool({
			name: "resolve",
			arguments: { model: "example-model", role: "reviewer" },
		});
		assert.ok(!result.isError, textOf(result));
		assert.equal(
			textOf(result).split("\n").slice(1).join("\n"),
			formatContext(
				resolveInstructions({
					root: f.root,
					model: "example-model",
					role: "reviewer",
				}),
				{ invocation: "mcp" },
			),
		);
		const explained = await client.callTool({
			name: "explain",
			arguments: { model: "example-model" },
		});
		assert.ok(!explained.isError, textOf(explained));
	});

	test(`roots (${era} protocol): several configured roots are refused; none falls back to cwd`, async (t) => {
		const f = fixture(t);
		const other = path.join(f.base, "other");
		cpSync(
			path.join(f.root, ".agent-profiles"),
			path.join(other, ".agent-profiles"),
			{ recursive: true },
		);
		const outside = path.join(f.base, "elsewhere");
		mkdirSync(outside);
		const ambiguous = await connect(f, [], outside, {
			roots: [f.root, other],
			era,
		});
		const refused = await ambiguous.callTool({
			name: "resolve",
			arguments: { model: "example-model" },
		});
		assert.equal(refused.isError, true);
		assert.match(textOf(refused), /several workspace roots/);
		assert.match(textOf(refused), /pass root/);

		const unconfigured = await connect(f, [], outside, {
			roots: [outside],
			era,
		});
		const fallback = await unconfigured.callTool({
			name: "resolve",
			arguments: { model: "example-model" },
		});
		assert.equal(fallback.isError, true);
		assert.match(textOf(fallback), /--root/);
	});
}

test("roots: --root and a root argument take precedence over workspace roots", async (t) => {
	const f = fixture(t);
	const other = path.join(f.base, "other");
	cpSync(
		path.join(f.root, ".agent-profiles"),
		path.join(other, ".agent-profiles"),
		{ recursive: true },
	);
	// Both roots configured would be ambiguous, so success proves roots were not consulted.
	const pinned = await connect(f, ["--root", f.root], f.base, {
		roots: [f.root, other],
	});
	const viaFlag = await pinned.callTool({
		name: "resolve",
		arguments: { model: "example-model" },
	});
	assert.ok(!viaFlag.isError, textOf(viaFlag));
	const open = await connect(f, [], f.base, { roots: [f.root, other] });
	const viaArgument = await open.callTool({
		name: "resolve",
		arguments: { model: "example-model", root: other },
	});
	assert.ok(!viaArgument.isError, textOf(viaArgument));
});

test("Codex turn metadata routes each MCP call independently and stays out of the response", async (t) => {
	const f = fixture(t);
	const file = path.join(f.root, ".agent-profiles/agents.yaml");
	writeFileSync(
		file,
		readFileSync(file, "utf8")
			.replace("example-model:", "gpt-6.3-astra:")
			.replace(
				/models:\r?\n/,
				"models:\n  gpt-6.2-astra:\n    profile: scaffolded\n",
			),
	);
	const sessions = path.join(f.base, "sessions");
	f.env.AGENT_PROFILES_SESSIONS = sessions;
	const client = await connect(
		f,
		["--host", "codex", "--record-sessions", "--redact-client"],
		f.root,
		{
			era: "modern",
			clientName: "codex-mcp-client",
		},
	);
	const call = (name, model, args = {}) =>
		client.callTool({
			name,
			arguments: args,
			_meta: {
				"x-codex-turn-metadata": {
					model,
					workspaces: { "private-workspace": {} },
				},
			},
		});
	const first = await call("explain", "gpt-6.2-astra");
	assert.ok(!first.isError, textOf(first));
	assert.equal(first.structuredContent.profile, "scaffolded");
	assert.equal(first.structuredContent.identity.source, "host");
	assert.doesNotMatch(JSON.stringify(first), /private-workspace/);
	const second = await call("resolve", "gpt-6.3-astra");
	assert.match(textOf(second), /Profile: autonomous \(model gpt-6\.3-astra/);
	const fallback = await client.callTool({ name: "explain", arguments: {} });
	assert.equal(fallback.structuredContent.identity.raw, null);
	assert.equal(fallback.structuredContent.profile, "constrained");
	const record = readFileSync(
		path.join(
			sessions,
			readdirSync(sessions, { recursive: true }).find((file) =>
				file.endsWith(".json"),
			),
		),
		"utf8",
	);
	assert.equal(JSON.parse(record).client, null);
	assert.doesNotMatch(
		record,
		/codex-mcp-client|private-workspace|x-codex-turn-metadata/,
	);
	assert.deepEqual(
		JSON.parse(record).resolutions.map((r) => r.model),
		["gpt-6.2-astra", "gpt-6.3-astra", null],
	);
	const explicit = await call("explain", "gpt-6.3-astra", {
		model: "gpt-6.3-astra",
		identitySource: "user",
	});
	assert.equal(explicit.structuredContent.identity.source, "user");
	for (const bad of [
		await call("resolve", "gpt-6.2-astra", { model: "gpt-6.3-astra" }),
		await call("explain", "bad\nmodel"),
	]) {
		assert.equal(bad.isError, true);
		assert.match(textOf(bad), /Codex turn model/);
		assert.doesNotMatch(
			textOf(bad),
			/private-workspace|# Agent Profiles context/,
		);
	}
});
test("Codex metadata cannot override a binding or route another client or host", async (t) => {
	const f = fixture(t);
	for (const [clientName, host, model] of [
		["codex-mcp-client", "codex", "fixed"],
		["other", "codex"],
		["codex-mcp-client", "claude"],
	]) {
		const c = await connect(
			f,
			["--host", host, ...(model ? ["--model", model] : [])],
			f.root,
			{ clientName },
		);
		const r = await c.callTool({
			name: "explain",
			arguments: {},
			_meta: { "x-codex-turn-metadata": { model: "example-model" } },
		});
		if (model) {
			assert.equal(r.isError, true);
			assert.match(textOf(r), /Codex turn model/);
		} else assert.equal(r.structuredContent.identity.raw, null);
	}
});

test("invocation exposes only approved skill bodies and denies selector overrides", {
	skip: noKeygen,
}, async (t) => {
	const f = fixture(t);
	const signed = signedFixture(t, {
		skillSuffix: "recovery sample ".repeat(1100) + "END OF SAMPLE",
		policy: { require_approval: true },
	});
	f.env.AGENT_PROFILES_TRUST = signed.trust;
	const history = path.join(f.base, "delivery-history");
	f.env.AGENT_PROFILES_SESSIONS = history;
	const args = [
		"--root",
		signed.root,
		"--store",
		signed.store,
		"--host",
		"codex",
		"--invoke-skill",
		"review",
	];
	const client = await connect(f, args, f.root, {
		clientName: "codex-mcp-client",
	});
	assert.deepEqual(
		(await client.listTools()).tools.map((tool) => tool.name),
		["resolve"],
	);
	assert.equal(client.getServerCapabilities().resources, undefined);
	assert.doesNotMatch(client.getInstructions(), /library|Reviewer|Base/);
	await assert.rejects(
		client.readResource({
			uri: "agent-profiles://library/@example/review/1.1.0/SKILL.md",
		}),
	);
	const request = (extra = {}, model = "fictional-small") =>
		client.callTool({
			name: "resolve",
			arguments: { skills: ["review"], ...extra },
			_meta: { "x-codex-turn-metadata": { model } },
		});
	assert.equal((await request()).isError, true);
	approve(signed, "1.0.0");
	const ok = await request();
	assert.ok(!ok.isError, textOf(ok));
	const receipt = ok._meta["agent-profiles/delivery"];
	const received = textOf(ok);
	assert.equal(
		receipt.sha256,
		createHash("sha256").update(received).digest("hex"),
	);
	assert.equal(receipt.bytes, Buffer.byteLength(received));
	assert.deepEqual(
		receipt.packages.map((p) => [p.id, p.version]),
		[["review", "1.0.0"]],
	);
	assert.match(receipt.packages[0].sha256, /^[a-f0-9]{64}$/);
	assert.equal(verifyDelivery(receipt, received), "matched");
	const startup = await connect(
		f,
		["--root", signed.root, "--store", signed.store, "--host", "codex"],
		f.root,
		{ clientName: "codex-mcp-client" },
	);
	const context = await startup.callTool({
		name: "resolve",
		arguments: { skills: ["review"] },
		_meta: {
			"x-codex-turn-metadata": {
				model: "fictional-small",
				private: "omit-this",
			},
		},
	});
	assert.ok(!context.isError, textOf(context));
	const contextReceipt = context._meta["agent-profiles/delivery"];
	assert.equal(contextReceipt.model, "fictional-small");
	assert.equal(contextReceipt.host, "codex");
	assert.deepEqual(contextReceipt.packages, receipt.packages);
	assert.equal(verifyDelivery(contextReceipt, textOf(context)), "matched");
	assert.doesNotMatch(
		JSON.stringify(contextReceipt),
		/omit-this|END OF SAMPLE/,
	);
	// Simulate a client with a truncated preview and no access to MCP metadata.
	const preview = received.split("\n", 1)[0];
	let token = /^AP recovery token: ([a-f0-9]{64}:1)\./.exec(preview)?.[1];
	assert.ok(token);
	const parts = [];
	for (let number = 1; number <= 2; number++) {
		const page = await request({ retrieve: token });
		assert.ok(!page.isError);
		const wire = textOf(page);
		const lines = wire.split("\n");
		assert.equal(lines.shift(), `AP page ${token}`);
		const trailer = lines.pop();
		parts.push(lines.join("\n"));
		if (number === 1) {
			token = /^Next retrieve: ([a-f0-9]{64}:2)$/.exec(trailer)?.[1];
			assert.ok(token);
		} else assert.equal(trailer, `Retrieval complete: ${token}`);
		assert.equal(
			verifyDelivery(page._meta["agent-profiles/delivery"], wire),
			"matched",
		);
	}
	assert.equal(parts.join(""), received.slice(preview.length + 1));
	assert.ok(parts.join("").endsWith("End of Agent Profiles skill: review"));
	for (const retrieve of [
		`${"0".repeat(64)}:1`,
		`${receipt.source.sha256}:3`,
	]) {
		const stale = await request({ retrieve });
		assert.equal(stale.isError, true);
		assert.doesNotMatch(textOf(stale), /# 1\.0\.0/);
	}
	assert.equal(verifyDelivery(receipt, received.slice(0, -1)), "mismatched");
	assert.equal(
		verifyDelivery(receipt, received.replace("1.0.0", "1.0.1")),
		"mismatched",
	);
	assert.equal(verifyDelivery(receipt, undefined), "unobserved");
	assert.equal(verifyDelivery(undefined, received), "unobserved");
	assert.match(textOf(ok), /# 1\.0\.0/);
	assert.doesNotMatch(textOf(ok), /1\.1\.0|# Base|# Reviewer/);
	assert.equal((await request({}, null)).isError, true);
	for (const extra of [
		{ root: f.root },
		{ model: "other" },
		{ role: "reviewer" },
		{ skills: ["other"] },
		{ skills: ["review", "review"] },
	]) {
		const denied = await request(extra);
		assert.equal(denied.isError, true, JSON.stringify(extra));
		assert.doesNotMatch(textOf(denied), /# 1\.0\.0/);
	}
	assert.ok(!existsSync(history));
	const fixed = await connect(
		f,
		[
			...args,
			"--model",
			"fictional-small",
			"--record-sessions",
			"--redact-client",
		],
		f.root,
		{ era: "modern" },
	);
	const call = () =>
		fixed.callTool({ name: "resolve", arguments: { skills: ["review"] } });
	const initial = await call();
	assert.match(textOf(initial), /# 1\.0\.0/);
	const first = initial._meta["agent-profiles/delivery"];
	const recovery = await fixed.callTool({
		name: "resolve",
		arguments: { skills: ["review"], retrieve: `${first.source.sha256}:2` },
	});
	const last = recovery._meta["agent-profiles/delivery"];
	rmSync(signed.trust);
	assert.equal((await call()).isError, true);
	const listed = run(f, "sessions", "--root", signed.root, "--json");
	assert.equal(listed.status, 0, listed.stderr);
	assert.doesNotMatch(
		listed.stdout,
		/# 1\.0\.0|AP recovery token|Use these skill bodies|1\.1\.0|x-codex-turn-metadata/,
	);
	assert.equal(JSON.parse(listed.stdout).sessions[0].client, null);
	assert.doesNotMatch(listed.stdout, /agent-profiles-test/);
	const events = JSON.parse(listed.stdout).sessions[0].resolutions;
	assert.equal(events.length, 2);
	assert.deepEqual(
		events.map((e) => e.delivery.eventId),
		[first.eventId, last.eventId],
	);
	assert.notEqual(first.eventId, last.eventId);
	assert.deepEqual(
		events.map((e) => e.delivery.page),
		[null, 2],
	);
	assert.equal(events[1].delivery.finalPage, true);
	for (const [i, e] of events.entries()) {
		assert.equal(e.via, "invoke");
		assert.equal(e.model, "fictional-small");
		assert.deepEqual(e.delivery.source, first.source);
		assert.equal(e.delivery.response.sha256, [first, last][i].sha256);
		assert.deepEqual(
			e.packages.map((p) => p.sha256),
			[first.packages[0].sha256],
		);
	}
	const report = run(f, "sessions", "--root", signed.root);
	assert.match(report.stdout, /recovery page 2 .*client receipt unknown/);
	assert.doesNotMatch(report.stdout, /undefined/);
});

test("invocation refuses incomplete and mixed modes", () => {
	const common = [
		"--root",
		project,
		"--host",
		"codex",
		"--invoke-skill",
		"review",
	];
	for (const args of [
		["--invoke-skill", "review"],
		["--host", "auto"],
		[
			"--root",
			project,
			"--host",
			"auto",
			"--invoke-skill",
			"review",
			"--model",
			"other",
		],
		[...common, "--skills-extension", "--role", "reviewer"],
		["--root", project, "--host", "claude", "--invoke-skill", "review"],
	]) {
		const result = spawnSync(process.execPath, [cli, "mcp", ...args], {
			encoding: "utf8",
			timeout: 5000,
		});
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /--invoke-skill/);
	}
});

test("invocation requires signed dependencies and loads them only through their owner", {
	skip: noKeygen,
}, async (t) => {
	const f = fixture(t);
	const signed = signedFixture(t, { policy: { require_approval: true } });
	f.env.AGENT_PROFILES_TRUST = signed.trust;
	const { parse, stringify } = await import("yaml");
	const { installDependencies } = await import("../src/package-lock.ts");
	const config = path.join(signed.root, ".agent-profiles", "agents.yaml");
	const data = parse(readFileSync(config, "utf8"));
	data.roles.reviewer.skills = {
		required: [],
		available: ["review", "helper"],
	};
	data.skills.review.requires = ["helper"];
	data.skills.helper = { package: "@example/review", version: "1.1.0" };
	writeFileSync(config, stringify(data));
	approve(signed, "1.0.0");
	approve(signed, "1.1.0");
	installDependencies({ root: signed.root, storeRoot: signed.store });
	const c = await connect(f, [
		"--root",
		signed.root,
		"--store",
		signed.store,
		"--host",
		"gemini",
		"--model",
		"fictional-small",
		"--invoke-skill",
		"review",
	]);
	const call = (skill) =>
		c.callTool({ name: "resolve", arguments: { skills: [skill] } });
	assert.equal((await call("helper")).isError, true);
	const result = await call("review");
	assert.match(textOf(result), /# 1\.1\.0[\s\S]+# 1\.0\.0/);
	rmSync(
		path.join(
			signed.root,
			".agent-profiles",
			"approvals",
			"@example",
			"review",
			"1.1.0",
		),
		{ recursive: true },
	);
	const denied = await call("review");
	assert.equal(denied.isError, true);
	assert.doesNotMatch(textOf(denied), /@example|# 1\./);
});

test("automatic invocation follows each model and consumes Claude hook identity once", {
	skip: noKeygen,
}, async (t) => {
	const f = fixture(t);
	const signed = signedFixture(t, { policy: { require_approval: true } });
	const { installDependencies } = await import("../src/package-lock.ts");
	const file = path.join(signed.root, ".agent-profiles/agents.yaml");
	writeFileSync(
		file,
		`${readFileSync(file, "utf8")}\nassignments:\n  small:\n    when: {model: fictional-small}\n    versions: {skills.review: 1.1.0}\n`,
	);
	installDependencies({ root: signed.root, storeRoot: signed.store });
	approve(signed, "1.0.0");
	approve(signed, "1.1.0");
	f.env.AGENT_PROFILES_TRUST = signed.trust;
	f.env.CLAUDE_CODE_SESSION_ID = "session";
	const args = [
		"--root",
		signed.root,
		"--store",
		signed.store,
		"--host",
		"auto",
		"--invoke-skill",
		"review",
	];
	const call = (client, meta, retrieve = undefined) =>
		client.callTool({
			name: "resolve",
			arguments: { skills: ["review"], retrieve },
			_meta: meta,
		});
	const codex = await connect(f, args, f.root, {
		clientName: "codex-mcp-client",
	});
	const claude = await connect(f, args, f.root, { clientName: "claude-code" });
	const turn = (model) => ({ "x-codex-turn-metadata": { model } });
	const tool = (id) => ({ "claudecode/toolUseId": id });
	assert.equal((await call(codex, {})).isError, true);
	assert.equal((await call(claude, turn("fictional-small"))).isError, true);
	assert.equal(
		(await call(codex, { ...turn("fictional-small"), ...tool("a") })).isError,
		true,
	);
	assert.equal((await call(claude, tool("a"))).isError, true);
	const hookFor = (id, model, retrieve = undefined) => {
		const hook = spawnSync(process.execPath, [cli, "claude-invoke"], {
			env: f.env,
			encoding: "utf8",
			input: JSON.stringify({
				hook_event_name: "PreToolUse",
				tool_name: "mcp__apinvoke__resolve",
				tool_input: { skills: ["review"], retrieve },
				model,
				session_id: "session",
				tool_use_id: id,
			}),
		});
		assert.equal(hook.status, 0, hook.stderr);
		assert.deepEqual(JSON.parse(hook.stdout), {});
	};
	hookFor("a", "fictional-small");
	hookFor("b", "other");
	for (const [id, model, expected] of [
		["b", "other", /# 1\.0\.0/],
		["a", "fictional-small", /# 1\.1\.0/],
	]) {
		assert.match(textOf(await call(codex, turn(model))), expected);
		const first = await call(claude, tool(id));
		assert.match(textOf(first), expected);
		const retrieve =
			first._meta["agent-profiles/delivery"].source.sha256 + ":1";
		hookFor(id + "-page", model, retrieve);
		assert.match(
			textOf(await call(claude, tool(id + "-page"), retrieve)),
			/Retrieval complete/,
		);
		assert.equal(
			(await call(claude, tool(id + "-page"), retrieve)).isError,
			true,
		);
		assert.equal((await call(claude, tool(id))).isError, true);
	}
	assert.match(textOf(await call(codex, turn("other"))), /# 1\.0\.0/);
});

test("recovery preserves UTF-8 at page boundaries and rejects a changed selection", () => {
	const original = `${"x".repeat(15999)}🙂${"y".repeat(16000)}`;
	const hash = deliveryText(original).source.sha256;
	let token = `${hash}:1`,
		rebuilt = "";
	while (token) {
		const page = deliveryText(original, token);
		rebuilt += page.text.slice(
			page.text.indexOf("\n") + 1,
			page.text.lastIndexOf("\n"),
		);
		token = page.next;
	}
	assert.equal(rebuilt, original);
	assert.throws(() => deliveryText(`${original}!`, `${hash}:2`), /changed/);
});
