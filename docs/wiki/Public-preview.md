# Switch coding agents without leaving your skills behind

**Agent Profiles 0.54.0 · Public preview · December 27, 2026**

You used Matt Pocock’s `grill-me` in Claude Code yesterday to find holes in
a feature proposal. Today you open the same project in Codex through T3 Code.
Where did the skill go? If you copy its folder, will Codex also get the
`grilling` helper it depends on? Which copy will you update next month?

Agent Profiles lets you keep one reviewed version of the pair in a local
library and use it from both agents. T3 Code is the interface. Claude Code
and Codex each discover skills in their own locations. Agent Profiles puts a
small entry in each location and supplies the approved instructions when
you ask for the skill.

## What changes in your next thread?

After setup, ask either agent to use `grill-me` to question your proposal.
You can switch agents without copying the skill again. Bring the proposal
with you. Your conversation history stays in the original thread.

Open the tool activity to check what arrived. In the walkthrough, the
`apinvoke` server returns `grilling` followed by `grill-me`. That gives you a
way to tell a successful invocation from a convincing answer by an agent
that never received the skill.

## What does setup cost?

If you use one agent and rarely update a skill, copying its folder may be
enough. Agent Profiles is useful when you want to know which version is in
use, share dependencies or try an update with a way back.

In 0.54.0, `library prepare` follows recognized skill references in a local
checkout and previews the packages together. On a freshly initialized project
it can also prepare the role configuration. You still review the source,
approve and lock the packages, register the skill and connect two project
MCP servers in T3. A source URL records where you say the files came from.
Verify the checkout yourself before approving it.

## Does every model get the same instructions?

The example shares one version. If you maintain different versions, you can
configure Agent Profiles to select one by model and role. The Claude Code
hook and Codex turn metadata support automatic selection in this setup.
Gemini CLI uses a separate fixed binding for native invocation. Update that
binding when switching models.

For maintainers, a [drift report](https://github.com/guisam/Agent-Profiles/tree/main/examples/skill-drift)
puts upstream changes alongside the skill’s purpose, the reason for each
adaptation and the evidence behind it. You decide whether to keep a change.
Agent Profiles doesn’t write variants or establish that one performs better.

## Try the same task twice

Follow the [grill-me walkthrough](https://github.com/guisam/Agent-Profiles/wiki/Grill-me-walkthrough)
with Node.js 24, a disposable project and both providers in T3 Code.
Try one proposal in each agent. Then [tell us how it went](https://github.com/guisam/Agent-Profiles/issues/166).

How long did it take to see both skills arrive? Where did you need help?
If the skill appeared in the picker but never reached the agent, mention
that separately. Include your OS and client versions. Leave out private
prompts, credentials and local paths.
