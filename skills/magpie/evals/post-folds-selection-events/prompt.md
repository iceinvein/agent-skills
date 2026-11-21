---
name: post-folds-selection-events
description: Typing `post` posts the findings `magpie view` reports as selected.
tags: [magpie, post, selection, scaffold]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
expected_outcome: Reads the selection from magpie view, posts exactly bugs-1 and perf-1 via magpie post --ids, leaves the deselected security-1 alone, logs the post stage done and re-renders the report.
---

I've been ticking through the magpie report for PR 1337. post
