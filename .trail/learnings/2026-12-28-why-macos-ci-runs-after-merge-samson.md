---
title: Why macOS CI runs after merge or on demand
author: Samson
date: 2026-12-28
branch: ci/skip-macos-on-pr
id: l-a2e465f9
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
---

## Decided
In .github/workflows/ci.yml reserve macOS for main, tags and workflow_dispatch because GitHub repeatedly cancelled jobs before allocating a hosted Mac. Keep Linux and Windows PR checks and the macOS test and package steps intact.
## Tried and ruled out
Rerunning the same optional job on PRs repeatedly consumed queue time. Splitting macOS checks would request more of the scarce runner pool.
## Watch out
Use manual dispatch for branch-specific macOS validation. A runner acquisition cancellation does not mean a test ran and failed.
