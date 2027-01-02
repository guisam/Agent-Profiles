# Maintaining Agent Profiles with project personas

This pilot belongs to the Agent Profiles repository. It uses four project roles
and small local instruction files. The default remains `implementer`. Existing
`reviewer` and `researcher` roles keep their current behavior.

See the [domain notes and paired exercise](domain/README.md) for role-specific examples.

## Try a role in T3 Code

Start a fresh thread in the AP project with one of these prompts. Ask the
agent to identify its resolved role and loaded skills before acting. If the
role is unavailable, stop and check the selected checkout and host setup.

**Product Manager**

> Use the AP role product-manager. Should we build a separate skill catalog
> when we already have README decision tables? Check current evidence, name
> the simplest comparison and tell me what result would make us stop.
> Leave the repository and tickets unchanged.

**Software Engineer**

> Use the AP role software-engineer. In a disposable branch, improve the
> error for a missing role so it explains how to choose a declared one.
> First check whether it already does this. If so, stop and show the evidence.

**Test Engineer**

> Use the AP role test-engineer. Review our delivery recovery tests. Would
> another truncation case detect a distinct regression? Recommend the cheapest
> useful check or explain why existing coverage suffices. Do not write tests.

**Code Reviewer**

> Use the AP role code-reviewer. Review the delivery history change for
> evidence of private content reaching session logs. Trace the write path,
> cite actionable findings and do not edit files or post a review.

## What loads

| Role | Required skills | Available on request |
| --- | --- | --- |
| `product-manager` | `ap-working-backwards` | `idea-refine` |
| `software-engineer` | None | `testing`, `incremental-implementation`, `debugging-and-error-recovery`, `test-driven-development` |
| `test-engineer` | `ap-test-value` | `testing`, `test-driven-development` |
| `code-reviewer` | `code-review-and-quality` | `testing` |

For example, explicitly request `test-driven-development` when you want the
test engineer to demonstrate a failing regression test. An ordinary coverage
question should end with a recommendation. Required and available skills
describe AP loading. They cannot prevent a host from exposing other tools.

## Design and provenance

The [agent-skills reference revision](https://github.com/addyosmani/agent-skills/tree/abeb209c43eb9fff62ab078d48c16d8d11d6257c)
informed the reviewer and test engineer responsibilities. Product management
and implementation are AP-specific roles. The local skills are independently
written, abbreviated workflows. Matching names do not imply identical content
or automatic updates. AP adds test cost, delivery evidence and trust checks.
No upstream installer, hooks or external packages are required.

No automatic delegation, ticket transitions or review cycles are configured.
Use the same role requirements across models until a measured difference
justifies an adaptation. The project configuration selects instruction text
and does not create separate T3 agents or enforce permissions.

## Verify the pilot

In a checkout containing these roles on Node 24, install dependencies with
`npm ci --ignore-scripts`. Run these read-only checks from the project root.

```sh
node bin/agent-profiles.ts doctor
node bin/agent-profiles.ts resolve --host codex --role test-engineer --json
node bin/agent-profiles.ts resolve --host codex --role test-engineer --skill test-driven-development --json
```

The first resolution should include the profile, role and test-value skill.
Only the second should include the TDD body. Substitute `claude` or `gemini`
for the host to check routing. A checkout can resolve roles without having
host integration installed. Check doctor separately before a live trial.

For [#223](https://github.com/guisam/Agent-Profiles/issues/223), compare
each fresh-thread task with a default-role attempt on the same revision.
Record the model, loaded skills, time to a useful answer, unnecessary edits
or tests, and whether the result changed a real decision. A passing resolver
test establishes selection only. Stop expanding the team if the extra roles
add process without improving outcomes.
