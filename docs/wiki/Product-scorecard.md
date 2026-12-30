# Product scorecard

**Primary measure — weekly developers completing a real task with their intended skills.**
Count each consenting pilot participant once per Monday–Sunday UTC week when
they confirm the intended selection, actual use and accepted result with no
unintended persistent changes. Include deliberate use of no optional skills
when the selection is verified. Exclude automatic resolutions, downloads,
test fixtures and menu appearances. Report maintainer use separately.

The maintainer records weekly counts and a monthly review below. These are
pilot measures, not estimates of the whole installed base. All targets are
proposals. Agree on them before testing and date any changes.

## Library pilot · proposed targets

Start the clock when the participant receives the pinned library. Record the AP version, task, client, model, sample size, baseline, failures, interventions and time spent maintaining the index. Keep separate rows for humans and simulations. Exclude downloads, test agents and repeat runs by the author from independent adoption counts.

| Measure | Finish line | Proposed target |
| --- | --- | --- |
| Maintainer comprehension | From opening the submission to explaining the decision, key risk and missing evidence | Under 1 minute |
| Consumer comparison | Correct choice with an explanation of the evidence limits | Under 2 minutes |
| Time to first value | Verified invocation of the intended version from a clean project | Under 5 minutes including comparison |
| Setup effort | Count hand edits to configuration during normal adoption | Zero |
| Missed blockers | Count seeded blockers missed and report total seeded | Zero missed |
| Rollback | Previous version actually invoked, other assignments intact | All supported attempts, with failures and unsupported paths recorded |
| Maintainer interest | Independent maintainers who would repeat the workflow | At least 3, then measure actual returns separately |

Compare matched tasks against the simplest documented alternative. Report medians alongside individual failures. A fast incorrect choice fails. Stop on a missed safety blocker, unintended activation or private disclosure. Review after six to eight weeks from the first independent trial. Use these targets to diagnose friction alongside the existing return-use decision below.

## Decide whether to continue

Follow the [roadmap](https://github.com/guisam/Agent-Profiles/wiki/Project-roadmap)
at the six-to-eight-week review. Continue a workflow if at least three
independent participants return unaided on a different day, quality holds,
no critical failures occur and either median switching time falls by half
or cost per accepted task falls by at least 15% against the simplest native
alternative. If the evidence is incomplete, record the uncertainty and limit
further investment to the question that could change the decision.

## Measure the workflow

| Measure | How to count | Proposed pilot target |
| --- | --- | --- |
| Setup conversion | New participants with a verified configuration divided by all who start setup | 80% |
| First value | Activated participants completing a first useful task divided by all activated participants | 75% |
| Time to value | From starting setup to first verified useful result, including troubleshooting | Median under 5 minutes |
| Switching time | From a switch request to confirmed use of the intended version in the destination | Median under 30 seconds and compare with native |
| Selection accuracy | Correct skill sets divided by controlled cases, including explicit exclusions | 100% |
| Cross-provider availability | Verified invocations divided by attempted handoffs deemed compatible before testing | 95% |
| Agent-assisted configuration | Successful assisted setups divided by attempted assisted setups | 90% |
| Manual intervention | Changes requiring manual YAML edits divided by attempted changes | Under 10% |
| Isolation and rollback | Count unintended persistent changes and successful restorations over attempted rollbacks | Zero unintended changes and 100% restored |

Time matched tasks on the same model, host version and starting state.
Report successful timings with the number of failures, timeouts and abandoned
attempts alongside them. For cost per accepted task, divide all attempt costs,
including retries and failures, by accepted results. If no task passed or
billing is unavailable, report the reason the value is undefined. Record
tokens, corrections and defects separately. A cheaper result that fails a
required check does not qualify.

## Track adoption and maintenance

| Question | Monthly observation |
| --- | --- |
| Who returns? | Of first-time successful users with a complete observation window, count those with another success on days 1–7 and separately days 24–30. Pilot targets are 50% and 30%. |
| Who stopped? | Among last month's active participants with follow-up, count those with no success this month. Separate lost contact from observed inactivity. |
| Which features earn repeat use? | Count distinct successful users by feature and those using AP in a second repository. Target 20% expansion among active participants. |
| How active are users? | Count distinct successful participants per day and month using the weekly definition. Do not sum unique daily counts to estimate monthly users. |
| What does acquisition cost? | Divide outreach spend and outreach hours separately by newly activated participants. Track acquisition source when volunteered. |
| Are developers satisfied? | Ask for a 1–5 rating after a task. Report the fraction rating 4 or 5 and reasons for lower scores. For small pilots, collect recommendation reasons before attempting an NPS survey. |
| Is ownership worthwhile? | Compare estimated developer time saved with maintenance and support hours. Record upstream fixes and AI spend separately. |

For a larger cohort, ask how likely participants are to recommend AP on a
0–10 scale. Net Promoter Score (NPS) is the percentage rating 9–10 minus
the percentage rating 0–6, using all responses as the denominator. Include
the response count. Keep this separate from the post-task satisfaction rating.

Defer customer lifetime value and revenue growth until there is a paying
customer model. Keep raw counts with every rate. Use **unknown** for missing
observations and **not applicable** for an empty denominator. Keep feedback
voluntary and publish only aggregate or redacted findings. Do not collect
private prompts, code, machine paths, credentials or personal identifiers.

## December 2026 baseline · December 17

[Issue #130](https://github.com/guisam/Agent-Profiles/issues/130#issuecomment-7753186040)
reproduced stale picker suggestions after moving one fixture. No task was
submitted. Weekly successful developers, invocation rates, time saved,
retention and cost per accepted task remain unmeasured. The next measurement
is time to a confirmed skill result using the simplest native setup.

## Monthly review template

Copy this section for each month. Link the [feature proposal](https://github.com/guisam/Agent-Profiles/wiki/Working-backwards)
and its evidence. Record what decision changed as a result.

~~~text
Month, review date, owner and pilot scope
Weekly successful developers / observed participants, maintainer separately
Setup and first-value counts, median time, failures and drop-off reasons
Native vs assisted switching time, accepted tasks, total cost and corrections
Selection, invocation, manual edits, isolation failures and rollback counts
Return cohorts, inactivity, feature reuse, expansion and feedback
Outreach time and spend, maintenance hours, support hours and time saved
Evidence links, unknowns, decision, next test and review date
~~~
