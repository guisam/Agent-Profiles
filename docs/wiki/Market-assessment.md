# Market assessment

## December 30, 2026 · Test the handoff between authors and consumers

**Decision.** Keep AP a component. Focus the next experiment on libraries where the same intended behavior needs different instructions across models. A skill author defines what must hold, a contributor explains a change and supplies evidence, and a consumer chooses a version they can inspect and reverse.

| Person | Question at the point of decision | Simplest alternative to beat |
| --- | --- | --- |
| Author | Can I change the original without manually reopening every model-specific decision? | A specification and a checklist in the repository |
| Contributor | Can I show exactly what failed on my model and which safeguard my change preserves? | A focused pull request with a reproducible example |
| Consumer | Can I see whether this version fits my model before I install or trust it? | A README, native installation and a pinned revision |

The strongest reason to try AP is a repeated, costly mismatch between these three workflows. A solo developer using a stable skill on one client may never need it. Keep [Paperclip](https://github.com/paperclipai/paperclip-docs/blob/main/docs/reference/skills.md) and [Eve](https://vercel.com/kb/guide/how-to-add-eve-skills) as integration contexts. Compare installation with the [Skills CLI](https://github.com/vercel-labs/skills) and reuse suitable results from tools such as [Skill Creator](https://claude.com/resources/articles/improving-skill-creator-test-measure-and-refine-agent-skills). We have no comparative evidence that AP replaces those workflows.

### What changed our priorities

- [Specification interview](https://github.com/guisam/Agent-Profiles/wiki/Grilling-a-skill). Fourteen requirements had test references. This demonstrated traceability. Model performance needs separate evidence.
- [Optimization exercise](https://github.com/guisam/Agent-Profiles/issues/200). A shortcut missed a shared-code safeguard. Keep optimization with authors and contributors. Preserve negative results and require review before adoption.
- [Drift triage](https://github.com/guisam/Agent-Profiles/pull/209) and [consumer comparison](https://github.com/guisam/Agent-Profiles/pull/210). We can inspect decisions across variants and compare locked pins. In the second simulated consumer exercise, two AI reviewers with a team policy each matched ten expected decisions. A third deferred three cases without that policy. These were ten shared fixtures. They establish neither demand nor human time savings.

### What would change the decision

The [next pilot](https://github.com/guisam/Agent-Profiles/issues/211) asks whether a portable index saves consumers the work of reconstructing review context. Measure the time to a correct choice, maintenance time per update and independent repeat use. Stop on unsafe recommendations or private disclosure. If a documented checkout is just as useful, keep the simpler workflow. Downloads and social feedback are leads for discovery, not proof of retention. Independent use, baseline costs and maintenance hours remain unknown.

See the [current roadmap](https://github.com/guisam/Agent-Profiles/wiki/Project-roadmap) for the sequence and decision date.

---

## December 15, 2026 · Original assessment (historical)

**Decision:** Keep Agent Profiles (AP) as a small component for people who
switch coding agents in the same repository. Invest first in making the right
skill easy to find, use and remove for one task. The [project roadmap](https://github.com/guisam/Agent-Profiles/wiki/Project-roadmap)
defines what would justify more work.

## The problem worth solving

A developer reviews a change with Claude Code in T3 Code. Tomorrow they open
Codex in the same project and want to invoke the same review skill. The name
is missing. Was it installed only for Claude, supplied as text by AP, hidden
by a UI setting, or excluded by the new model's configuration? Today the
developer has to know where to look.

[T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md)
is the interface in this example. It drives the underlying coding agents.
Its [composer](https://github.com/pingdotgg/t3code/blob/main/docs/user/composer.md)
already supports skill mentions and an optional slash menu. Switching providers
doesn't establish that they share an installed skill, its dependencies or the
same invocation syntax. A second picker alone would leave that problem intact.

AP can already select instructions by host, model and role, record versions
and reconstruct captured content. A skill can reach the model through
resolution without ever becoming a command. An installed skill can also be
visible without having run. The opportunity is to let a developer ask their
main agent to explain the difference and prepare the next task.

## Where existing tools are sufficient

| Alternative | What it already does | Consequence for AP |
| --- | --- | --- |
| [Paperclip](https://github.com/paperclipai/paperclip-docs/blob/main/docs/reference/skills.md) | Manages company skills, agent assignments, adapter synchronization and pins, with limits on version selection. | Leave agent management to Paperclip. Require a real cross-host use case before building an adapter. |
| [Vercel Eve](https://vercel.com/kb/guide/how-to-add-eve-skills) | Loads skills on demand inside an agent application. | Teams building solely in Eve may have everything they need. Avoid building a runtime. |
| [Vercel Skills CLI](https://github.com/vercel-labs/skills) | Installs across agents and checks content with a frozen project lockfile. | This is the closest baseline. If installing once for both agents solves the problem, recommend it. |
| [Anthropic Skill Creator](https://claude.com/resources/articles/improving-skill-creator-test-measure-and-refine-agent-skills) | Runs evaluations, benchmarks and description improvements as models change. | Try its evaluation outputs before building another authoring tool. Automatic cross-provider variant selection remains unverified. |

The strongest candidate user has multiple providers, a reason to vary guidance
by task or model, and a recurring need to explain what changed. A solo developer
using one stable skill set has little reason to maintain an additional resolver.

## Evidence and its limits

- **Delivery works in a bounded case.** The [mixed-model review](https://github.com/guisam/Agent-Profiles/blob/main/docs/case-studies/mixed-model-reviewers.md)
  delivered two pinned versions to two reviewers. One attempt per model cannot
  establish better reviews, lower cost or isolation from other context.
- **Extra instructions can earn their removal.** In the [Luna evaluation](https://github.com/guisam/Agent-Profiles/blob/main/docs/wiki/Luna-Sol-qualification.md),
  the candidate scored 63/146 against 64/146 for baseline and averaged 104.5
  versus 101 seconds. Four attempts per arm and rubric issues limit inference.
- **Superpowers is a question to test.** [OrcaBot's July comparison](https://orcabot.com/benchmarks/agent-skills)
  on 729 shared SWE-bench Pro instances reported 57.06% solved at $0.46 per
  problem with Superpowers v6 versus 55.56% at $0.37 for baseline Codex 5.5.
  One seed per arm leaves the small accuracy difference uncertain. This is
  evidence of a cost tradeoff in one setting. The broader claim that the pack
  makes frontier models worse remains unverified.
- **External demand is uncertain.** On December 15 the [repository](https://github.com/guisam/Agent-Profiles)
  had two stars, no forks and 54 non-PR issues, all opened by the maintainer.
  [npm recorded 293 downloads](https://api.npmjs.org/downloads/point/2026-11-15:2026-12-14/@guisam%2Fagent-profiles)
  from November 15 through December 14. Automation and repeat installs count.
  None of these measures identifies recurring users.

## Investment decision

Every host integration adds discovery rules, lifecycle differences and upgrade
tests. Maintaining those alongside a package store, visualizer, MCP service
and evaluation tools is expensive for one maintainer. Freeze expansion while
testing whether AP saves people time after the first setup. If native tools
catch up, document the simpler path and retain only the pieces people reuse.

Keep this assessment as a dated record. At the next review, append a dated
decision with links to observations, changed alternatives and maintenance
hours. Update priorities in the roadmap when evidence changes.
