# Mutation mode

The rubric's "plausible bug" is a mutant imagined one at a time. Mutation
mode generates them by the hundred and records which tests kill each one,
which turns "redundant" into a set comparison anyone can re-run.

A matrix covers only the mutants its tool knows how to make, so it proves
that a deletion is safe far better than it proves a test is removable. On a
real suite the greedy matrix list ran to over half the tests, against a
rubric list of a tenth, and almost every test only the matrix would delete
was one where the rubric had named a bug the tool has no operator for. Treat
the matrix as a check on the rubric's list, and as a source of candidates the
rubric then judges, not as the list.

## Find the tool

Use only a mutation tool the repo already declares (a dev dependency, a
config file, a CI step). Install nothing, in the caller's tree or anywhere
else. If there is none, write `mutation` in `findings.json` with `ran: false`,
the tool to add for the repo's language and the reason, set `mode` to
`"rubric"`, finish the rubric run, and say mutation mode did not run in the
hand-back.

| Language | Tool | Settings for a full kill matrix |
|---|---|---|
| JavaScript, TypeScript | StrykerJS | `coverageAnalysis: "perTest"`, `disableBail: true`, the `json` reporter; each mutant's `killedBy` lists test ids, resolved through `testFiles` |
| C# | Stryker.NET | `disable-bail`, `coverage-analysis: perTest`, the `json` reporter, same report schema; for TUnit or other Microsoft Testing Platform suites, `--test-runner mtp` |
| Java, Kotlin | PIT | `fullMutationMatrix=true` with the XML output; each mutation's `killingTests` |

Bail matters. By default a tool stops testing a mutant at the first test
that kills it, so the report names one killer per mutant and every other
test's kill set comes out too small: a test that catches bugs would read as
vacuous. Never build the matrix from a bailing run.

A tool that reports only killed or survived per mutant, not which tests
killed it, can still build the matrix: run it once per test under audit,
scoped with its own test filter. Say the number of runs and the expected time
before starting.

Tool quirks seen in the field:

- StrykerJS with Vitest: tests that stub the time zone or environment need
  `vitest.pool: "forks"` (a worker thread cannot change `TZ`); a Vite config
  that imports files outside the project needs `inPlace: true`, which is safe
  only because the run is in a scratch worktree.
- Stryker.NET: `mutate` line spans are character offsets, not line numbers,
  and a wrong span silently mutates nothing, so check the mutant count per
  file. In project mode it cannot mutate a project the test project reaches
  only indirectly. Safe Mode turns every mutant in a method into a
  `CompileError` when one mutation breaks compilation there; list those
  methods, because tests that target them have kill sets too small to judge.

## Run it

1. Work in this run's scratch `git worktree` outside the repo, so reports,
   sandboxes and caches never land in the caller's tree. Link the main
   checkout's installed dependencies into it rather than installing; if the
   tool itself must be fetched, it is not "already declared" and the run
   stops here.
2. Scope the mutants to the code the target tests exercise. Mutants in code
   no target test reaches say nothing about the target.
3. Run once and write `kill-matrix.json` to the run directory: for each test
   id, the ids of the mutants it kills.

Mutants that time out or error usually carry no killing tests. Leave them
out of the matrix and count them in the report. A test whose verdict would
change if those mutants counted keeps its rubric verdict, with the reason in
its evidence.

## Read the matrix

Let K(t) be the set of mutants test t kills. Compare tests through the same
entry point only; a cross-layer pair stays `layer-echo` (rubric question 3),
with the matrix noted in its evidence.

- K(t) is empty: `vacuous`, but only if every piece of code it exercises was
  in the mutated scope, none of it sat in a method lost to compile errors,
  and it is not a guard (rubric question 1). Otherwise the empty set means
  "not measured", and the rubric verdict stands.
- K(t) equals K(u): `duplicate` of u.
- K(t) is a strict subset of K(u): `subsumed` by u.
- K(t) is a subset of the union of several tests' sets, and of no single
  one: `subsumed` by that set.

Then build the deletion list one test at a time, as the rubric's "Building
the deletion list" says, checking each candidate's K against the tests
kept.

## When the matrix and the rubric disagree

- Rubric `unique`, matrix redundant: look at the bug the rubric named. If the
  tool has no operator that makes it, keep `unique` and say why in the
  evidence. Otherwise the matrix wins. A rubric verdict with no named bug
  behind it has nothing to defend it, and the matrix wins.
- Rubric redundant, matrix `unique`: the matrix wins, and the evidence names
  a mutant only this test kills.

Surviving mutants (killed by no test) are not this skill's finding, but count
them in the report: a suite where most mutants survive has a coverage
problem bigger than its redundancy.
