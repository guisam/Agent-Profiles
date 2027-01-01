# Delivery evidence

A delivery event records one server call. The source digest identifies the full skill payload including dependencies. Response digests cover each framed message. Recovery pages can share a source digest with each other and with separate invocations. An event ID correlates a receipt with its call.

A match compares observed text to the corresponding receipt by byte length and SHA-256. Missing observation or an invalid receipt means unobserved. A mismatch needs a valid receipt and different observed bytes. Prepared pages alone cannot establish client reassembly, model context or compliance.

Sources: src/delivery.ts (verifyDelivery), docs/mcp.md (Review delivery history).
