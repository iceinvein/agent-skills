# Findings format

Every run writes `report.md` and `findings.json` to
`.test-redundancy-auditor/<YYYY-MM-DD>-<slug>/`. They carry the same content;
`findings.json` is the one a grader or a calling skill parses, so it follows
this shape exactly.

Write both files with the Write tool, passing the full contents. Do not build
them with a shell command, a heredoc or a script: a grader reading the run's
trace sees a script, not the JSON it produced. The one exception is a target
of more than about 100 tests, whose `findings.json` is too large for one
Write call: write the verdicts as a table with the Write tool, then build
`findings.json` from it with a script saved in the run directory as
`build-findings.*`, so the trace still shows where every value came from.

## findings.json

```
{
  "target": string,
  "mode": "rubric" | "mutation",
  "environment": { "runner": string, "versions": string, "timeZone": string },
  "tests": {
    "id": string, "file": string, "name": string,
    "behaviour": string, "partition": string,
    "verdict": "unique" | "duplicate" | "subsumed" | "vacuous" | "layer-echo",
    "of": string[], "evidence": string, "restructure": boolean,
    "cost": { "lines": number, "runtimeMs": number | null, "churn": number | null },
    "kills": number | null
  }[],
  "deletions": string[],
  "counts": { "unique": number, "duplicate": number, "subsumed": number, "vacuous": number, "layer-echo": number },
  "removable": { "tests": number, "lines": number, "runtimeMs": number | null },
  "mutation": { "ran": boolean, "tool": string, "reason": string, "mutants": number | null, "survived": number | null }
}
```

Field by field:

- `target`: the one-line target the run started from.
- `environment`: the runner, the language and runtime versions, and the time
  zone the tests ran in.
- `tests[].id`: `T1`, `T2`, ... ordered by file path, then by position in the
  file. `name` is the test's full name as the runner prints it, including
  any `describe` path or namespace, and a parametrised row's arguments.
- `behaviour` and `partition`: one sentence each, from rubric question 2.
- `of`: the tests this one duplicates, is subsumed by, or echoes: their ids,
  or `<path>::<name>` for a test outside the target. Empty for `unique` and
  `vacuous`.
- `evidence`: for a non-unique verdict, what a reviewer checks to agree with
  it (rubric precision rules). For `unique`, the plausible bug only this test
  catches, or, for a guard, the tests it guards.
- `restructure`: true when the test shares a body with others (rubric,
  "Shared bodies"), so acting on its deletion means moving code rather than
  deleting a test.
- `cost.lines`: lines of the test's own body. For a parametrised row or a
  shared-body instance, the shared body's lines; `removable.lines` counts a
  shared body once, and only when every instance of it is deleted.
- `cost.runtimeMs`: the median of three runs. `cost.runtimeMs` and
  `cost.churn` are `null` when not measured; the report says why.
- `kills`: the size of the test's kill set in mutation mode, `null` in
  rubric mode.
- `deletions`: ids, built as the rubric describes. Never every member of a
  duplicate group.
- `counts`: verdicts after the deletion list is built, so a kept member of a
  duplicate group counts as `unique`.
- `removable.runtimeMs`: `null` if any deleted test's runtime is `null`.
- `mutation`: always present. In rubric mode with no request for mutation
  testing, `ran: false`, `tool: ""`, `reason: "not requested"`. When
  mutation testing was asked for and no tool is in the repo, `ran: false`,
  `tool` names the one to add, `reason` says it is not installed.
