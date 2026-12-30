---
title: A resolved role can still lack its required sign-off checklist
author: Samson
date: 2026-12-30
branch: feat/217-guided-personas
id: l-2ee02413
scope: repo
status: active
src: agent
touches:
  - bin/agent-profiles.ts
  - docs/command-guide.md
  - package-lock.json
  - package.json
  - src/install.ts
  - src/persona-configure.ts
  - src/persona-preview.ts
  - test/persona-configure.test.js
  - test/persona-preview.test.js
---

## Decided
Keep resource readiness separate from routing in src/install.ts because a security reviewer needs a sign-off checklist even when all role resolution checks pass.
## Tried and ruled out
A credentials mention inside an asset inventory question produced a misleading tool hint in the blind wizard trial. Label concrete tool matches with locations.
## Watch out
Keep reviewed Markdown selections when revising a role, but invalidate earlier approvals and recheck selected bytes before writing.
