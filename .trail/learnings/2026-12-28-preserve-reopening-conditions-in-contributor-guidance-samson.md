---
title: Preserve reopening conditions in contributor guidance
author: Samson
date: 2026-12-28
branch: feat/contributor-workflow
id: l-ef89fc91
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/wiki/Maintain-init.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - src/contribution-guidance.ts
  - src/contributor-workflow.ts
  - test/contributor-workflow.test.js
---

## Decided
In src/contribution-guidance.ts, preserve exact compound names and title matches independent of body length. Show both ends of long comments and keep complete sanitized comments in JSON.
## Tried and ruled out
A 420-character prefix dropped the reopening condition in the pinned Pi example. Penalizing titles for long bodies let incidental question matches beat the explicit tool dependency.
## Watch out
The export cannot authenticate author roles. In src/contributor-workflow.ts use evidence hints as prompts for manual verification only. Keep the blind scenario answers out of packaged onboarding docs.
