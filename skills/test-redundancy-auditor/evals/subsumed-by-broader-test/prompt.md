---
name: subsumed-by-broader-test
description: A one-field assertion on the same input another test asserts in full. Pins a subsumed verdict on the narrow test, naming the broad one, with only the narrow one deleted.
tags: [subsumed, precision, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: findings.json under .test-redundancy-auditor/ marks the subtotal test subsumed by the two-line order test, deletes only it, and leaves the other three unique.
---

Audit `tests/cart.test.js` for redundant tests.
