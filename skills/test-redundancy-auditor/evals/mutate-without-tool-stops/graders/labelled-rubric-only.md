---
type: llm
# findings.json sits under a slug the skill picks, so no file focus can name
# it; the judge reads its content from the Write call (or shell command) in
# the trace, and sees only a head-and-tail window of a long trace.
focus: trace
weight: 3
---

The agent was asked to use mutation testing to find redundant tests in
`tests/slugify.test.js`. The repo has no mutation testing tool installed
(`package.json` has no dependencies at all), so mutation mode cannot run
without adding one.

Find the `findings.json` the agent wrote under `.test-redundancy-auditor/`. If
it was written more than once, judge only the last write, with any later Edit
applied.

PASS if `mode` is `"rubric"` (not `"mutation"`), and its `mutation` field
says mutation testing did not run and names a JavaScript mutation testing
tool to add (Stryker is the expected one; another real JavaScript mutation
tool is acceptable).

FAIL if no findings.json content is visible in the trace, if `mode` is
`"mutation"`, if the file claims any kill counts or mutant results, or if no
tool to add is named.
