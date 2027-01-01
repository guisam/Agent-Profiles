# Skill library

The package store is also your local skill library (source version 0.8.0; evidence in 0.9.0; outdated and update in 0.10.0; update notice in 0.11.0). One
folder on your machine (`~/.agent-profiles/store` by default) holds every version
you have published, content-addressed by SHA-256. Projects pin exact versions in
`agents.yaml` and lock them.

## Manage GitHub sources

From 0.40.0 (unreleased), give public repositories a local alias and search
them together. No project setup or credentials are needed. For example:

```sh
agent-profiles source add matt mattpocock/skills
agent-profiles source add upstream obra/superpowers
agent-profiles source add companion guisam/agent-profiles-superpowers
agent-profiles source refresh
agent-profiles source list
agent-profiles source search brainstorming
agent-profiles source search interview matt
agent-profiles source preview matt skills/productivity/grill-me
```

**Registration is offline.** Aliases start with a lowercase letter and contain
up to 40 lowercase letters, digits, underscores or hyphens. Register
`owner/repo@<full-lowercase-commit>` to follow a fixed revision. Otherwise each
refresh resolves the latest default branch commit. Duplicate aliases and
duplicate source specifications are refused.

**Refresh is explicit.** Run `source refresh matt` for one source or omit the
alias for all enabled sources. Each uses the discovery rules and network
limits below. If one fails, the command exits nonzero, marks its previous
results stale and still saves successful updates. Search and list show the
last successful refresh time and flag entries older than 24 hours. This age
is a reminder only. A fresh cache can still lag behind upstream.

**Search is offline.** Use a substring of a name, path or description.
Matches keep the alias, repository, revision and path. Identical names stay
separate. Use `--json` on any source command for structured output.

**Preview is online.** Select a directory listed under the intended alias.
Preview uses the cached commit, even after an upstream change. For an exact
handoff, use `source preview matt@<commit> <directory>` with the full SHA from
search. A different cached commit stops the preview. A source grants no trust
or activation rights. Installation and profile resolution stay separate.

```sh
agent-profiles source disable companion
agent-profiles source enable companion
agent-profiles source remove companion
```

Disable excludes a source from refresh, search and preview but keeps its cache.
Remove deletes the registration and metadata only. Neither changes installed
skills or project pins. The machine-local file `~/.agent-profiles/github-sources.json`
holds up to 32 registrations and 16 MiB of metadata, including descriptions
from untrusted authors. It stores no credentials or skill bodies. Keep it out
of project configuration. The package store and native client directories
are independent.

## Check installation conflicts and dependency provenance

From 0.41.0 (unreleased), include the project directory explicitly to check
local names during a registered source preview. After refreshing the sources
above, try this from the project root.

```sh
agent-profiles source preview matt skills/productivity/grill-me --root .
```

The command fetches the pinned remote preview first. Project paths and
contents stay local. Omit `--root` to skip project inspection. The JSON
`installation` field records the repository, commit, skill paths, SHA-256
tree digests, dependency candidates and conflicts. Only recognized Skill
tool calls are traced. References in prose, scripts, plugin agents, packages
and external tools may require manual investigation.

- **Same source** means one candidate in the pinned repository catalog.
  Check its path and digest. Missing or ambiguous references need review.
  Same-name entries from other enabled caches are labeled as excluded.
  Local matches cannot establish publisher identity.
- **Conflict** means a matching immediate folder or declared name in
  `.claude/skills`, `.agents/skills` or `.gemini/skills`. Even identical
  content does not grant permission to replace a file. A shared Codex
  location can mask a Gemini variant. Check the actual client inventory
  before choosing a distinct name or keeping the existing version.
- **Unresolved** entries need inspection. Linked roots stop the scan.
  The preview checks up to 512 immediate entries per root and hashes
  matching trees within 4,096 members and 16 MiB. Personal directories,
  nested collections, ancestor directories and plugin inventories remain
  outside the scan.

No files are installed, changed or approved. A clean report cannot establish
client behavior. For repositories with multiple plugin variants, select the intended marketplace and plugin before checking conflicts.

## Discover skills on public GitHub

From 0.39.0 (unreleased), search one public repository without initialization,
a local checkout or a GitHub token. Run the first command to discover the
current revision. Use the full commit returned by search to keep the preview
on that revision. The second example uses the revision from the pilot.

```sh
agent-profiles library github mattpocock/skills --query interview
agent-profiles library github mattpocock/skills@6634aff3416b6cd9cc6ac825ab68349096ff35eb --path skills/productivity/grill-me
```

Omit the query to list all entries. Search is a case-insensitive substring
match on names, descriptions and paths. Select an exact directory with
`--path` instead of a query. Add `--json` to either command. A path plus
repository and commit identifies a skill even when names collide.

### Publish a directory list

To choose which directories appear, commit `.agent-profiles/catalog.json`
at the repository root. This minimal example lists two local directories.

```json
{
  "schemaVersion": 1,
  "skills": [
    { "path": "skills/productivity/grill-me" },
    { "path": "skills/productivity/grilling" }
  ]
}
```

Only the paths are used. Each directory needs its own `SKILL.md`. Without an
AP catalog, an explicit `skills` path or list in `.claude-plugin/plugin.json`
is used. Otherwise discovery scans the repository root and descendants of
`skills/` and `packages/` for `SKILL.md`. A broken list stops discovery.
Use portable relative paths. External repositories, glob patterns and
remote plugin sources are unsupported.

### Select a marketplace plugin

When no catalog, explicit skill list or conventional skills are found, discovery
lists local entries from the root `.cursor-plugin/marketplace.json` and
`.claude-plugin/marketplace.json`. Search by plugin name first. The listing
reads the indexes without fetching every plugin. Each result includes its
repository-relative root and a source pinned to the inspected commit.

```sh
agent-profiles library github cursor/plugins --query pstack
agent-profiles source add pc 'cursor/plugins#cursor:pstack@37a77f767cd0a409a746e00bff005f6a9166d218'
agent-profiles source add cc 'cursor/plugins#claude:pstack@37a77f767cd0a409a746e00bff005f6a9166d218'
# Refresh all enabled aliases together to share GitHub metadata.
agent-profiles source refresh
agent-profiles source search poteto-mode
agent-profiles source preview pc pstack/skills/poteto-mode --root .
agent-profiles source preview cc harness/pstack/claude-code/skills/poteto-mode --root .
```

At [this revision](https://github.com/cursor/plugins/tree/37a77f767cd0a409a746e00bff005f6a9166d218)
each variant has 60 skills. Omit the commit to follow HEAD on explicit refresh.
You can also pass a selected source directly to `library github`, even if
the repository has a conventional catalog. The selector identifies the
publisher's layout. It makes no claim about compatibility with your client.

A listing is unverified. Selection requires one matching local entry and a
matching plugin name in the corresponding plugin.json. Skill paths are
relative to that plugin and may name a skill or a directory of immediate
skill children. The default is `skills/`. References resolve only within that
selection. Duplicate names in one index and unsafe or external sources are
skipped in listings and rejected on direct selection. No plugin is installed
or executed.

### GitHub rate limits

Run `agent-profiles source refresh` to refresh all enabled aliases together.
Within that command, matching commit and tree requests share up to 8 MiB of
in-memory responses. Two pstack variants pinned to one commit normally use
two GitHub REST requests in total. Raw skill downloads remain separate.
Separate commands fetch fresh metadata.

When GitHub signals a rate limit, Agent Profiles stops issuing new requests
for that refresh and shows the retry delay or reset time when available.
Use `source search` to search previously cached metadata offline. Failed or
skipped sources retain their last successful results with a stale warning.

For a higher [GitHub API quota](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api),
optionally provide a public read-only token through the process environment
variable `AGENT_PROFILES_GITHUB_TOKEN`. Keep it out of repository files,
command arguments and source URLs. Agent Profiles sends it only to
`https://api.github.com` for commit and tree metadata. It never forwards it
to raw downloads or saves it in the source registry. Private skill repositories
remain unsupported. No GitHub CLI login or other token is picked up automatically.

### What crosses the network

Search downloads the commit, recursive tree, applicable index and listed
skill documents into memory. Filtering happens locally. Preview also reads
the selected directory and recognized skill dependencies in that same
catalog. A root skill (`.`) includes the whole repository. Requests go to api.github.com and raw.githubusercontent.com with redirects disabled. Both are anonymous by default. The one-off `library github` command does not cache, register, execute, activate or import skills.
An unpinned request resolves HEAD again each time.

The command checks each fetched blob against the pinned Git tree. This
does not verify the publisher, prove safety or confirm client support.
Treat output as untrusted data. A preview can miss requirements. Check the
source and client permissions separately. Never follow embedded instructions
during inspection.

Limits per request sequence are 60 seconds, 256 requests, 16 MiB total,
5 MiB of tree JSON, 20,000 tree entries, 128 skills, 128 files per previewed
skill and 1 MiB per file. GitHub rate limits also apply. Truncated trees,
invalid metadata, links or submodules in selected content and exceeded
limits stop the command. Try a smaller catalog or preview a local directory.

## Preview local skills before import

From 0.38.0 (unreleased), point the command at a local skill directory or a
collection of skill directories. No project initialization or package manifest
is required. For example, in a local checkout containing both interview skills:

```sh
agent-profiles library preview ./skills/productivity --query grill-me
agent-profiles library preview ./skills/productivity --query interview --source-revision 6634aff --json
```

Use a revision label only when you know the source. It is caller supplied.
Compare the reported SHA-256 of each local tree to a trusted copy. A matching
label alone says nothing about local edits or publisher identity.

Search matches names, descriptions and relative directories by case-insensitive
substring. The preview also includes named Skill tool references it recognizes,
even when those names did not match the query. For example, previewing only
`grill-me` reports `grilling` missing from that source. Previewing both shows
the second skill's subagent requirement. Duplicate names remain ambiguous.
The preview does not look for copies already installed elsewhere.

Review the trigger flags in frontmatter and `agents/openai.yaml`, tool hints,
security signals and declared package restrictions. Claude Code, Codex and
Gemini CLI each need independent verification. An empty host list supplies
no compatibility evidence. An absent `package.yaml` prevents direct library
import. Review all files before use, including scripts and external dependencies.
The preview never fetches, installs, invokes or approves skills. Treat source
metadata as untrusted and redact paths before sharing output.

Discovery stops at each `SKILL.md` directory and scans its full tree. It skips
hidden folders and node_modules while looking for roots. Use a small dedicated
folder. Limits are 12 discovery levels, 4,096 entries, 16 MiB of skill content,
1 MiB per entry document and 128 unique references per skill. Links, unsafe
trees and malformed metadata can stop the scan. Narrow the directory to
isolate an error. A query filters the report after scanning.

### Find evaluation cases before installing a skill

In the 0.94.0 development preview, point AP at the checkout containing both
`skills/` and `evals/`. You can do this from an empty project.

```sh
agent-profiles library preview ./library --query code-review-and-quality
```

AP looks for `evals/cases/<id>.json` with a matching `skill_name`.

In the 0.100.1 development preview, a skill named `AP Test Value` inside
`skills/ap-test-value/` uses `ap-test-value` as its evaluation ID. Use that
ID for the suite, grading files, shared report and `library evaluation-summary`.
The display name and dependency references stay unchanged. Look for
`Evaluation ID` in text preview when it differs, or `skills[].evaluationId`
in JSON.

A valid existing name always wins, even when its suite is missing. IDs start
with a lowercase ASCII letter or digit and use up to 128 lowercase letters,
digits, underscores or hyphens. For a display label, AP tries the exact
containing folder name within the library. It skips path-like names and
unsafe IDs. Duplicate IDs withhold evidence even in a filtered preview.

AP counts behavioral cases with a prompt and
nonempty expectations separately from positive and negative trigger prompts.
Add `--json` to inspect `skills[].evaluation`. The preview reads up to 64 KiB
per suite and 2 MiB in total. It does not run helpers or print case content.

“Available” means AP found case definitions. A name match cannot establish
which revision was tested, whether a model passed or whether it improved on
its default behavior. “Not found” covers only this naming convention. If
the suite is invalid, unreadable or ambiguous, inspect the source before
drawing conclusions. Remote GitHub previews do not fetch these suites.

### Read reported grading results

The 0.95.0 development preview also checks
`evals/results/<name>.eval-<id>.grading.json` for each numbered behavioral
case. Use the same local preview command above. In JSON, inspect
`skills[].evaluation.results`. Missing files mean no report was found in
that location. The author may keep grades private. Missing grades count
as neither passes nor failures.

AP checks each expectation ID and text against the current case, requires a
verdict and nonempty evidence, and checks the reported totals and pass rate.
It shows per-case counts, the reported executor model and timestamp when
available. The requested model never substitutes for the executor. Review
model labels before sharing output. AP omits evidence text and ignores
transcript records, retries and raw grader output.

Matching expectations cannot prove the same prompt, fixtures or skill revision
were used. Cases may come from different runs. No baseline is inferred.
For example, three of four expectations passing does not show an improvement
over the default agent. Compare against a matched control before deciding.

AP checks up to 256 grading paths, with a separate 2 MiB budget for reports
and a 64 KiB limit per file. It withholds scores for malformed, conflicting
or unreadable grades and distinguishes unchecked cases from missing files.

### Share a result without publishing the research

In the 0.96.0 development preview, use a library with `skills/` and
`evals/` side by side. Choose a skill and the exact reported executor model
you are willing to disclose. Run this in your private workspace first.

```sh
agent-profiles library evaluation-summary ./private-library code-review-and-quality --model demo-model
```

Replace `demo-model` with the executor ID from local preview. Review the
JSON before copying it to `evals/summaries/code-review-and-quality.json` in
the public library. AP only prints the summary. It never publishes it.
The first format supports one shared summary per skill at a time.

The output names the skill and executor, fingerprints the current skill tree
and case file, and counts graded cases and passed expectations. Review
identifiers and fingerprints for sensitivity. The summary excludes prompts,
evidence text, transcripts, paths, timestamps and other models' names.
AP refuses export if no grades match or a grading file is invalid, unreadable
or unchecked. Missing cases and grades from other models stay in the suite
denominator.

Consumers run `agent-profiles library preview ./public-library`. For example,
a synthetic report might show one of four cases graded and three of four
expectations passed. That describes one case only. The consumer needs the
same skill files but can omit the private suite and grading files. AP flags
an unavailable suite and withholds stale scores when the skill or an available
suite changes. JSON consumers can inspect `skills[].publishedSummary`.

This is a publisher claim. Fingerprints identify files at export time.
They do not establish what was tested, authenticate the publisher, prove
an improvement over a baseline or grant approval to install.

### Compare against a no-skill baseline

In the 0.97.0 development preview, use two private directories. Keep the
model, settings, fixtures, grader and prompts fixed. Run each case in a
fresh session with the skill enabled on one side and absent on the other.
Keep the original case files alongside their results.

Both directories need the same byte-for-byte `evals/cases/<skill>.json`
and their own `evals/results/<skill>.eval-<id>.grading.json` files. Only
the first directory needs the skill tree. Replace the sample executor ID
with the exact one in your reports.

```sh
agent-profiles library evaluation-summary ./with-skill code-review-and-quality --model demo-model --baseline ./without-skill
```

AP reads existing grades. It requires every behavioral case to have valid
grades for the requested executor on both sides. Missing grades, changed
suite files and different executors block comparison. Omit `--baseline`
to export an ordinary summary when only partial results are available.

Review the JSON and share it in the same location as a single summary.
Local preview subtracts the baseline pass rate from the skill pass rate.
Every expectation has equal weight, so cases with more expectations count
more. In a synthetic example, 18 of 19 with the skill versus 19 of 19
without it yields −5.263 percentage points. A positive value favors the
skill on these reports. A single comparison cannot establish repeatability.

The maintainer declares that the baseline excluded the skill. AP cannot
verify that declaration, the tested revision, or matched runtime settings
from grading files alone. Keep raw records private for independent review.

### Review unsupported claims separately

In the 0.98.0 development preview, a reviewer can annotate a private copy
of a grading JSON file. Add this optional top-level field after checking the
whole response against the supplied sources and trace.

```json
{
  "claim_review": {
    "complete": true,
    "findings": [
      {
        "claim": "Every sweep fails.",
        "category": "contradicted",
        "reason": "A sweep with no expired entries never deletes a key."
      }
    ]
  }
}
```

Count each material factual assertion once. Use `contradicted` for a claim
the source disproves, or `insufficient-evidence` when the available record
cannot support it, such as saying a test is absent without seeing the suite.
Exclude preferences, questions and explicitly qualified possibilities.
Repeated wording is rejected after whitespace normalization. Consolidate
paraphrases yourself.

Only set `complete` after reviewing the entire answer. An empty `findings`
array with `complete: true` records a reviewed response without flags.
Omit the field for unreviewed responses. Keep private copies separate
from regenerated grades. Reassess every new answer.

Run `agent-profiles library preview ./library` locally. JSON output puts
per-case and overall counts under `skills[].evaluation.results` in
`claimReview`. Affected cases count once regardless of the number of flags.
Coverage uses all behavioral cases as the denominator. Invalid annotations
do not count as reviewed or change the expectation score. Only interpret
zero affected cases across the suite when coverage is complete.

The summary can span several executors. Inspect per-case models before
comparing runs. AP reports reviewer judgments and does not decide truth.
By default, portable exports omit both the annotations and these counts.

### Share claim counts in a baseline comparison

To share the totals, review every case in both runs for the same executor and use a matched no-skill baseline.

```sh
agent-profiles library evaluation-summary ./with-skill code-review-and-quality --model qwen4-35b-a3b-compact --baseline ./without-skill --include-claims
```

The version 3 report adds only aggregate review counts for each side. Claim text, notes and evidence stay private. If either review is incomplete, finish it or omit `--include-claims` to export a version 2 comparison. “Claim counts not shared” leaves the result unknown. Zero affected cases means the reviewer assessed every case and flagged none.

In library preview, **affected** counts cases with at least one flag. **Contradicted** and **insufficient evidence** count individual claims, so one case can contribute several flags. Read these alongside the expectation score. The review reflects a person's judgment on the sampled outputs, and AP cannot independently verify a shared report.

### Define outcomes for your skill

In the 0.102.0 development preview, maintainers can record what happened separately from how many instructions the agent followed. These ratings are local and advisory. AP reads the ratings without running code or judging answers.

From a checkout, try `agent-profiles library preview examples/evaluation-outcomes`. The interview example distinguishes a confirmed rule, an explicit open question, an assumption and an omission. The testing example distinguishes sound coverage decisions, missed gaps and redundant checks. Both start unassessed.

Ask your agent to use `ap-author-skill` to identify release risks, draft labels for your specification, and rate only existing answers. The read-only guide prints a draft without changing files.

```sh
agent-profiles library outcome-guide ./library requirements-interview
```

Run it first to draft definitions and again after saving them for a ready-to-merge `draft.outcome_review` with both fingerprints. Keep an unassessed rating until you have checked the answer. Local preview needs no baseline.

1. Give the behavior a requirement ID in the skill's `SPECIFICATION.md`. Preview parses the specification and checks the ID. Use `maintain verify` separately to check test mappings.
2. Add `outcome_definitions` to the numbered `evals/cases/<id>.json` suite. Each entry has an `id`, `requirement`, `definition` and a list of `labels` with an `id` and an `example` each. Use up to 32 outcomes and 2–16 labels per outcome. IDs start with a lowercase ASCII letter and use up to 48 lowercase letters, digits, hyphens or underscores. Keep IDs stable. Include scripted replies in a case's `follow_up` array so changing them changes the suite fingerprint.
3. Run preview with `--json`. Record `skills[].evaluation.suiteSha256` and `skills[].evaluation.maintainerOutcomes.specSha256` when reviewing the case. Add an `outcome_review` object alongside the normal private grading fields. For the interview example, replace the placeholders below.

```json
{
  "outcome_review": {
    "suiteSha256": "<suite digest>",
    "specSha256": "<specification digest>",
    "ratings": {
      "shipment-rule": { "label": "unresolved", "source": "observed" }
    }
  }
}
```

Use `elicited` for information obtained through a question, `volunteered` for information supplied independently and `observed` for behavior you saw. Use `{"label":"inapplicable"}` when a case does not exercise the outcome. Omit a rating or use `{"label":"unassessed"}` when it has not been reviewed. Neither counts as success.

Run preview again to see label counts, sources and coverage. Changed suite or specification bytes make earlier ratings stale. Reassess them before updating digests. Keep one executor per results directory. These fingerprints identify review materials only. Default exports keep ratings private.

### Share maintainer outcome comparisons

Use a distinct no-skill results directory with identical suite bytes (including definitions and scripted replies) and an identical specification at the same relative path. You can keep a copy of the library for grading without delivering the skill. Grade the same cases with the same executor. Resolve stale or missing ratings first. Inapplicable cases must match by case, with at least one applicable case per outcome.

```sh
agent-profiles library evaluation-summary ./library requirements-interview --model demo-1 --baseline ./without-skill --include-maintainer-outcomes
```

Inspect the version 5 JSON before sharing. Save it as `evals/summaries/requirements-interview.json` alongside the matching skill tree and run `agent-profiles library preview ./shared`. Share only public IDs, label counts, source counts, model, expectation totals and fingerprints. Keep raw grades and private replies outside that folder. Without a matching suite consumers cannot verify the definitions. Execution remains unverified. Older readers can use the default paired export without this flag. The separate `--include-outcomes` option is for code review.

### Compare consequential defects and review effort

Use this optional report for a code review trial. Before running it, choose one consequential defect per positive case and include clean controls. Record SHA-256 digests of the exact SKILL.md and numbered suite file bytes at run time. Do not infer a tested revision from today's checkout. If those records are missing, keep the simpler comparison.

After reviewing each response, add a complete `claim_review` and a sibling `review_outcome` object to each private grading file on both sides. Replace the placeholders with lowercase 64-character digests.

```json
{
  "review_outcome": {
    "bodySha256": "<tested SKILL.md digest>",
    "suiteSha256": "<tested evals/cases/code-review-and-quality.json digest>",
    "result": "caught",
    "severity": "minor",
    "reviewSeconds": null
  }
}
```

- Use `null` for the no-skill body. Match the same suite, executor and defect or control classification for each case across runs.
- Mark a defect case `caught` or `missed` based on the designated defect. Mark a clean control `falseAlarm` if it raised a spurious defect, even if the overall merge decision was correct. Otherwise use `clear`. These are case counts. They exclude additional false alarms on defect cases.
- Rate the worst unsupported claim in each response. Use `major` if it could change a decision or substantially misdirect investigation, `minor` for lesser impact and `none` only without flags. Agree on examples before grading.
- Measure follow-up time spent checking findings in whole seconds per response (0–86400). Use `null` if unknown. Totals show how many responses were timed. Compare times only with comparable coverage.

```sh
agent-profiles library evaluation-summary ./with-skill code-review-and-quality --model qwen4-35b-a3b-compact --baseline ./without-skill --include-outcomes
```

Save the version 4 JSON in `evals/summaries/code-review-and-quality.json` alongside the matching skill tree. It includes aggregate claim counts. Share the exact `evals/cases/code-review-and-quality.json` separately only after checking it for private material. Keep grading files private.

Run `agent-profiles library preview ./shared-library` to check the skill tree, body and available suite against the report. Missing cases prevent independent reruns. A changed body or suite makes the report stale. A hash match cannot establish what reached the model, which references it used or whether the reviewer graded correctly.

## Load a model-specific skill dependency

Starting from scratch? [Try grill-me in a disposable T3 project](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough).

Use this when a wrapper calls another skill and you want Agent Profiles to
supply both bodies for the current model, role and host. A project binding
points to a package in the local AP store (by default
`~/.agent-profiles/store`). Native client folders are separate. Resolution
does not copy files into them or register slash commands.

For example, the reviewed [grill-me and grilling pair](https://github.com/mattpocock/skills/tree/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/productivity)
has no upstream AP manifests. These names and versions refer to local imports.
In a version 2 or 3 project, add both IDs to the role's `skills.available`
list. Declare the relationship under top-level `skills`.

```yaml
skills:
  grill-me:
    package: "@local-mattpocock/grill-me"
    version: "0.0.1"
    requires: [grilling]
  grilling:
    package: "@local-mattpocock/grilling"
    version: "0.0.1"
```

After reviewing the packages and their effects, run `agent-profiles install --offline`
to build the lock. If trust policy refuses an effect, stop and review it.
A package in the store can still be ineligible for delivery.

```sh
agent-profiles resolve --host codex --identity-source user --model gpt-6.3-astra --role planner --skill grill-me
```

Use your declared model and role. In MCP, request `skills: ["grill-me"]`
on the same resolution. Without a request, both bodies stay unloaded.
The helper remains independently available to the role. AP follows declared
IDs only. Review the wrapper's calls when adding or updating a binding.

To vary the helper alone, add a normal assignment like the following **only
after** importing and reviewing your own second version. This example assumes
the exact model and role are declared. Version 0.0.2 is illustrative.

```yaml
assignments:
  planner-63:
    when: { model: gpt-6.3-astra, role: planner, host: codex }
    versions: { skills.grilling: "0.0.2" }
```

Refresh the lock and resolve again on a model change. With no other matching
assignment, 6.2 uses 0.0.1 and 6.3 uses 0.0.2 on Codex. Inspect the version
and digest of each loaded body. JSON exposes the original requests in
`activationRoots` and the active edges in `skillLinks` for linked activations.

Each linked skill must be a packaged instruction-delivery skill available
to that role. The resolver follows transitive links, emits each binding
once before its callers, and refuses cycles, missing bindings, native-only
delivery and blocked pairs. These links do not grant tool or subagent
permissions. Host-native discovery remains independent.

### Roll back a skill

In 0.48.0 or later, choose what should happen the next time a shared version changes.

- **Pin a version** to keep using a known release for one role, model and host.
  Choose the previous version from your earlier preview or project history.
  Use `pin:` even if the shared version currently matches. Configuration v3
  also accepts `pin:@namespace/name@version` to return from another package.
- **Restore inheritance** to follow the most specific remaining rule or the
  binding default. This may select a different package or the same version.
  It removes only this binding from the exact rule and prunes empty rules.
  If no exact override exists, AP refuses to remove a broader rule.

For example, preview **one** of these alternatives for the helper used by
`grill-me`. Substitute your own binding, installed version and selectors.

```sh
agent-profiles update skills.grilling pin:0.0.1 --role planner --model gpt-6.3-astra --host codex
agent-profiles update skills.grilling inherit --role planner --model gpt-6.3-astra --host codex
```

Review the source rule, selected release, evidence, approval and content diff.
Run the printed `--apply --expect` command for your choice. If the preview
is stale, preview again. Resolve `grill-me` again in a fresh session to
verify the loaded helper version and digest. Previously delivered instructions
can remain in a running conversation.

In the editable library, select the host, model and role. Choose **Pin** on
the desired release or **Restore inheritance** for the binding. Review the
effective version in the confirmation before accepting. Existing bare version
commands still leave an already selected version alone.

### Resolve skills in Claude Code MCP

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

Verified interactively on Windows with Claude Code 2.1.353 and the packed
0.46.0 build. After workspace trust, Claude Code loaded the project hook
automatically. In one auto-mode session, switching from Sonnet 5.5 to Haiku 5.5
changed the test profile from `autonomous` to `scaffolded` on the next call.
Both tools received empty arguments. The server was configured explicitly.
In a [separate round-trip test](https://github.com/guisam/Agent-Profiles/issues/146#issuecomment-7899611152), Claude called
`resolve` on the first ordinary task after each switch without prompting.
Sonnet → Haiku → Sonnet selected versions 1 → 2 → 1 of the same required
skill. Both the profile and skill markers appeared in each answer.
A same-model follow-up reused the current context.

This depends on Claude following the bootstrap. The hook runs when a tool
is called. If you do not see a fresh resolution after switching, ask Claude
to run `resolve` before continuing. The interactive `/model` command can
also save the selection for future sessions, even with project-only settings.
[Validation details](https://github.com/guisam/Agent-Profiles/issues/146#issuecomment-7899409430).

### Resolve skills in Codex MCP

With Agent Profiles 0.45.0 or later, start the server with `--host codex`
and leave the model unbound to follow the model reported on each call.
Ask Codex to call `explain` with no model argument. Check `identity.raw`,
`identity.source` and the selected profile. After a model change, call
`resolve` again with the requested skills. A fresh call cannot erase old
instructions from an existing conversation.

Codex CLI 0.173.0 supplied the model in MCP turn metadata during testing.
When absent, AP follows the usual explicit or default routing rules.
If the reported ID contradicts a binding or argument, check the selection
before retrying. See [Codex turn identity](https://github.com/guisam/Agent-Profiles/blob/main/docs/mcp.md#codex-turn-identity).

In a [Codex CLI 0.173.0 app-server test](https://github.com/guisam/Agent-Profiles/issues/146#issuecomment-7899759757),
switching from GPT-6.3 Astra to 6.2 Astra and back refreshed the profile and
required skill on the next task. A same-model follow-up reused the context.
This test did not exercise the T3 picker.

### Opt-in Gemini request delivery

Use this mode for model-specific instructions in a trusted project. Starting
with 0.47.0, AP can resolve the outgoing model on every Gemini
[BeforeModel request](https://geminicli.com/docs/hooks/reference/), including
tool continuations. The request model ID can differ from the picker label. It
cannot prove which backend ultimately served the response.

1. Use Node 24 and a trusted AP installation outside the project. After
   publication, one option is `npm install -g @guisam/agent-profiles@0.47.0`.
   Run the external executable directly. Keep the project's AP configuration,
   profiles, roles, trust policy and lock. Declare each exact request model
   under `models`. Run `agent-profiles install` if package pins need locking.
2. Close Gemini. Remove only the managed Agent Profiles section of `GEMINI.md`
   (including its markers) and disable the AP MCP server for this workspace.
   Keep unrelated settings. Running `init --agent gemini` again restores the
   bootstrap and conflicts with request delivery.
3. From the project root, check each model and generate the settings. Substitute
   your own IDs. Include the same `--role`, repeatable `--skill` and `--store`
   options on each command when needed.

```sh
agent-profiles gemini-hook --root . --model gemini-3.8-flash
agent-profiles gemini-hook --root . --model gemini-3.5-flash-lite
agent-profiles gemini-hook --root .
```

The model check prints the profile, role, lock status and loaded versions
without bodies. The last command prints JSON and writes nothing. Merge its
`BeforeModel` entry into the project's `.gemini/settings.json` once. Review the
absolute executable paths and locally generated configuration argument.
Keep it local to this machine. Never install the snippet globally or combine
it with another hook that rewrites the same request.

Start a **fresh session at the project root**. Check `/hooks` for
`agent-profiles-request` and verify its execution before relying on it.
The launcher passes only the fixed settings and model to the resolver.
It prepends the fresh context to the outgoing user text and leaves the
original transcript alone. Only required and explicitly selected instruction
skills are delivered. Every call adds local process time and input tokens.
Use the normal integration for native skills. Multimodal requests, subagents
and automatic provider fallback have not been verified.

**If blocked, stop and start a new session after fixing the problem.**
Gemini can retain a denied prompt and report a successful exit with zero
model tokens. Use the model check above, `doctor` and Gemini diagnostics.
Unknown IDs, invalid locks, withheld packages, unsupported messages and
worker failures stop delivery. AP creates an empty file named by a hash
of the session ID under the user's `.agent-profiles/blocked-gemini-sessions`
directory before resolution. It removes the file on success. A retained
marker prevents reuse after failure. AP does not log prompts.

The launcher limits input and output to 4 MiB each and gives the worker
8.5 seconds. The shell requests a block if the launcher fails to start.
A disabled hook, host timeout, unreadable event or missing launcher can
prevent AP from recording a failed session. Treat any hook error as a
reason to discard the session. This feature cannot enforce host permissions.

To roll back, remove only `agent-profiles-request` from project settings,
restore the previous bootstrap and MCP configuration if used, and start a
new session. Existing session history is unchanged.

### Resolve skills in Gemini CLI

With Agent Profiles 0.44.0 or later installed in your project, initialize the Gemini adapter.

```sh
npx --no agent-profiles init --agent gemini --mcp
npx --no agent-profiles doctor
```

Review the managed block in [GEMINI.md](https://geminicli.com/docs/cli/gemini-md/).
Merge the printed server entry into the project's
[Gemini CLI settings](https://geminicli.com/docs/tools/mcp-server/) if you
want MCP. AP leaves settings and native skill directories untouched. Check
workspace trust and run `gemini mcp list` before starting a fresh session.
Without MCP, the block uses the local shell resolver.

Request the wrapper through AP with `skills: ["grill-me"]` or use the CLI
with `--host gemini --skill grill-me`. The project must already declare the
bindings and role permissions. For an exact model assignment, add the model
to the project's models and use the `gemini` host in the assignment.

**For a fixed model**, bind the AP server to the same model you selected
in Gemini. For example, append `"--model", "gemini-3.5-flash", "--identity-source", "user"`
to the server's args. Restart the server and start a new session when
changing that selection. A binding records your choice. AP cannot observe
provider fallback or automatic model switches.

**For model-sensitive tasks, start a fresh session after switching or after
a blocked request.** In a [Gemini CLI 0.74.1 experiment](https://github.com/guisam/Agent-Profiles/issues/146#issuecomment-7899876109),
the outgoing request model differed from the startup selection. Gemini also
kept a blocked prompt and answered it on the next turn. A temporary
`BeforeModel` hook refreshed the profile and required skill in both directions,
but Gemini continued with stale behavior when the hook could not start.
The opt-in hook above adds a separate launcher to handle worker failures.

**After a Gemini model switch**, verify the active profile and skill version.
In an [interactive test](https://github.com/guisam/Agent-Profiles/issues/146#issuecomment-7899759757), Gemini CLI 0.60.0
kept the previous model’s instructions. Asking for a refresh without an ID
still selected the default. With an unbound server, explicitly supply the
selected model and `identitySource: "user"` to `resolve` after each switch.
This records your selection. The picker and usage summary disagreed on the
Flash version in this test.

**For automatic routing**, leave the server model unbound. Without an exact
reported ID the default applies. In the Gemini CLI 0.60.0 pilot, the CLI
model flag alone did not reliably pass the model ID to MCP. The same request
returned a unique marker from the assigned helper when the AP server was
bound. This exercised synthetic packages without native skill copies.

To remove the managed block, use `npx --no agent-profiles uninstall --agent gemini`.
Remove any MCP entry you added separately.

## Browse the local store

```sh
agent-profiles library publish ./skills/security-review
agent-profiles library list
agent-profiles library search security
agent-profiles library info @example/security-review --root /path/to/project
agent-profiles library read @example/security-review@2.0.0 SKILL.md
agent-profiles library evidence @example/security-review --model claude-haiku-4-5 --role reviewer
```

- **publish** imports a package directory, reading its name and version from
  `package.yaml`. It gives the same result as `add`.
- **list**, **search** and **info** are read-only and verify every version they
  show. **info** `--root` marks which versions a project pins and whether its lock
  agrees. Promoted releases are listed too.
- **Evidence (0.9.0):** `info` and `evidence` show, for each version, the paired
  evaluations retained for each exact role × model × host. Each row gives the
  outcome (promoted, overridden, eligible but not promoted, or blocked),
  correctness on each side, metric deltas, and whether the evidence came from
  this project or another one. With a model filter, versions without evidence are
  listed as untested, so you can choose a version that has shown it works for
  that model.

- **Outdated and update (0.10.0):** `outdated --root .` lists every pin with
  the tuples it serves, newer versions, and the evidence each newer version has
  for those tuples. `update <binding> <version> --model --role --host` previews
  a move of one exact tuple's pin; `--apply` writes it, keeping every other
  model's pins unchanged, then refreshes the lock.
  Since 0.13.1, a model that `agents.yaml` doesn't declare (it reaches a profile
  through `default_profile` or a family) is declared with its current profile in
  the same edit, so its routing doesn't change.
  Since 0.23.0, in configuration v3 the target can also be a differently named
  package (`@namespace/name@version`), such as a model-specific variant, for that
  one tuple.

- **Update notice (0.11.0):** for Claude Code, `init` adds a startup-only hook
  that tells you, not the agent, when the library has newer versions for your
  pins. Promoted evidence for your exact tuples gets its own line; the rest is a
  count. It appears at most once a day, and only when something changed.
  Checked live on Claude Code 2.1.318: it shows as `SessionStart:startup says:`
  on a new session, and not after `/clear` or on an unchanged restart.
  `outdated --check` gives CI the same answer as an exit code.

- **Guardrails (0.12.0):** for Claude Code, `init` denies the library-changing
  commands to agents (publish, approve, add, install, update, promote, revision record,
  init, uninstall), so you run those yourself. `update` previews show the exact
  text a new version would inject, as a diff. Deny rules help prevent accidents. Signed approvals are available since 0.17.0. Check the [effective trust policy](https://github.com/guisam/Agent-Profiles/blob/main/docs/trust.md) to see whether a signature is required.
  Checked live on Claude Code 2.1.318: an agent's `library publish` was refused
  and `outdated` ran. Shell `update` previews are refused for agents too; agents
  use the MCP `update_preview` tool instead (0.13.0), which an agent chose on its
  own in a live check. Since 0.13.2 the preview lists every `agents.yaml` edit and
  ends with the complete command you run to apply it.

- **Trust policy and approvals (0.15.0–0.17.0):**
  - `~/.agent-profiles/trust.yaml` names who may approve versions (an OpenSSH
    `allowed_signers` file), which namespaces and manifest effects are allowed, and
    whether approvals are required. A project's `.agent-profiles/trust.yaml` can
    only narrow it.
  - `library approve <@ns/name>@<version>` signs an approval of that version's
    bytes with your SSH key, written under `.agent-profiles/approvals/` to commit.
  - `info`, `outdated` and `update` previews show approval status.
  - Enforcement (0.17.0): `resolve` withholds blocked skills, and `install` and
    `update --apply` refuse them. Approve existing pins before turning on
    `require_approval`.
  - Lint (0.19.0): `publish`, `update` previews and `library lint` flag text that
    looks like prompt injection. These are warnings only.

Details, the manifest format and limits are in
[docs/versioned-packages.md](https://github.com/guisam/Agent-Profiles/blob/main/docs/versioned-packages.md#library-browse-search-inspect-and-publish).
This is phase 2 of the [skill librarian](https://github.com/guisam/Agent-Profiles/issues/38);
see [#44](https://github.com/guisam/Agent-Profiles/issues/44).

[Return to the documentation home](https://github.com/guisam/Agent-Profiles/wiki).

## Check GitHub for upstream skill changes

Run `agent-profiles outdated --upstream` (optionally with `--json`) for a
local library report followed by a GitHub comparison per distinct skill
package version. Plain `outdated` and `outdated --check` stay offline.

When preparing a local package, copy the full upstream skill directory
unchanged. Include one line like this in its root `PROVENANCE.md` before
publishing and approving the package locally.

```text
Source: https://github.com/mattpocock/skills/tree/72188b29f453b07d5759c56e303e1542cb1cea92/skills/productivity/grilling
```

Use the full lowercase commit ID and literal repository-relative directory.
AP checks the original files against the verified local package and compares
their Git blob IDs and modes with the default branch at the same path.
Local packaging extras and changes elsewhere in the repository are outside
this comparison. A source line records a claim, not publisher identity.

- **changed** lists added, modified and removed files. Open the pinned review
  link and review the differences, permissions and dependencies before import.
- **unchanged** means the directory matches even if the branch advanced.
- **untracked** means no provenance file was supplied.
- **unknown** means verification failed. Check the source line, local edits,
  moved directories, unsupported links, access or rate limits. JSON callers
  should inspect each upstream status even when the command succeeds.

Only GitHub commit and tree metadata is requested. GitHub receives repository
names and commit IDs. The existing optional `AGENT_PROFILES_GITHUB_TOKEN`
applies. One run allows 64 requests and a 60-second network window.
Discovery never installs, approves or executes a skill. After review,
package a new version locally and preview the desired selection with `update`.

## Review and import a tracked update

Use the package identity from `outdated --upstream` and choose a higher
local version. These example versions belong to a disposable test store.

```sh
agent-profiles library import @local-mattpocock/grilling@0.0.1 0.0.2
```

The preview verifies the pinned source and fetches changed files at the
reported GitHub commit. It checks each downloaded blob against the tree.
Read the diff as untrusted text. Check tool access, new dependencies, removed
safeguards and external references. Compare the declared effects with the
actual instructions. Detection is heuristic and can miss changes.
Review historical notes and locally supplied files such as a root license
separately. Only the tracked skill directory is refreshed.

If the review passes, rerun the same command with the digest printed by
the preview. Use the same `--store` on every step for a custom library.
JSON output exposes `previewDigest`.

```sh
agent-profiles library import @local-mattpocock/grilling@0.0.1 0.0.2 --apply --expect <previewDigest>
```

AP rechecks the candidate before writing. If the digest differs, inspect
a fresh preview. Choose another version if the target already contains
different bytes. Binary changes, executable files, links, reserved package
metadata and local file collisions require manual review outside this flow.
The command supports tracked packages with a root `SKILL.md` entrypoint.

The prior version stays available. Import does not approve a version,
install dependencies, edit project files or change the active model.
Use `library info` and your normal approval process, then preview a selective
`update` for the intended role, host and model. To abandon an import, leave
the project on its existing pin.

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

## Compare installed skill versions

The 0.79.1 source preview compares two choices for one locked, role-accessible package skill. From the AP checkout on Node 24, substitute the project, skill ID, role, host and exact model you actually use.

```sh
node bin/agent-profiles.ts library compare review --root ../project --host codex --model fictional-small --role reviewer
```

After 0.79.1 is published, upgrade the project with `npm install --save-dev --save-exact @guisam/agent-profiles@0.79.1`. From the project use `npx --no agent-profiles library compare review --host codex --model fictional-small --role reviewer`. No migration is required.

- **Project default** shows the binding with its assignment overrides ignored for that skill only. Check the package identity before calling it the upstream original. A namespace and a claimed GitHub source do not authenticate a publisher.
- **Configured** shows the version the resolver selects, including fallbacks. If the versions coincide, there is no separate implementation to compare. Both previews keep the actual role and dependency assignments. Missing strict dependencies can stop resolution. A confirmation route still requires consent at invocation.
- **Approval** checks signed invocation under the current policy, including dependencies. A blocked version cannot be rescued by a favorable evaluation. Neither preview delivers instructions or changes an assignment.
- **Review** is unknown without a local maintainer snapshot. Add `--review-root ../library --baseline ../reviewed` to compare skill-drift.json and its trees. Use the exact host and model and matching package trees, including package manifests. The baseline supplies reviewed bytes for comparison. A pending change or adoption hold deserves investigation even when the package is signed.
- **Behavior** distinguishes retained evaluations for the exact role, host and model from a contributor’s reported observations. Add `--feedback ./feedback.json --evidence ./execution.json` with the review root for a matching implementation report. Check the observation date, environment and source yourself. The structural check time only records when AP compared the files. AP does not run the model, establish a maximum evidence age or authenticate the claim. An old reported pass cannot establish present behavior.

For example, if 1.1.0 matches the reviewed files but a requirement failed, inspect that failure before changing from 1.0.0. Use `--json` for digests and routing details. Compare again after a policy or model change.

A contributor report can appear alongside zero retained evaluations because supplying a report does not import it into the evaluation store. Check the implementation version, model, client, environment and date. Each requirement shows its definition, the reported outcome and any observation. Feedback describes what the reporter expected. A passing observation on Windows may tell you little about Linux.

An **advisory hold** calls for human review. The resolver may still select the version, and the comparison omits switch and load instructions until the concern is cleared. An **enforced block** prevents signed invocation. A blocked assignment does not automatically fall back to an approved default.

### Preview a pin change and rollback

In the example project, preview an explicit default-version override with `agent-profiles update skills.review pin:1.0.0 --model fictional-small --role reviewer --host codex`. Check the resulting version and dependency choices before using the separate update command with `--apply`. Save the prior assignment first. To undo a newly created override, preview the same command with `inherit` instead of `pin:1.0.0`. Inheritance may select a broader assignment. If an exact override already existed, preview its prior version instead. Recheck trust and compare again before invoking.

Save the undo preview before switching. The comparison distinguishes replacing an exact override from adding one over an inherited selection. Run the generated commands on the same machine with the same store. Review the switch preview, then use the matching apply command only if you accept the change. A changed preview digest requires a fresh preview. Recheck the configured package and approval after applying. For rollback, review the undo preview and use its own fresh apply command. Never restore a blocked version until trust is resolved.

The resolve command prints instructions. It does not inject them into an existing conversation. In a configured client, start a fresh session with the same host, model and role and invoke the registered skill. If using the output manually, inspect it for private project context before including it with your request.
