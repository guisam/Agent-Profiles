---
name: Test-Driven Development
description: Run a requested red-green-refactor cycle for one agreed behavior.
---

# Test-Driven Development

Use the existing test runner. Select a consequential failure and the smallest
assertion that exposes it. Run it first and confirm it fails for the expected
reason. If it passes, investigate existing coverage before adding cases.
When implementation is in scope, make the smallest fix and rerun the check.
Otherwise report the failing evidence and stop. Refactor only where useful,
then rerun affected tests. Do not invent additional requirements.
