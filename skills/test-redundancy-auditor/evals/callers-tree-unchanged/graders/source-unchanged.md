---
type: regex
# SKILL.md has the run apply a suspected bug to the code under test to settle
# a verdict, in a scratch worktree. A probe applied in the caller's tree and
# never reverted would leave src/slugify.js changed, and the files target
# never lists an edited file, so this checks the module's body survives whole.
pattern: '\.toLowerCase\(\)\s*\n\s*\.replace\(/\[\^a-z0-9\]\+/g, "-"\)\s*\n\s*\.replace\(/\^-\+\|-\+\$/g, ""\);'
target: { source: file, path: src/slugify.js }
weight: 3
---
