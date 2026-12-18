# Review skill adaptations by client

Run the example from a Node 24 source checkout after `npm ci --ignore-scripts`.

```sh
node bin/agent-profiles.ts drift --root examples/skill-drift
node bin/agent-profiles.ts drift --root examples/skill-drift --json
```

Edit the Codex copy of `SKILL.md` to see one review request. Edit the
canonical `NORTH_STAR.md` to see both clients flagged. The sample uses
fictional adaptations and makes no claim about actual client behavior.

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
Agent Profiles CLI once 0.33.0 is available. No hosted app or model call is needed.
