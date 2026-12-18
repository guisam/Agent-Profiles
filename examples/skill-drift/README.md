# Review skill adaptations by client

Run the example from a Node 24 source checkout after `npm ci --ignore-scripts`.

```sh
node bin/agent-profiles.ts drift --root examples/skill-drift
node bin/agent-profiles.ts drift --root examples/skill-drift --json
```

Edit the Codex copy of `SKILL.md` to see one review request. Edit the
canonical `NORTH_STAR.md` to see both clients flagged. The sample uses
fictional adaptations and makes no claim about actual client behavior.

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
   changes in the optional [North Star](canonical/NORTH_STAR.md).
2. Run `drift --json`. A new row reads `unreviewed`. Compare the actual
   instructions and resources with the author's intent.
3. After approval, copy the row's `current` object into its `reviewed` field
   as in the [example manifest](skill-drift.json). Commit the reviewed change.
   Never copy a null result. Repair the named input first.
4. Repeat the report after updates. Review changed rows individually. A
   changed target includes a renamed path, client or model. A missing North
   Star has a null fingerprint, so adding or removing it triggers review.

The command never writes baselines. Matching hashes only establish that the
reviewed bytes and target are unchanged. Git review is responsible for
baseline edits and deleted rows. Review requests exit successfully. A malformed
manifest fails the command.

The [Actions workflow](../../.github/workflows/skill-drift.yml) runs on
pilot changes or manual dispatch and writes the report to the run summary.
For another repository, adjust the path filters and root and use the installed
Agent Profiles CLI once 0.34.0 is available. No hosted app or model call is needed.
