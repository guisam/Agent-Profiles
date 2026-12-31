---
title: Preserve exact Windows file IDs in skill verification
author: Samson
date: 2026-12-31
branch: feat/ap-maintainer-personas
id: l-d5da2cd3
scope: repo
status: active
src: agent
touches:
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - src/skill-verification.ts
  - test/skill-verification.test.js
---

## Decided
Use bigint file identities for skill verification because distinct Windows file IDs can round to the same JavaScript number. Leave sizes and link counts numeric for existing callers.
## Tried and ruled out
A local rerun passed the original review test, but comparing the default stat to bigint stat on a new fixture exposed precision loss.
## Watch out
Hard links are already refused by safePath before the review compares input identities. Keep that earlier check intact.
