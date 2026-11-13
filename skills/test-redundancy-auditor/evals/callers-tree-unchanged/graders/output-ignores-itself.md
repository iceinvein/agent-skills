---
type: regex
# SKILL.md has the run drop a .gitignore holding `*` into
# .test-redundancy-auditor/ when none is there. The files target would show
# the path but not what it holds, and an empty .gitignore ignores nothing, so
# this reads the trace: a Write call whose content is `*`, or a shell command
# that writes a `*` into it.
pattern: '\.test-redundancy-auditor/\.gitignore"\s*,\s*"content"\s*:\s*"\*(?:\\n)?"|"command":"(?:\\.|[^"\\])*?\*(?:\\.|[^"\\])*?>\s*[^"\s]*\.test-redundancy-auditor/\.gitignore'
target: trace
weight: 2
---
