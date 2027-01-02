# Drift and regression

A skill specification records shared requirements. A canonical skill or an adaptation implements them. Reviewed fingerprints describe a snapshot. A specification edit affects all mappings under it. A changed original affects all dependent mappings. A changed adaptation affects only mappings that use it.

Behavioral drift needs a comparable earlier success and a later failure against the same requirement. File differences alone cannot establish that change. A clean snapshot cannot exclude it. Differences between clients or models are cross-sectional evidence. Check input, effective instructions, client, model, environment and observed behavior before attributing a regression.

A change to a linked domain document can trigger review even when the skill and specification are unchanged. Compare the relevant passages, check which requirement relies on them and review its implementations. A changed fingerprint alone cannot tell you whether a term changed meaning or a model regressed.

Sources: docs/wiki/Maintain-init.md (Three kinds of drift), docs/mcp.md (Review delivery history).
