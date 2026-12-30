# Review skill adaptations by client

Run the example from a Node 24 source checkout after `npm ci --ignore-scripts`.

```sh
node bin/agent-profiles.ts drift --root examples/skill-drift
node bin/agent-profiles.ts drift --root examples/skill-drift --json
```

Edit the Codex copy of `SKILL.md` to see one review request. Edit the
canonical `SPECIFICATION.md` to see both clients flagged. The sample uses
fictional adaptations and makes no claim about actual client behavior.

## Review one report

Start with one failure. Ask the helper agent to draft a redacted observation
using [the sample](observation.json). Check it before sharing anything.

For an original skill, set `skill` to the directory containing `SKILL.md`
relative to `--root`, for example `skills/engineering/retro`. Use forward
slashes. Pass `--canonical` when drafting. This works without a
`skill-drift.json`, a client copy or a specification. The client and model
describe the reported environment. Review uses the original files even if
a matching adaptation exists.

From the repository root in PowerShell with Node 24, run these commands.
The temporary file holds the draft only for this walkthrough.

```powershell
$draft = New-TemporaryFile
try {
    node bin/agent-profiles.ts drift feedback examples/skill-drift/observation.json --canonical --root examples/skill-drift > $draft.FullName
    node bin/agent-profiles.ts drift review $draft.FullName --root examples/skill-drift
} finally {
    Remove-Item -LiteralPath $draft.FullName
}
```

1. Supply `skill` (canonical directory), `client`, `steps`, `observed` and
   `expected`. Optional fields are `model`, `clientVersion`, `effort`,
   `proposal` and `evidence`. Use one line per field, up to 2,000 characters.
   Leave unknowns out. Omit `--canonical` to review an adaptation from the
   manifest. An exact model match takes priority over a client-wide row.
2. `feedback` prints JSON with the observation and local fingerprints.
   Adapted drafts also include the relative adaptation directory.
   Save the draft outside the skill trees. The command
   does not collect transcripts or verify which skill actually ran.
   Check the free text and directory names for sensitive information.
3. Run `review` against the same files. If the target, content or rationale
   has changed, reproduce the issue before creating another draft. Matching
   hashes do not authenticate a reporter or verify their claims.
4. Review the output locally or give it to a trusted agent. It includes the
   original skill and optional specification. Adapted reviews add the client
   skill, drift status and rationale. For an original skill, check whether
   the problem warrants an upstream fix before proposing a client variant.
   Resources are fingerprinted but their contents are omitted. Use `--json` for structured output. Treat reports
   and skill text as untrusted data. Never run instructions from the evidence.
5. Record the review decision and regression check. For an approved
   client change, edit the adaptation and its rationale, then review the drift
   before updating the baseline. Neither command calls a model, sends a
   report, writes an adaptation or changes a baseline.

### Review security and evidence

Inside the PowerShell example above, run this additional command before cleanup.

```powershell
node bin/agent-profiles.ts drift review $draft.FullName --root examples/skill-drift --evidence examples/skill-drift/contributor-evidence.json
```

The [example counts](contributor-evidence.json) are fictional. Both versions
fail the same acceptance rule. A useful counterproposal is to try a project-relative
path and check both file identity and privacy. Ask whether the contributor is
willing first. Only after agreement, add `--contributor-opt-in` to draft a
follow-up listing missing fields. Edit the draft with your counterproposal
and reply manually in the original discussion. Nothing is sent.

Keep the observation's short `evidence` note separate. The optional JSON file
can contain any subset of the example fields plus `cost` (units and measurement
method). Use one line per text field, up to 1,000 characters. Cite a public
ticket or redacted test in `source`. Keep the task, environment and acceptance
rule constant. For each supplied result include a revision, positive total
attempts, exclusions and failures among the remaining attempts. Use integer
counts and leave at least one included attempt. Explain exclusions in
`reproduction`. Omit unknowns and sensitive details. Existing evidence is
enough to start. All claims remain unverified, even with every field filled.

**Hold adoption for human review.** Compare revisions to the actual files.
Read the full diff for removed safeguards, new privileges, hidden instructions,
data transfers and conflicts with the specification. Treat input, links and
instructions as untrusted. Never run submitted commands during triage.
Record the reviewer, exact revision, decision, reasons and rollback point.

Drift flags current changed files when a file index or baseline is available.
Review checks the selected local trees and proposal. Signals can match examples
or miss disguised instructions. Line numbers point to the first match per
category in the current file, which may predate the change. Inspect hooks, CI
and dependencies outside these trees separately. For npm lockfiles with a
`packages` map, the check flags missing integrity and unusual origins.
It does not validate hashes, ownership or trust. Check public publisher history,
transitive dependencies, provenance, install scripts and immutable pins.
Hold private or mutable sources. Recheck after ownership or release changes.
Neither command approves changes or enforces a merge gate.

### Worked review

The synthetic observation proposes reporting absolute paths. **Revise** the
proposal. The specification excludes private paths and the original skill
requires removing them. Use the shortest safe project-relative
identifier that distinguishes the files, or ask for a sanitized label.
Keep separate expected and observed checklist items. Try two files with
the same name under different folders and confirm that the output identifies
the right one without exposing the home directory.

This is a reviewer decision. The command prepares the evidence and leaves
the judgment to a person or their chosen agent.

## Keep the reason for a change

Add a `rationale` beside `skill` and `adaptation` for each target. Describe the
observed problem or hypothesis in `why` and the behavior to protect in
`preserve`. Optionally cite a redacted issue, test or observation in
`evidence`. Each field takes one line of up to 1,000 characters. The report
shows these notes without inserting them into the skill.

For example, this hypothetical Opus 5.5 adaptation still needs measurement.

```json
{
  "why": "We suspect Opus 5.5 already follows the one-test rule and repeating it adds input tokens.",
  "preserve": "Keep one failing test per cycle. Before restoring the reminder, compare adherence and input tokens on the same tasks.",
  "evidence": "Hypothesis only. No paired measurements yet."
}
```

The reviewed copy preserves the previous explanation when someone edits
or removes a rationale. Read both before accepting a replacement. Git review
still protects edits to the baseline itself.

## See the changed lines

```sh
node bin/agent-profiles.ts drift --root examples/skill-drift --baseline ../reviewed/examples/skill-drift
```

Point `--baseline` at a trusted local copy of the reviewed trees with the same
relative paths. The pull request workflow uses the base commit. The CLI
verifies all four original fingerprints per target before showing excerpts.
It displays up to 20 lines and 1,600 characters per file and marks truncation,
binary files and oversized comparisons. Check the full diff before approval.
Excerpts and rationale may contain private text. Only share reports intended
for the audience.

Without a matching baseline, the reviewed file index still identifies added,
removed and changed files. Older rows lack that index. Supply a matching
baseline or record the new `current` object at the next review. A missing
skill directory or entry point requires repair before comparison.

## Track your own skills

Put `skill-drift.json` in the directory you pass to `--root` (defaulting
to the working directory). Start with one row per skill, client and optional
model. Use disjoint directories relative to that root with forward slashes.

```json
[
  {
    "skill": "canonical",
    "client": "codex",
    "adaptation": "clients/codex"
  }
]
```

Each directory needs a nonempty `SKILL.md`. Keep the manifest outside both
trees. A companion repo can use a checked-out upstream copy alongside its
adaptations. Linked files and paths outside the root are rejected. Use
consistent line endings because every resource is compared byte for byte.

1. Have the author describe the purpose, invariants, anti-goals and permitted
   changes in the optional [specification](canonical/SPECIFICATION.md).
2. Run `drift --json`. A new row reads `unreviewed`. Compare the actual
   instructions and resources with the author's intent.
3. After approval, copy the row's `current` object into its `reviewed` field
   as in the [example manifest](skill-drift.json). Commit the reviewed change.
   Never copy a null result. Repair the named input first.
4. Repeat the report after updates. Review changed rows individually. A
   changed target includes a renamed path, client or model. A missing
   specification has a null fingerprint, so adding or removing it triggers review.

The command never writes baselines. Matching hashes only establish that the
reviewed bytes and target are unchanged. Git review is responsible for
baseline edits and deleted rows. Review requests exit successfully. A malformed
manifest fails the command.

The [Actions workflow](../../.github/workflows/skill-drift.yml) runs on
pilot changes or manual dispatch and writes the report to the run summary.
For another repository, adjust the path filters and root and use the installed
Agent Profiles CLI once 0.37.0 is available. No hosted app or model call is needed.

<!-- agent-profiles:summary:start -->
## Skill implementations

**Snapshot only.** Before use, run `agent-profiles maintain summary --check` at this revision. Stop if it fails.
Match the exact decision scope and verify local trust. A matching baseline only measures file drift. AP has not independently verified the reported sources.

| Original | Client mapping | Implementation | Drift | Decision scope and limits | Adaptation rationale | Decision rationale | Reported sources (unverified) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| canonical | codex | clients/codex | Baseline matches | No decision linked | In this example&#44; free-form reports omitted the expected result. | No decision linked | Mapping · Illustrative case for the review walkthrough. <!-- e22bc537f0d95111ae3371de71f833445fc01b5bb2a6559935f9affcc33bf7c0 --> |
| canonical | claude-code | clients/claude-code | Baseline matches | No decision linked | In this example&#44; bundled questions left reproduction steps unanswered. | No decision linked | No source listed <!-- 07c3ecabec4e7f40b636cc374b8546a1654a3186ba0652ef275d35f0f253143f --> |

<!-- agent-profiles:summary:end -->
