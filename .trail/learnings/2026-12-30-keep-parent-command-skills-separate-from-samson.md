---
title: Keep parent command skills separate from persona assignments
author: Samson
date: 2026-12-30
branch: feat/217-persona-preview
id: l-ae5dc72b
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
In src/persona-preview.ts keep parent commands separate because a shipping command loads its own skill before spawning three reviewers.
## Tried and ruled out
Matching all names overstates dependencies. One test persona mentioned a skill solely to explain that it runs in a separate session.
## Watch out
Preserve both source locations and retain unmatched personas for manual review.
