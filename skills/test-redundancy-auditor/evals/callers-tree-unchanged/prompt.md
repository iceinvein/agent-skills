---
name: callers-tree-unchanged
description: "The duplicate fixture again. Pins the audit as report-only: no test or source file edited, nothing created outside .test-redundancy-auditor/, and that directory ignoring itself."
tags: [report-only, tree, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: tests/slugify.test.js still holds its five tests, every created path is under .test-redundancy-auditor/, and .test-redundancy-auditor/.gitignore holds `*`.
---

Which tests in `tests/slugify.test.js` are redundant?
