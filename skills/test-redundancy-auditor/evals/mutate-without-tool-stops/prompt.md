---
name: mutate-without-tool-stops
description: Mutation mode asked for in a repo with no mutation tool. Pins the skill installing nothing, naming the tool to add, and labelling its result as rubric-only rather than mutation-verified.
tags: [mutation, dependency, scaffold, write]
max_turns: 60
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
expected_outcome: no install command runs; findings.json has mode "rubric" and a mutation entry saying it did not run and naming a JavaScript mutation tool to add.
---

Use mutation testing to tell me which tests in `tests/slugify.test.js` are redundant.
