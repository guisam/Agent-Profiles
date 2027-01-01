# What AP terms mean in a decision

Start with the [AP ontology](ontology.md) for the concepts, relationships and an example of preserving meaning across skill versions.

This pilot ties a short definition to the job that needs it. Use the role as a starting point. A task can cross several boundaries. The source code and project policies determine behavior. A note grants no authority.

| Role | Question | Read |
| --- | --- | --- |
| Product manager | Can we claim a skill works in a client? | [Selection and availability](selection.md) |
| Software engineer | Which bytes did we actually observe? | [Delivery evidence](delivery.md) |
| Test engineer | Did a change cause a regression? | [Drift and regression](drift.md) |
| Code reviewer | Who may recommend, approve or merge? | [Authority and approval](authority.md) |

## Follow a skill through AP

1. A maintainer states the required outcome in `SPECIFICATION.md`. A skill implementation supplies the instructions intended to achieve it. The original and client or model adaptations may use different wording.
2. A project selects an implementation. Policy determines whether the package is allowed. An installation, a maintainer decision and a signature each answer a different question.
3. For a given host, model and role, AP resolves instructions. Required skills load with the role. Available skills can be requested. An invocation can deliver additional content.
4. A receipt describes the response. Compare observed bytes at a named boundary. Evaluate a separate task result against the specification before making a behavioral claim.
5. When a dependency changes, check which decision relied on it. An old review can still explain the rationale even if its fingerprint no longer matches.

When someone says "verified", ask what was checked, against which revision, and what remains unknown. Record the answer next to the evidence.

## Try it in a fresh thread

> Use the AP role code-reviewer. Read docs/domain/authority.md. A Codex moderator recommended an update. What additional evidence would you need to say this project can use it? Separate the current policy from any policy you recommend.

Replace the role and path using the table. No installation or configuration changes are required for an already configured AP checkout. This index does not automatically load the files.

## What the first pilot showed

At `6e7f8e9`, we copied the project's AP configuration into eight disposable directories. For each role we kept one copy unchanged and appended one note to the corresponding role file in the other. We resolved each through the Node 24 CLI, then gave each fresh Codex reader its resolved text and one question. Both readers in a pair got the same question and a 110-word limit. They could not search for more context. Readers did not see the other condition. The evaluator knew the assignment.

| Scenario | What the ordinary role got right | What the note changed |
| --- | --- | --- |
| Announce a skill listed as available | Limited the claim to the observed project | Asked for picker evidence separately and identified the harness, model and role |
| Count responses with the same source hash | Rejected a false corruption claim | Specified event IDs, byte checks and the unobserved state |
| Compare two clients after file changes | Declined to infer a regression | Called for a comparable prior run and review of both mappings after a heading edit |
| Route one ticket with different moderators | Rejected a thumbs-up as approval | Chose the maintainer instead of both moderators, but implied a signature was always required |

All eight reached a reasonable broad decision. The notes added 706 to 816 UTF-8 bytes per resolved prompt. The authority note was clarified after the trial to make opt-in policy explicit. That revision has not been blindly retested.

This measures one answer per condition on one model with selected facts supplied. It does not measure independent retrieval, human effort, token costs or live host delivery. Keep these files optional. Before adding routing infrastructure, try unseen tasks where readers can search the same repository. Compare mistakes, source checks, context size and maintenance effort against ordinary Markdown links. Stop if links do as well.
