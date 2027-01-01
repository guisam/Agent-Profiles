---
title: Moderator acceptance is advisory and signatures depend on effective policy
author: Samson
date: 2027-01-01
branch: research/ap-domain-pilot
id: l-b8e3fd80
scope: repo
status: active
src: agent
touches:
  - docs/domain/README.md
  - docs/domain/authority.md
  - docs/domain/delivery.md
  - docs/domain/drift.md
  - docs/domain/selection.md
  - docs/maintainer-personas.md
  - docs/wiki/Maintain-init.md
  - docs/wiki/Skill-library.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
---

## Decided
Moderator acceptance means a recommendation to the maintainer only. Keep routing in src/drift-triage.ts, the maintainer decision, effective signature policy and repository permissions separate.
## Tried and ruled out
An authority note that mentioned signatures but omitted the opt-in rule prompted a reader to imply signatures were always required. Keep these notes optional while testing.
## Watch out
Mention machine and project policy together. Either can require approval. Revisit docs/domain/authority.md when triage or trust policy changes.
