# MCP service

`agent-profiles mcp` serves Agent Profiles' read-only operations to any host
that speaks the [Model Context Protocol](https://modelcontextprotocol.io) over
stdio. It is optional: every tool has a CLI equivalent, and removing the server
changes nothing else. Tracking issues:
[#38 skill librarian](https://github.com/guisam/Agent-Profiles/issues/38) and
[#39 this service's first phase](https://github.com/guisam/Agent-Profiles/issues/39).

The server uses the official MCP TypeScript SDK v2
(`@modelcontextprotocol/server`). Only the `mcp` command loads it.

## Why use it

- **No shell permission for `resolve`.** The Bash bootstrap needs a permission
  rule, a trusted workspace and the right shell (see the
  [Claude Code compatibility record](hosts/claude-code.md)). A tool call does not.
- **A shared read-only service for MCP hosts**, alongside each host's project bootstrap.
- **Session instructions.** Started with `--model` or `--role`, the server's MCP
  `instructions` name the bound selection and require a `resolve` call; they do
  not contain the profile or skill bodies. Keep the project bootstrap for delayed
  connections and shell fallback.

## Command

```
agent-profiles mcp [--root <directory>] [--store <directory>] [--host <id>]
                   [--model <id>] [--family <id>]
                   [--identity-source host|host-stated|user] [--role <id>]
                   [--record-sessions] [--skills-extension]
```

- stdout carries the protocol; diagnostics go to stderr.
- `--root`: project for every call. See [Choosing the project](#choosing-the-project)
  for the order used without it.
- `--store`: package and stamp store for `verify`, `diff` and `report`. Tools
  cannot choose a store.
- `--host`, `--model`, `--family`, `--identity-source`, `--role`: server bindings.
  Tool calls may fill unbound values or repeat a bound value; conflicting values
  are refused. Change the server binding when changing a bound model or role.
- `--record-sessions`: write a machine-local [session record](sessions.md) of
  each resolution. Off by default.
- `--skills-extension`: prototype, off by default. Also serve the session's
  packaged skills over the MCP Skills extension. Needs `--model` or `--role`. See
  [Skills extension (prototype)](#skills-extension-prototype).

## Verify startup instructions (0.108.0 preview)

The MCP initialization message only prompts the client to call the resolver. When a rule appears to be missing, inspect a successful ordinary MCP `resolve` response at the client. Its `_meta["agent-profiles/delivery"]` receipt has `stage: "context"`. Compare the UTF-8 byte count and SHA-256 of the first decoded text block against `bytes` and `sha256` before trimming or rendering. Both equal means **matched**. A difference means **mismatched**. Missing text or a missing or invalid receipt means **unobserved**.

For two runs, keep each `eventId`, project commit if known, host, model, role, package IDs, versions and digests, plus the observed result. Compare each response to its own receipt first. If both match but the hashes differ, AP prepared different text. Check the selections and revisions before attributing a regression to the model. Local edits can change the hash without changing the final marker. A hash cannot identify a Git commit.

- **Codex and Claude Code** — The test MCP client can inspect the tool response. Claude’s invocation hook supplies model identity. Check skill text on the subsequent tool call.
- **Gemini CLI** — A separate test process reads the generated BeforeModel hook reply and checks the instruction prefix against a fixture before the synthetic task. This measures hook output only. A normal MCP call uses the same context receipt as other hosts.
- **OpenCode and Hermes** — Live bootstrap consumption remains unobserved. A project file alone provides no receipt.
- **Shell fallback** — A parent process can compare stdout to known fixture text, including the final newline. The CLI emits no new metadata.

These tests do not observe the live model request or prove compliance. Receipts are unsigned. Startup verification adds no prompt log or persistent delivery history. Treat receipt metadata as private. The dedicated skill invocation endpoint retains its own recovery protocol.

## Recover incomplete startup instructions

In the 0.109.0 preview, ordinary MCP `resolve` starts with an AP recovery token. A client seeing a saved preview or missing final context marker should discard the partial result. Repeat the original call with `retrieve` set to the token, then use each `Next retrieve` in order until `Retrieval complete`. Keep the original project, host, model, role and skills. Each page resolves again under current policy. Stop on an error, missing page or changed source. Start a fresh resolution for a changed selection.

A marker alone cannot detect a same-length edit. Node 24 integrations with access to the original MCP result can check it **before** giving text to the agent. Use the same client and turn metadata for each request.

```js
import { receiveContext } from "@guisam/agent-profiles/dist/src/delivery.js";

async function startup(client, selection) {
  const resolve = args => client.callTool({ name: "resolve", arguments: args });
  const result = await receiveContext(await resolve(selection), retrieve =>
    resolve({ ...selection, retrieve })
  );
  if (result.status !== "verified") throw new Error(result.status);
  return result.body;
}
```

The receiver requests pages automatically for `suspected-truncation` (shorter) and `mismatched` (other differences). It verifies each response and the assembled source digest. A successful retry includes the initial diagnosis in `before` and the page count in `pages`. Missing observations or invalid receipts yield `unobserved`. A failed recovery returns no body. Log only status and counts. Keep raw content out of diagnostic logs.

**Live Windows exercise.** Claude Code 2.1.358, Codex CLI 0.180.0 and Gemini CLI 0.74.1 each recovered an intentionally cut response using the token. For roughly 55 KB, Claude and Codex requested four pages each. Gemini returned all three sample codes directly. Every client repeated the altered code in a same-length edit. With the receiver in a temporary proxy, all six edited or shortened cases recovered the original digest and codes. Each condition ran once per client with an explicit resolver prompt. These clients do not automatically install the receiver. A later preview or model input remains outside its observation point.

## Opt in to native startup checks

With AP 0.110.0 or later, a native hook can check an ordinary MCP `resolve` result before the agent uses it. No extra service is required. Start with a working startup MCP connection. These hooks do not cover the invocation-only server, shell fallback, or Gemini BeforeModel injection.

Ask your agent:

> Inspect my existing Agent Profiles startup MCP registration. Show me the exact new verification hook and where it will run. Preserve all other settings. Wait for approval, then merge just that rule. Test a fresh session and confirm the hook actually ran.

Generate the settings for your client. Append the registered MCP server name if it differs from `agent-profiles`.

```sh
agent-profiles delivery-hook claude
agent-profiles delivery-hook codex
agent-profiles delivery-hook gemini
```

Printing the fragment changes nothing. Review the absolute Node and AP paths and use a trusted, stable installation outside untrusted projects. Merge the generated rule into the corresponding array in Claude Code `.claude/settings.local.json`, Codex `.codex/hooks.json`, or Gemini CLI `.gemini/settings.json`. Keep other rules. Trust the workspace and approve the specific hook in the client where required. For Codex, review it in `/hooks`. Start a new session. Check the hook activity on a real resolve. A working server alone cannot confirm a hook ran. Regenerate after moving Node or AP. Remove only the generated rule to opt out.

- Codex checks the receipt against the observed text. Claude Code and Gemini CLI expose the embedded digest instead. Gemini must also agree on the display and model-facing text after accounting for the client wrapper.
- A mismatch or suspected truncation with a usable recovery token replaces the damaged result with a request for fresh pages. A body over 16,000 UTF-8 bytes also requests pages to avoid later previews. This can add calls. The agent follows the requests.
- Missing evidence or a damaged recovery page withholds that result and tells the agent to stop. Hooks check individual responses. Use the receiver above when you need to verify the complete assembled sequence.
- To diagnose a synthetic event, pipe its JSON to `agent-profiles delivery-hook codex agent-profiles check` with your host and server name. It prints status and proof type when available. The hook keeps no prompt log. Avoid saving live events.

These unsigned checks detect accidental changes. They cannot authenticate an untrusted server, prevent a host from skipping a hook, or prove what a model saw after subsequent processing.

On Windows, one synthetic run per condition with Claude Code 2.1.358, Codex CLI 0.180.0 and Gemini CLI 0.74.1 returned the original codes after a cut or same-length edit. Each client requested four recovery pages for about 55 KB. When the recovery page was damaged too, none returned the codes. Gemini tried other calls afterward. Withholding an individual result cannot enforce a session-wide stop.

## Invocation-only MCP

For a manual native skill registration, start a separate stdio server with a fixed
project, host and one or more permitted skill IDs. For a shared server, see
[automatic routing](#one-server-for-claude-code-and-codex). Use a trusted AP installation
outside the project. The examples assume an existing reviewed project.

```sh
agent-profiles mcp --root /work/project --host codex --invoke-skill grill-me
agent-profiles mcp --root /work/project --host claude --model claude-haiku-5-5 --identity-source user --invoke-skill grill-me
```

1. Use a version 2 project with a valid lock. Enable `require_approval: true`
   in the effective trust policy and approve each selected package, including
   dependencies. The selected role must permit the skill and its dependencies.
   Local files, native-only bodies and workflow packages are unsupported here.
2. Set the client server name to `apdemo` or another distinct name. For
   Gemini and Claude, bind the actual model and restart the server when it
   changes. Codex can supply the model per turn. Missing or conflicting model
   identity stops delivery. Repeat `--invoke-skill` to permit more entry points.
3. In the native registration, instruct the client to call this server's
   `resolve` tool with exactly `{"skills":["grill-me"]}`. Use the included
   dependencies directly. Recover incomplete text as described below. Stop on failure. The
   final line for this example is `End of Agent Profiles skill: grill-me`.

This endpoint offers only `resolve`. It returns the requested instruction
package and its declared dependencies in dependency order. A dependency
cannot be requested directly unless separately enabled. The call cannot
change the project, role, store, host or model. No profile text, unrelated
role requirements, library resources or Skills extension are served.
Omit `--skills-extension`. Delivery history is optional.

Keep the management endpoint out of the same client session if browsing
must be unavailable. This restriction applies only to this MCP server.
It cannot restrict shell access, other servers or previously delivered
context. Model metadata is a routing input. Use separate processes for
different trust boundaries. Starting MCP alone does not create native registrations.

### Check skill delivery (0.89.0, unreleased)

A client can check whether it received the exact text AP prepared for a
successful `--invoke-skill` call. Read `result._meta?.["agent-profiles/delivery"]`
before rendering the response. Schema 1 contains the UTF-8 byte count
(`bytes`), lowercase hex `sha256` of the entire decoded text block, and
`packages` in delivery order. Each entry records the skill ID, package name,
version and package SHA-256. Native fallbacks have no delivered package body.

For a trusted AP response, compare the receipt against the text at the
boundary you want to check. Keep all whitespace and line endings intact.

```js
import { createHash } from "node:crypto";

const receipt = result._meta?.["agent-profiles/delivery"];
const observed = result.content[0]?.text;
if (receipt?.schema !== 1 || typeof observed !== "string" ||
    !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 0 ||
    !/^[a-f0-9]{64}$/.test(receipt.sha256)) {
  console.log("unobserved");
} else {
  const hash = createHash("sha256").update(observed, "utf8").digest("hex");
  console.log(Buffer.byteLength(observed) === receipt.bytes &&
    hash === receipt.sha256 ? "matched" : "mismatched");
}
```

A match covers only the observed boundary. Later context trimming and model
behavior remain unknown. The receipt is unsigned. Anyone who can replace both
the text and metadata can change both. AP adds no persistent log here.
After release, upgrade the MCP server to 0.89.0 and restart the client.
Preview the original `register` command and repeat with `--apply` to refresh
the recovery instructions. AP upgrades exact, managed templates and refuses
edited files. No YAML migration is required.

#### Recover a partial skill

If the initial response lacks its final marker, discard the preview. Copy the
first line's recovery token into the same resolve call, for example
`{"skills":["grill-me"],"retrieve":"<source-sha256>:1"}`. Each call checks
the selected, approved packages again. A changed payload or invalid page
fails. Interactive approvals may be requested again.

Check that each page starts with the requested token. Follow the final
`Next retrieve` token in sequence until the skill end marker and matching
`Retrieval complete` trailer arrive. Stop on any missing page, token or error.
Use only the assembled skill. No file access is required.

For an independent client check, retain the original receipt's `source`.
Verify each wire response as above. Strip the first and last lines and their
separating newlines, verify the remaining UTF-8 text against `part`, then
concatenate the parts without separators. Compare the byte count and SHA-256
to `source`. This requires access to receipts or a trusted transport observer.
A model reading the markers alone cannot establish byte-level integrity.

In the [#220](https://github.com/guisam/Agent-Profiles/issues/220) experiment,
Claude Code exposed a preview of a 56,248-byte synthetic skill. Four recovery
pages reproduced the original text. Codex and Gemini CLI received that size
directly. All three recovered an intentionally shortened small response.
These observations apply to the tested clients and prompts. The 16,000-byte
page size is a design choice, not a guaranteed client limit.

### Review delivery history (0.90.0, unreleased)

After release, upgrade the invocation server to 0.90.0, add `--record-sessions`
to its existing arguments and restart the client. Recording is off by default.
No configuration migration or new registration is needed for history.

```sh
agent-profiles mcp --root /work/project --host codex --invoke-skill grill-me --record-sessions
```

From another terminal, inspect recent sessions for the project.

```sh
agent-profiles sessions --root /work/project
agent-profiles sessions --root /work/project --json
```

Each successful invocation produces a local `via: "invoke"` entry with its
host, model, role and package versions. Compare package hashes and revision
digests in JSON to investigate a regression. The `delivery.source` hash covers
the full skill payload including dependencies. It stays the same on recovery.
The `delivery.response` hash covers the actual response text including framing.
Match `delivery.eventId` with the MCP receipt's `eventId` for that exact call.

A null page means the initial response. Numbered pages show recovery requests.
Even the last page only proves AP prepared that response. Client receipt,
reassembly and model behavior need separate evidence. One session spans an MCP
server process. Identical source hashes can recur across tasks, so avoid
grouping calls into a single attempt by hash alone.

Records stay under `~/.agent-profiles/sessions/` or `AGENT_PROFILES_SESSIONS`.
For new records, add `--redact-client` alongside `--record-sessions` and restart
the MCP server to omit the reported client name and version. The flag leaves
routing intact and stores `client: null`. Earlier records remain unchanged.
Review project paths, host, model, role and package identifiers before sharing.
Invocation entries omit prompts, bodies, unrelated skills and refused calls.
The source digest and page information can reconstruct recovery tokens.
Retrieval still requires an approved selection. To stop recording, remove both
`--record-sessions` and `--redact-client` and restart. Existing files remain
until you delete them.

**0.93.0 development preview.** To share counts in an issue, run
`agent-profiles sessions --share` in the project. This prints JSON locally
and sends nothing. It counts sessions, ordinary resolutions, unavailable
stamps, initial skill responses and recovery pages. The default covers the
latest 20 matching sessions. Unreadable records are skipped. A prepared
response does not prove the client received it.

After release, upgrade with `npm install --save-dev --save-exact @guisam/agent-profiles@0.93.0`
and restart the MCP server using the updated installation. No configuration
migration is needed. New records use a fixed stamp error code and omit
malformed model IDs. Old logs remain unchanged. Keep raw logs private.

## Generate native skill registrations

Use an existing version 2 project with signed, locked instruction packages.
The entry point and each dependency must be available to the selected role.
Preview from the project root with one or more explicit client and model pairs.

```sh
agent-profiles register grill-me --agent codex:gpt-6.3-astra --agent claude:claude-haiku-5-5 --agent gemini:gemini-3.8-flash
```

Review the selected packages, file list and suggested server arguments. Repeat
with `--apply` to write. Use `--role` for a nondefault role, `--store` for a
custom library, and `--json` for structured output. Run again to add a host.
Preview and apply each resolve the current selection. The files contain no
package contents, machine paths or model pins.

* Claude Code discovers `.claude/skills/grill-me/SKILL.md`. Try `/grill-me`.
* Codex and Gemini share `.agents/skills/grill-me/SKILL.md`. Selecting either
  creates a file visible to both. The Codex policy disables implicit use.
  Try `$grill-me` in Codex or ask Gemini to activate `grill-me`. Gemini can
  choose skills by description. The registration alone cannot enforce consent.
* Only the entry point gets a native registration. AP supplies the approved
  dependency bodies at invocation time.

Configure the suggested stdio server as **apinvoke** in each selected client
using a trusted installation. Review all listed entry points before enabling
them. Server arguments include other registrations for the same client.
Use the same store and trust policy at runtime. Codex supplies turn identity.
By default Claude and Gemini need a new binding when switching models.
Standard registration does not edit client settings, grant tool permissions or refresh a running
picker. Check for user-level overrides and restart discovery if needed.

Preview `agent-profiles unregister grill-me` and repeat with `--apply` to
remove that registration across the project. Also remove its server permission
or disconnect the server. Project `uninstall` removes all managed registrations.
Keep `.agent-profiles/native-registrations.json` with the generated files.
AP refuses conflicting files and stops when a managed registration was edited.
Review and back up local changes before restoring generated copies. Empty
directories may remain.

### One server for Claude Code and Codex

In a trusted project with a local AP installation, preview the hook and shared
server configuration. Substitute exact model IDs for your clients.

```sh
agent-profiles register grill-me --auto-route --agent codex:gpt-6.3-astra --agent claude:claude-haiku-5-5
```

Review the packages and generated files. Repeat with `--apply` to install the
native entries and a Claude `PreToolUse` hook in `.claude/settings.local.json`.
The hook runs `npx --no agent-profiles claude-invoke` only for
`mcp__apinvoke__resolve`. Verify the local executable before enabling the hook.
Run setup on each machine. Configure the printed command once as the project's
**apinvoke** MCP server and start fresh sessions. Refresh the server arguments
when adding or removing skills. Keep `.agent-profiles/auto-route.json` with
the registration receipts. Removing the last automatic registration also
removes the managed hook. Use a separate fixed binding for Gemini.

The preview checks the supplied models. They are not an allowlist. Each call
uses the active model and normal AP assignment and fallback rules. For
model-specific behavior, configure distinct signed versions for each model.
The server accepts only enabled skill IDs. Do not bind a model, family or
identity source with `--host auto`. Codex sends turn metadata. Claude's hook
writes a single-use model record under `~/.agent-profiles/invocations` keyed
by a digest of session, tool call and skill. Both processes need the same home
directory. Records expire after 60 seconds. A later hook clears expired records.
If identity is missing or conflicting, retry with a fresh call after checking
the hook and client. Client metadata is a routing signal, not authentication.
The existing package signature and trust checks still apply.

### Client validation on Windows

In an isolated CLI test with the generated registrations, Codex, Claude Code
and Gemini CLI called the restricted resolver and returned wording unique to
the approved helper. Gemini CLI 0.74.1 needed headless permission for both
`activate_skill` and `mcp_apinvoke_resolve`. Use a scoped Gemini policy.
An earlier PowerShell test passed an unquoted comma list through gemini.ps1
and inadvertently omitted both tools from the model request. Check tool
events separately from server connectivity. In T3 Code the picker could lag registration
and removal by about five minutes. With a shared automatic server, the Windows
walkthrough returned four distinct signed bodies across six calls. Codex
switched from GPT 6.3 Astra to 6.2 and back. Claude switched from Haiku 5.5
to Sonnet 5.5 and back. All calls included the same approved dependency.

## Codex turn identity

For `resolve` and `explain`, a client identifying itself as
`codex-mcp-client` can supply an exact model in
`_meta["x-codex-turn-metadata"].model`. AP reads this field for the
current call when the selected host is Codex or omitted. Set
`--host codex` for host-specific assignments. AP does not infer the host.

- With no model argument or binding, the turn model has source `host`.
  Without a reported model the normal selection rules apply. No model
  carries over between requests.
- A matching explicit model retains its provenance. A conflicting argument
  or server binding stops resolution before instructions are returned.
  Remove an outdated model binding or restart with the correct model.
- Malformed turn data fails resolution. IDs must start with an ASCII letter
  or digit, use only letters, digits, dots, underscores, colons, slashes or
  hyphens and fit in 128 characters.

This optional extension was observed in Codex CLI 0.173.0. Client names and
metadata are self-reported routing inputs. They provide no authorization
or independent proof of provider execution. AP does not copy the metadata
object into responses or session records. The CLI shell resolver and
startup bindings remain unchanged.

## Choosing the project

`resolve` and `explain` choose the project in this order:

1. the call's `root` argument;
2. the server's `--root`;
3. the host's workspace roots, when the client offers them: the one root that
   contains `.agent-profiles/agents.yaml`. Several such roots are refused with a
   message asking for `root`; none moves on to the next step;
4. the repository containing the server's working directory.

A call that reaches step 4 outside any repository fails with a message naming
`--root`. Workspace roots are requested only when steps 1 and 2 do not apply, once
per call. On 2025-era connections the server sends `roots/list`; on the
2026-07-28 revision it returns an in-band input request that the client fulfils.
The 2026-07-28 revision deprecates roots (SEP-2577) in favor of tool arguments and
configuration, which steps 1 and 2 already cover. Bound instructions are rendered
at server start, before any roots exchange, so they use step 2 or 4.

## Tools

All tools are annotated read-only. None writes configuration, locks, packages,
stamps, evidence or host configuration.

| Tool | Arguments | Returns | CLI equivalent |
| --- | --- | --- | --- |
| `resolve` | `root`, `host`, `model`, `family`, `identitySource`, `role`, `skills` (all optional) | The instructions to follow, rendered for MCP: packaged skills and "run again" point to this tool instead of shell commands | `resolve` |
| `explain` | same as `resolve` | Structured resolution: model match, profile, role, loaded/required/available/unsatisfied skills, package identities | `resolve --json` |
| `verify` | `digest` (64 lowercase hex) | Stamp integrity and reproducibility labels | `verify <digest> --json` |
| `diff` | `before`, `after` | Structural changes between two stamps | `diff <a> <b> --json` |
| `report` | `resultId` | Retained paired-evaluation report | `migrate report <id> --json` |
| `library_list` | `type` (optional) | Every library package with its versions, newest first | `library list --json` |
| `library_search` | `text` | Packages whose name or description contains the text | `library search <text> --json` |
| `library_info` | `name`, `version`, `root` | Verified details and evidence per version; with a project, its pins | `library info <name>[@<version>] --json` |
| `library_read` | `name`, `version`, `path` | One file of a verified version: text, or base64 for binary. A tampered version is an error | `library read <name>@<version> <path> --json` |
| `library_evidence` | `name`, `version`, `model`, `role`, `host`, `root` | Retained evaluations per exact role × model × host; untested versions under a filter | `library evidence ... --json` |
| `outdated` | `model`, `role`, `host`, `root` | Every pin, the tuples it serves, newer versions and their evidence | `outdated --json` |
| `update_preview` | `binding`, `version`, `model`, `role`, `host`, `root` | Every `agents.yaml` edit (`edits`), the selections that would change, evidence, a content diff, a `previewDigest` and the complete `applyCommand` for the user. **Never applies** | `update ... --json` (preview) |

Errors are returned as tool errors with the same message the CLI prints. Each
librarian tool (#58) returns the CLI's JSON as structured content and its text
rendering as text.

For [rollback](wiki/Skill-library.md#roll-back-a-skill), pass `pin:0.0.1` or
`inherit` in `update_preview`'s `version` field. Relay `inheritedFrom`, the
effective package and version, and the generated apply command. An unchanged
version can still mean that future updates will follow a different rule.

`update_preview` is how an agent previews a pin move, since the
[deny rules](bootstrap.md#host-setup) refuse an agent's `update` command
outright. To apply, show the user the preview; the user runs
`agent-profiles update ... --apply --expect <previewDigest>` in a terminal.
`library_info` and `library_evidence` use a project only when `root`, `--root` or
a workspace root names one. `outdated` and `update_preview` always need one and
choose it like `resolve`.

## Resources

Every file of a verified library version is a resource:

```
agent-profiles://library/{@namespace}/{name}/{version}/{path}
agent-profiles://library/@example/security-review/2.0.0/SKILL.md
```

- **List:** the resource list offers each version's entrypoint.
- **Read:** any file of the version can be read. The object is verified first, so
  a tampered version is an error, never content.
- **Content types:** text files come back as text (`text/markdown`,
  `application/yaml`, `application/json` or `text/plain`), and other files as a
  base64 blob.
- **Same as `library_read`:** both read through the same verified path. Hosts
  surface tools more consistently than resources, so the server instructions name
  both, and tell agents not to open files in the store folder directly.

## Skills extension (prototype)

`--skills-extension` (#127) serves the bound session's skills through the MCP
Skills extension (SEP-2640, `io.modelcontextprotocol/skills`): `skills/list`,
`skills/get`, and `resources/read` on `skill://` URIs. It is off by default and
does not change `resolve`; `resolve` stays the delivery path (#75). Without the
flag the server declares no skills capability and has no `skill://` resources.

```
agent-profiles mcp --root . --host claude --role reviewer --skills-extension
```

- **Catalog.** Only the bound role's required and available skills, for the bound
  host, model and role. Every request resolves again, so the list follows the
  configuration and lock.
- **Access control.** `skills/get` and `resources/read` apply the same selection as
  `skills/list`. A URI for another role's skill, a skill the trust policy withholds
  (#71), a file not in a served skill's manifest, or `package.yaml` is refused
  (`No skill is served at …`, or resource not found).
- **Bytes.** Files come only from the verified package object, through the same
  path as `library_read` (#67). Manifest digests and sizes are computed from those
  bytes. If a pinned object fails verification, the resolution fails, and the list
  and every lookup return that error instead of content.
- **URIs.** `skill://<namespace>/<name>/<version>/<skill>/SKILL.md`, for example
  `skill://example/review/1.0.0/review/SKILL.md`. `<skill>` is the SKILL.md
  frontmatter `name`. Files are served under the same folder; `package.yaml` is not
  served.
- **Not served, with a stderr warning:** a package whose SKILL.md lacks a
  frontmatter `name` of lowercase letters, digits and hyphens, or whose `name`
  differs from the binding's skill name; an entrypoint other than `SKILL.md`; a
  library object that differs from the pinned one; more than 512 files or 16 MiB.
  `resolve` still delivers these skills.
- **Project-local skills are not served.** Skills that are files in the repository
  have no verified package digest, and the host can read them from the checkout.
- **Cache hints.** `ttlMs: 0`, `cacheScope: private` on 2026-07-28 connections: the
  list depends on the session's binding.
- **Project root.** `--root`, or the repository around the working directory. The
  extension does not use host workspace roots.
- **Host limits.** Claude Code (public beta from v2.1.331) accepts up to 100 skills
  per server, 100 KB per text file and 400 KB per skill. The server does not enforce
  these; a larger package may be refused by the host. Claude Code does not support
  MCP skills in `claude -p`, the Agent SDK (so not in T3 Code), cloud sessions,
  GitHub Actions or `remote-control` server mode.

Status: automated tests with the SDK client only. The live Claude Code probe is
pending; see [Live probe procedure](host-observations.md#mcp-2026-07-28-and-skills-extension-127).

## Instructions

Server instructions never carry the profile, role or skill text (#80). Hosts
truncate them: Claude Code cut a bound payload partway through its first
required skill, and the agent carried on with the partial copy. They stay a short
bootstrap (under 2 KB, enforced by a test) however large the profile grows.

- **Unbound** (no `--model` or `--role`): tells the agent to call `resolve` with
  its exact model ID before any role work, and again after `/clear`, compaction or
  a model or role change.
- **Bound** (`--model` and/or `--role`): names the bound selection, tells the
  agent to call `resolve` without repeating the bound values, and carries the
  session's stamp digest:

  ```
  Stamp: sha256 <digest> (not retained; `agent-profiles stamp` with the same selectors records this digest).
  ```

  The digest is computed without writing to the store. It is the digest
  `agent-profiles stamp` records for the same selectors and unchanged inputs, so
  it identifies the exact profile state in reports. When that stamp is already in
  the store the line says so, and the `verify` tool can read it. If the stamp
  cannot be computed, the line says why.
  If resolution fails at start, the instructions say so and fall back to the
  unbound text; the server still starts.
- **Binding is authoritative:** a bound server refuses a `resolve` or `explain`
  call whose `host`, `model`, `family`, `identitySource` or `role` differs from
  its binding, naming the bound value. Repeating a bound value is accepted, and a
  selector the server is not bound to stays the agent's to supply. To change a
  bound role or model, start a server bound to the new one.

Both modes treat any failure as incomplete setup: when `resolve` is unavailable,
fails in any way, or returns output without its final line, the agent reports the
error and stops, and does no role work until a later `resolve` succeeds.
Reporting the error does not complete setup. A failed `resolve` tool result
repeats this rule after the error, as the CLI does on stderr; a live T3 test
showed an agent reporting an `ENOENT` and then reviewing anyway when the rule
only said to report the error.
Every `resolve` output (MCP and CLI) ends with
`End of Agent Profiles context: <n> section(s): <ids>.`, and says so at the top,
so a cut-off tool result is visible to the agent rather than silently partial.
Agent Profiles cannot check what the host actually put in the model's context;
the final line makes truncation detectable, not impossible.

**Subagents.** A subagent doesn't inherit the parent's resolved context, and it
must not take the parent's role. It gets Agent Profiles instructions only by calling
`resolve` itself. It passes a role only when its agent definition or brief assigns
one; otherwise it gets the configured `default_role`. Bind a shared server to the
host only. A server bound to a role imposes that role on every caller, children
included, and refuses a child's own assignment.

Observed on 2026-11-10 with Opus 5.5 (#82; details in
[host observations](host-observations.md)):

- **Bootstrap received:** custom agents, the built-in `general-purpose` agent and
  T3 `delegate_task` children received the `CLAUDE.md` bootstrap, in Claude Code
  CLI (headless; C1 also interactive) and in T3 Code. Each resolved before any other tool and got
  complete instructions.
- **No inheritance:** no child received or requested the parent's role.
- **Failure handling:** children whose `resolve` failed reported incomplete setup
  and did no review.
- **Built-in `Explore`:** it did **not** receive the bootstrap, and it worked
  before it resolved. Delivery to it is not supported; use a custom agent for role
  work.

That matrix did not cover interactive CLI rows other than C1, other models, or
repeated trials. Later mixed-model observations and remaining coverage are in
[#105](https://github.com/guisam/Agent-Profiles/issues/105) and the
[case study](case-studies/mixed-model-reviewers.md).

The portable fixture in `test/fixtures/issue-80/` (two required skills sized
like the #80 report, each ending with a `FIXTURE-FINAL` line) backs the automated
check and documents the live test steps. `test/fixtures/issue-82/` extends it
for subagents: a parent-only role, assigned and unassigned custom agents, a
host-only server binding, a disposable failure step and a transcript summarizer.

Whether a host keeps server instructions in context after compaction, `/clear`
or a new conversation is host behavior. It is recorded per host as it is
observed; see [Host status](#host-status).

## Managed block handoff

`init --mcp` writes a variant of the managed bootstrap block that adds one
paragraph: if an `agent-profiles` MCP server's `resolve` tool is available, call
it with the same values (`host`, `identitySource`, `model`, `role`), omitting any
the server is bound to. The server's instructions never contain the profile, so
the agent always calls it. If the tool is not available yet (no server, or one
still connecting, as T3 Code showed at the start of a turn), the agent runs the
shell command right away instead of waiting. The command stays in the block.

```sh
agent-profiles init --agent claude --mcp     # write the handoff block
agent-profiles init --agent claude           # keep whichever variant is installed
agent-profiles init --agent claude --no-mcp  # back to the shell-only block
```

- The flags apply to the agents named with `--agent`; other installed blocks keep
  their variant.
- `init --mcp` prints the host setup below for each selected agent. It does not
  write host MCP configuration.
- `doctor` reports `bootstrap installed with MCP handoff` and a note per handoff
  block: whether the project's host file names the server, or the snippet to
  add. User-scope configuration (`~/.claude.json`, `~/.codex/config.toml`,
  `~/.hermes/config.yaml`) is not read, so a server configured there is reported
  as not found in the project.
- Both variants are protocol 3, and doctor accepts either; neither is reported as
  stale. Protocol 2 blocks are reported stale: run `init` to refresh them. Keep the shell permission rules: they serve the fallback.

## Host setup

Install the package in the project first (`npm i -D @guisam/agent-profiles`),
or use `npx` with the published package. Check each host's MCP documentation
for its current configuration format. `init --mcp` prints the matching snippet
with `--host` set.

**Claude Code** (project scope writes `.mcp.json`):

```sh
claude mcp add --scope project agent-profiles -- npx --no agent-profiles mcp --host claude
```

Claude Code asks each user to approve project-scope servers from `.mcp.json`.

For automatic model selection, keep the server name `agent-profiles`, bind
`--host claude` and leave the model and identity source unbound. Run
`npx --no agent-profiles init --agent claude --mcp` with 0.46.0 or later.
Review the `PreToolUse` command in `.claude/settings.json` before trusting
the workspace, then restart Claude Code.

Call `explain` without model arguments. Check that `identity.source` is `host`
and the model matches the current session. The hook passes the current event's
model to AP's `resolve` and `explain` only. It denies conflicting model IDs.
If the hook is disabled or the event omits the model, existing identity and
fallback rules apply. No previous model is cached. Claude Code still controls
permission prompts and auto mode may reject rewritten inputs.
Run `npx --no agent-profiles init --agent claude --no-mcp` to return to shell
bootstrap and remove the model hook installed by AP.

Per session, with a bound role and model:

```sh
claude --mcp-config '{"mcpServers":{"agent-profiles":{"command":"npx","args":["--no","agent-profiles","mcp","--host","claude","--model","<exact-model-id>","--role","reviewer"]}}}'
```

**Codex** (`~/.codex/config.toml`, or the project's `.codex/config.toml`, which
Codex reads only for a trusted project):

```toml
[mcp_servers.agent-profiles]
command = "npx"
args = ["--no", "agent-profiles", "mcp", "--host", "codex"]
```

For Gemini model switches, [request delivery](wiki/Skill-library.md#opt-in-gemini-request-delivery)
is a separate opt-in mode. Use only one AP delivery mode per Gemini project.

**Gemini CLI** (project `.gemini/settings.json` in a trusted workspace)

```json
{
  "mcpServers": {
    "agent-profiles": {
      "command": "npx",
      "args": ["--no", "agent-profiles", "mcp", "--host", "gemini"]
    }
  }
}
```

Use [the Gemini walkthrough](wiki/Skill-library.md#resolve-skills-in-gemini-cli)
for fixed model bindings and default routing. Check the connection with
`gemini mcp list`. AP does not edit this settings file.

**Hermes Agent** (`~/.hermes/config.yaml`; Hermes reads MCP servers from user
configuration only, so add `--root <repository>` to `args` if it starts the
server outside the repository):

```yaml
mcp_servers:
  agent-profiles:
    command: "npx"
    args: ["--no", "agent-profiles", "mcp", "--host", "hermes"]
```

**OpenCode** (`opencode.json`):

```json
{
  "mcp": {
    "agent-profiles": {
      "type": "local",
      "command": ["npx", "--no", "agent-profiles", "mcp", "--host", "opencode"]
    }
  }
}
```

The installer does not write host MCP configuration. Adding a server at user
scope changes every project for that user; choose that explicitly.

## Host status

| Behavior | Status |
| --- | --- |
| Protocol handshake, tool listing and calls over stdio (SDK client) | verified (automated tests) |
| Tool results match the CLI on fixtures | verified (automated tests) |
| No tool changes repository, store or home files | verified (automated tests) |
| Claude Code: `resolve` runs without Bash permission rules or a prompt, once the project server is approved | verified (live, Opus) |
| Claude Code: bound server instructions present after `/compact` and `/clear` | verified (live, Opus) |
| Managed block handoff: variants, `init` flags, `doctor` detection | verified (automated tests) |
| Claude Code: the agent follows the handoff instead of the shell command | verified (live, Opus); other models unverified |
| Codex, OpenCode, Hermes: live use | unverified |
| Workspace roots select the project (2025 and 2026-07-28 protocol) | verified (automated tests) |
| Claude Code 2.1.336 headless (`claude -p`) negotiates 2026-07-28 through `server/discover`; `resolve` works | verified (live, logging wrapper, 2026-12-07, #127) |
| Skills extension: filtered list, refused direct lookups, digests (SDK client) | verified (automated tests, #127) |
| Claude Code interactive: skills extension discovery, retrieval, coexistence, isolation, tampered file, approval | pending: maintainer to run ([procedure](host-observations.md#mcp-2026-07-28-and-skills-extension-127)) |
| Bound stamp digest equals the CLI `stamp` digest; nothing is written | verified (automated tests) |
| Librarian tools equal their CLI JSON; resources verified; nothing written | verified (automated tests) |
| Claude Code: an agent uses `update_preview` instead of the denied `update` | verified (live, Opus, 0.13.0 and 0.13.1) |
| Claude Code: the agent relays the `applyCommand` as returned | verified (live, Opus, 0.13.2 and 0.13.3) |
| Claude Code: the agent relays every `agents.yaml` edit | failed in 0.13.1 and 0.13.2 (it reported the rule, not the model declaration); verified (live, Opus, 0.13.3) once `edits` was in the structured result |
| Claude Code: the agent reads package files through resources rather than the store folder | not guaranteed: in one check (0.13.1) it read the store file directly. verified (live, Opus, 0.14.0): the agent used `library_read` |
| Claude Code: offers workspace roots | verified (live) |
| Codex: offers workspace roots | unverified |
| Claude Code and T3 Code: custom and built-in `general-purpose` subagents, and T3 `delegate_task` children, resolve their own role before work | verified (live, Opus 5.5, headless CLI and T3, one trial each, #82) |
| Claude Code and T3 Code: no child takes the parent's role without assignment | verified (live, same runs, #82) |
| Claude Code and T3 Code: a child whose `resolve` fails stops role work | verified (live, same runs, #82) |
| Claude Code: built-in `Explore` subagent receives the bootstrap | **not supported**: no bootstrap; it worked before it resolved (#82) |
| Claude Code interactive CLI: custom agent with an assigned role (C1) resolves its own role before work | verified (live, Opus 5.5, one trial, #82) |
| Claude Code interactive CLI: other subagent rows | unverified (#105) |

## Limits

- **Read-only, as an invariant (#55).** Installing, stamping, materializing,
  publishing, approving, promoting, updating and restoring stay CLI commands that a
  person runs. No write tool will be added to this server. Any future write tool
  would need a separate, off-by-default command, never the default server. A test
  checks that no tool changes the repository, the store or the home directory.
  The one opt-in exception is `--record-sessions` (#38 phase 7). It writes
  [session records](sessions.md), and only under `~/.agent-profiles/sessions/`;
  a test checks the repository, store and home stay unchanged with it on.
- Workspace roots are read only by tools that select a project, once per call;
  bound instructions and the skills extension do not use them.
- The bound stamp digest is not retained: the server never writes, so `verify`
  and `diff` can read that stamp only after `agent-profiles stamp` records it.
- The server selects instructions; it does not hide native host skills,
  disable plugins or isolate files.

## Mixed-model reviewer delivery (#105)

The [case study](case-studies/mixed-model-reviewers.md) records one Sonnet 5.5
and one Opus 5.5 T3 child receiving different pinned versions for the same
reviewer role before work. Native CLI observations are recorded separately.
It preserves the fixture-only shell adaptation, effort differences and Graft
cache contamination limits. This is not a quality or token-efficiency result.
Remaining coverage is tracked in [#105](https://github.com/guisam/Agent-Profiles/issues/105).
