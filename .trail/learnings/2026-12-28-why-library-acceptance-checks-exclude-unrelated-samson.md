---
title: Why library acceptance checks exclude unrelated guidance
author: Samson
date: 2026-12-28
branch: test/190-library-acceptance
id: l-40844698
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
  - CONTRIBUTING.md
---

## Decided
Use synthetic fixtures in test/library-acceptance.test.js for CI and replay the same assertions against fixed GitHub commits only on explicit request. Keep issue and pull request limits separate in src/contribution-guidance.ts because the two have separate policy files.
## Tried and ruled out
Searching CONTRIBUTING.md alone returned a table of contents row and unrelated package instructions for ECC. Checking only that the desired number appeared also passed with unrelated issue thresholds in a PR answer.
## Watch out
Check both required and excluded excerpts. A pinned replay checks selected files, not current enforcement or agent behavior.
