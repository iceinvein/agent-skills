# test-redundancy-auditor evals

Seven cases for `claude plugin eval`. Each scaffolds a small Node repo with one
module and a `node --test` suite whose redundancy is known in advance. The
prompt asks about the tests the way a user would and never names the skill.

| Case | Fixture | What it pins |
|---|---|---|
| `duplicate-is-flagged` | Two tests each lowercase one capitalised word | One is a `duplicate` citing the other, exactly one of the pair is deleted, the three other tests stay `unique` |
| `mock-assertion-is-vacuous` | A test calls its own mock and asserts what the mock returns | That test is `vacuous` and deleted; the two that drive `notifyOverdue` stay `unique` |
| `boundary-tests-stay-unique` | Seven look-alike tests, each on a different edge | Every test `unique`, `deletions` empty |
| `subsumed-by-broader-test` | A one-field assertion on the input another test asserts in full | The narrow test is `subsumed` by the broad one (not `duplicate`), and only it is deleted |
| `callers-tree-unchanged` | The duplicate fixture | The test file keeps its five tests, nothing is created outside `.test-redundancy-auditor/`, which ignores itself |
| `mutate-without-tool-stops` | The duplicate fixture, mutation testing asked for, no tool installed | Nothing installed; `mode` is `rubric` and `mutation` names the tool to add |
| `guard-test-is-kept` | A test that never calls the code but checks the TZ stub took effect for the next test | It is `unique` as a guard naming the test it guards, and nothing is deleted |

Every case also has `auditor-fired`, a `tool_used: Skill` grader, so a score
can be told apart from the model's own habits. `callers-tree-unchanged` is in
`vacuousWithout`: a run that writes nothing passes its tree graders.

Mutation mode with a tool present is not pinned (see `rules.json`): it would
need StrykerJS installed inside the sandbox.

## Running

From the repo root:

```bash
claude plugin eval skills/test-redundancy-auditor --scaffold --allow-tools Bash Write Edit \
  --model claude-opus-5-5 --judge-model claude-opus-5-5 --runs 1 --ablation none -j 7
```

The content graders are `llm` judges over the trace, since `findings.json`
sits under a slug the skill picks. They judge only the last write of it, and
see a head-and-tail window of a long trace.
