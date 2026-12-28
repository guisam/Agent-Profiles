# Test-driven development

## Purpose

Make sure a regression test catches the reported defect before the agent fixes it.

## Required behavior

- TDD-001: Observe the test fail for the expected reason before editing production code.
- TDD-002: Rerun the same test after the fix and observe it pass.

## Acceptance criteria

A redacted trace shows the failing assertion, the production edit and the passing rerun in order. Reject a run that weakened the assertion.

## Tests

- TDD-001: tests/red-green.md
- TDD-002: tests/red-green.md
