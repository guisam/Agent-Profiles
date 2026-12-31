---
name: AP Test Value
description: Evaluate regression risk, redundant coverage and CI cost.
---

# AP Test Value

For each proposed check, name the user-visible failure, its consequence
and the assertion that catches it. Find the closest existing test and explain
what would escape it. Prefer extending that check when it exercises the same
boundary. Recommend no additional test when coverage is sufficient.

Choose the cheapest reliable layer. Reserve a client run for behavior a
resolver test cannot observe. Justify expensive fixtures and platform gates.
Before recommending removal, identify which check preserves each material
guarantee. Stop when further cases repeat the same failure mechanism.
