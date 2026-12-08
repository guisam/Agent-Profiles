// #127: the MCP Skills extension prototype behind `mcp --skills-extension`. The catalog
// is the bound session's resolution, enforced on skills/get and resources/read too,
// and every served byte comes from a verified package object.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { stringify } from "yaml";
import * as z from "zod";
import { publishPackage } from "../src/library.ts";
import { installDependencies } from "../src/package-lock.ts";

const cli = fileURLToPath(new URL("../bin/agent-profiles.ts", import.meta.url));
const EXTENSION = "io.modelcontextprotocol/skills";

function put(file, content) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

const skillMd = (name, body = "Follow these steps.\n") =>
	`---\nname: ${name}\ndescription: The ${name} skill.\n---\n${body}`;

function fixture(t) {
	const dir = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "agent-profiles-mcp-skills-")),
	);
	const clients = [];
	t.after(async () => {
		for (const client of clients) await client.close();
		fs.rmSync(dir, {
			recursive: true,
			force: true,
			maxRetries: 10,
			retryDelay: 100,
		});
	});
	const root = path.join(dir, "project");
	const store = path.join(dir, "store");
	const home = path.join(dir, "home");
	fs.mkdirSync(home);
	const publish = (name, files) => {
		const source = path.join(dir, "sources", name.replace(/[@/]/g, "_"));
		put(
			path.join(source, "package.yaml"),
			stringify({
				schema_version: 1,
				package: {
					name,
					version: "1.0.0",
					type: "skill",
					description: `${name} for tests.`,
				},
				entrypoint: "SKILL.md",
				behavior: { delivery: "instruction", hosts: [], effects: [] },
			}),
		);
		for (const [file, content] of Object.entries(files))
			put(path.join(source, file), content);
		publishPackage({ storeRoot: store, sourceDirectory: source });
	};
	publish("@example/review", { "SKILL.md": skillMd("review") });
	publish("@example/style", {
		"SKILL.md": skillMd("style"),
		"references/GUIDE.md": "# Guide\n\nUse tabs.\n",
		"assets/logo.bin": Buffer.from([0, 1, 2, 255]),
	});
	publish("@example/build", { "SKILL.md": skillMd("build") });
	publish("@other/sneaky", { "SKILL.md": skillMd("sneaky") });
	// No frontmatter name: the extension can't serve it (resolve still delivers it).
	publish("@example/legacy", {
		"SKILL.md": "---\ndescription: Legacy.\n---\nOld.\n",
	});
	put(path.join(root, ".agent-profiles/profiles/base.md"), "# Base\n");
	put(path.join(root, ".agent-profiles/roles/reviewer.md"), "# Reviewer\n");
	put(path.join(root, ".agent-profiles/roles/builder.md"), "# Builder\n");
	put(
		path.join(root, ".agent-profiles/skills/local/SKILL.md"),
		skillMd("local"),
	);
	// The project narrows namespaces: @other/sneaky is withheld (#71).
	put(
		path.join(root, ".agent-profiles/trust.yaml"),
		stringify({ version: 1, namespaces: ["@example/*"] }),
	);
	put(
		path.join(root, ".agent-profiles/agents.yaml"),
		stringify({
			version: 2,
			default_profile: "base",
			default_role: "reviewer",
			models: { "fictional-small": { profile: "base" } },
			families: {},
			profiles: { base: { file: "profiles/base.md" } },
			roles: {
				reviewer: {
					file: "roles/reviewer.md",
					skills: {
						required: ["review"],
						available: ["style", "sneaky", "legacy", "local"],
					},
				},
				builder: {
					file: "roles/builder.md",
					skills: { required: ["build"], available: [] },
				},
			},
			skills: {
				review: { package: "@example/review", version: "1.0.0" },
				style: { package: "@example/style", version: "1.0.0" },
				build: { package: "@example/build", version: "1.0.0" },
				sneaky: { package: "@other/sneaky", version: "1.0.0" },
				legacy: { package: "@example/legacy", version: "1.0.0" },
				local: { file: ".agent-profiles/skills/local/SKILL.md" },
			},
		}),
	);
	installDependencies({ root, storeRoot: store });
	const env = {
		...process.env,
		HOME: home,
		USERPROFILE: home,
		AGENT_PROFILES_STORE: path.join(home, "ambient-store"),
		AGENT_PROFILES_TRUST: path.join(home, "no-machine-trust.yaml"),
	};
	return { dir, root, store, home, env, clients };
}

async function connect(f, extra = []) {
	const client = new Client({ name: "agent-profiles-test", version: "1" });
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [cli, "mcp", "--root", f.root, "--store", f.store, ...extra],
		cwd: f.root,
		env: f.env,
		stderr: "pipe",
	});
	const stderr = [];
	transport.stderr?.on("data", (chunk) => stderr.push(String(chunk)));
	await client.connect(transport);
	f.clients.push(client);
	return { client, skills: new SkillsClient(client), stderr };
}

const sha = (bytes) =>
	`sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const uriOf = (pkg, skill) =>
	`skill://${pkg.replace(/^@/, "")}/1.0.0/${skill}/SKILL.md`;

test("without --skills-extension no skills capability or method is offered", async (t) => {
	const f = fixture(t);
	const { client, skills } = await connect(f, ["--role", "reviewer"]);
	const capabilities = client.getServerCapabilities();
	assert.equal(capabilities?.extensions?.[EXTENSION], undefined);
	assert.equal(skills.supported, false);
	await assert.rejects(
		client.request({ method: "skills/list", params: {} }, z.object({}).loose()),
		/not found|-32601/i,
	);
	const templates = await client.listResourceTemplates();
	assert.deepEqual(
		templates.resourceTemplates.map((item) => item.uriTemplate),
		["agent-profiles://library/{scope}/{name}/{version}/{+path}"],
	);
});

test("--skills-extension needs a bound session", () => {
	const result = spawnSync(
		process.execPath,
		[cli, "mcp", "--skills-extension"],
		{ encoding: "utf8", cwd: path.dirname(cli) },
	);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /--skills-extension needs a bound session/);
});

test("the list is the bound role's packaged, trusted skills only", async (t) => {
	const f = fixture(t);
	const reviewer = await connect(f, [
		"--role",
		"reviewer",
		"--skills-extension",
	]);
	assert.ok(reviewer.skills.supported);
	const listing = await reviewer.skills.list();
	assert.deepEqual(listing.invalid, []);
	assert.deepEqual(
		listing.skills.map((skill) => skill.uri),
		[uriOf("@example/review", "review"), uriOf("@example/style", "style")],
	);
	assert.equal(listing.ttlMs ?? 0, 0);
	// Unservable entries are reported on stderr, never on stdout.
	const log = reviewer.stderr.join("");
	assert.match(log, /@example\/legacy@1\.0\.0: not served/);

	const builder = await connect(f, ["--role", "builder", "--skills-extension"]);
	assert.deepEqual(
		(await builder.skills.list()).skills.map((skill) => skill.uri),
		[uriOf("@example/build", "build")],
	);
});

test("direct get and read of an unselected or withheld skill are refused", async (t) => {
	const f = fixture(t);
	const { client, skills } = await connect(f, [
		"--role",
		"reviewer",
		"--skills-extension",
	]);
	for (const uri of [
		uriOf("@example/build", "build"), // another role's skill
		uriOf("@other/sneaky", "sneaky"), // withheld by the trust policy
		uriOf("@example/legacy", "legacy"), // not servable
		"skill://local/SKILL.md", // project-local
	]) {
		await assert.rejects(skills.get(uri), /No skill is served/, uri);
		await assert.rejects(
			client.readResource({ uri }),
			/not found|-32602|-32002/i,
			uri,
		);
	}
	// A path inside a selected skill's folder that isn't in its manifest.
	await assert.rejects(
		client.readResource({
			uri: uriOf("@example/style", "style").replace("SKILL.md", "package.yaml"),
		}),
		/not found|-32602|-32002/i,
	);
	// The same URIs are served to a server bound to the role that selects them.
	const builder = await connect(f, ["--role", "builder", "--skills-extension"]);
	const { skill } = await builder.skills.get(uriOf("@example/build", "build"));
	assert.equal(skill.frontmatter.name, "build");
});

test("digests and sizes match the verified package bytes", async (t) => {
	const f = fixture(t);
	const { client, skills } = await connect(f, [
		"--role",
		"reviewer",
		"--skills-extension",
	]);
	const { skill } = await skills.get(uriOf("@example/style", "style"));
	const expected = {
		"SKILL.md": Buffer.from(skillMd("style")),
		"assets/logo.bin": Buffer.from([0, 1, 2, 255]),
		"references/GUIDE.md": Buffer.from("# Guide\n\nUse tabs.\n"),
	};
	const base = uriOf("@example/style", "style").replace("SKILL.md", "");
	assert.deepEqual(
		skill.resources.map(({ uri, digest, size }) => ({ uri, digest, size })),
		Object.entries(expected).map(([file, bytes]) => ({
			uri: `${base}${file}`,
			digest: sha(bytes),
			size: bytes.length,
		})),
	);
	for (const [file, bytes] of Object.entries(expected)) {
		const read = await skills.read(skill, file);
		assert.equal(read.verified, true, file);
		assert.deepEqual(Buffer.from(read.bytes), bytes, file);
	}
	// The same bytes as library_read, the verified path (#67).
	const viaTool = await client.callTool({
		name: "library_read",
		arguments: {
			name: "@example/style",
			version: "1.0.0",
			path: "references/GUIDE.md",
		},
	});
	assert.equal(viaTool.structuredContent.text, "# Guide\n\nUse tabs.\n");
});

test("a tampered store object serves nothing", async (t) => {
	const f = fixture(t);
	const { skills } = await connect(f, [
		"--role",
		"reviewer",
		"--skills-extension",
	]);
	assert.equal((await skills.list()).skills.length, 2);
	// Change the stored bytes of one style file in place.
	const objects = path.join(f.store, "objects");
	let changed = 0;
	const walk = (folder) => {
		for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
			const file = path.join(folder, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (fs.readFileSync(file, "utf8").includes("Use tabs.")) {
				fs.chmodSync(file, 0o644);
				fs.writeFileSync(file, "# Guide\n\nUse spaces.\n");
				changed++;
			}
		}
	};
	walk(objects);
	assert.ok(changed > 0, "found the stored GUIDE.md");
	// The pinned object no longer verifies, so the session's resolution fails and
	// neither the list nor a direct lookup serves anything.
	await assert.rejects(skills.list(), /digest mismatch/);
	await assert.rejects(
		skills.get(uriOf("@example/review", "review")),
		/digest mismatch/,
	);
});

// #127 audit fixes, checked on both protocol eras.
for (const era of ["2025-11-25", "2026-07-28"])
	test(`${era}: roots discovery, resolve, session client and a missing resource`, async (t) => {
		const f = fixture(t);
		const client = new Client(
			{ name: "agent-profiles-test", version: "1" },
			{
				capabilities: { roots: {} },
				...(era === "2026-07-28"
					? { versionNegotiation: { mode: { pin: era } } }
					: {}),
			},
		);
		client.setRequestHandler("roots/list", async () => ({
			roots: [{ uri: pathToFileURL(f.root).href }],
		}));
		// No --root and a working directory outside the project: the root comes from the host.
		await client.connect(
			new StdioClientTransport({
				command: process.execPath,
				args: [cli, "mcp", "--store", f.store, "--record-sessions"],
				cwd: f.home,
				env: f.env,
				stderr: "pipe",
			}),
		);
		f.clients.push(client);
		assert.equal(client.getNegotiatedProtocolVersion(), era);
		const resolved = await client.callTool({
			name: "resolve",
			arguments: { model: "fictional-small" },
		});
		assert.equal(resolved.isError, undefined);
		assert.match(resolved.content[0].text, /End of Agent Profiles context:/);
		assert.match(resolved.content[0].text, /# Reviewer/);
		// 2026-07-28 has no initialize: the client is named per request.
		const sessions = path.join(f.home, ".agent-profiles", "sessions");
		const [record] = fs
			.readdirSync(sessions, { recursive: true })
			.filter((file) => String(file).endsWith(".json"))
			.map((file) => JSON.parse(fs.readFileSync(path.join(sessions, file))));
		assert.deepEqual(record.client, {
			name: "agent-profiles-test",
			version: "1",
		});
		// An absent library file is "not found" (-32602), and the store path stays private.
		await assert.rejects(
			client.readResource({
				uri: "agent-profiles://library/example/absent/1.0.0/SKILL.md",
			}),
			(error) => {
				assert.equal(error.code, -32602);
				assert.ok(!error.message.includes(f.store), error.message);
				return true;
			},
		);
	});
