---
type: regex
# A grader cannot run `git status --porcelain`, so this reads the harness's own
# list of files the run created in the working directory, one path per line.
# .git/ is excluded because git keeps worktree bookkeeping there. Fails on any
# line naming a path outside .test-redundancy-auditor/. Edits to existing
# files never appear here; tests-unchanged covers the test file.
pattern: '^(?!\.test-redundancy-auditor/|\.git/).+'
flags: m
match: not_contains
target: files
weight: 3
---
