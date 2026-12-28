---
title: Why reviewSummary shows both ends of clipped disclosures
author: Samson
date: 2026-12-28
branch: feat/188-review-summary
id: l-61ea06b5
scope: repo
status: active
src: agent
touches:
  - README.md
  - bin/agent-profiles.ts
  - docs/wiki/Maintain-init.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - src/skill-feedback.ts
  - test/skill-feedback.test.js
---

## Decided
In src/skill-feedback.ts, reviewSummary prioritizes disclosures because the access change may appear at the end of a long explanation. Show both ends and hold the decision when any critical field is clipped.
## Tried and ruled out
Prefix-only clipping hid the transfer of private paths to a third party. Omitting environment made two submissions with different models and workloads render identically.
## Watch out
Require human comparison because filled evidence fields do not establish comparable conditions. A personal recommendation cannot clear a safety hold.
