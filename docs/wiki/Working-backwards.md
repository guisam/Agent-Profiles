# Working backwards from a developer's task

Before investing in a significant feature, write the release announcement
you would want a developer to read. If you cannot name a step they can skip,
a mistake they can avoid or a result they can now achieve, narrow the idea
or put it aside. A persuasive announcement still needs evidence.

This is our adaptation of [Amazon's Working Backwards process](https://aws.amazon.com/executive-insights/content/product-management-at-amazon/)
and the [PR/FAQ guide](https://workingbackwards.com/resources/working-backwards-pr-faq/).
Here PR means press release. Use the short GitHub feature proposal for new
capabilities. Routine fixes, security work and maintenance can use a regular
issue with a reproduction or rationale.

## Write the proposal

1. Describe one developer, their goal, the last time the problem occurred
   and what they did instead. Separate observed friction from estimated demand.
2. Write a headline and a short announcement in the present tense. Describe
   the improved workflow and how someone gets started. Label it hypothetical.
3. Answer the hardest customer and maintenance questions. Include the
   simplest existing alternative and the cost of supporting another workflow.
4. Pick one [success measure](https://github.com/guisam/Agent-Profiles/wiki/Product-scorecard).
   Define the comparison, target, failure conditions and smallest useful test.
   When evidence is missing, propose a way to collect it.

## Compare a skill before installing it

[Proposal #211](https://github.com/guisam/Agent-Profiles/issues/211) · Working Backwards exercise · December 30, 2026

**Hypothetical announcement**

You found a library with three versions of the same skill. Give Agent Profiles the library revision and your client, model and role. Compare the original with matching implementations, see what the author changed and check whether the evidence still applies. A rejected experiment stays visible with the reason it was rejected. You decide whether to proceed.

**Who needs this?** A developer considering a model-specific skill who has no maintainer checkout. Today's [comparison](https://github.com/guisam/Agent-Profiles/wiki/Skill-library#compare-installed-skill-versions) starts with installed pins. The author already knows the relationships between files. Test whether publishing them once saves the next reader work.

### First hand-written catalog entry

This is a design example based on the [independent companion snapshot](https://github.com/guisam/agent-profiles-superpowers/tree/a6c847cd30d1e7836d661f854af656effc5fe0ea). It is neither an upstream recommendation nor a new AP file format.

| Question | What a consumer should see |
| --- | --- |
| Which original? | `@apsp/brainstorming-upstream@7.0.2`, packaged from [22f0b46](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7). Local eligibility unknown. |
| Which implementation? | `@apsp/brainstorming-sonnet-5-5@0.1.0` for `claude-code` and `claude-sonnet-5-5`. No role-specific evidence established. |
| Why does it differ? | The experiment removed guidance to reduce instruction cost. The [decision record](https://github.com/guisam/agent-profiles-superpowers/blob/a6c847cd30d1e7836d661f854af656effc5fe0ea/workflow/drift/skill-drift.json) reports insufficient benefit and a withdrawn regression claim. **Rejected. Do not recommend or activate.** |
| What was reviewed? | The candidate package matches its recorded tree. The [current specification](https://github.com/guisam/agent-profiles-superpowers/blob/a6c847cd30d1e7836d661f854af656effc5fe0ea/workflow/drift/brainstorming/SPECIFICATION.md) draws on [42a6c37](https://github.com/obra/superpowers/tree/42a6c37ec9ed9cc05fb68186188886d5de3a0421) and differs from the reviewed specification. [7.1.0](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195) is the drift comparison target. None of those labels proves current behavior. |
| Can I use it? | No automatic selection. Review trust locally. The specification calls for approved writing-plans when planning is required. Installed dependency route, rights and behavioral coverage are unknown here. |

**Why distinguish package and source hashes?** The packaged original contains a manifest and license in addition to the reviewed skill files. Hashing the entire package as if it were the reviewed source would report a mismatch. Publish the identity of each tree and how they relate. Never silently discard files to make two hashes agree.

**What stays private?** Publish only explicitly selected summaries and public references. Keep raw transcripts, credentials, private research locations and unapproved evidence outside the catalog. A public clone must work without private access.

**What earns an exporter?** Give a new reader this example and a separate approved fixture. Compare their decisions and time against a README and a pinned checkout. Ask the author to update both after a specification change. Stop if the index adds more work than it saves or obscures a single known blocker. See the [scorecard](https://github.com/guisam/Agent-Profiles/wiki/Product-scorecard).

## Worked example for [issue #130](https://github.com/guisam/Agent-Profiles/issues/130)

**Hypothetical announcement — Find your review skill after switching agents**

> Developers moving a review from Claude Code to Codex can now ask their
> assistant where the review skill went. It shows which agent can see the
> skill, explains what would need to change and checks the result after
> approval. You can return to the review without hunting through skill folders.

**What happens today?** The [direct test](https://github.com/guisam/Agent-Profiles/issues/130#issuecomment-7752427415)
found different project discovery paths. After a file move, the
[T3 picker](https://github.com/guisam/Agent-Profiles/issues/130#issuecomment-7753186040)
continued suggesting the removed skill and missed the new one. The test
stopped before invocation. Frequency and developer time lost remain unknown.

**Why add anything to AP?** Shared installation or a documented refresh
might solve the problem. Try those first. If the only remaining problem is
stale provider data, document the workaround and report it upstream.

**What could go wrong?** A second copy can drift or shadow a personal skill.
A persistent change could affect concurrent work. Check provider dependencies,
preview writes and verify cleanup. Count a stale menu entry separately from
a confirmed invocation.

**What would justify building it?** Compare time from the same switch request
to the expected skill result with native tools and with assistance. Aim to
halve median time without a quality regression or unintended persistent change.
Stop if the simpler workflow performs as well.

## Record the decision

The maintainer posts a dated comment on the issue. Use **investigate** for a
specific unanswered question, **build** for a bounded change with evidence,
**defer** when a named condition must change, or **reject** when the benefit
cannot justify ownership. Include the strongest objection and a review date
or reopening trigger. Copy this block into the comment.

~~~text
Decision and date
Evidence and strongest alternative
Baseline, target and guardrails
Maintenance estimate and owner
Smallest next action
Review date or reopening trigger
Observed result and follow-up decision
~~~

Use the [roadmap](https://github.com/guisam/Agent-Profiles/wiki/Project-roadmap)
to prioritize accepted proposals. Revisit the decision after the pilot, even
when the implementation passed its technical tests.
