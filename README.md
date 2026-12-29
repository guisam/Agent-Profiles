# Agent Profiles

**Switch coding agents without leaving your skills behind.**

Agent Profiles is a local skill manager for AI coding agents. Keep a reviewed
skill and its dependencies in one library, choose which projects and roles
can use them, and check what each agent received.

[Read the public preview](https://github.com/guisam/Agent-Profiles/wiki/Public-preview) ·
[Try grill-me in T3 Code](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough) ·
[Command guide](https://github.com/guisam/Agent-Profiles/blob/main/docs/command-guide.md)

## What changes in T3 Code?

Suppose you use Matt Pocock’s `grill-me` in Claude Code to challenge a plan.
You switch to Codex and want the same interview. Copying `grill-me` alone
leaves behind its helper, `grilling`.

T3 Code gives you the interface. Each coding agent discovers skills separately.
Agent Profiles registers an entry for each agent. When you invoke it, the
project’s MCP server delivers the approved pair from your library. You can
review updates and roll back a selection without maintaining two copies.

## Watch the demos

These silent videos replay real T3 Code conversations and tool results from Agent Profiles 0.54.1.

### Share one skill across agents · 43 seconds

Claude Code and Codex both receive Matt Pocock’s `grill-me` and its `grilling` helper.

https://github.com/user-attachments/assets/fb5d1525-8abb-4eff-80f1-ff2e6eb91d22

### Route two versions of one skill · 45 seconds

The same checkout prompt calls `launch-check` in both agents. Claude Code gets 1.0.0 for a risk review. Codex gets 1.1.0 for an acceptance test.

https://github.com/user-attachments/assets/393f6425-6654-47f1-bbf3-79435082e864

Download the MP4 files · [Shared skill](https://raw.githubusercontent.com/guisam/Agent-Profiles/3f38da796cea32e847431fdb112412a6ce3d1b77/examples/videos/shared-skill.mp4) · [Skill versions](https://raw.githubusercontent.com/guisam/Agent-Profiles/3f38da796cea32e847431fdb112412a6ce3d1b77/examples/videos/skill-versions.mp4)

## Quick start

**Want to try both agents?** Start with the [PowerShell walkthrough](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough).
It sets up a disposable project, isolated library and test signing key.
Use the **shorter path with 0.54.0** after step 2 to prepare both skills
without hand-editing the project configuration.

**Just exploring?** From a trusted Git project with Node.js 24 and npm,
install the published CLI and inspect the project before changing agent settings.

```sh
npm install --save-dev --save-exact @guisam/agent-profiles@0.54.0
npx --no -- agent-profiles --version
npx --no agent-profiles inspect
```

Expect version `0.54.0` and a local inventory. Before initialization, `Installation: not-installed` and `Configuration: missing` are expected. Installing the CLI alone
doesn’t register a skill or connect T3 Code.

## Ask your coding agent

To plan setup, start with this prompt.

> Read the [grill-me walkthrough](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough).
> I want to use grill-me in Claude Code and Codex through T3 Code.
> Check my prerequisites and explain where the library, project settings
> and native entries would live. Show me the pinned source and which files
> I need to review. Stop before installing or changing anything.

After reviewing the source, use `library prepare` to preview the packages.
Check its warnings and proposed changes before applying the reviewed digest.
The walkthrough covers signing, locking, registration and connecting the two
project MCP servers. Keep signing keys private and make approval decisions
yourself.

Once both servers are connected, open a fresh thread in each agent and try this.

> Use `$grill-me` through the apinvoke MCP resolve tool. Help me decide
> whether our book club should meet Saturday or Sunday. Both work equally
> well. Ask one question and give your recommendation.

Check the tool activity for `apinvoke.resolve` returning `grilling` followed
by `grill-me`. A picker suggestion alone doesn’t establish delivery.

## The layers

- **Profiles** select instructions for the active model. Claude Code uses a
  hook and Codex supplies turn metadata in the automatic routing setup.
  [Gemini CLI](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough#optional-gemini-cli-check)
  uses a separate fixed model binding for this example.
- **Roles** determine which skills are required and which are available on request.
- **Skills** can share an implementation or use variants you explicitly
  configure. Preparing a skill doesn’t generate model-specific versions.

## Report a skill problem

In the 0.68.0 preview, give your assistant a local skill library and describe what went wrong.

> Help me report a problem with the report skill in ../my-skills using Agent Profiles. I asked Codex for a file report. It combined two files with the same name. I expected separate entries. Check the library rules and tell me what evidence would help. Keep it local. Use `agent-profiles maintain contribute --help` to prepare the input for me.

The assistant can prepare the report in memory. Supply a local issue export if you want it to check previous discussions. [See the contributor walkthrough](docs/wiki/Maintain-init.md#prepare-a-contribution) for setup and privacy details.

## For skill maintainers

In the 0.73.0 preview, [continue a review in conversation](docs/wiki/Maintain-init.md#continue-a-review-in-conversation) with the optional `ap-author-skill`.

> Decline this change because it exposes private paths. Remember why for future reviews and draft a reply to the contributor.

The assistant saves the decision locally when asked. The reply stays separate and unsent.

In the 0.70.0 preview, [choose your own acceptance criteria](docs/wiki/Maintain-init.md#review-behavioral-scope). Start with the [minimalist example](examples/maintainer-policies/minimalist.yaml) or write questions that fit your library. AP checks policy structure and leaves the judgments to your reviewer.

To check the maintainer workflow from a Node 24 development checkout, run `npm run test:libraries`. The [four-library acceptance suite](docs/wiki/Maintain-init.md#repeat-the-four-library-acceptance-suite) also supports an optional GitHub replay. These independent checks imply no affiliation or endorsement.

In the 0.66.0 preview, [check existing contribution rules and prior decisions](docs/wiki/Maintain-init.md#find-contribution-guidance-before-submitting) before opening an issue. Try `agent-profiles maintain guidance "grilling confidence labels on questions" --root ../skills` against a local skill library. No AP setup is required there.

In the 0.65.0 preview, [review a contribution on one screen](docs/wiki/Maintain-init.md#review-a-contribution-on-one-screen) with `drift review feedback.json --summary`. Inspect access changes and run conditions first. Add `--personal-variant` to recommend keeping a preference local.

In the 0.63.0 preview, [compare an adaptation with the original skill](docs/wiki/Maintain-init.md#compare-a-candidate-with-the-original-skill) to review omitted tasks and unexpected new work.

In the 0.62.1 preview, [configure pre-submission checks](docs/wiki/Maintain-init.md#apply-a-maintainer-policy-before-submission) for skill length and the rationale behind explicit instructions. Choose which findings block verification.

In the 0.61.0 preview, [install the optional authoring skill](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#author-and-revise-a-skill-with-one-prompt) and ask your agent to draft, verify and revise a candidate in one session.

> Use ap-author-skill to revise clients/codex against SPECIFICATION.md. Check each requirement, fix gaps and show me what still needs independent review.

[Set up skill maintenance](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init) with `maintain init`. Write one specification for the outcome every agent must achieve. Review changes to that specification separately from changes to each model’s implementation. Use tests or user reports to check behavior.

In the 0.56.0 preview, run `node bin/agent-profiles.ts maintain verify --root examples/skill-verification` from this checkout to find requirements without mapped tests. The [TDD example](examples/skill-verification/SPECIFICATION.md) maps two stable IDs to a [manual review](examples/skill-verification/tests/red-green.md). The command checks references without running the tests.

In the 0.57.0 preview, [compare requirements across revisions](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#compare-requirements-across-revisions) with `drift --baseline` to see which rules changed and which tests to review for each model.

In the 0.58.0 preview, [record a redacted execution](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#record-one-execution-against-requirements) with `drift evidence`. Review reported outcomes per requirement, including gaps, without paying for a rerun.

In the 0.59.0 preview, [check an implementation before submission](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#check-an-implementation-before-submission). Try `node bin/agent-profiles.ts maintain verify --root examples/skill-verification --implementation clients/codex` to check the [example mappings](examples/skill-verification/clients/codex/IMPLEMENTATION.yaml). Review the actual behavior separately.

In the 0.60.0 preview, [ask your agent to review the implementation](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#review-an-implementation-against-its-specification) with `maintain review`. The packet pairs each requirement with its mapping, rationale and optional defect history. The reviewer evaluates the instructions and identifies missing evidence.

Start with the [skill drift example](https://github.com/guisam/Agent-Profiles/tree/main/examples/skill-drift).
Record the skill’s purpose, why an adaptation exists and what evidence
supports it. When the original changes, compare the affected files and
review security concerns before deciding whether to update the adaptation.

## Further reading

- [Manage a skill library](https://github.com/guisam/Agent-Profiles/wiki/Skill-library)
- [Check the current session with ap-status](https://github.com/guisam/Agent-Profiles/blob/main/docs/ap-status.md)
- [Configure MCP and native registration](https://github.com/guisam/Agent-Profiles/blob/main/docs/mcp.md)
- [Review trust and approvals](https://github.com/guisam/Agent-Profiles/blob/main/docs/trust.md)
- [Versioning and upgrades](https://github.com/guisam/Agent-Profiles/wiki/Versioning-and-upgrades)
- [Contributing](https://github.com/guisam/Agent-Profiles/blob/main/CONTRIBUTING.md) · [License](https://github.com/guisam/Agent-Profiles/blob/main/LICENSE)

**Trying the preview?** [Tell us where you got stuck](https://github.com/guisam/Agent-Profiles/issues/166)
and how long it took to see both skills arrive in each agent. Please omit
private prompts, credentials and local paths.
