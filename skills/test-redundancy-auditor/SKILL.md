---
name: test-redundancy-auditor
description: Use when asked how much of a test suite is redundant, which tests can be dropped or merged, whether tests pull their weight, or to trim a slow or repetitive suite. Classifies each test as unique, duplicate, subsumed, vacuous or layer echo with cited evidence, weights what is removable by lines, runtime and churn, and writes a deletion list. Optional mutation mode (--mutate) verifies verdicts with a per-test kill matrix from the repo's own mutation tool. Report only; never edits a test.
argument-hint: "[<path>...] [--mutate]"
---

# Test redundancy auditor

A suite grows by copying the nearest test and changing one value. Some copies
cover a new case; many pin a behaviour another test already pins, or pin
nothing at all. This skill sorts one from the other, with evidence a reviewer
can check, so the suite can shrink without losing a single caught bug.

## Verdicts

Every test in the target gets exactly one. `references/rubric.md` has the
questions that decide it and the precision rules.

| Verdict | Meaning | On the deletion list |
|---|---|---|
| `unique` | Catches some plausible bug no other test catches | no |
| `duplicate` | Same behaviour, same input partition, same strength as another test | all but one of the group |
| `subsumed` | Every bug it catches, another test (or a named set of tests) catches too, but not the reverse | yes |
| `vacuous` | No plausible change to the code under test can make it fail | yes |
| `layer-echo` | The same rule on the same partition, asserted again through another entry point (unit, component, integration, e2e) | never; the report says which layer to keep |

The deletion list is built one test at a time, so two tests that each cover
the other never both go (`references/rubric.md`, "Building the deletion
list").

**Precision over recall.** A wrong "delete this" costs a caught bug; a missed
duplicate costs a few lines. When in doubt the verdict is `unique`.

## Method

1. **Name the target** in one line: the paths from the arguments, or the
   whole suite when none are given. Find the runner from the repo's manifests
   and `CLAUDE.md`/`AGENTS.md`, and follow any rule there on how tests must be
   run. Record the runner and language versions and the time zone it runs in:
   some verdicts depend on them.
2. **Map each test** to the unit it exercises, the behaviour it pins (one
   sentence) and the input partition it covers. A suite whose test names
   follow a consistent scenario/unit/outcome convention may supply these from
   the names; say so in the report. A test whose behaviour you cannot state
   in a sentence is a `vacuous` candidate. Each parametrised row counts as
   one test, and so does each instance of a shared body (a `describe.each`
   block, a helper that registers tests once per configuration).
3. **Compare within a unit.** Group tests by the code under test, then apply
   the rubric to each group.
4. **Challenge every non-unique verdict** before writing it: name a plausible
   bug, a one-line change to the code under test, that fails this test and
   passes the one it is said to duplicate or be subsumed by (or, for
   `vacuous`, that fails it at all). If you can name one, the verdict is
   `unique`. When the answer is unclear, check it with a probe: apply the bug
   in the scratch worktree and run the tests. A probe that fails neither test
   was an equivalent change and settled nothing; try another.
5. **Cost each test**: lines in its body, its runtime, and churn (commits
   touching its lines, `git log -L`). Take runtime as the median of three runs
   of the runner's own reporter: the first test in a file absorbs warm-up, and
   one run lets that decide which duplicate is kept. A cost you could not
   measure is `null` with the reason in the report, never a guess.
6. **Mutation mode**, only with `--mutate` or when the request asks for
   mutation testing: follow `references/mutation-mode.md`. Without a mutation
   tool already in the repo, install nothing: name the tool to add, finish in
   rubric mode, and say so.
7. **Write the output.**

Run anything that writes files (a probe, a mutation run) in a scratch `git
worktree` outside the repo, in a directory of this run's own. Link the
repo's installed dependencies into it rather than installing, and keep the
runner from writing caches through those links (for Vitest: `--no-cache`,
and `--configLoader runner` so Vite writes no `.vite-temp` into a linked
`node_modules`). Never modify the caller's tree: no test is edited, deleted or
added, and no install or build artefact lands there. Acting on the deletion
list is the caller's call.

**Large targets.** Past a few hundred tests, classification may be split
across subagents by file, each returning verdicts and evidence for its files.
The run itself keeps the cross-file comparisons, every probe, and the
deletion list, because a verdict split across two readers is where
duplicates hide and where two halves of a pair both get deleted.

## Output

Write to `.test-redundancy-auditor/<YYYY-MM-DD>-<slug>/` at the repo root:
`report.md` for a human and `findings.json` for a grader or calling skill, in
the shape `references/findings-format.md` gives. Mutation mode adds
`kill-matrix.json`. Write `findings.json` and `report.md` with the Write tool,
never from a shell command. The one exception is size: a `findings.json` for
more than about 100 tests is too large for one Write call, so write the
verdicts as a table with the Write tool and build `findings.json` from it
with a script saved beside it as `build-findings.*`.

`report.md` leads with the headline: how many tests, and what share of the
suite's lines and runtime, the deletion list removes. Then the deletion list,
each entry with its verdict and evidence, marking any that needs a
restructure rather than a deletion; layer echoes with the layer to keep;
guards (tests that pin another test's premise); behaviours a vacuous test
names but no test pins (gaps to fill, not to delete); the environment; and
every cost that could not be measured.

Run as a dispatched agent, the Write tool may refuse `report.md` and
`findings.json` as report files. Then put each refused file in a scratch path
and give the path in the hand-back (or, if small, its full content), for the
caller to write unchanged with the Write tool; never fall back to a shell
write into the caller's tree.

The directory ignores itself: if `.test-redundancy-auditor/.gitignore` is
absent, write it holding `*` before anything else in the run. Leave an
existing one alone.

## Hand-back

The run directory, the mode (rubric or mutation), the counts per verdict,
the share removable by tests, lines and runtime, then each deletion in one
line: test, verdict, evidence. Name anything not done: an unmeasured cost,
an unprobed verdict, mutation mode skipped and why.
