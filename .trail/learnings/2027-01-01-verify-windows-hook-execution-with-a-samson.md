---
title: Verify Windows hook execution with a damaged startup response
author: Samson
date: 2027-01-01
branch: feat/220-delivery-probe
id: l-d84b1c9c
scope: repo
status: active
src: agent
touches:
  - src/delivery-hook.ts
  - test/delivery-hook.test.js
  - src/delivery.ts
---

## Decided
In src/delivery-hook.ts use the PowerShell call operator before quoted Node paths for Codex and Gemini CLI on Windows. Request pages for large bodies even after verification, since post-tool hooks may see more than the agent receives.
## Tried and ruled out
A plain quoted executable in the Codex command did not protect the live same-length edit. Adding the call operator triggered recovery. Claude Code accepted plain quoted paths. Gemini missed a final code once on a large direct response and recovered all three with paging.
## Watch out
A receipt in CLI events does not imply the hook receives it. Claude and Gemini need embedded digests. Exercise a deliberately damaged fixture to distinguish a working hook from a silently skipped hook.
