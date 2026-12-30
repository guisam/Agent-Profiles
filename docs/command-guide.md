# Agent Profiles command and configuration guide

[Start with the shared skill walkthrough](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough) or use this reference for individual commands.

## Check an agent's status

In the agent session you want to inspect, use **ap-status** to see its last
resolved host/model, profile and role, required skills with their loaded package
versions, and optional skills still **on the bench**:

- **Claude Code:** type `/ap-status`.
- **Codex:** type `$ap-status`, or open `/skills` and select `ap-status`.
- You can also ask that agent: **"Use ap-status to show your role, loaded skill
  versions, and optional skills on the bench."**

`init` installs this skill for Codex and Claude Code.
After upgrading, rerun `init --agent codex` or `init --agent claude`; restart the
host if it does not appear. For other hosts, explicitly provide the bundled
`skills/ap-status/SKILL.md`; native menu installation is not yet supported.

Run it in each agent's own session, including a subagent's session when accessible.
It reports that session's available resolution evidence, not another agent's
state or proof that instructions were followed. Missing history is reported as
unknown. See [status setup and upgrade instructions](./ap-status.md).

## Project setup

From a Git project with Node.js 24 and Claude Code installed, review the configuration changes before running these commands.

```sh
npm install --save-dev --save-exact @guisam/agent-profiles@0.54.0
npx --no agent-profiles init --agent claude --mcp
claude mcp add --scope project agent-profiles -- npx --no agent-profiles mcp --host claude
npx --no agent-profiles configure
npx --no agent-profiles doctor
npx --no agent-profiles proof --role reviewer
```

`init --mcp` writes the project bootstrap and prints registration instructions;
the separate `claude mcp add` command registers the server. Preserve or update an
existing entry instead of adding a duplicate. Approve the project server in Claude
and start a fresh session. Verify that `resolve` runs before work and returns the
required instructions plus its final context line. If MCP is not ready, the
bootstrap uses the installed shell resolver; retain both paths.

For other hosts, use their [setup instructions](./mcp.md#host-setup).


The npm package is `@guisam/agent-profiles`; the command remains `agent-profiles`.
If you previously installed an unscoped source tarball, remove that dependency
with `npm uninstall --save-dev agent-profiles`, then install the scoped package.
Keep your `.agent-profiles/` configuration and package pins; no YAML migration is
needed for this package-name change.

`init` asks which agents to enable and adds a small bootstrap block to their
instruction files. The block asks the agent to run `npx --no agent-profiles resolve`
with the exact model ID its host states. Code does all routing, and the agent
follows the printed result. For Claude Code, `init` also allows exactly that command
in `.claude/settings.json`, and adds a startup-only hook that shows you a short
[update notice](./versioned-packages.md#update-notice) when the library has newer
versions for your pins. It also denies agents the commands that change the
library or your pins (`library publish`, `update`, `install` and others), so you run
those yourself; see [bootstrap setup](./bootstrap.md#host-setup) for the limits.
With [Claude Code MCP](./mcp.md#host-setup), `init --agent claude --mcp`
also installs a project hook that passes the current model to `resolve` and
`explain` when Claude Code supplies it.
A [trust policy](./trust.md) can limit which packages reach a project and, as it
is built out, require SSH-signed approvals.
It exits nonzero until the local bootstrap executable
and matching version are verified (see
[bootstrap setup](./bootstrap.md#host-setup)). `configure` creates, edits, or deletes
roles and lets you select required and available local skills. `doctor` answers three
separate questions: is the configuration valid, can the bootstrap run here, and can
each role's required host skills belong to every installed host. Actual native
invocation remains host-controlled. Use `--help` for options and `--version` for the installed version; scripts can initialize with
`--agent claude --agent codex`. Use `--root` for a directory outside Git.

| Command | Purpose |
| --- | --- |
| `inspect` | Read-only repository/machine inventory before or after init; `--json`, opt-in `--external` |
| `init` | Select agents, preserve their existing instructions, and install the local scaffold |
| `configure` | Create/edit/delete roles; `--external` adds native user/plugin metadata |
| `skills` | Inspect metadata/source availability; `--external --json` includes external inventory |
| `doctor` | Validate configuration, local references, host skills, and integration capabilities |
| `resolve` | Print the resolved instructions an agent follows; `--json` for integrations |
| `proof` | Measure selected instruction bytes/characters and available context not injected |
| `visualize` | Explore model/role composition, project skill requests, and compare context locally |
| `persona configure <directory> --root <project> [--role <id>]` | Review and approve a new local persona in a terminal |
| `persona preview <directory> [--json]` | Inspect a local library for persona and skill relationships |
| `preset inspect/import/export` | Review and share local configurations with explicit conflict handling |
| [`source preview <alias> <directory> --root .`](./wiki/Skill-library.md#check-installation-conflicts-and-dependency-provenance) | Check project conflicts and pinned skill references before installation |
| [`source`](./wiki/Skill-library.md#manage-github-sources) | Register, refresh, search and preview multiple public GitHub sources |
| [`library github <owner/repo>`](./wiki/Skill-library.md#discover-skills-on-public-github) | Search public skills, select a [nested plugin](./wiki/Skill-library.md#select-a-marketplace-plugin) or preview a skill at a pinned commit |
| [`library prepare`](./wiki/Grill-me-walkthrough.md#shorter-path-with-0540) | Preview and import a local skill and helpers, optionally configuring a fresh project (0.54.0) |
| [`library preview <directory>`](./wiki/Skill-library.md#preview-local-skills-before-import) | Search a local source and check client requirements before installing |
| `add` | Import one exact local package revision into an explicit store |
| `install` | Lock/import all declared v2 package pins; frozen/offline reproduction |
| [`drift feedback` and `drift review`](../examples/skill-drift/README.md#review-one-report) | Review original or adapted skills, inspect security signals and [request contributor evidence](../examples/skill-drift/README.md#review-security-and-evidence) |
| [`drift`](../examples/skill-drift/README.md) | Review changed files, verified excerpts and the reason for each adaptation |
| `stamp` | Capture immutable selected managed bytes and provenance |
| `verify` | Verify a full stamp digest and all backing, without repair |
| `diff` | Verify and structurally compare two stamps |
| `materialize` | Export a verified stamp into a new absent filesystem destination |
| `migrate start/status/abandon` | Edit an isolated workspace with retained base stamps |
| `migrate candidate <id> <candidate-file>` | Retain one advisory task-only package candidate without activation |
| `migrate plan <candidate-id> <plan-file>` | Retain exact paired context, cases, trials and conditions |
| `migrate results <plan-id> <result-file>` | Import complete caller-supplied paired outcomes |
| `migrate report <result-id>` | Read historical correctness/metric claims without a project |
| `migrate propose/proposals/accept/reject` | Retain evidence-linked advisory changes and explicitly accept or reject one workspace instruction |
| `migrate preview <decision-file>` | Check a promotion decision read-only before applying it |
| `migrate promote <decision-file>` | Promote one exact evaluated role/model/host tuple and repin only its binding |
| `revision record <manifest-file>` | Adopt immutable metadata for an existing legacy release |
| `uninstall` | Remove managed bootstrap blocks while retaining user configuration |

```text
your-project/
  AGENTS.md                   # repository rules + Codex bootstrap
  CLAUDE.md                   # Claude bootstrap
  GEMINI.md                   # Gemini CLI bootstrap, when selected
  .hermes.md                  # Hermes bootstrap, when selected (existing HERMES.md respected)
  .agent-profiles/
    agents.yaml               # model mappings, roles, skill references
    BOOTSTRAP.md              # protocol reference (agents do not need to read it)
    profiles/                 # autonomous, scaffolded, constrained
    roles/                    # implementer, reviewer, researcher
    skills/                   # code-review and testing examples
```

Only selected agents receive integrations; existing supported alternate files
are respected. Initialization preserves existing instructions and user-edited
configuration. Review the generated files before committing, then restart your
agent session. Assign a role explicitly, or use the configured default. For a
clean per-role session in Claude Code, use a [custom agent](./bootstrap.md#roles).

To remove integration blocks while keeping your configuration:

```sh
node bin/agent-profiles.ts uninstall --root /path/to/project
```

See the [installer guide](./installer.md) for packed-package installation,
target-file selection, and explicitly confirmed configuration deletion.

## Versioned instruction dependencies

The [complete local package walkthrough](./versioned-packages.md) imports two
revisions, selects exact pins by model/role, locks every declared override, captures
raw managed bytes and exports separate ordinary filesystem trees. Configuration
v2 is implemented in this checkout and included since version 0.4.1. Existing
v1 source validation remains, while dependency `install` requires v2. Use the
[scalar-only migration guide](./migrations/config-v1-to-v2.md) and its
[approval-first AI prompt](./migrations/prompts/config-v1-to-v2.md) before
separately choosing package adoption. This is local acquisition, without downloads,
model execution or native host enablement. Dependency `install` does not install
the Agent Profiles executable; `init --package` retains that separate meaning.

Packages are identified by SHA-256 digests covering their complete file trees.
The `stamp` command captures selected managed instruction content and records
SHA-256 hashes of captured local files, together with package identities and
composition metadata. Retained content can then be verified, compared, and
reconstructed without relying on the original source files. This verifies
captured managed content—not every file an agent reads or the host's complete
runtime context. See the [capture, verify and compare walkthrough](./versioned-packages.md#capture-verify-and-compare).

The store doubles as a local skill library: `library publish <directory>` adds a
version, and `library list`, `search` and `info` browse what you have, with
verified digests and, with `--root`, which versions a project pins.
`library evidence @ns/name --model <id> --role <id>` shows which versions have
retained evaluations for that exact model and role, whether they were promoted,
and whether that evidence came from this project or another. `outdated` lists
pins with newer versions, and the evidence for the tuples each one serves;
`update` previews, then with `--apply` writes, a move of one exact role × model ×
host pin. See
[Library](./versioned-packages.md#library-browse-search-inspect-and-publish).

Use `agent-profiles outdated --upstream` to [check tracked GitHub skills](./wiki/Skill-library.md#check-github-for-upstream-skill-changes) before importing updates. Plain `outdated` stays offline. [Review and import a tracked update](./wiki/Skill-library.md#review-and-import-a-tracked-update) with `library import` before approving or selecting it.

## Skill migration workspaces

The first migration slice provides `migrate start`, `migrate status` and
`migrate abandon`: capture a base stamp for an explicit role/model/host, record
shared-versus-fork intent, and edit isolated copies without changing active
assignments or their lockfile. See [skill migration workspaces](./skill-migrations.md).
An additional slice provides `migrate propose/proposals/accept/reject`: import
strict JSON v1 with caller-claimed evidence tied to a retained base, inspect it
without applying, then explicitly accept one existing instruction or retain a
rejection reason. Acceptance checks exact before bytes and changes only the
workspace. Repo recommendations never apply. This is not completion of issue #21:
actual forks/lineage, broader candidate targets, provider execution, promotion
beyond one evaluated tuple, verified host attribution and `explain` remain pending.
An additional slice publishes one immutable task-only skill-package candidate from
a fork-intent workspace started directly on a current config3 project and lock2.
Its authoring base and its separately recorded evaluation base are both active stamp2
captures, the same digest when active inputs are unchanged. Accepted history must explain exact task bytes; companions,
dependencies and other files stay unchanged. Typed metadata-v2 separates the planned
label from the unchanged embedded manifest identity. Candidate stamp2/readback retains
exact managed backing without changing active config/lock or selecting the reserved
planned release. See the [candidate workflow and limits](./skill-migrations.md#publish-one-advisory-task-only-candidate).
The [offline paired evidence slice](./skill-migrations.md#retain-paired-external-evaluation-claims)
retains immutable exact plans/results and reports per-case correctness and comparable
metrics, including explicit unavailable values. Any per-case correctness drop blocks
default eligibility; aggregate/efficiency gains do not cancel it. Imported outcomes
are external claims, runtime is unverified and promotion is not authorized. Historical
rootless report revalidates retained candidate/base/peer backing after mutable deletion.
No provider runs, active assignment changes or promotion/override writes are added by
that evidence slice.
[Single-tuple promotion](./skill-migrations.md#promote-the-exact-evaluated-tuple)
adds `migrate preview` (read-only) and `migrate promote` for one strict decision. It
binds the exact candidate, plan/results and only the evaluated primary role/model/host.
Any per-case correctness drop refuses unless an explicit recorded correctness-only
override names exactly those cases; integrity, freshness and workflow failures are
never overridable. Promotion publishes an immutable decision, then a typed release
wrapper over the identical evaluated bytes, then a write-once decision index and
external label. It then repins only that tuple's binding, refreshes lock2 and
captures a fresh stamp. Other tuples, defaults and old versions keep their exact
pins. Failures after the decision commit are reported as partial, and replaying the
same decision completes them. This checkout remains under coordinator/independent
qualification; npm publication does not establish completion of step4 or
issue #21.

## MCP service

[Generate native skill registrations](./mcp.md#generate-native-skill-registrations) with `register` to expose a signed skill in Claude Code, Codex and Gemini CLI.

Use [invocation-only MCP](./mcp.md#invocation-only-mcp) to serve selected signed skills and their dependencies without exposing library tools or resources.

`agent-profiles mcp` serves read-only tools to any MCP host over stdio, alongside
the CLI: `resolve`, `explain`, `verify`, `diff` and `report`, plus the library
(`library_list`, `library_search`, `library_info`, `library_evidence`, `outdated`,
`update_preview`). Package files are available as resources. A tool call needs
no shell permission rule, and a server started with `--model` or `--role` carries
the resolved profile in its MCP instructions. It is optional and never writes
files. `init --mcp` makes the managed block hand off to the server's `resolve`
tool, with the shell command as the fallback, and prints the host setup to add.
The server also picks the project from the host's workspace roots and puts the
session's stamp digest in its instructions. With `--record-sessions`, it keeps
machine-local [session records](./sessions.md) of what each session resolved.
Available from source (0.5.0–0.7.0; not yet published to npm). See
[MCP service](./mcp.md) for host setup and verified behavior.

## Use with Harness²

To decide whether an agent meets a role's quality, turnaround and cost targets,
start with [Qualify an agent](./agent-qualification.md). One pasteable prompt
guides requirements, evaluation evidence and a retained qualification report,
including optional basic/premium service labels and an explicit adoption choice.

Start with the [Harness² setup guide](./harness2.md) for a complete Windows
example that needs no API keys. It captures, verifies and exports a starter harness.
You can also [copy a setup prompt for your coding assistant](./harness2.md#ask-your-coding-assistant).

To evaluate and improve a role's skill, use the
[guided workflow and copyable assistant prompt](./guided-evaluation.md).
It covers compatibility, separate tuning/evaluation tasks, baseline/candidate
comparisons, explicit adoption, restoration, and repeating for another model.

## The layers

| Layer | Purpose | Delivered |
| --- | --- | --- |
| Repository instructions | Facts, conventions, and invariants in `AGENTS.md` | By the host |
| Model profile | Scaffolding or accommodations configured for a model | One selected profile, injected |
| Role | Instructions for the job being performed | One assigned or default role, injected |
| Required skills | Specialized instructions for all work in the role | Injected, or invoked for host skills |
| Available skills | Other skills the role may use | Listed; used only when the task falls within the skill's description |

Profile resolution is deterministic: **exact model → configured alias → supplied
family → longest configured family prefix → default**. Role selection is
independent. Models copy the identity their host states; they do not grade
themselves or guess. Unknown identities receive the fallback profile.

The complete [example configuration](../.agent-profiles/agents.yaml) routes
`example-model` to `autonomous`, `example-family` to `scaffolded`, and unmatched
identities to `constrained`. A `reviewer` receives `code-review` and sees `testing`
listed until a task needs it. The model names, three short profiles, and
three roles demonstrate the mechanism; they are not capability rankings or
universally optimal prompts. Adapt them to your workflow.

Skills live in `.agent-profiles/skills/<id>/SKILL.md` or another explicitly mapped
repository path. Claude Code skills in `.claude/skills/` can be assigned as
host-native skills: Agent Profiles asks the agent to invoke them through Claude Code
and never injects their files. The [wizard](./configure.md) discovers both kinds.
Skill frontmatter supplies descriptions and optional names (the directory name is
the fallback). Profile resolution never fetches or installs remote instructions. Only explicit
`library github`, `source refresh` and `source preview` requests fetch public GitHub
skill content. Requests are anonymous by default. See [GitHub rate limits](./wiki/Skill-library.md#github-rate-limits) for optional API authentication. Agent Profiles never executes skill instructions. Treat local configuration as code-like repository content.

Agent Profiles guarantees the resolution: the same identity, role, and
configuration always produce the same instructions. In bootstrap mode, running
the command and following its output is up to the agent. Text already in context
cannot be removed, and Claude Code lists every host skill to every role. The
[guarantee levels](./architecture.md#guarantee-levels) mark what each
integration mode can ensure. [host-observations.md](./host-observations.md)
records what was verified live with Claude Haiku, Sonnet, and Opus; see the
[Claude Code compatibility record](./hosts/claude-code.md) and the
[known limitations](./architecture.md#known-limitations). Agent Profiles
is not a context or permission sandbox.

## Hermes: model instructions, not runtime profiles

`init --agent hermes` installs a repository-local bootstrap in `.hermes.md` or
an existing `HERMES.md`. A **model instruction profile** in `.agent-profiles/`
is not a **Hermes runtime profile**: it adds model accommodations to a repository
task, while Hermes owns personality, configuration, memory, credentials, sessions,
tools, and its native skill catalog. This adapter never creates or selects a
Hermes runtime profile and never edits `SOUL.md` or `HERMES_HOME`.

Required and available portable skills use the existing resolver. The adapter
does not restrict Hermes's skill visibility or add native Hermes skill bindings.
Use fresh contexts for role/model changes; lifecycle compliance remains a bootstrap
expectation. See the [Hermes adapter and sharing guide](./hosts/hermes.md) for
installation, working-directory requirements, instruction precedence, and limits.

## Measure the selected context

```sh
node bin/agent-profiles.ts proof --model example-model --role reviewer
node bin/agent-profiles.ts proof --model example-model --role reviewer --skill testing
```

`proof` shows each profile, role, required skill, and requested skill with exact
UTF-8 byte and Unicode character counts. Requesting `testing` moves its size from
**available, not injected** into the managed total. Add `--json` for machine-readable
output; the same diagnostics are available through the resolver API.

For packaged skills, [declare a helper with `requires`](./wiki/Skill-library.md#load-a-model-specific-skill-dependency) to load both bodies on request. Each version follows its own model, role and host assignment.

These totals cover resolved instruction bodies, not the complete agent context.
Repository instructions remain host-supplied; hidden system prompts, built-in
skills, and other host context remain unobserved. Host-native skills are listed
but never counted. The bootstrap block is reported on its own line, outside the
managed total. Tokens are explicitly **not calculated**,
and unloaded context is not labeled as savings without a comparison baseline.
See [context proof](./proof.md) for the accounting contract.

## Explore context visually

```sh
node bin/agent-profiles.ts visualize --model example-model --role reviewer
```

Open the printed local URL. Select a model, family fallback, and role to see
their instruction layers. Check an available skill to preview its contribution;
expand an entry to inspect its path, measurements, and loaded source text.
Pin a resolution to compare it with another selection. The numbers come directly
from the same resolver used by `proof`.

The visualizer is read-only, stays on your machine, and makes no configuration
changes. Stop the server with **Ctrl+C**. See the [visualizer guide](./visualize.md)
for refresh behavior, accounting boundaries, and the local JSON endpoints.

## Preview persona assignments

Use a local library checkout at a revision you trust. Run the preview from the AP source checkout with Node 24.

```sh
node bin/agent-profiles.ts persona preview ../skill-library
node bin/agent-profiles.ts persona preview ../skill-library --json
```

The 0.85.0 preview reads files without installing skills, running commands, granting tools or changing project settings. Once published, upgrade with `npm install --save-dev --save-exact @guisam/agent-profiles@0.85.0` and substitute `npx --no agent-profiles` for `node bin/agent-profiles.ts`. No configuration migration is needed.

Review the source lines before deciding what belongs in each AP role.

- **Required** means the persona explicitly lists a catalog skill in its YAML front matter, such as `skills: [review]`. This records the library author's declaration. You still decide whether to adopt it.
- **Recommended** means the wording suggests using a skill.
- **Conditional** indicates delegated work or a condition such as a particular tool being available.
- **Unresolved** covers missing skills, negative references, conflicting signals, simple mentions and personas without direct matches.
- **Command only** shows a skill invoked by a parent command. For example, a release command may load a shipping checklist and then ask a reviewer to inspect the diff. Assigning the shipping checklist to the reviewer could duplicate work.

The JSON report separates `findings`, `commandContext` and `toolOrPermissionHints` per persona. Check `warnings` for skipped inputs. The SHA-256 `sourceDigest` identifies the scanned paths and text. Record the checkout revision separately. Preview success does not establish compatibility or approval.

### Review proposed roles and local adaptations

Required skills load on every assignment. Available skills wait for a request. If no direct reference exists, AP can suggest catalog names sharing a topic with the role. These are questions for the project owner. A separate workflow, a negative reference and conflicting signals have distinct explanations. Review references to supporting files, other skills and possible tools in `dependencies`. Hints indicate mentions, not permissions or proven requirements.

```sh
node bin/agent-profiles.ts persona preview ../skill-library --root ../project --json
```

Compare the original checkout with an initialized project. Check `comparisons` for unchanged, adapted and absent standard copies in `.agent-profiles/roles/<id>.md` and `.agent-profiles/skills/<id>/SKILL.md`. AP ignores BOM and CRLF differences. It reports the first changed line and line counts without printing local text. Custom paths, package pins and active bindings are outside this comparison. An absent copy can be intentional.

Inspect edits privately, for example with `git diff --no-index -- ../skill-library/skills/review/SKILL.md ../project/.agent-profiles/skills/review/SKILL.md`. Exit 1 means differences. Record the reason, removed behavior and evidence needed before accepting an adaptation. Keep the original YAML front matter. Check tool permissions separately with the project owner.

**Check the role itself.** An optional remediation skill won't override a role that already requires a fix for every finding. Review the role's instructions and report template together. If you change either, show the diff to the project owner. For each supporting file, check the upstream path, review the content and confirm the link resolves from the local copy. The comparison covers role and skill Markdown only. It does not verify supporting files or enforce offline behavior.

### Scope and limits

The scanner reads `agents/<id>.md`, `skills/<id>/SKILL.md` and optional `commands/<id>.toml` or `.md`. Use lowercase letters, digits, hyphens and underscores, beginning with a letter or digit. It recognizes skill paths, backticked names and phrases like “review skill”. For commands it follows an “Invoke via” slash command and looks for “Invoke the review skill” on its own line. English wording and tool hints are heuristics. Check indirect calls, examples, tool access and supporting files manually. It does not evaluate code or inspect installed roles for conflicts.

Linked files, malformed front matter and oversized inputs may stop the scan. Limits include 500 entries per directory, 1 MiB per file, 16 MiB total, 16,384 characters per persona line and a 10,000 reference budget.

## Configure one persona with an approved adaptation

This 0.87.0 source preview requires the guided configuration checkout. Once published, upgrade with `npm install --save-dev --save-exact @guisam/agent-profiles@0.87.0` and substitute `npx --no agent-profiles` for `node bin/agent-profiles.ts`. Existing v1 and v2 projects need no migration. The wizard adds new roles only. It refuses v3 projects, existing role IDs, conflicting files and incompatible skill bindings.

Start with a clean project checkpoint and an independently reviewed, pinned library checkout. Keep the source untouched so that AP can compare any proposed changes against it. Run the command in a terminal from the AP source checkout. Use the read-only preview first if you need to identify role IDs.

```sh
node bin/agent-profiles.ts persona configure ../skill-library --root ../project --role accessibility-auditor
```

Omit `--role` to select an ID interactively. For a student portal, try this sequence.

1. Enter `accessibility-engineering` under required if every review should load the full checklist. Leave available blank. Type `?` for the full catalog. The wizard never selects suggestions automatically.
2. Inspect the numbered source files. Enter the numbers of reviewed Markdown files separated by commas, `all` for every listed choice, or Enter for none. Select the accessibility checklist after reviewing it. Scripts and missing files are flagged for manual review and never copied.
3. Leave the draft blank for the original persona. To adapt it, put a complete proposed copy in the project at `drafts/accessibility.md`. Add a request to report keyboard-only enrollment barriers, then enter that relative path using forward slashes.
4. Read the diff as untrusted text. Check removed obligations, linked skills, tools and omissions. Type `revise` at the rationale, approval or save prompt to edit the draft without losing your skill and resource choices. Save it separately, then press Enter to reload the same path, give a different path, or type `upstream` to discard the draft. Review the new diff and provide a fresh rationale without secrets.
5. For an edited persona, type the exact approval shown. Separately confirm the project save. Enter at either confirmation cancels without writing. Revisions invalidate earlier approvals. The reviewer should enter the confirmations personally.
6. Review the project diff. The wizard writes the role, selected local skill and resource Markdown, configuration and a record at `.agent-profiles/personas/accessibility-auditor.json`. The record includes selected resource fingerprints, skipped references, role and skill fingerprints, adaptation status and rationale. It is a local decision record. It cannot authenticate a reviewer or prove behavior.

Run these checks against the project.

```sh
node bin/agent-profiles.ts doctor --root ../project
node bin/agent-profiles.ts resolve --root ../project --host codex --role accessibility-auditor --json
node bin/agent-profiles.ts persona preview ../skill-library --root ../project
```

Check that the requested role and checklist load, and the default role remains unchanged. Review the reported adaptation and test keyboard-only enrollment separately. For optional skills, repeat resolution with `--skill <id>`.

**Check task readiness.** A valid configuration can still lack required material. Doctor warns about missing direct references in standard local skill copies. A missing sign-off checklist means sign-off remains incomplete even if routing passes. Only directly referenced local Markdown under each skill's `references/` and `assets/` folders is offered. Resource discovery is heuristic. Check links in the role and supporting documents separately. Files are preserved relative to the skill, not automatically inserted into context.

**Limits and rollback.** This imports local Markdown. It does not install tools, grant permissions, fetch remote resources, approve packages or verify licenses. Preserve upstream attribution and check referenced resources separately. Identical existing skill files can be reused. If a write or validation fails, AP attempts to restore the previous files. To undo a completed setup, restore the configuration from the checkpoint and remove only files marked Create for this operation after checking for later edits and shared use. Keep reused files.

## Share a configuration

Local presets can share roles, profiles, and skill assignments across projects:

```sh
node bin/agent-profiles.ts preset inspect /path/to/preset --contents
node bin/agent-profiles.ts preset import /path/to/preset --root /path/to/project
node bin/agent-profiles.ts preset export /path/to/new-preset --root /path/to/project
```

Imports preview changes, require explicit conflict choices and confirmation,
and leave ordinary editable configuration. See [presets](./presets.md) for
the local format, dependency handling, provenance, and the small example.

Try the included [release-review preset](../examples/presets/release-review/preset.yaml)
with `preset inspect examples/presets/release-review --contents`. Presets may
include Markdown skills or declare exact local dependencies; imports never
download missing skills. Roles remain editable through the same wizard after
import, and their origins are recorded separately.

The [Ponytail preset](../examples/presets/ponytail/README.md) demonstrates four
role-specific skills, a self-contained `agents.yaml`, and the path from local
instructions to evaluated model-specific package pins.

## Scope and status

An additional issue #21 slice supports `revision record <manifest-file> --store
<directory> [--json]` to adopt immutable metadata for an existing legacy release.
It verifies the unchanged full tree and exact dependency pins, retains explicit
workflow declarations, and refuses label repointing. Published versions coexist
with independent exact selections; adoption causes no global upgrade. Package
release major does not determine workflow protocol major. See
[release metadata adoption](./revisions.md) for the strict JSON format.
Config3 now opts into exact revision references, explicit workflow peer links,
dependency/companion composition and lock2. Fully specified resolution checks named
protocol majors against actual loaded peers; declarations remain runtime-unverified.
Use the [v2 → v3 guide and approval-first prompt](./migrations/config-v2-to-v3.md)
for base conversion before separate optional workflow adoption. Legacy v1/v2 behavior
remains supported. Config3 opts into stamp2 capture/reconstruction and filesystem
materialization with retained metadata, exact closure and peer evidence; this does
not complete issue #21 or establish host/model compliance.

The local workflow now includes deterministic routing, Claude Code/Codex/OpenCode/Hermes/Gemini setup,
role and skill configuration, shareable presets, context diagnostics, and a local
visualizer. The npm package also includes the dependencies for the read-only MCP
service. See the [release checklist](./release.md)
for platform and live-host verification before publication.

Agent Profiles is a small convention and CLI for composing additional instruction
layers around repository instructions. It is not an agent framework, orchestrator,
model router, prompt marketplace, benchmark, collection of universally optimal
prompts, replacement for `AGENTS.md`, or skill registry. It does not choose or
launch models, score their capabilities, or run multi-agent workflows.

Read-only environment inventory is available; persistent local environment profiles
and token accounting remain future work.

## Further reading

- [Agent-assisted setup and inventory](./setup.md)
- [Using Agent Profiles with Harness²](./harness2.md)
- [Qualify an agent for a role or service tier](./agent-qualification.md)
- [Guided skill evaluation and improvement](./guided-evaluation.md)
- [Role and skill configuration](./configure.md)
- [Shareable presets](./presets.md)
- [Context proof and accounting boundaries](./proof.md)
- [Local context visualizer](./visualize.md)
- [Architecture and schema](./architecture.md)
- [Bootstrap protocol, host setup, and resolver API](./bootstrap.md)
- [Mixed-model reviewer case study](./case-studies/mixed-model-reviewers.md)
- [Live-host observations](./host-observations.md)
- [Contributing and development checks](../CONTRIBUTING.md)
- [Release checklist and verification limits](./release.md)
- [Changelog](../CHANGELOG.md)

Licensed under [Apache-2.0](../LICENSE).

## Volunteer testing: Superpowers roles

Try the experimental [Superpowers role example](../examples/superpowers/README.md),
read the initial findings, and contribute one reproducible setup, recovery or
isolation observation. No cost or accuracy advantage is claimed yet.

## Ask your coding agent

Copy this into your existing coding agent (including one used through a coding bench):

> Set up Agent Profiles for this repository using Node 24. Propose an
> exact published version of `@guisam/agent-profiles` (0.54.0 for this guide).
> Obtain approval for any registry download and execution, then run
> `npx --yes @guisam/agent-profiles@<approved-version> inspect --json` from this
> repository (or pass `--root <project>`). This prepares the tool in npm's cache
> if needed, without adding a project dependency. Inventory existing agent
> instructions, project/native skills, roles, models, workflow files and the
> environment. Ask for additional read permissions; use `--external` only for
> approved global sources.
>
> Identify the project's actual SDLC authority and recommend a small set of roles
> and model instruction profiles. For each role, explain required, available and
> unassigned skills. Preserve independent review and human approval gates; do not
> invent orchestration. Reuse native references without copying skill bodies.
> Keep unknown models on the configured fallback and machine-specific facts local.
> If I already maintain a shared Agent Profiles library, inspect its relevant
> packages and propose project-specific pins before creating duplicate skills.
>
> Show exact file changes, roles, model mappings, dependencies, and unverified host
> capabilities. Propose installing the same reviewed version with
> `npm install --save-dev --save-exact @guisam/agent-profiles@<approved-version>`.
> For Claude Code, recommend `init --agent claude --mcp` and show the separate
> project-scoped MCP registration. For other hosts, use their supported setup.
> In T3, confirm the selected provider and model; configure that provider's host.
> Keep the protocol-3 project bootstrap and a working local shell resolver even
> with MCP, because the server may still be connecting when work starts.
>
> Include a security plan: preserve host permissions and existing trust policy;
> explain the read-only MCP tools and the setup/library/pin commands reserved for
> the user. For shared packages, propose exact pins and ask whether signed approvals
> are required, which namespaces/effects are allowed, and who may approve them.
> Show any project-policy changes separately; keep signing keys and credentials
> outside the repository and chat. Report withheld packages without weakening policy.
> Package integrity and approval do not prove that instructions are safe or effective.
>
> Do not install into the project, execute skills or change files until I approve.
> Preserve existing instructions; only add or refresh the approved managed bootstrap
> block. Propose any restructuring or shortening of AGENTS.md separately.
>
> After approval, use the installer and role planner/applier or wizard. Respect
> existing permission rules: Claude Code's init adds deny rules for library/pin
> changes and setup commands, which may already apply. Prepare blocked commands
> for me to run; do not bypass them with another invocation. Register the approved
> MCP server separately: init prints setup instructions but does not register it.
> Have me approve/connect the server and start a fresh session as needed. Run
> doctor and representative host/model/role proofs, then verify an actual MCP
> resolve call for the intended project, host, exact model and role. Omit selector
> arguments already bound by the server; a conflicting value is an error.
> Check that every required skill body and the final `End of Agent Profiles context:`
> line arrived. Then use a neutral task in a fresh session and after clear/compaction
> to observe resolution before work; test the shell fallback separately if approved.
> Any resolver error, empty output or missing final line means report incomplete
> setup and stop role work until resolution succeeds. A successful doctor check,
> explain result or stamp alone does not establish delivery. Report measured
> managed context, live observations and anything unverified. Explain optional next
> steps: pinned library skills, update notices and trust policy. Offer preset export
> only with separate approval, excluding machine-local facts.

Use the [setup workflow](./setup.md) for a pinned npm inspection command,
inventory limits, MCP registration and verification. Trusted checkout and packed
artifact workflows remain available for offline or pre-release work. Tool
preparation/downloads need their own permissions. This prompt is a supported
workflow, not a guarantee of every host's tools or live behavior. MCP startup
instructions are a short retrieval reminder, not the skill bodies. The project
bootstrap requires fresh resolution after clear, compaction or a model change;
live compliance and subagent delivery must be verified for the selected host.
