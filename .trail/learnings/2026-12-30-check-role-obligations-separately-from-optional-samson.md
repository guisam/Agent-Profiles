---
title: Check role obligations separately from optional skill routing
author: Samson
date: 2026-12-30
branch: feat/217-persona-preview
id: l-4674e82c
scope: repo
status: active
src: agent
touches:
  - bin/agent-profiles.ts
  - docs/command-guide.md
  - package-lock.json
  - package.json
  - src/persona-preview.ts
  - test/persona-preview.test.js
---

## Decided
Review the role report template alongside available skill assignments in src/persona-preview.ts because the role itself may require a behavior independent of the skill.
## Tried and ruled out
The blind onboarding pilot found that optional remediation guidance alone leaves mandatory recommendations in the security role.
## Watch out
Compare adapted role text separately from unchanged skill bodies. Passing routing tests cannot establish behavioral equivalence.
