# Bootstrap protocol

Agent Profiles supports two integration modes. Each statement below names the
mode that can actually guarantee it.

- **Bootstrap mode** is for hosts whose only hook is an instruction file, such as
  Claude Code (`CLAUDE.md`), Codex (`AGENTS.md`), and Hermes (`.hermes.md` / `HERMES.md`). The installer adds a managed
  block asking the agent to run the resolver. Agent Profiles guarantees the block,
  the configuration check, and what `resolve` prints for a given identity and role.
  Running the command, copying the right identity, and re-running it are agent
  behavior, verified only by live-host tests.
- **Native mode** is for a host that calls the resolver API while building
  context. The host supplies identity, role, and lifecycle events and replaces
  context itself, so the resolution is exactly what the agent receives.

No native integration ships yet. The protocol reference copied into each
repository is [BOOTSTRAP.md](../.agent-profiles/BOOTSTRAP.md); observed host
behavior is in [host-observations.md](host-observations.md).

## The managed block

```markdown
<!-- agent-profiles:start -->
<!-- agent-profiles:protocol 3 -->

## Agent Profiles

This block is for Claude Code; agents in other hosts skip it. At the start
of every new or compacted context, and after a model change, run this exact
command (no `cd` or other prefix) and follow its output:

    npx --no agent-profiles resolve --host claude --identity-source host-stated --model "<exact model ID>"

Use the exact model ID your host states for you (for example, "The exact
model ID is ..."): not a display name, another model's ID, or your own
recollection. If the host states none, omit `--identity-source` and `--model`.
Add `--role <id>` only when the user or your agent definition assigns a role.
If resolving fails in any way (an error, a missing file, no output, or output
without the final `End of Agent Profiles context:` line), setup is incomplete:
report the error and stop. Do no role work (no review, edits or analysis) until
a later resolve succeeds; reporting the error does not complete setup. Do not
read `.agent-profiles/` to route by hand.

<!-- agent-profiles:end -->
```

The Codex block is identical except for its host name and `--host codex`.
The Gemini CLI block uses `GEMINI.md` and `--host gemini`. See [Gemini model routing](wiki/Skill-library.md#resolve-skills-in-gemini-cli).
The Hermes block uses `--host hermes` and adds host-specific guidance distinguishing
model instruction profiles from Hermes runtime profiles and preserving shared
repository rules. See the [Hermes adapter guide](hosts/hermes.md); it does not
configure Hermes profiles or install native lifecycle hooks.

The wording is maintained in [integrations.ts](../src/integrations.ts). Each block
declares its protocol version; `init` replaces outdated blocks in every installed
integration, and `doctor` reports them.

`--identity-source host-stated` records that the identity came from the host's own
statement, relayed by the agent. A native host that supplies the identity
programmatically passes `host`, and a person passes `user`.

The model's only routing task is copying one string. Live tests found that
models asked to match `agents.yaml` themselves made mistakes, for example
treating a dated model ID as matching an undated key. Aliases, family prefixes,
validation, and file selection therefore happen in code.

`--no` makes `npx` fail instead of downloading. Agent Profiles never runs a
package fetched from the registry at bootstrap time, even if the name is taken
by someone else.

### MCP handoff variant

`init --mcp` adds one paragraph to the block, after the failure rule: when an
`agent-profiles` MCP server's `resolve` tool is available, the agent calls it with
the same values instead of the command. The server's instructions never contain
the profile, so the agent always calls it; if the tool is not available yet, it
runs the command now instead of waiting. Both variants are protocol 3; `doctor` accepts either, and `init`
without `--mcp` or `--no-mcp` keeps the installed one. See
[MCP service](mcp.md#managed-block-handoff).

## Host setup

1. Install the package in the repository: `npm install --save-dev @guisam/agent-profiles`,
   or `init --package <spec>` (a packed tarball until v0.4.0 is published). The
   command then resolves from `node_modules/.bin`. `init` exits nonzero while the
   package is missing, and `doctor` reports it under **Bootstrap availability**. The
   installed version must match the CLI that checked the configuration.
2. Allow the command so the agent is not blocked on a permission prompt. For
   Claude Code, `init` adds exactly these rules to `.claude/settings.json`, and
   `uninstall` removes them. Both shells are allowed because models on Windows
   often choose PowerShell. Claude Code applies project allow rules only after the
   workspace has been trusted in an interactive session; until then every run of
   the command asks for approval. That is host state, so doctor can confirm only that
   the rules are present:

   ```json
   {
     "permissions": {
       "allow": [
         "Bash(npx --no agent-profiles resolve:*)",
         "PowerShell(npx --no agent-profiles resolve:*)"
       ]
     }
   }
   ```

   `init` also adds one startup-only `SessionStart` hook to the same file, which runs
   `npx --no agent-profiles notice --hook claude` for the
   [update notice](versioned-packages.md#update-notice). `uninstall` removes exactly
   that hook. `doctor` notes it when it's missing, but a missing hook is not a
   bootstrap problem.

   `init` also adds **deny rules** to `permissions.deny` in the same file (#55).
   They cover the commands that change the library, a project's pins or the
   installation itself:
   - `library publish`, `library approve`, `add`, `install`, `update`;
   - `migrate promote`, `revision record`;
   - `init`, `uninstall`.

   They are added for both `npx --no agent-profiles` and bare `agent-profiles`, in
   Bash and PowerShell. Claude Code then refuses those commands when an agent tries
   them, and you run them in your own terminal. Read-only commands (`resolve`,
   `outdated`, `library list/search/info/evidence`, `doctor`) stay available to the
   agent. `uninstall` removes only the rules it added, and `doctor` notes missing
   ones.

   Observed on Claude Code 2.1.318: the agent's `library publish` was refused and
   `outdated` ran. Because `update` is denied as a whole, an agent can't run an
   `update` preview either; run it yourself.

   **Limit:** deny rules match command prefixes, so they stop accidents and
   well-behaved agents, not a determined one. Another invocation, such as `node` on
   the package's script or `npm exec`, is not matched. The signed approvals
   planned in #55 are the actual boundary.

3. Run `agent-profiles doctor`. It reports three independent results:
   - **Configuration**: schema, references, and managed markers.
   - **Bootstrap availability**: whether each installed block's command can run,
     meaning the package is installed at the matching version and permissions allow it.
   - **Host compatibility**: whether each role's required host skills belong to each
     installed host. Actual native invocation is not verified.

   Host skill verification and each integration's observed behavior are listed as notes.

## Identity

Claude Code states `The exact model ID is <id>.` in every observed context,
including subagents and after a model change. The same prompt also lists the IDs
of *other* Claude models, and a model launched with an alias such as `haiku` sees
the dated ID (`claude-haiku-4-5-20251001`). Configure the IDs your host actually
exposes, using aliases and family prefixes (see [architecture.md](architecture.md#model-resolution)).
Run `agent-profiles proof --model <id>` to check a route.

Claude Code hooks do not receive the model, so a hook cannot resolve a profile at
session start. Codex identity exposure and approval behavior have not been observed;
see [known limitations](architecture.md#known-limitations).

## Roles

The role is `default_role` unless `--role` is passed. In bootstrap mode the agent
passes a role only when one is assigned: by the user, or by an agent definition.

For Claude Code, a custom agent in `.claude/agents/<name>.md` gives a role its own
session and model. Put the exact command in the agent's instructions; naming the
role alone was not enough in live tests:

```markdown
---
name: reviewer
description: Reviews changes using the Agent Profiles reviewer role.
model: haiku
---

Before any other step, run `npx --no agent-profiles resolve --host claude --identity-source host-stated --role reviewer --model "<exact model ID>"`
with the exact model ID your host states for you, and follow its output.
```

Roles cannot yet be restricted to one host: a role requiring a Claude Code skill is
reported as unsatisfied in Codex rather than hidden there.

Built-in subagents such as Explore do not receive `CLAUDE.md` and so get no
profile.

## Lifecycle

| Event | Bootstrap mode (expectation, observed on Claude Code) | Native mode |
| --- | --- | --- |
| New session | Agent runs `resolve`; observed reliably | Host resolves before the first turn |
| Compaction | Block is re-injected; Claude Code also re-attaches recently read files. Agent re-ran `resolve` when asked about its profile | Host treats reconstruction as a resolution event |
| Model change | Re-ran `resolve` when asked about its profile; **not** on an unrelated task. The previous profile text stays in context | Host resolves with the new identity and rebuilds context |
| Role change | A new session or custom agent is the only clean transition; a rerun with `--role` supersedes but cannot remove earlier text | Host resolves the new role before rebuilding context |
| Subagent | Custom agents receive the block; built-in Explore does not | Host resolves per subagent |

Each `resolve` output states that it supersedes earlier Agent Profiles text in
the same context. That is an instruction to the agent, not removal.

## The resolve command

```sh
agent-profiles resolve [--host <id>] [--model <id>] [--family <id>]
                       [--identity-source host|host-stated|user]
                       [--role <id>] [--skill <id> ...] [--json [--contents]]
```

Without `--json`, it prints the agent-facing context:

- The profile, role, and required instruction skills, each injected in full.
- Required host skills, named with the host skill to invoke.
- Available skills, with their descriptions. Instruction skills show a path to
  read, and host skills show the host skill to invoke.
- A Claude-adapter reminder to read `AGENTS.md` when it exists. Codex uses its own instruction discovery, including `AGENTS.override.md` precedence.
- Literal-argument rerun commands for Bash and PowerShell, preserving supplied family input, and when to run them.

Rerun values use each shell's literal single-quote escaping; spaces, quotes, and
shell-significant characters remain data. NUL is rejected because process arguments
cannot represent it. Use the command for your shell, without changing its quoting.

Without `--host`, host-skill compatibility is not checked: every host skill is shown
and nothing is marked unsatisfied. The managed blocks always pass it.

From a checkout, `npm run resolve -- --host claude --model example-model --role reviewer`
prints the JSON form. `--skill testing` injects an available instruction skill;
requesting a host skill injects nothing. Errors go to stderr with exit status 1
and no partial output.

## JSON and API

```js
import { resolveInstructions } from './src/resolve.ts';

const result = resolveInstructions({
  root: process.cwd(),
  host: 'claude',         // the consuming integration
  model: 'claude-opus-5-5[1m]',
  identitySource: 'host', // native host; bootstrap uses 'host-stated'; people use 'user'
  role: 'reviewer',
  skills: ['testing'],    // omit to inject only required skills
});
```

The synchronous result contains:

- `model`, `family`, and `familySource` (`supplied` or `configured-prefix`).
- `matchedBy` (`model`, `alias`, `family`, `family-prefix`, or `default`), and
  `identity` (`raw`, `canonical`, `source`, `matchedBy`) for provenance.
- `host`: the consuming integration, or `null`.
- `profile`, `role`, and `roleSource` (`assigned` or `default`).
- `repository` (host-supplied `AGENTS.md` and whether it exists).
- `loaded`: the injected entries, with `path`, `content`, `kind`, `id`, `bytes`,
  and `characters`.
- `required` and `available`: skill metadata with `type`, `delivery`, and
  `nameSource`. Host skills also carry `host`, `hostId`, `verification`, and `usable`
  for host compatibility only. The legacy `usable: true` does not prove invocability.
- `unsatisfied`: required host skills the consuming host cannot invoke, with reasons.
- `diagnostics`.

Each call returns a complete resolution, not a delta. A native host should
replace the previous result, and drop skill requests the new role does not
permit. The resolver never injects prompts or executes skill files.

See [architecture.md](architecture.md) for the schema and [installer.md](installer.md)
for installation and removal.
