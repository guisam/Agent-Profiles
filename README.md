# Agent Profiles

**Switch coding agents without leaving your skills behind.**

Agent Profiles is a local skill manager for AI coding agents. Keep a reviewed
skill and its dependencies in one library, choose which projects and roles
can use them, and check what each agent received.

**[Use a skill across agents](#use-a-skill-across-agents)** · **[Maintain a skill library](#maintain-a-skill-library)** · [Command guide](https://github.com/guisam/Agent-Profiles/blob/main/docs/command-guide.md)

## Quick start

Use Node.js 24 and npm in a trusted Git project with a package.json. For a new sandbox, create an empty directory and run `git init` and `npm init -y` there first. Install locally so the project records the exact release.

```sh
npm install --save-dev --save-exact @guisam/agent-profiles@latest
npx --no -- agent-profiles --version
npx --no agent-profiles inspect
```

Expect `Installation: not-installed` and `Configuration: missing` in a new project. These refer to project setup. A longer JSON inventory follows the summary. Installing the CLI alone leaves your agent settings unchanged. Keep this project for the maintainer example. The consumer walkthrough creates its own sandbox.

## Use a skill across agents

Suppose you use Matt Pocock’s `grill-me` to challenge a plan in Claude Code. You switch to Codex and want the same interview. The skill calls a helper named `grilling`. Copying only the first file leaves that helper behind.

T3 Code is the interface. Each agent discovers its own native entry. AP’s project MCP server supplies the approved, locked skill bodies when requested. You can choose different versions by host, model and role. Pinning the text still leaves the outcome to test.

1. Open the [PowerShell walkthrough](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough) or the installed copy at `node_modules/@guisam/agent-profiles/docs/wiki/Grill-me-walkthrough.md`. Follow steps 1 and 2 in a fresh shell. Inspect both skills at the pinned revision.
2. Use the shorter path after step 2. Review the dependency, warnings and fingerprints before applying. Continue at step 5 for disposable signing, locking, registration and the two project MCP connections. Keep the private key outside your project.
3. In a fresh Claude Code thread and a fresh Codex thread in T3, try the invocation below. Gemini CLI uses a separate fixed binding in this walkthrough.

### Ask your coding agent

> Read the installed grill-me walkthrough. Check my prerequisites and show me the pinned source, the files to review for both skills and where the library, project settings and native entries would live. Stop before installing, signing or changing anything.

### Invoke after setup

> Use `$grill-me` through the apinvoke MCP resolve tool. Help me choose Saturday or Sunday for our book club. Both work equally well. Ask one question and give your recommendation. No research or delegation.

Look for `apinvoke.resolve` returning `grilling` followed by `grill-me`. A picker entry alone cannot confirm delivery. Follow step 9 for updates, rollback and cleanup.

### Compare installed skill versions

In the 0.79.1 source preview, use `node bin/agent-profiles.ts library compare review --host codex --model <model-id> --role reviewer --root <project>` from the AP checkout. Substitute a configured skill ID and role. [Compare the default and selected pins](https://github.com/guisam/Agent-Profiles/wiki/Skill-library#compare-installed-skill-versions) before invoking a skill. Check the reported test results and environment, then preview a switch and save its rollback command before applying it.

## Maintain a skill library

A contributor wants to shorten your Codex instructions. Can you tell whether the new wording still covers every requirement? Try this fictional test-driven development example in the project from Quick start. **Requires AP 0.74.1 or later** for the bundled files. No source checkout, API key or client registration is needed.

```sh
npx --no agent-profiles maintain verify --root node_modules/@guisam/agent-profiles/examples/skill-verification
npx --no agent-profiles maintain verify --root node_modules/@guisam/agent-profiles/examples/skill-verification --implementation clients/codex
npx --no agent-profiles maintain review --root node_modules/@guisam/agent-profiles/examples/skill-verification --implementation clients/codex --history history.json
```

Look for two mapped requirements. The first points to an instruction. The second relies on model behavior and cites evidence. Verification checks the mappings without running tests. The last command prepares material for a reviewer. A successful command does not approve the change.

**Ask your agent to review the example**

> In the installed skill-verification example, compare clients/codex/SKILL.md and clients/codex/IMPLEMENTATION.yaml with SPECIFICATION.md. Explain how TDD-002 is covered, what evidence is missing and how you would test it. Leave the files and approval status unchanged.

For a single original with no adaptation yet, [draft a specification with a maintainer interview](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#draft-a-specification-from-one-skill) using the 0.77.0 preview. See [dependency selection and fallback](https://github.com/guisam/Agent-Profiles/wiki/Versioning-and-upgrades) to configure how one skill calls another.

For your own library, [pair an original skill with an adaptation](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init) using `npx --no agent-profiles maintain init` from that library after installing AP there. Record why the instructions differ and what must stay true. Review drift when either changes. The installed guide is in `node_modules/@guisam/agent-profiles/docs/wiki/Maintain-init.md`.

Preview a [consumer decision table](examples/skill-drift/README.md#skill-implementations) with `agent-profiles maintain summary` in a mapped library. [Publish it in the README and verify it in CI](docs/wiki/Maintain-init.md#publish-a-consumer-decision-table) so readers can see what changed and which decisions still apply.

With 0.78.2 or later, run `agent-profiles drift triage --root <library> --baseline <reviewed-directory>`. [Preview one ticket per affected skill](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#prioritize-drift-across-variants) with all its affected models before deciding who should review it.

- [Set review criteria](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#review-behavioral-scope) and [review submissions](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#review-a-contribution-on-one-screen).
- [Record decisions and their rationale](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#record-a-maintainer-decision) and [revise earlier decisions](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#change-a-decision-without-erasing-history).
- [Report a problem or prepare a contribution](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#prepare-a-contribution). Review the local draft and redact sensitive information before sharing.

## The layers

- **Profiles** select instructions for the active model. Claude Code uses a
  hook and Codex supplies turn metadata in the automatic routing setup.
  [Gemini CLI](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough#optional-gemini-cli-check)
  uses a separate fixed model binding for this example.
- **Roles** determine which skills are required and which are available on request.
- **Skills** can share an implementation or use variants you explicitly
  configure. Preparing a skill doesn’t generate model-specific versions.

## Watch the demos

These silent videos replay real T3 Code conversations and tool results from Agent Profiles 0.54.1.

### Share one skill across agents · 43 seconds

Claude Code and Codex both receive Matt Pocock’s `grill-me` and its `grilling` helper.

https://github.com/user-attachments/assets/fb5d1525-8abb-4eff-80f1-ff2e6eb91d22

### Route two versions of one skill · 45 seconds

The same checkout prompt calls `launch-check` in both agents. Claude Code gets 1.0.0 for a risk review. Codex gets 1.1.0 for an acceptance test.

https://github.com/user-attachments/assets/393f6425-6654-47f1-bbf3-79435082e864

Download the MP4 files · [Shared skill](https://raw.githubusercontent.com/guisam/Agent-Profiles/3f38da796cea32e847431fdb112412a6ce3d1b77/examples/videos/shared-skill.mp4) · [Skill versions](https://raw.githubusercontent.com/guisam/Agent-Profiles/3f38da796cea32e847431fdb112412a6ce3d1b77/examples/videos/skill-versions.mp4)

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
