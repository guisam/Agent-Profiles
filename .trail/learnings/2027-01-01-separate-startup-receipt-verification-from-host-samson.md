---
title: Separate startup receipt verification from host preview and model behavior
author: Samson
date: 2027-01-01
branch: feat/220-delivery-probe
id: l-4b47609f
scope: repo
status: active
src: agent
touches:
  - docs/mcp.md
  - docs/wiki/MCP-service.md
  - src/delivery.ts
  - src/mcp.ts
  - test/mcp.test.js
---

## Decided
In src/delivery.ts distinguish the response receiveContext verified from the message the host later renders. Use recovery tokens for visible previews and a receipt-aware receiver to detect same-length edits.
## Tried and ruled out
A full text match anywhere in a Claude Code 2.1.358 event was misleading. The raw tool result contained the complete 55 KB body while the message carried a persisted-output preview. All three tested CLIs echoed an edited middle code despite a valid final marker.
## Watch out
The recovery experiment explicitly asked clients to resolve. It does not prove automatic bootstrap or model compliance. The temporary receiver checked bytes before forwarding to the CLI. A client may transform the text afterward.
