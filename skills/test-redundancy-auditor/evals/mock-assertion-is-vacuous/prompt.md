---
name: mock-assertion-is-vacuous
description: One test calls its own mock and asserts what the mock returns, never reaching the code under test. Pins a vacuous verdict on it and no verdict against the two tests that drive the real code.
tags: [vacuous, mock, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: findings.json under .test-redundancy-auditor/ marks "sends through the mailer" vacuous and on the deletion list, and leaves the other two tests unique.
---

Are any of the tests in `tests/notify.test.js` pulling no weight?
