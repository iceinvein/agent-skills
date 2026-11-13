# Rubric

Five questions per test, asked in this order. The first one that settles the
verdict settles it. The deletion list is built after every test has a
verdict, by the rule at the end.

## 1. Can it fail?

Name one plausible bug in the code under test that turns this test red. If
none exists, the verdict is `vacuous`. The usual shapes:

- It never calls the code under test: it calls a mock, a fixture builder or
  the test's own helper and asserts on that.
- It asserts only on values the test itself set up: a stub's canned return,
  or a mock's call log after calling the mock directly. A test that runs the
  code under test and then checks the mock was called with the right
  arguments can fail, and is not vacuous.
- Its expected value is computed by the code under test at test time
  (`expect(f(x)).toBe(f(x))`). A snapshot or an imported constant is not
  this: a regression still breaks it.
- It checks a getter, a type the compiler already checks, or the framework's
  own behaviour.
- Every assertion sits behind a branch the test never takes, or inside a
  callback that never runs.

A test that only checks that nothing throws can fail, so it is not vacuous on
that ground alone.

**Guards are not vacuous.** A test that pins another test's premise (the time
zone stub took effect, a fixture is in the state the next test needs, a test
helper still tells a bad case from a good one) catches no product bug, but it
is what stops other tests going silently vacuous. Its verdict is `unique`,
its evidence names the tests it guards, and the report lists it under guards.

If the behaviour a vacuous test was meant to pin is pinned by no other test,
the test is still `vacuous` (it catches nothing today), and the report lists
that behaviour as a gap.

## 2. What does it pin?

Write the behaviour in one sentence and the input partition it exercises: the
class of inputs the code treats alike, read from the code's own branches.
Boundaries are their own partitions even where the code has no branch at
them: the value on each side of a limit, empty, one, many, the first and
last element, a partial last page, the error path. The bugs that separate a
boundary test from its neighbours are often a wrong variable or operand
(`(page - 1) * (page - 1)` for `(page - 1) * perPage`), which a short probe
sweep misses; a boundary test is not compared under question 4 with tests
of other partitions.

**Catch-all branches are not one partition.** Inputs that share a branch only
because it is the leftover case (an `else`, a `default`, a `!== 401`) are
separate partitions when they are different kinds: a 404 and a 409 under
"not 401", a tenant-authored state and the built-in states an `else` was
written for. Narrowing the catch-all to the cases its author had in mind is a
plausible one-line bug, and it fails only the test of the kind left out.

## 3. Is the same rule asserted through another entry point?

A layer is the entry point a test drives: a function called directly, a
component or composable mounted, a request through the real HTTP or database
stack, a browser flow. A test of a caller that re-checks a rule its callee
owns, and the callee's own test on the same partition, are a `layer-echo`,
in both directions. The caller's test also proves the call is made, and the
callee's points at the fault when it breaks, so neither is redundant in the
way question 4 means. Report the pair, including a partner outside the
target, and recommend the layer to keep: the lowest layer that still proves
the wiring the higher one exists for. A layer echo never goes on the deletion
list, in either mode; consolidating layers is a design call for the caller.

## 4. Is another test through the same entry point as strong on the same partition?

For each other test through the same entry point, on the same unit and
partition, ask in both directions:

- Is there a plausible bug that fails A and passes B?
- Is there a plausible bug that fails B and passes A?

| A over B | B over A | Verdict for A |
|---|---|---|
| no | no | `duplicate` of B |
| no | yes | `subsumed` by B |
| yes | any | not redundant against B |

Settle every pair first. A set comes in only when no single test covers A:
if one test alone is as strong as A, the verdict is about that test, and
adding a second test to `of` turns a duplicate into a wrong `subsumed`.

A can be subsumed by a set of tests together, when every bug it catches
is caught by one of them. The set may include tests of a function the unit
delegates to, as long as every bug in either that fails A fails a test in the
set. Name every test in the set.

## 5. Otherwise

`unique`.

## Building the deletion list

A verdict says a test is covered by the others as they stand. Removing two
tests that each cover the other can lose a bug both caught, so the list is
built one test at a time, the same way in both modes:

1. Candidates are the `vacuous`, `duplicate` and `subsumed` tests, most
   costly first: runtime, but runtimes within the run-to-run noise count as
   equal; then lines. Between equal costs, the one with the less clear name
   goes first.
2. Take the next candidate. A `vacuous` test goes on the list. Any other goes
   on the list only if every bug it catches is still caught by a test not on
   the list: in rubric mode, the bugs named in its evidence; in mutation
   mode, its kill set. Otherwise its verdict becomes `unique`, with the bug
   it alone now catches as evidence.
3. Repeat until no candidates are left.

In a duplicate group of n tests this removes n - 1 and keeps the cheapest.
The counts in `findings.json` are taken after the list is built.

**Shared bodies.** A test that is one row of a `describe.each`, or one
instance of a helper that registers tests per configuration, often cannot be
deleted alone: acting on it means moving the body or narrowing the table.
Mark it as needing a restructure, and count its lines as freed only when every
instance sharing the body is on the list.

## Precision rules

- Before calling a test `duplicate` or `subsumed`, list every assertion it
  makes, the incidental ones included (a heading, a label, a second field
  checked on the way), and find each in the covering tests. An assertion
  only this test makes is a bug only this test catches.
- Every non-unique verdict carries evidence a reviewer can check: the test it
  duplicates, is subsumed by, or echoes, and the shared partition; or, for
  vacuous, why nothing can turn it red.
- A plausible bug is a one-line change a person could make by mistake: an
  off-by-one, a flipped comparison, a dropped or inserted condition or guard,
  a wrong field, variable or constant, a dropped call, a missing await. Not a
  rewrite of the function. A bug counts even when it shows up only as a
  throw from a later line.
- Same coverage is not redundancy. Two tests can run the same lines and
  assert different things.
- Similar shape is not redundancy. Look-alike tests on different edges of a
  range are each unique when a bug separates them.
- A verdict that holds only in this environment (this time zone, this
  runtime's formatting) says so in its evidence.
- When unsure, probe. If you cannot settle it, the verdict is `unique`.
