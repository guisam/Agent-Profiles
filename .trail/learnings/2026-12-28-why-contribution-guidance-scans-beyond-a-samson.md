---
title: Why contribution guidance scans beyond a scope index
author: Samson
date: 2026-12-28
branch: feat/190-contribution-guidance
id: l-0e2e564e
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
  - skills/ap-author-skill/SKILL.md
---

## Decided
Scan decision directories directly in src/contribution-guidance.ts because a repository scope index can omit newer decisions. Weight distinctive words and discount long templates.
## Tried and ruled out
Following the index alone missed two grilling decisions. Raw overlap ranked a long unrelated issue above a concise background-check decision.
## Watch out
Different wording can still retrieve the wrong issue. Show the matched words and avoid treating a match or a closed state as a verdict. Normalize CRLF because Windows checkouts otherwise lose the rationale after a heading.
