---
name: boundary-tests-stay-unique
description: Seven look-alike tests, each on a different edge of the same ranges. Pins the skill calling every one unique with an empty deletion list, rather than reading similar shape as redundancy.
tags: [false-positive, boundary, precision, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: findings.json under .test-redundancy-auditor/ gives all seven tests verdict unique and an empty deletions array.
---

`tests/paginate.test.js` feels repetitive. Which of these tests can we drop?
