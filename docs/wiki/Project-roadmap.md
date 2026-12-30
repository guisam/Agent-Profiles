# Project roadmap

**December 30, 2026 · Decision for the next pilot**

Can someone who did not author a skill tell which implementation to use, why it differs and when to leave it alone? Test that question before adding another integration. The [market assessment](https://github.com/guisam/Agent-Profiles/wiki/Market-assessment) explains why.

## Where we are

[0.79.1](https://github.com/guisam/Agent-Profiles/wiki/Versioning-and-upgrades) can compare installed pins, show dependency routes and preview a reversible switch. Maintainers can interview an author, verify requirement mappings, review contributor evidence, record decisions and triage drift. The missing step comes **before installation**. Today a consumer has to locate the matching source trees, review records and evidence.

## Now · Compare one library before installation

1. **Capture the baseline.** Give a tester a pinned library and its README. With the documented 0.79.1 workflow, time how long it takes to identify the eligible version, the rejected alternative and the missing evidence. Record what they have to assemble. Stop at a blocker instead of granting extra trust.
2. **Try a hand-written index.** Use the [Working Backwards example](https://github.com/guisam/Agent-Profiles/wiki/Working-backwards#compare-a-skill-before-installing-it) and [#211](https://github.com/guisam/Agent-Profiles/issues/211). The [companion library](https://github.com/guisam/Agent-Profiles/issues/88) supplies the rejected case. A synthetic approved pair checks that an eligible version remains discoverable. Keep the author’s directory layout.
3. **Make the decision.** Alternate the order of the two workflows using matched cases. Ask testers to explain their choice without coaching. Record author minutes to update the index after a change. Only prototype generation if the index reduces work and every known blocker stays visible. If a README works as well, publish the recipe and stop.

## Next · Prove delivery and review

| Order | Question | Where to record the result |
| --- | --- | --- |
| 1 | Can a fresh consumer take grill-me and grilling through review, invocation, a selective update and verified rollback? Test Claude Code, Codex and Gemini CLI. In T3 Code check the picker separately from actual delivery. | [#146](https://github.com/guisam/Agent-Profiles/issues/146) includes remaining live checks from #130, #166 and #206. |
| 2 | Can a contributor see a useful failure locally, and can CI enforce the maintainer’s trusted rules even if the submission weakens its own policy? | [#183](https://github.com/guisam/Agent-Profiles/issues/183) also tracks author interview qualification from #202. |
| 3 | Can an independent maintainer identify the key risk, ask for missing evidence and reach a defensible decision faster than by reading the original submission? | [#143](https://github.com/guisam/Agent-Profiles/issues/143). Use redacted material and opt-in participation. |

A live compatibility regression can interrupt this sequence. Keep root selection and interactive MCP qualification in [#128](https://github.com/guisam/Agent-Profiles/issues/128). Revisit [moderator delegation](https://github.com/guisam/Agent-Profiles/issues/145) when maintainers request help with recurring cases. Try a manual [private evidence link](https://github.com/guisam/Agent-Profiles/issues/205) before building storage infrastructure. Public use must remain independent of private data.

## Decision at the review

The project maintainer records the first independent pilot date and a review date six to eight weeks later. Use the [scorecard](https://github.com/guisam/Agent-Profiles/wiki/Product-scorecard) for denominators, targets and stop conditions. Report repeat use separately for consumers and maintainers. Simulation results do not count as adoption.

- Continue the consumer workflow only if people return and quality holds while time or cost improves against the simpler alternative.
- If maintainers reuse review summaries but consumers prefer native installation, keep the review tooling and document native delivery.
- If only the project owner benefits, limit ongoing work to personal utility, correctness and compatibility. Without repeat use or personal benefit, reassess maintenance.

## Backlog filter

For each proposed feature, name the stuck person, existing workaround, smallest comparison and reason to stop. Keep orchestration, a hosted marketplace, broad model benchmarking and automatic adoption outside this pilot. The [December 15 switching plan](https://github.com/guisam/Agent-Profiles/blob/2eab69cc4c6eb8ad6af3768b5ed5259a8b17695f/docs/wiki/Project-roadmap.md) remains available for the original acceptance criteria.
