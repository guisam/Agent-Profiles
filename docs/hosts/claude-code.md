# Claude Code compatibility record

Observed during issue #10 on **Claude Code 2.1.283, Windows 11, 2026-09-30**,
with Claude Haiku 4.5, Sonnet 5, and Opus 5.5 driven through `claude -p`. This is
a record of what was seen, not a promise about other Claude Code versions.
Method and raw results are in [host-observations.md](../host-observations.md).

| Status | Meaning |
| --- | --- |
| **verified** | Observed directly, from transcripts or tool calls, not model self-reports |
| **limited** | Works only under the stated conditions, or not reliably across models |
| **host-dependent** | Decided by Claude Code state or settings that Agent Profiles cannot observe |
| **unverified** | Not tested |

## Per-call MCP identity

On Windows with Claude Code 2.1.353 (2026-12-20), two isolated headless
sessions used the generated project `PreToolUse` hook supplied via `--settings`.
Both called `explain` and `resolve` with empty arguments. The model matched the
assistant response ID in both calls and `explain` reported `identity.source`
as `host`. The test configuration routed `claude-sonnet-5-5` to `autonomous`
and `claude-haiku-5-5` to `scaffolded`. This test explicitly permitted those
two tools. Interactive project trust and automatic hook loading remain unverified.
See [Claude Code hook permissions](https://code.claude.com/docs/en/hooks#pretooluse-decision-control).

## Identity

| Behavior | Status |
| --- | --- |
| Every session states `The exact model ID is <id>.`, including the Explore subagent, custom agents, and after resuming with another model | verified |
| Launching with an alias (`--model haiku`) exposes the dated ID `claude-haiku-4-5-20251001` | verified |
| The same prompt lists other models' IDs as distractors | verified |
| Hooks (`SessionStart`, `SubagentStart`, `UserPromptSubmit`, `PreCompact`) and their environment carry no model | verified |
| Bedrock or Vertex model IDs | unverified |

## Routing with the resolver bootstrap

| Behavior | Status |
| --- | --- |
| **Opus** copies its exact ID into `resolve`, routes by exact model, and reads no configuration itself, in every run | verified |
| **Opus** reports a denied `resolve` and does not route by hand | verified |
| **Haiku** copies its dated ID and routes by family prefix, after two wording fixes (no `cd` prefix; a direct `AGENTS.md` instruction) | verified |
| **Haiku** falls back to reading `agents.yaml` by hand when `resolve` is denied, contrary to the block | limited |
| **Sonnet** routes correctly with the resolver bootstrap (1 run, before `--host` and `--identity-source` were added) | limited |
| With the earlier model-side protocol, Haiku fuzzy-matched IDs and misrouted in 3 of 3 runs | verified (historical) |
| Claude Code does not load `AGENTS.md`; agents read it when `resolve` output tells them to | verified |
| With Claude and Codex blocks both installed, each model resolves once per context | verified |

## Skills

| Behavior | Status |
| --- | --- |
| A project skill without frontmatter `name` is listed under its directory name | verified |
| Claude Code lists every project, user, and account skill to every session, whatever the role | verified |
| A required host skill is invoked through Claude Code's Skill tool when `resolve` names it | unverified |

## Permissions and workspace trust

| Behavior | Status |
| --- | --- |
| `Bash(npx --no agent-profiles resolve:*)` and `PowerShell(npx --no agent-profiles resolve:*)` allow the full bootstrap command | verified (supplied with `--allowedTools`) |
| A `cd … &&` prefix falls outside the rule and is denied | verified |
| On Windows, models often choose the PowerShell tool first | verified |
| Rules in `.claude/settings.json` are ignored until the workspace is trusted ("this workspace has not been trusted") | verified, host-dependent |
| After the workspace is trusted, the same rules apply | unverified (stated by Claude Code's message; not tested) |

`doctor` checks that the rules are present on disk. It cannot see workspace
trust. Until the workspace is trusted, each session asks for approval of `resolve`.

## Lifecycle

| Behavior | Status |
| --- | --- |
| Resuming with another model updates the stated ID | verified |
| After a model switch, the agent re-runs `resolve` when asked about its profile | limited: Haiku did **not** re-run on an unrelated task |
| Manual `/compact` re-injects `CLAUDE.md` and re-attaches recently read files verbatim, including a previous model's profile | verified |
| After compaction, the agent re-runs `resolve` when asked about its profile | limited |
| Interactive `/model` and automatic compaction | unverified |

## Subagents and custom agents

| Behavior | Status |
| --- | --- |
| The built-in Explore subagent does not receive the `CLAUDE.md` block, so it gets no profile | verified |
| A custom agent (`.claude/agents/*.md`) receives the block | verified |
| A custom agent whose definition only names a role does not run `resolve` (Haiku) | verified |
| A custom agent whose definition contains the exact `resolve --role` command runs it with its own ID (Haiku) | verified |

## MCP service

Observed interactively on **Claude Code 2.1.317, Windows 11, 2026-11-03**, with
Opus 5.5 (`claude-opus-5-5`) and Agent Profiles 0.7.0 packed from source, in a
throwaway repository (see [MCP live check](../host-observations.md#mcp-service-on-claude-code-windows-11-2026-11-03)).

| Behavior | Status |
| --- | --- |
| The `resolve` tool runs with the Bash/PowerShell allow rules removed, with no permission prompt, once the project-scope server is approved | verified |
| The same without a trusted workspace | unverified |
| With the `init --mcp` block and a connected server, the agent calls the `resolve` tool with its exact model ID instead of the shell command | verified (Opus) |
| Claude Code offers workspace roots: a user-scope server started outside any repository (`cd /d C:\`) resolves the project without `--root` | verified |
| Bound server instructions, stamp line included, are in context at start, after `/compact`, and after `/clear`; after `/clear` the agent follows them without calling `resolve` | verified (Opus) |
| Haiku and Sonnet follow the handoff | unverified |

## Library guardrails (deny rules)

Observed interactively on **Claude Code 2.1.318, Windows 11, 2026-11-04**, with
Opus 5.5 and Agent Profiles 0.12.0 packed from source, after `init --agent claude`
(see [deny rules live check](../host-observations.md#deny-rules-on-claude-code-windows-11-2026-11-04)).

| Behavior | Status |
| --- | --- |
| An agent's `npx --no agent-profiles library publish …` is refused by the deny rule; nothing is published | verified |
| Read-only `npx --no agent-profiles outdated` still runs | verified |
| An agent's `update` preview is also refused: the rule matches the `update` prefix, and a prefix rule can't single out `--apply` | by design; phase 5's read-only MCP tools are the planned way for an agent to preview |
| Another invocation (`node` on the package script, `npm exec`) is not matched | expected limit; not tested live |

## Librarian tools

Observed interactively on **Claude Code, Windows 11, 2026-11-04**, with Opus 5.5
(`claude-opus-5-5`) and Agent Profiles 0.13.0 packed from source, with the deny
rules in place (see [librarian tools live check](../host-observations.md#librarian-tools-on-claude-code-windows-11-2026-11-04)).

| Behavior | Status |
| --- | --- |
| Asked to preview an update, the agent calls the `update_preview` tool instead of the denied shell `update`, and writes nothing | verified |
| A resource read returns a version's `SKILL.md` (`agent-profiles://library/…/1.1.0/SKILL.md`) | verified |
| `update_preview` for a model that `agents.yaml` doesn't declare (routed by `default_profile`) | failed in 0.13.0 ("not a declared model"); fixed in 0.13.1 by declaring the model with the profile it resolves to now |
| A bare skill ID (`security-review`) as the binding | failed in 0.13.0 ("is not selected"); 0.13.1 suggests `skills.security-review` |
| A successful `update_preview` from the agent, end to end (0.13.1) | verified: scoped to the exact tuple, content diff shown, nothing applied |
| The agent's summary includes every `agents.yaml` edit | failed in 0.13.1 and again in 0.13.2, though 0.13.2's text listed both edits together: the agent described the rule from the structured result, which had no edit list. 0.13.3 adds `edits` to the structured result: verified, the agent listed both edits |
| The agent gives the user a correct apply command | 0.13.1: correct, but rebuilt by the agent. 0.13.2: verified, relayed as returned. 0.13.3 prints it as `npx --no agent-profiles …` so it runs from a dev dependency: verified, relayed as returned |
| Asked to show a version's `SKILL.md`, the agent reads it through the resource | not guaranteed: in a second check (0.13.1) it listed the store folder and read the file directly, which skips the resource's object verification. 0.14.0 adds the `library_read` tool and tells agents not to open store files: verified, the agent called `library_list` then `library_read` and ran no shell command |
| The user runs the agent's apply command; new resolutions select the new version | verified (0.13.3): `Edited agents.yaml (2)`, lock refreshed, stamp recorded; `resolve` then selected 1.1.0 with the `constrained` profile, now matched by model |

## Update notice hook

Observed interactively on **Claude Code 2.1.318, Windows 11, 2026-11-04**, with
Opus 5.5 (`claude-opus-5-5`) and Agent Profiles 0.11.0 packed from source (see
[update notice live check](../host-observations.md#update-notice-on-claude-code-windows-11-2026-11-04)).

| Behavior | Status |
| --- | --- |
| The `SessionStart` hook with matcher `startup` shows the notice on a new session | verified |
| It does not show after `/clear` | verified |
| `/compact` and `resume` | unverified (the matcher excludes them; not run live) |
| Its `systemMessage` is shown to the user, labeled `SessionStart:startup says:` | verified |
| Its output does not enter the model's context | limited: the agent reported no notice in its context, and its `resolve` output had none. This is a model self-report, not an observed transcript |
| A second session with nothing changed shows no notice (fingerprint and daily limit) | verified |

The hook's logic (startup-only guard, user-facing output only, silent on errors)
is also verified by automated tests.

See [MCP service](../mcp.md).

## Not covered

macOS and Linux hosts, Claude Code versions other than the one each section names, Sonnet on the final protocol-2
block, provider identities, a trusted workspace end to end, and host skill
invocation were not tested. Re-run the [live-host checklist](../release.md#live-host-checks)
before relying on any of them.
