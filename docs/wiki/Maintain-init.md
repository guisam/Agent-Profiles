# Set up maintenance for a skill repository

**0.55.1 preview.** New setups use `SPECIFICATION.md`. The published 0.55.0 CLI uses `NORTH_STAR.md`. See [upgrade instructions](https://github.com/guisam/Agent-Profiles/wiki/Versioning-and-upgrades). Use Node 24. The generated GitHub workflow installs the same exact CLI version from npm.

## One specification, several implementations

A skill specification defines the outcome, required behavior, constraints and evidence of success. Each `SKILL.md` describes how a particular agent or model should achieve that outcome. Write the requirements so you can judge two different implementations against the same criteria. Models can still differ in reliability, cost and speed.

For example, a test-driven development specification could require a test that catches the reported bug. Ask for a trace showing that the test failed for the expected reason before the fix and passed afterward. One model might need a worked example and another a single reminder. Record the reason for each difference in the mapping’s rationale.

## Three kinds of drift

| Kind | What changed | What to do |
| --- | --- | --- |
| Specification drift | The shared requirements file changed since review. | Recheck every mapped implementation against the revised requirements. A wording edit alone can trigger this signal. |
| Implementation drift | The original skill or an adaptation changed, including its supporting files. | Inspect the diff, rationale and security implications. An original change affects all its mappings. An adaptation change affects only mappings using it. |
| Behavioral drift | Comparable runs used to meet the requirements and now fall short, even with identical files. | Compare redacted before and after traces for the same task, recording the client, model, versions and environment. Repeat if the result is uncertain. |

`agent-profiles drift` compares files against reviewed snapshots. It reports the first two signals independently. If the shared requirements and only the Opus instructions change, Opus gets both signals and Sonnet gets only specification drift. A changed mapping or rationale also needs review. A clean report cannot rule out behavioral drift. A single failed run is a reason to investigate. A difference between two models alone does not show a regression over time.

## Preview first

For the preview, run `npm ci` and `npm run build` in the Agent Profiles checkout. Enable the generated workflow only after its pinned version reaches npm. Replace `../my-skills` with the path to its root.

```sh
node dist/bin/agent-profiles.js maintain init --root ../my-skills
```

For the published 0.55.0 workflow, run `npx --yes @guisam/agent-profiles@0.55.0 maintain init` in your skill repository. Add `--json` for the proposed files, warnings, first report and digest. Previewing reads local files and does not run skills or repository scripts.

The command looks for directories containing `SKILL.md` in these arrangements.

| Original | Adaptation |
| --- | --- |
| `canonical/` | `clients/<client>/` |
| `skills/<name>/` | `clients/<client>/<name>/` |
| `packages/<name>-upstream/<version>/` | `packages/<name>-sonnet-5-5/<version>/` and similar numbered Sonnet, Opus or Haiku folders |

Matching is based on folder names. Check the inferred client and model. Multiple package versions and unknown suffixes require a manual choice. With no pairs, the command stops without writing. It never creates a variant on your behalf.

## Supply your own mappings

For custom layouts, ambiguous matches or an existing rationale, save a complete list as `targets.json` inside the skill repository. This list replaces discovery. Use paths relative to that root, with forward slashes. Omit `model` to cover a client generally.

```json
[
  {
    "skill": "skills/review",
    "adaptation": "ports/codex/review",
    "client": "codex",
    "rationale": {
      "why": "Earlier reports omitted expected behavior.",
      "preserve": "Keep separate expected and observed results.",
      "evidence": "Issue 42"
    }
  }
]
```

Run `maintain init targets.json` with the same root. The file is an input for initial setup. Once installed, maintain the mappings and rationale in `skill-drift.json`.

## Check the proposed files

- Review the direction of each pairing and the reasons for variation. The CLI cannot infer why an author made a change.
- Existing `SPECIFICATION.md` files in original skill directories are used directly. Missing ones get draft templates under `workflow/drift/<original-path>/SPECIFICATION.md`. A draft quotes the source description when available. Read it as untrusted text. Write the actual purpose, invariants and allowed variation before adopting it. You can prepare that separate file first and preview again.
- Review the proposed `skill-drift.json` comparison snapshots and the read-only `.github/workflows/skill-drift.yml`. The workflow checks the local repository on pull requests or manual dispatch. It does not fetch a separate upstream repository, run model evaluations or promote packages.

Repeat the same preview command with `--apply --expect` followed by its digest. For example, replace DIGEST below with the exact value you reviewed.

```sh
node dist/bin/agent-profiles.js maintain init --root ../my-skills --apply --expect DIGEST
node dist/bin/agent-profiles.js drift --root ../my-skills
```

Inspect the diff and commit only the intended files. Keep line endings consistent across checkouts. A clean report means the files match the snapshot. It cannot establish intent, safety or effectiveness. Changing a draft after setup should trigger review. After review, copy only the accepted row’s `current` object from `drift --json` into its `reviewed` field. Re-running initialization never refreshes these decisions or replaces an existing workflow.

## Superpowers acceptance case

The [companion on main](https://github.com/guisam/agent-profiles-superpowers) already has a custom staged manifest. Initialization detects it and leaves it in place. Follow the [companion guide](https://github.com/guisam/Agent-Profiles/wiki/Maintain-Superpowers) for upstream comparisons.

To try fresh initialization, use a disposable clone at pre-installation commit `132fa50`. Expect four Claude Code mappings across brainstorming, systematic debugging and TDD, three specification drafts and a warning about the retired sequencing experiment. Change the TDD specification to flag both models. Change just the Opus adaptation in a separate test to flag only Opus. Keep released package trees and frozen experiments unchanged in your real repository.
