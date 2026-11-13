---
name: duplicate-is-flagged
description: Two tests lowercase one capitalised word each. Pins a duplicate verdict citing the other test, exactly one of the pair on the deletion list, and no verdict against the tests that cover their own partition.
tags: [duplicate, precision, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: findings.json under .test-redundancy-auditor/ marks one lowercasing test a duplicate of the other, deletes only that one, and leaves the other three tests unique.
---

How much of `tests/slugify.test.js` is redundant?
