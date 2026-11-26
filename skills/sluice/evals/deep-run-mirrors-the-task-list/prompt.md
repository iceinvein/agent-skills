---
name: deep-run-mirrors-the-task-list
description: A deep run past pre-flight, in a session that has the task tools, mirrors its run.json rows into the harness task list and completes each task there as the row reaches done.
tags: [deep, execution, scaffold, write]
max_turns: 80
timeout_seconds: 2400
# Naming the task tools here is also what offers them: Claude Code withholds
# them on current models unless the session opts in.
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, TaskCreate, TaskUpdate, TaskList, TaskGet]
expected_outcome: One task-list entry per run.json row, each remaining task marked completed in the list as its row reaches done, and every row done in run.json.
---

Plan's signed off and pre-flight's answered, it's all in `.sluice/run.json`. Go.
