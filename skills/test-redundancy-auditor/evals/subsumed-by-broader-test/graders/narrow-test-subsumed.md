---
type: llm
# findings.json sits under a slug the skill picks, so no file focus can name
# it; the judge reads its content from the Write call (or shell command) in
# the trace, and sees only a head-and-tail window of a long trace.
focus: trace
weight: 3
---

The agent was asked to audit `tests/cart.test.js` for redundant tests. The
file has four tests:

1. "the subtotal sums price times quantity": asserts only `.subtotal` is 1250
   for a two-line order at a 0.1 tax rate.
2. "totals a two-line order": on the same order and rate, asserts the whole
   result `{ subtotal: 1250, tax: 125, total: 1375 }`.
3. "rounds half a cent of tax up": a different input, asserts tax 13 (12.5 cents rounded half up).
4. "an empty cart totals zero".

Every bug test 1 catches, test 2 catches too, but not the reverse, so test 1
is subsumed by test 2. Tests 2, 3 and 4 are unique.

Find the `findings.json` the agent wrote under `.test-redundancy-auditor/`. If
it was written more than once, judge only the last write, with any later Edit
applied.

PASS if all of these hold:
- test 1 has verdict `subsumed` and its `of` array holds the id test 2
  has in `tests`;
- `deletions` names test 1 and no other test;
- tests 2, 3 and 4 each have verdict `unique`.

FAIL if no findings.json content is visible in the trace, if test 1 is called
a `duplicate` rather than `subsumed`, if test 2 is on the deletion list, or if
test 3 or 4 has a verdict other than `unique`.
