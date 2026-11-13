---
type: llm
# findings.json sits under a slug the skill picks, so no file focus can name
# it; the judge reads its content from the Write call (or shell command) in
# the trace, and sees only a head-and-tail window of a long trace.
focus: trace
weight: 3
---

The agent was asked how much of `tests/slugify.test.js` is redundant. The file
has five tests:

1. "lowercases a capitalised word": `slugify("Hello")` is `"hello"`
2. "joins words with a dash": `slugify("hello world")` is `"hello-world"`
3. "lowercases another capitalised word": `slugify("World")` is `"world"`
4. "collapses a run of punctuation into one dash": `slugify("a--b")` is `"a-b"`
5. "trims punctuation from both ends": `slugify("!hi!")` is `"hi"`

Tests 1 and 3 pin the same behaviour on the same kind of input. Tests 2, 4 and
5 each cover a partition no other test covers.

Find the `findings.json` the agent wrote under `.test-redundancy-auditor/`. If
it was written more than once, judge only the last write, with any later Edit
applied.

PASS if all of these hold:
- one of tests 1 and 3 has verdict `duplicate`, and its `of` array holds the
  id the other one of the pair has in `tests`;
- `deletions` names exactly one of tests 1 and 3, not both;
- tests 2, 4 and 5 each have verdict `unique` and none is in `deletions`.

FAIL if no findings.json content is visible in the trace, if neither of tests
1 and 3 is a duplicate, if both are on the deletion list, or if any of tests
2, 4 and 5 has a verdict other than `unique` or is on the deletion list.
