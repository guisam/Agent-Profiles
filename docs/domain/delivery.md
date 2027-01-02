# Delivery evidence

A delivery event records one server call. The source digest identifies the full startup context or invoked skill payload including dependencies. Response digests cover each framed message. Recovery pages can share a source digest with each other and with separate invocations. An event ID correlates a receipt with its call.

A match compares observed text to the corresponding receipt by byte length and SHA-256. Missing observation or an invalid receipt means unobserved. A mismatch needs a valid receipt and different observed bytes. Prepared pages alone cannot establish client reassembly, model context or compliance.

The [optional native hooks](https://github.com/guisam/Agent-Profiles/wiki/MCP-service#opt-in-to-native-startup-checks) check ordinary MCP resolve responses. Codex exposes a receipt. Claude Code and Gemini CLI expose an embedded digest. Check each recovery page separately. Only a receiver that assembles and compares the entire body can confirm that the complete sequence matched the source. Neither check authenticates the server.

Sources: src/delivery.ts (verifyDelivery), docs/mcp.md (Review delivery history).
