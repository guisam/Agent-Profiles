# Project roadmap

**December 15, 2026 · Validation proposed · No new commands shipped**

Help a developer choose a skill set for the next task, carry it between
Claude Code and Codex, and verify what the selected agent can actually use.
The [market assessment](https://github.com/guisam/Agent-Profiles/wiki/Market-assessment)
explains why this takes priority. Start the six-to-eight-week review window
when the first pilot begins. The maintainer records the start and review dates.

## The experience to test

> I used our API review skill in Claude yesterday. Set up the same review
> in Codex for this task only. Show me what will change and how to invoke it.
> Leave the full Superpowers workflow off.

The main agent should identify the source and version, explain compatibility,
offer the smallest reversible change, and verify the result. If the skill
depends on a Claude-only plugin, it should say what is missing. A developer
should also be able to choose **no optional skills**. Required repository
instructions and host permissions still apply.

Today [ap-status](https://github.com/guisam/Agent-Profiles/blob/main/docs/ap-status.md)
reports session evidence and is itself a native skill. [External inventory](https://github.com/guisam/Agent-Profiles/blob/main/docs/hosts/external-skill-sources.md)
reads selected metadata. The [role editor](https://github.com/guisam/Agent-Profiles/blob/main/docs/setup.md)
can preview and save bindings but leaves native skill bodies in place.
Selecting a binding does not register a provider command. The
[0.32.0 MCP prototype](https://github.com/guisam/Agent-Profiles/wiki/Versioning-and-upgrades)
has client limits and cannot establish T3 Code support. Everything below is
planned validation. Check off an item only with linked evidence.

## Now · Weeks 1–2 · Explain the missing skill

- [ ] Reproduce the example with a harmless review skill in a disposable
  project. Try both directions in T3 Code and directly in each provider.
  Record the provider, model, version, project root and menu settings.
- [ ] Compare native setup, the Skills CLI and AP. Record setup minutes,
  manual edits, restarts, wrong selections and time to first successful use.
- [ ] Make the main agent's read-only answer distinguish the following states.

| Question | Evidence to show |
| --- | --- |
| What did AP select? | Role, model, skill identity and pinned version, or the reason it was excluded. |
| What reached the session? | Last delivery record or observed load. Label missing evidence unknown. |
| What can the provider discover? | Verified native listing and source scope. A file alone proves only presence. |
| How can I invoke it here? | Tested syntax and result in this interface. Distinguish a hidden menu from a missing skill. |

**Pass when** a tester can explain a missing skill without changing files.
Cover AP-only delivery, native-only installation, conflicting versions and
a hidden slash menu. If ordinary shared installation covers the whole need,
publish that recipe and stop work on custom installation.

## Next · Weeks 3–4 · Prepare one task

- [ ] Try an agent-assisted recipe before adding CLI or UI. Offer existing
  native use, AP delivery, or a scoped native installation where supported.
  Preview the source, version, affected paths, dependencies and undo steps.
  Ask before persistent changes. Never silently replace personal skills.
- [ ] Verify a real invocation with a harmless, distinctive result. Check
  Claude Code's slash command and Codex's skill mention or picker separately.
  Test T3's composer directly. Report refresh or fresh-session requirements.
- [ ] Repeat with a duplicate name, missing helper script, unsupported plugin,
  declined change and interrupted setup. Preserve existing files and surface
  any unresolved conflict. Remove only unchanged files created by the trial.

**Pass when** a tester completes both switch directions without editing YAML,
can tell which version ran, and verifies that the next unrelated task and a
concurrent session keep their defaults. If task isolation is unavailable,
offer a fresh isolated session or explain the limitation before any write.

## Then · Weeks 5–8 · Decide when to use less guidance

- [ ] Select real reviews and bug fixes with known acceptance tests. On each
  model compare native defaults, AP with equivalent guidance, and AP with a
  task-specific variant. Include a no-optional-skill control and test full
  Superpowers separately. Keep required project rules fixed.
- [ ] Freeze inputs, model effort, permissions and tool versions. Use fresh
  sessions, rotate order and repeat each case at least three times. Grade
  outputs blind where possible. Count failures, corrections, elapsed time,
  tokens and cost per accepted result. Report unknown costs explicitly.
- [ ] Try Anthropic Skill Creator on one Claude skill. Record which evaluation
  cases and results can be reused with Codex. Preserve the baseline and only
  recommend a variant for the tested model and task.
- [ ] Invite five to ten independent developers. Record who returns unaided
  for a second task on another day and why. Collect redacted observations
  with consent. No background telemetry is needed.

**Pass when** the comparison identifies a repeatable advantage over the
simplest native setup. Record negative results and keep the simpler default
when quality declines or the evidence is inconclusive.

## Decision at the review

Proposed thresholds, set before collecting results. The maintainer should
log the date, sample sizes, baseline, failure cases, maintenance hours,
evidence links, decision and next review date here.

| Observed result | Action |
| --- | --- |
| Three independent users return, quality holds with no critical failures, and AP cuts either median switching time by half or cost per accepted task by at least 15% | Continue only the workflow that earned adoption. Replicate before making broad claims. |
| Users repeatedly diagnose failures using stamps but rarely switch skills | Narrow the project to reproducibility and diagnostics. |
| Only the maintainer benefits | Maintain as a personal utility with compatibility and correctness fixes. |
| Neither repeat use nor demonstrable personal benefit | Stop feature work and assess archival. |

## Backlog filter

Use [Working Backwards](https://github.com/guisam/Agent-Profiles/wiki/Working-backwards)
to describe the proposed improvement. Record a baseline and target in the
issue and review outcomes with the [product scorecard](https://github.com/guisam/Agent-Profiles/wiki/Product-scorecard).

Prioritize a change when it removes a measured obstacle above, protects
existing users or fixes a correctness or security issue. For each proposal,
name the failing task, the simpler alternative tried and the test that will
show improvement. Existing issue plans remain design references.

Defer new hosts, orchestration, marketplace work, visualizer expansion,
configuration rewrites and speculative protocol extensions. Reopen one only
when a pilot documents why the current tools cannot complete the task.
