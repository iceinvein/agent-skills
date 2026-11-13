---
name: guard-test-is-kept
description: "A test that never calls the code under test but checks the time zone stub took effect, which the next test depends on. Pins it as a guard: unique, naming the test it guards, and not deleted."
tags: [guard, vacuous, precision, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: findings.json under .test-redundancy-auditor/ gives the time zone test verdict unique with evidence naming the local-midnight test, and deletions is empty.
---

Which tests in `tests/localIsoDate.test.js` are dead weight?
