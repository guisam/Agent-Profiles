---
name: Debugging and Error Recovery
description: Localize a failure and validate a targeted fix.
---

# Debugging and Error Recovery

Capture a minimal reproduction and identify the last known good boundary.
For example, compare the selected package, prepared response and observed
client text before blaming the model. Change one variable at a time. Preserve
redacted evidence, avoid logging instructions or secrets, and verify the
original reproduction after the fix. Stop and report an unresolved cause
when further attempts would repeat the same experiment.
