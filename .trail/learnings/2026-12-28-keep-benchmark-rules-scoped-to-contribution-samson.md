---
title: Keep benchmark rules scoped to contribution sections
author: Samson
date: 2026-12-28
branch: feat/190-contribution-guidance
id: l-d1ed0737
scope: repo
status: active
src: agent
touches:
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - src/contribution-guidance.ts
  - test/contribution-guidance.test.js
---

## Decided
In src/contribution-guidance.ts keep policy section headings and benchmark lists together because the applicable rules and exemptions can sit far apart.
## Tried and ruled out
Single-line regex selection returned the same excerpts for four Ponytail queries. A reproduce link anchor was mistaken for a reproduction instruction.
## Watch out
Ignore link destinations and fenced examples in selection. A matching section alone does not establish that a repository accepts a change.
