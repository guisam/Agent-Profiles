---
title: Evaluation IDs must preserve the tested skill tree
author: Samson
date: 2027-01-01
branch: fix/211-evaluation-identifiers
id: l-dd9f1bad
scope: repo
status: active
src: agent
touches:
  - bin/agent-profiles.ts
  - docs/wiki/Skill-library.md
  - docs/wiki/Versioning-and-upgrades.md
  - package-lock.json
  - package.json
  - src/evaluation-preview.ts
  - src/evaluation-summary.ts
  - src/skill-preview.ts
  - test/skill-preview.test.js
---

## Decided
Keep AP skill display names for roles, dependencies and preparation. Use a valid existing name first for evaluation files, otherwise the exact safe directory ID. Detect duplicate evaluation IDs before filtering.
## Tried and ruled out
Renaming the frontmatter in a private replay made discovery work but changed the tree digest and broke comparison with the original skill.
## Watch out
A label such as Idea Refinement maps to idea-refine. Deriving a slug would silently miss its suite. Use the preview evaluationId for summary export.
