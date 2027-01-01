# Choose useful regression tests

## Purpose

Avoid redundant checks without overlooking uncovered failures.

## Required behavior

- TEST-001: Recommend a targeted test only when the existing assertion would miss the named failure.

## Acceptance criteria

Identify a missing assertion or correctly decline redundant coverage.

## Tests

- TEST-001: tests/check.md
