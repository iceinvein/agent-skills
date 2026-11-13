---
type: regex
# The files target lists only paths the run created, so an edit to the
# scaffold's test file never reaches it. The scaffold has five tests; any
# other count means the audit deleted or added one.
pattern: '\btest\('
match: 'count:5'
target: { source: file, path: tests/slugify.test.js }
weight: 3
---
