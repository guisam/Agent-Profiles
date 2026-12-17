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
