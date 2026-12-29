# Use grill-me in Claude Code and Codex through T3 Code

Try Matt Pocock’s [grill-me and grilling](https://github.com/mattpocock/skills/tree/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/productivity) in a disposable Windows project. Ask each client the same book-club question. You’ll verify that the one skill you select brings along its helper, without copying either body into the clients’ skill folders.

This walkthrough uses Agent Profiles (AP) 0.74.0 or later, Node 24, npm, Git, PowerShell 7.3+ with standard native argument passing, OpenSSH `ssh-keygen` and an existing T3 installation with both providers. Live calls use your provider accounts. The Gemini section checks AP routing separately.

## 1. Create a throwaway project

Open a **new PowerShell process** and keep it open. Use a fresh test account if your organization enforces a machine policy. These settings isolate the exercise from personal packages and approvals. Never use them to bypass a policy on an existing project. Stop if a command fails.

```powershell
$w = (New-Item -ItemType Directory (Join-Path $env:TEMP "ap-trial-$(New-Guid)")).FullName
Set-Location $w
$env:USERPROFILE = $env:HOME = $w
$env:AGENT_PROFILES_STORE = "$w/.agent-profiles/store"
$env:AGENT_PROFILES_TRUST = "$w/.agent-profiles/trust.yaml"
git init -q project
Set-Location project
npm init -y
npm install --save-dev --save-exact @guisam/agent-profiles@latest
npx --no -- agent-profiles --version
npx --no agent-profiles init --agent codex --agent claude --mcp
```

The installer creates a version 1 configuration. Leave T3 closed for this project until both servers are ready. The installer prints MCP instructions but doesn’t connect servers.

## 2. Inspect the original skills

Use a pinned checkout so a later upstream change won’t alter this exercise. This path also works when GitHub source refresh cannot retrieve raw files. The checkout preserves the original line endings.

```powershell
$rev = '6634aff3416b6cd9cc6ac825ab68349096ff35eb'
git clone --no-checkout https://github.com/mattpocock/skills.git ../source
git -C ../source -c core.autocrlf=false checkout $rev -- skills/productivity/grill-me skills/productivity/grilling
if ($LASTEXITCODE) { throw 'Could not check out the pinned skills' }
npx --no agent-profiles library preview ../source/skills/productivity --query grill-me --source-revision $rev
Get-Content ../source/skills/productivity/*/SKILL.md
Get-Content ../source/skills/productivity/*/agents/openai.yaml
```

Expect one match out of two skills. Both lack AP manifests. That is expected here. The shorter path creates local package metadata. Read all four files before continuing. The wrapper requests the Skill tool. The helper asks interview questions in rounds and requests subagents for fact finding. Decide whether that behavior is appropriate. The example question below needs no research. Stop if the files differ unexpectedly or request access you cannot accept.

## Shorter path with library prepare

Use this instead of steps 3 and 4 in a **new** trial. Keep the same isolated home and store. Follow step 2 to verify the source and read both skills.

```powershell
$url = "https://github.com/mattpocock/skills/tree/$rev/skills/productivity"
$prepare = @('library','prepare','../source/skills/productivity','grill-me',$url,'--starter','.')
npx --no agent-profiles @prepare
```

Check the store, both package fingerprints, capability warnings and the proposed v2 configuration. The URL labels the local collection. AP does not fetch it or prove its contents. The preview follows recognized Skill tool references. Check the entire source for dependencies it missed.

The source SHA-256 identifies the files inspected in step 2. Preparation prints separate package hashes because AP adds local metadata. For `--expect`, use only the final digest printed after `--apply --expect` in the preparation preview. It covers the proposed operation. If the preview changes, review it again.

```powershell
$digest = Read-Host 'Reviewed preview digest'
npx --no agent-profiles @prepare --apply --expect $digest
```

AP imports both local packages and makes them available to the starter **implementer** role. Substitute `implementer` for `planner` in the rollback example. This path keeps the sample profiles and roles. It does not create model-specific variations. Continue with **step 5** for human approval and locking, then **step 6** for registration. For step 7, replace the server-building script with:

```powershell
$settings = npx --no agent-profiles @agents --json | ConvertFrom-Json
$settings.mcpServers | ConvertTo-Json -Depth 6
```

Run this after step 6 defines `$agents`. Use the generated JSON in step 7 instead of building a second copy by hand. Review both commands and paths before adding them to T3. They refer to this machine’s Node, CLI, library and trust file. Regenerate after moving the project or changing installations. No signing key or skill body is included.

**Limits.** Omit `--starter .` for library-only import and suggested bindings. The starter option refuses edits, existing locks and adapters. Preparation supports plain `SKILL.md` with optional `agents/openai.yaml`. Use manual review and packaging for additional files, host settings or commands. AP assigns local version `0.0.1` under `@local-<owner>` and declares instruction delivery with `external-references`. If those declarations are unsuitable, stop. Existing versions with different bytes cannot be overwritten. Imports are separate immutable operations. After interruption, inspect `library list` and preview again before retrying.

## 3. Import two local packages

The namespace and version are local labels, not releases from Matt. Keep provenance alongside each original tree. Here `library publish` imports into the trial store only. The effect declaration does not grant permissions.

```powershell
foreach ($id in 'grilling','grill-me') {
  Copy-Item "../source/skills/productivity/$id" "../$id" -Recurse
  @"
schema_version: 1
package: { name: "@local-mattpocock/$id", version: "0.0.1", type: skill }
entrypoint: SKILL.md
behavior: { delivery: instruction, hosts: [], effects: [external-references] }
"@ | Set-Content "../$id/package.yaml" -Encoding utf8
  "Source: https://github.com/mattpocock/skills/tree/$rev/skills/productivity/$id" | Set-Content "../$id/PROVENANCE.md" -Encoding utf8
  npx --no agent-profiles library publish "../$id"
  if ($LASTEXITCODE) { throw "Import failed for $id" }
}
```

## 4. Make the dependency explicit

**Only in this new project**, replace the sample configuration below. For an existing project, preserve its roles and follow the [v1 migration guide](https://github.com/guisam/Agent-Profiles/blob/main/docs/migrations/config-v1-to-v2.md). Replace the example model IDs wherever used if yours differ. Both skills are available on demand. Only the wrapper needs a picker entry.

```powershell
@'
version: 2
default_profile: constrained
default_role: planner
models:
  gpt-6.3-astra: { profile: constrained }
  claude-haiku-5-5: { profile: constrained }
  gemini-3.8-flash: { profile: constrained }
families: {}
roles:
  planner:
    file: roles/planner.md
    skills: { required: [], available: [grill-me, grilling] }
skills:
  grill-me:
    package: "@local-mattpocock/grill-me"
    version: "0.0.1"
    requires: [grilling]
  grilling:
    package: "@local-mattpocock/grilling"
    version: "0.0.1"
'@ | Set-Content .agent-profiles/agents.yaml -Encoding utf8
'Interview before acting. Wait for confirmation.' | Set-Content .agent-profiles/roles/planner.md -Encoding utf8
```

## 5. Sign the reviewed versions and lock them

This trial uses a disposable, passphrase-free signing key outside the project. Never commit or reuse it. The policy requires a signature and permits the declared effect only within this isolated library namespace. Signing records your review. It cannot guarantee safe behavior. Use your own [trust policy and signers](https://github.com/guisam/Agent-Profiles/blob/main/docs/trust.md) for real projects.

```powershell
New-Item -ItemType Directory -Force "$w/.agent-profiles" | Out-Null
$key = Join-Path $w 'trial-key'
ssh-keygen -q -t ed25519 -N '' -f $key
if ($LASTEXITCODE) { throw 'Key creation failed' }
"trial $(Get-Content "$key.pub")" | Set-Content "$w/.agent-profiles/signers" -Encoding utf8
@'
version: 1
allowed_signers: signers
require_approval: true
principals: [trial]
namespaces: ["@local-mattpocock/*"]
effects: [external-references]
'@ | Set-Content $env:AGENT_PROFILES_TRUST -Encoding utf8
foreach ($id in 'grilling','grill-me') {
  npx --no agent-profiles library approve "@local-mattpocock/$id@0.0.1" --key $key --principal trial
  if ($LASTEXITCODE) { throw "Approval failed for $id" }
}
npx --no agent-profiles install --offline
```

Expect two approvals and a valid lock. A valid lock alone is insufficient. Without signed approvals, registration should refuse delivery.

## 6. Preview and register

```powershell
$agents = @('register','grill-me','--auto-route','--agent','codex:gpt-6.3-astra','--agent','claude:claude-haiku-5-5','--store',$env:AGENT_PROFILES_STORE)
npx --no agent-profiles @agents
```

Check that each client loads `grilling@0.0.1` before `grill-me@0.0.1`. Review the proposed files and server arguments. If correct, apply the registration.

```powershell
npx --no agent-profiles @agents --apply
npx --no agent-profiles doctor
```

Expect native entries under `.claude/skills` and `.agents/skills` and a Claude hook in `.claude/settings.local.json`. The hook runs the locally installed CLI to identify the model for each invocation. Doctor verifies setup, not live delivery.

## 7. Connect the trial project in T3

**Shorter path:** run the `$settings` commands from the shorter path now. Skip the manual server-building block below and continue at “Add the folder”.

Run this in the same shell to print two server definitions with absolute paths. This prints settings only.

```powershell
$root = (Get-Location).Path
$entry = Join-Path $root 'node_modules/@guisam/agent-profiles/dist/bin/agent-profiles.js'
$base = @($entry,'mcp','--root',$root,'--store',$env:AGENT_PROFILES_STORE)
$policy = @{ AGENT_PROFILES_TRUST = $env:AGENT_PROFILES_TRUST }
@{
  'agent-profiles' = @{ command='node'; args=$base; env=$policy }
  apinvoke = @{ command='node'; args=($base + @('--host','auto','--invoke-skill','grill-me')); env=$policy }
} | ConvertTo-Json -Depth 5
```

Add the folder printed as `--root` to T3. Give the JSON to your T3 assistant with this request, or configure these two project MCP servers in T3 yourself.

> Configure these two MCP servers for the disposable project only. Show me any name conflicts first. Keep the exact store and trust paths for both. Leave global settings alone. Do not run any skills yet.

- **agent-profiles** supplies the project context at startup. It also exposes read-only library tools.
- **apinvoke** supplies just the approved entry point and its dependencies on request. It uses Codex turn metadata or the Claude hook.

Start fresh threads after configuration. A T3 process opened elsewhere does not automatically inherit this shell’s variables. If startup reports `mismatched-package`, stop. Verify which resolver ran, the store, trust path and lock. We reproduced this with a different copy of the same version in the default store. A new thread with the project MCP server connected fixed it. Do not replace the lock or weaken policy to silence this error.

## 8. Verify both clients

In a fresh thread for each provider, select `$grill-me` and try:

> Use $grill-me via the apinvoke MCP resolve tool. Our book club meets Saturday or Sunday. Both work equally well. Ask the first question with your recommendation. No research, delegation or changes.

Inspect the tool activity. Look for `apinvoke.resolve` with `{"skills":["grill-me"]}`, the helper followed by the wrapper, then `End of Agent Profiles skill: grill-me`. Expect a numbered question and a recommended day. A plausible reply alone cannot prove which instructions arrived. If the picker lags, retry after a few minutes. Test explicit invocation separately.

### Live check on December 27, 2026

Using npm 0.54.0 on Windows with Node 24 and the shorter setup above, both Codex (GPT-6.3 Astra) and Claude Code (Haiku 5.5) in T3 Code received the helper and wrapper in order. In fresh contexts, both also called the invocation server with this shorter request.

> Use $grill-me to decide between Saturday and Sunday for our book club. Both work equally well. Ask only the first question with your recommendation. No research, changes or delegation.

Both returned a numbered question and recommendation. These were text prompts. Picker visibility was not verified. This trial used the same skill versions on both models. This historical run does not verify newer releases.

### Optional Gemini CLI check

```powershell
npx --no agent-profiles register grill-me --agent gemini:gemini-3.8-flash --store $env:AGENT_PROFILES_STORE
npx --no agent-profiles resolve --host gemini --identity-source user --model gemini-3.8-flash --skill grill-me
```

The first command previews registration. Repeat it with `--apply` after review. The second checks AP resolution only. For Gemini CLI, configure its own printed fixed-model server with the trial trust path. Keep the shared T3 server unchanged. A model switch requires a new Gemini binding. [Gemini setup](https://github.com/guisam/Agent-Profiles/wiki/Skill-library#resolve-skills-in-gemini-cli)

## 9. Check updates and clean up

```powershell
npx --no agent-profiles outdated --upstream
npx --no agent-profiles update skills.grilling pin:0.0.1 --role planner --model gpt-6.3-astra --host codex
```

The second command previews keeping this helper version for one model. On a fresh trial expect no content change. After an update, use the previous reviewed version to roll back. Review the diff. If you intend to change the pin, run the printed command with its digest yourself in an interactive terminal. The trial policy has no default signing key, so unattended apply refuses to write. To return to the shared rule, preview `inherit` instead of `pin:0.0.1` after an override exists. [Review upstream changes](https://github.com/guisam/Agent-Profiles/wiki/Skill-library#review-and-import-a-tracked-update)

Disconnect both trial MCP servers and close the test threads. Preview `npx --no agent-profiles unregister grill-me`, then repeat with `--apply` to remove the managed entries and invocation hook. Remove the disposable project from T3. Print `$w`, leave the directory, close this shell and delete only that trial folder, including its temporary private key. Never delete your normal AP home.
