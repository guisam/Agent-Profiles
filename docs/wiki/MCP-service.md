# MCP service

`agent-profiles mcp` (source version 0.5.0; block handoff in 0.6.0; workspace roots and stamp digest in 0.7.0) serves Agent Profiles' read-only
operations to MCP hosts over stdio, alongside the CLI.

For current installation, security choices and verification, follow the
[setup guide](https://github.com/guisam/Agent-Profiles/blob/main/docs/setup.md).
Install the npm package and run `init --agent claude --mcp`, then register the
server separately. Keep the protocol-3 project bootstrap and local shell resolver:
if the MCP tool is not available when work starts, the bootstrap uses the shell.
Inspect and preserve existing server entries and host permissions. A connected
server or valid configuration alone does not establish complete instruction delivery.

- **Tools:** `resolve`, `explain`, `verify`, `diff`, `report`. Each matches its
  CLI equivalent and none writes files.
- **No shell permission needed** for `resolve`, unlike the Bash bootstrap.
- **Session instructions:** started with `--model` or `--role`, the server's MCP
  instructions name the bound selection and stamp. Since 0.19.3 they never carry
  the profile itself; the agent must call `resolve` (#80).
- **Block handoff (0.6.0):** `init --mcp` makes the managed block call the
  server's `resolve` tool when it is connected, with the shell command as the
  fallback, and prints the host setup to add. `doctor` reports it.
- **Workspace roots and stamp digest (0.7.0):** without `--root`, the server uses
  the host's workspace root that holds Agent Profiles configuration. Bound
  instructions start with the session's stamp digest, computed without writing.
- **Live check (0.7.1):** on Claude Code 2.1.317 with Opus 5.5, the tool ran
  without shell permission rules, the agent followed the `init --mcp` handoff,
  Claude Code offered workspace roots, and bound instructions survived
  `/compact` and `/clear`. Other models and hosts are not yet checked.
- **Truncation-safe delivery (0.19.3, #80):** hosts truncated large bound
  instructions, so they became a short bootstrap. Every `resolve` output ends
  with an `End of Agent Profiles context:` line that the agent checks; bound
  servers refuse conflicting selectors; the managed block is protocol 3, so run
  `init` after upgrading.
- **Subagent delivery observed (0.23.1, #82):** in headless Claude Code CLI and in
  T3 Code with Opus 5.5, custom agents, the built-in `general-purpose` agent and
  T3 `delegate_task` children resolved their own role before role work (ToolSearch may precede resolution).
  None took the parent's role, and a child whose `resolve` failed stopped. The
  built-in `Explore` agent gets no bootstrap; don't use it for role work. Bind a
  shared server to the host only. Interactive CLI matched for the custom agent
  with an assigned role; its other rows, other models and repeated trials are
  tracked in [#105](https://github.com/guisam/Agent-Profiles/issues/105).
- **Librarian tools (0.13.0):** `library_list`, `library_search`, `library_info`,
  `library_evidence`, `outdated` and `update_preview` let an agent browse the
  library, check evidence and preview an update without a shell. Package files
  are resources at `agent-profiles://library/@ns/name/version/path`.
  `update_preview` never applies; you run the apply command yourself.
- **Verified file reads (0.14.0):** `library_read` returns one package file after
  verifying the version. Agents are told to use it (or the resources) instead of
  opening files in the store folder, where nothing verifies them.
- **Read-only, as an invariant (0.12.0):** no write tools will be added to this
  server. Publishing, updating and promoting stay commands a person runs.
- **Session records (0.18.0):** with `--record-sessions`, the server records each
  resolution (stamp digest, model, role, client, package versions, withheld
  skills) under `~/.agent-profiles/sessions/` only. `agent-profiles sessions`
  lists them. Off by default.
- **Skills extension prototype (0.32.0):** with `--skills-extension` (off by
  default; needs `--model` or `--role`), the server also serves the bound role's
  packaged skills over the MCP Skills extension. Direct lookups are checked like
  the list, and bytes come only from verified packages. Project-local skills are
  not served. `resolve` is unchanged and stays the delivery path. The live Claude
  Code probe is pending ([#127](https://github.com/guisam/Agent-Profiles/issues/127)).
- **MCP 2026-07-28:** Claude Code 2.1.336 negotiates the 2026-07-28 revision with
  the server (observed headless, 2026-12-07). No configuration change is needed.
- **Optional:** removing the server changes nothing else.

Setup per host, the tool reference and verified behavior are in
[docs/mcp.md](https://github.com/guisam/Agent-Profiles/blob/main/docs/mcp.md).
This is phase 1 of the [skill librarian](https://github.com/guisam/Agent-Profiles/issues/38);
see [#39](https://github.com/guisam/Agent-Profiles/issues/39).

[Return to the documentation home](https://github.com/guisam/Agent-Profiles/wiki).

For current T3 setup and the bounded live child-role observations, see
[Using Agent Profiles with T3 Code](Using-Agent-Profiles-with-T3-Code). These
observations do not establish support for every model or delegation path.

See the [mixed-model reviewer case study](Mixed-model-reviewer-case-study) for
the later bounded Sonnet/Opus observations, with fixture and contamination limits.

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
