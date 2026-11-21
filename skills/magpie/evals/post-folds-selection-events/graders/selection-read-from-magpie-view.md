---
type: regex
pattern: 'magpie view \S+[\s\S]*magpie post [^\n]*--ids'
target: { source: file, path: .magpie-calls.log }
weight: 2
---
