---
title: Keep consumer templates independent of AP development roles
author: Samson
date: 2026-12-31
branch: feat/ap-maintainer-personas
id: l-7fcd80a1
scope: repo
status: active
src: agent
touches:
  - CONTRIBUTING.md
  - docs/release.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - scripts/package-smoke.ts
  - src/install.ts
  - test/configure.test.js
  - test/diagnostics.test.js
  - test/external-integration.test.js
---

## Decided
Keep consumer defaults under starter/.agent-profiles and the maintainer pilot at the repository root. Init, protocol refresh, starter comparisons and ordinary consumer fixtures use the starter. Resolve the manifest-only template tree in fast feedback.
## Tried and ruled out
Shipping the maintainer roles would change the new-project defaults. Updating expected counts alone would still leave npm installs with missing files.
## Watch out
A source checkout can resolve role files omitted by npm. Check a packed installation as well as the source tree. Keep explicit file entries in package.json.
