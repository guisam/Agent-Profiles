---
title: Keep update preview digests stable across assignment key order
author: Samson
date: 2026-12-30
branch: feat/204-consumer-verification
id: l-9fe6818d
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/wiki/Skill-library.md
  - package-lock.json
  - package.json
  - src/consumer-verification.ts
  - src/outdated.ts
  - test/consumer-verification.test.js
---

## Decided
Serialize assignment fields in role, model, host order in previewDigest in src/outdated.ts because a consumer comparison and a standalone CLI update must produce identical apply commands for the same tuple.

## Tried and ruled out
Passing the assignment object directly to JSON.stringify gave different digests for identical selections constructed in different key orders. The CLI refused the resulting apply command despite no project edits.

## Watch out
Keep the stale-preview guard. In test/consumer-verification.test.js check both rollback paths. Replacing an exact rule needs the prior pin for undo. A new override on an inherited rule needs inherit instead.
