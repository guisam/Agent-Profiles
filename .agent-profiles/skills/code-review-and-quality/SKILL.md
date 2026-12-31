---
name: Code Review and Quality
description: Review concrete risks across five dimensions.
---

# Code Review and Quality

Follow a realistic input from the changed entry point to its observable
result. Check correctness against the requirement, readability of the decision
path, ownership across modules, security at trust boundaries and performance
on frequently executed paths. Focus findings on demonstrated impact.

For AP changes, check whether a denied skill could load, a role switch could
retain stale context or a report could overstate what a client received.
Select relevant checks only. Confirm that regression evidence would fail on
the faulty behavior. Avoid speculative redesigns and style-only blockers.
