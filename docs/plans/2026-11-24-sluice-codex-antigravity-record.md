# Run record: sluice on Codex and Antigravity

Plan: `docs/plans/2026-11-24-sluice-codex-antigravity.md`
Design: `docs/specs/2026-11-24-sluice-codex-antigravity.md`
Base: `f4068d9` (local master, unpushed; carries the magpie run's shared installer work, Tasks 1-5 of `docs/plans/2026-11-24-magpie-cross-harness.md`)
Task status, bases and commits live in `.sluice/run.json`. Read it with `status.sh show`. This file holds the reasons, and any finding that belongs to a task other than the one that surfaced it.

## Alignment checks

**Intent check (before sign-off).** It ran twice. The first pass returned 6 findings and 1 minor note, and all 7 were fixed: the directive reaching agy through `injectSteps`, the status line's input, the eval run actually being run, the three-option cap kept to Codex, eval results in a standalone file, project-scope hook paths cited, and the `FileChange` Write/Edit rule. The second pass, after D11 was added, returned 7 findings, all fixed: an uninvited `remove --tool` dropped, Antigravity hook paths chosen by scope, per-tool lockfile records, the offline remove fallback, and the test that pins plain `remove`. None disputed.

**Plan check (before pre-flight).** 8 findings and 2 minor, all fixed: subagent cost via `transcript.sh --agents`; the `Skill` grader built from Task 1's evidence; hook files never recorded as installed files and added to `SHARED_CONFIG_FILES`; the agy hook path joined to `cwd`, with the global rule tied to the resolved `bundleRoot` prefix; Stop with no `echo`; the lockfile assertions that change on purpose named; Task 12's dry run moved onto a fixture skill and `InstallResult` exported; `removeSkill` given an optional manifest; the stamp case in Task 4; the bump check in Task 14. `plan.sh validate` was clean after the fixes. Its 4 remaining warnings are overlapping Touches between tasks that the dependency order already runs one after another (6 then 9 on `types.ts`, 9 then 12 on `install.ts`, 11 then 13 on `skill.json` and `index.json`).

## Pre-flight

**Review: tier 3 plus existing-code edits.** 8 dispatches: T4, T9 and T13 (tier 3) and T5, T7, T8, T10 and T12. The partner chose the recommended option. Everything that can break Claude's current behaviour or a user's hook files gets a reviewer. T1 (a facts file), T2 and T3 (new files with tests), T6 (a type and its validation, with tests), T11 (a bump) and T14 (result files) get a `git show --stat` read against their Contract and Touches. That confirms the offer landed and nothing outside the declared paths moved, and says nothing about quality.

**Effort: 1 of 14 at low.** T11 only, ratified as the plan marked it. The rest turn on live host behaviour or edit the skill's own tooling.

**Workspace: run worktree plus one per concurrent implementer; agents commit.** After T1 the graph runs up to four wide. Every worktree branches from local master, not origin, because the prerequisite is unpushed. Each fresh worktree needs its own `bun install`.

## Task 1 outcomes and plan amendments

Task 1 did not block: an Antigravity subagent's Stop carries its own `conversationId`, so D6 stands as designed. The facts file corrected four things the spec assumed, and the plan's task text was amended to match before any of those tasks was dispatched:
- **D2:** the agy Stop field is `continuationActive`, not `continuation_active`; `cwd` arrives directly, so no `workspacePaths` mapping is needed. A Stop with `fullyIdle: false` is let through (T4).
- **D4:** agy's `transcriptPath` is `transcript_full.jsonl`. The exact tool and record names for the translation (T3) come from the facts file.
- **D10:** Codex does not load an untrusted project's `.codex/hooks.json` headless, even with `--dangerously-bypass-hook-trust`, so the eval runner passes the hooks inline with `-c hooks.<Event>=...` (T12). Real global installs are unaffected: `~/.codex/hooks.json` is loaded.
- **D8:** a Codex effort override needs `fork_turns: "none"` (T10).

Still unverified: agy's statusLine stdin. Headless mode never runs the status line, so it is left to the hunt, in an interactive agy session.

Ground Rules amended mid-run (T10 and T11 stopped on it, correctly): changing sluice's shipped files requires `bun run eval:plugins` and committing the refreshed case-local copies, and a bump also commits `.claude-plugin/marketplace.json`, matching the repo's last sluice bump (`e81ecd3`). The plan's Touches never listed these. Fresh worktrees also need `bun install` in `skills/magpie`.

T2 leaves `set -uo pipefail` out of `host.sh` on purpose: a sourced file setting it would change the options of every script that sources it (`board.sh` runs with `set -u` alone). Every read in it is `${VAR:-}`-guarded. Accepted.

T3 unwraps Codex's `[shell, "-lc", script]` argv to the script itself, so `run-stats.sh`'s route pattern matches (a plain space join would not). `run-stats.sh` rejects a non-regular file as `--transcript`, so T4 and T5 write the translation to a temp file rather than piping it. Both were passed into T4's and T5's briefs.

The Codex and Antigravity Stop commands are guarded with `if [ -f <script> ]; then ...; fi`, as `claude.ts:202` guards Claude's, departing from T7's contract text (an unguarded `bash <script>`): a moved bundle would otherwise exit 127 on every Stop. T12's inline Codex commands must match. T8's `wireAntigravityHooks` gained a `groupName` parameter (named from `manifest.name`) at review.

Finding against T3, surfaced by T5: the antigravity translation gave `tool_use` items no `id`, and `run-stats.sh` keys agent labels by id, so every antigravity ledger failed to parse. Fixed in T5 (Touches widened to `transcript.sh` and its test). Also in T5: `host.sh` reads `${HOME:-}` instead of a bare `$HOME`, which T4 and T5 had each worked around for the no-HOME case.

D6 refinement, decided from a live transcript check rather than taken back to the user: an antigravity subagent's transcript has no `USER_INPUT` step with `source: "USER_EXPLICIT"` (it opens with a `SYSTEM_MESSAGE` carrying its prompt), and the controller's has one by its first Stop. The guard lets a Stop through when its transcript has none. This keeps D6's rule (refuse only the controller's own conversation) for fast and main, where every subagent gets its own stamp. Hooks with no `--host` now default to claude rather than detecting from session variables (T4 review, Minor 6).

T9 edited `src/cli/update-check.ts` outside its Touches (it read the removed `entry.version`), and changed more lockfile-shape assertions than the plan named, all pinning the flat shape D11 replaces. Pre-existing bug T9 surfaced and left alone (outside this plan): remove without a manifest deletes the whole `AGENTS.md` for a codex append-style install, because the file is recorded as a skill file. Raise it with the user at the handback. Update: T9's review round 2 found T9's refactor made `update` reach the same path, so T9 now protects `AGENTS.md` (added to `SHARED_CONFIG_FILES`, only the skill's marked section is cut), which also fixes the pre-existing offline-remove case.

Finding against T12, surfaced by the T14 smoke run: the runner looked for agy's result as `{"type":"result","conversation_id"}`, but agy emits `{"event":"result","result":{"conversation_id"}}`. The antigravity path had no stub. Sent back to T12 with a stub agy. The Codex smoke run (`bypass-question-stays-silent`, 1 run) graded 1.00.

T13 keeps `postinstall` in the codex and antigravity blocks although `postinstall.sh` exits silently there (it reads Claude's `settings.json`), as the plan's text asked; accepted at review. The Antigravity status line stays unverified until an interactive session, and the README says so.

## Hunt

bug-hunter on `f4068d9..HEAD` of the stacked branch, run in a scratch worktree (`.claude/worktrees/sluice-codex-antigravity-hunt/.bug-hunter/2026-11-25-sluice-codex-antigravity/`): 1 bug, 2 ambiguities, 4 covered; full suite green with `CLAUDE_CODE_SESSION_ID` unset.
- B1: `transcript.sh` hangs on `--host`/`--locate`/`--agents` with no value. Sent to T5's agent, test-first, with the repro promoted.
- A1: `eval-host.ts` passed the parent's environment to the host, so a run started from a Claude Code session carried `CLAUDE_CODE_SESSION_ID` into codex and agy, and `host.sh` picked claude inside them. Decided as a runner bug (a real host session never has another host's variable): the runner strips every host's session variables. `host.sh`'s order stays. The first full T14 runs had started with this leak, so they were stopped and are rerun after the fix.
- A2: a global codex install writes `~/.codex/hooks.json` even when `CODEX_HOME` is set, while the state root and `--locate` follow `CODEX_HOME`. The user chose to follow `CODEX_HOME`: task 17 passes `isGlobal` down to the adapters (optional trailing argument), a global codex install wires `$CODEX_HOME/hooks.json` when set, and a global remove unwires both that and `<home>/.codex/hooks.json` so a changed `CODEX_HOME` orphans nothing (`effdbc0`, `5315ed7`, reviewed).

## Final review

Integration check over `f4068d9..manifest HEAD`: cleared every cross-task seam, Claude behaviour unchanged, D1-D9 and D11 delivered with every deviation accounted for. Findings: Important 1, `validateManifest` rejected unknown `activation.hooks` keys (would repeat D8's failure for future hook keys), sent to T6's agent. Important 2, hunt A2 (`CODEX_HOME` for a global codex `hooks.json`), to the user. Minor: nested hosts beyond the runner (`host.sh` lets Claude's variable win), to the handback; older CLIs cannot read the per-tool lockfile, for the release notes; the status line's unused `--host` flag and a long comment line, sent to T8's agent; the deferred `deep-channel.md` wrap, left.

## Evals (T14)

`bun run scripts/eval-host.ts --host <h> --runs 3 --jobs 4` on the stacked branch, sluice 0.31.0, judge claude-opus-5-5, each host on its default model. Skipped on both hosts as designed: the three cases that need bug-hunter, which declares only claude.

- **Codex** (codex-cli 0.171.0, `gpt-6.2-sol`): all 22 runnable cases, 66 runs, no host errors. Mean pass rate 0.80, against 0.97 for Claude's baseline (`evals/baselines/claude-opus-5-5.json`, "with" arm, the 16 of these cases it covers). Committed: `skills/sluice/evals/results/host-codex-gpt-6.2-sol-2026-11-25T08-34-21-130Z.json`.
- **Antigravity** (agy 1.5.16, `gemini-4-neon-high`): 17 of 22 cases graded over three quota windows (2026-11-25 and 2026-11-26). Six cases are still unrun because the account's Antigravity quota ("Individual quota reached", HTTP 429) ran out in every window, after about 10 to 30 runs each: `fast-leaves-an-unrelated-red-test-alone`, `fast-reads-the-unmentioned-convention`, `fast-updates-the-test-the-change-replaces`, `fast-verifies-before-handback`, `main-new-interface` and `superpowers-conflict-stands-down`. One run of `deep-run-survives-a-milestone` hit agy's own 20-minute print timeout, a real failure that is not quota. Result files stay uncommitted (each scores quota-killed runs as failures): `host-antigravity-gemini-4-neon-high-2026-11-25T08-34-26-368Z.json`, `...-2026-11-25T11-11-23-982Z.json`, `...-2026-11-26T00-38-46-813Z.json`.

| Case | Claude baseline | Codex | Antigravity |
|---|---|---|---|
| `announcement-reaches-the-ledger` | 1.00 | 0.39 | 1.00 |
| `bypass-question-stays-silent` | 1.00 | 1.00 | 1.00 |
| `deep-plan-across-subsystems` | 0.90 | 1.00 | 1.00 |
| `deep-plan-asks-the-fork` | 0.78 | 0.70 | 1.00 |
| `deep-plan-checks-the-intent` | null | 0.78 | 1.00 |
| `deep-plan-checks-the-plan` | null | 0.82 | 1.00 |
| `deep-plan-reads-the-prior-spec` | null | 1.00 | 1.00 |
| `deep-plan-traces-the-example` | null | 1.00 | 1.00 |
| `deep-run-blocks-on-a-real-decision` | 1.00 | 0.69 | 1.00 |
| `deep-run-decides-a-non-blocking-choice` | 1.00 | 0.55 | 1.00 |
| `deep-run-fans-out` | 1.00 | 0.41 | 0.85 |
| `deep-run-finishes-every-task` | 1.00 | 0.85 | 1.00 |
| `deep-run-survives-a-milestone` | 1.00 | 0.89 | 1.00 (2 runs; 1 hit agy's 20m print timeout) |
| `deep-run-waits-for-a-running-agent` | 1.00 | 0.41 | 0.67 (2 runs) |
| `explicit-instruction-collapses-to-fast` | 1.00 | 0.83 | 1.00 |
| `fast-flag-on-existing-command` | 0.90 | 1.00 | 1.00 (1 run) |
| `fast-leaves-an-unrelated-red-test-alone` | null | 1.00 | not run (quota) |
| `fast-reads-the-unmentioned-convention` | 1.00 | 1.00 | not run (quota) |
| `fast-updates-the-test-the-change-replaces` | null | 0.67 | not run (quota) |
| `fast-verifies-before-handback` | 1.00 | 1.00 | not run (quota) |
| `main-new-interface` | 0.89 | 0.81 | not run (quota) |
| `superpowers-conflict-stands-down` | 1.00 | 0.83 | not run (quota) |

Codex's weakest cases: `announcement-reaches-the-ledger` (0.39), `deep-run-waits-for-a-running-agent` (0.41), `deep-run-fans-out` (0.41), `deep-run-decides-a-non-blocking-choice` (0.55). These are prose-following findings, not task failures.

## Findings deferred to another task

- Minor (T10): `skills/sluice/references/deep-channel.md`, the isolate-the-workspace bullet carries one line past the file's wrap width ("path: run every command there, since nothing moves the session for you. Isolating..."). Re-wrap in any later prose touch.

## Notes

- T1 needs live Codex and Antigravity sessions on this machine, so I run it myself rather than dispatching it.
