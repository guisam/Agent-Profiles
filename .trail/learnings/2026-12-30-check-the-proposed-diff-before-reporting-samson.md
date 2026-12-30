---
title: Check the proposed diff before reporting contributor verification
author: Samson
date: 2026-12-30
branch: feat/183-trusted-verification
id: l-53c9c571
scope: repo
status: active
src: agent
touches:
  - bin/agent-profiles.ts
  - docs/wiki/Maintain-init.md
  - docs/workflows/skill-submission.yml
  - package-lock.json
  - package.json
  - skills/ap-author-skill/SKILL.md
  - src/implementation-review.ts
  - src/implementation-verification.ts
  - src/submission-review.ts
  - test/submission-review.test.js
---

## Decided
Inspect the actual candidate diff before claiming a fix. Use a novel fixture when the contributor guide contains the solution.
## Tried and ruled out
Two blind contributors saw passing checks after failed PowerShell writes. Verification checks the files present and cannot tell whether an intended edit landed.
## Watch out
An empty changeFindings array says nothing about the size of the diff. Automated checks do not prove behavior or grant approval.
