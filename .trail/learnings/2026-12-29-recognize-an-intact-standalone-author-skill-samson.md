---
title: Recognize an intact standalone author skill before project initialization
author: Samson
date: 2026-12-29
branch: feat/spec-bootstrap
id: l-502c5892
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - README.md
  - docs/wiki/Maintain-init.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - skills/ap-author-skill/SKILL.md
  - src/install.ts
  - src/maintain.ts
  - src/status-skill.ts
---

## Decided
In src/install.ts, use isStandaloneAuthorInstall to recognize the sole author ownership record with all expected managed files matching their recorded hashes.
## Tried and ruled out
The packed CLI reproduced a missing agents.yaml error because maintain author-skill creates its ownership directory before project initialization. Moving the record aside by hand was only a test workaround.
## Watch out
Do not treat arbitrary nonempty directories as clean installations. Compare file bytes to the installed record rather than the latest package to allow upgrades.
