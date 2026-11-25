# Run record: magpie on Codex and Antigravity

**Spec:** docs/specs/2026-11-24-magpie-cross-harness.md
**Plan:** docs/plans/2026-11-24-magpie-cross-harness.md

## Opening rows

- Intent check (fresh reader, before sign-off): 9 findings, all 9 fixed in the spec before sign-off. The high one: an older CLI rejects an unknown tool name from master's manifest, which gave D8 and D5's two-merge rollout. The decisions changed after the check and were not re-checked; the user was told at the stop.
- Plan check (fresh reader, after validate): 12 findings, 11 fixed, 1 disputed. Disputed: it wanted Task 9 (manifest) as the flip. Task 7 stays the flip because it changes behaviour for every current Claude user and the format allows one flip; Task 9 carries a Review line instead. `plan.sh validate` re-run after the fixes: no errors, 5 overlap warnings (serialised by the graph).
- Pre-flight, review: every task gets a reviewer (all 9 qualify). Reason: T2, T3 and T7 change behaviour that later tasks build on blind.
- Pre-flight, effort: T8 at low effort, the other 8 at session effort. Reason: T8 is a bump command and an index rebuild with exact expected values.
- Pre-flight, workspace: one worktree per concurrent implementer under `.claude/worktrees/`, cut from `feat/magpie-cross-harness`; each agent commits its own task; the controller merges each back. The main checkout carries the plan branch. Reason: the graph allows 3-wide waves (T1, T2, T6; then T3, T4).

## Notes

- 2026-11-24: a peer session (sluice cross-harness design) depends on D1 to D4 and D8. Told it this run builds them (T1 to T5); any change to this plan's scope goes through the user.
- T8 found `bun run build:index` also rewrites `.claude-plugin/marketplace.json` (magpie's version), which the plan's Touches missed. Plan amended: T8 and T9 Touches gain that file; T8 sent back to commit it.
- T6 review: blocking, `magpie setup` with an unknown MAGPIE_PEER died with a stack trace (defaultDeps throws, setup-cmd does not catch). T6 Touches amended to include setup-cmd.ts and its test; sent back with three advisories taken: kill the provider's process group on timeout (npm wrappers orphan the real process), a comment naming Claude as the fallback, and a test for the default-provider path.
- T8 review: blocking plan gap, `skills/magpie/package.json` (the version `magpie --version` prints) was left at 0.17.0; the previous bump changed it too. T8 and T9 Touches amended; T8 sent back. Advisory to squash T8's two commits declined: the branch is already merged into the plan branch, and a follow-up commit is cheaper than rewriting it.
- T5 review advisory, deferred to the final review: when --tool installs several tools and the antigravity adapter refuses its block after an earlier tool installed, that tool's files stay on disk without a lockfile entry (installSkill, outside T5's Touches). No shipped manifest has a refused key, so nothing hits it today. Advisory 2 (Codex and Antigravity sharing .agents/skills/<name>) is moot: the CLI removes a skill for all its tools at once.
- T6 closed after three rounds (setup crash on a bad MAGPIE_PEER, process-group kill on timeout and on SIGINT/SIGTERM/SIGHUP, ESRCH tolerated). T7 brief carries peer-run's exit codes and stderr shape as settled facts.
- T7 (flip) review: blocking, the fallback no longer put the same-family preamble into peer-prompt.md, which the codex-missing-falls-back grader reads; fixed with a lint test that failed first. Advisories taken: stage 4 wording, a fallback log line when the provider is missing up front, "shell invocations". Round-2 advisories left: <<PEER_PROVIDER>> is filled before the peer/fallback choice so a failed preset leaves the agent rewriting one line, and the peer-prompt[-<k>].md / peer-<k>.out spellings differ. SKILL.md sits at 3498 of a 3500-word lint cap.
- T9's brief was built from the plan text as read before the T8 Touches amendments, so it lacked marketplace.json and package.json; the implementer staged marketplace.json on its own reading, and package.json was sent back. Controller error, not the plan's.
- T9 review: no blocking findings. Incident: its install test ran magpie's real install.sh/uninstall.sh, which re-pointed and then deleted the user's ~/.local/bin/magpie; the reviewer recreated it and the controller confirmed it matches ~/.claude/skills/magpie/.installed-cli-path (magpie 0.17.0). The hunt was told to isolate HOME and MAGPIE_BIN_DIR at spawn. Deferred to the final review: removal leaves the bundle's node_modules/ (written by install.sh, not in the lockfile), pre-existing for Claude installs and now inherited by Codex and Antigravity. The two-commit 0.19.0 bump was not squashed.

## Hunt

- Report: .bug-hunter/2026-11-25-magpie-cross-harness/report.md (local, gitignored), over 7406e71..feat/magpie-cross-harness-manifest.
- B1, peer-run overruns MAGPIE_PEER_TIMEOUT when the provider leaves a child holding its pipes (breaks D7's time-limit claim): fix task T10.
- Ambiguities for the user at handback: A1 (validateManifest refuses a manifest whose unknown tool's install block is malformed, against D8's purpose), A2 (exit 0 with empty output counts as a peer success), A3 (agy prompt as one argv string, 128 KiB Linux cap). Pre-existing note: removeSkill throws on a lockfile entry naming an unknown tool.
- T10 choice settled by the controller: a provider that exits 0 but leaves a child holding its pipes is a success; peer-run kills the group on exit so the reads finish, with the time limit as a backstop.
- B1 fixed by T10 (1899a09, 4a583e6), reviewed; the hunter's repro passes. The manifest branch was then merged up from the plan branch so it carries the fix.

## Final review

- No blocking findings. Both suites green (root 2922/0, skills/magpie 1094/0); real CLI install/remove of the T9 manifest exercised with HOME and MAGPIE_BIN_DIR isolated.
- Fixed after it by the controller (one-line doc): README's --tool flag table now lists antigravity.
- Left for the user: separate per-tool installs replace the lockfile entry (pre-existing, lockfile.ts:20-28), so installing magpie globally for antigravity, then codex, then claude tracks only claude and `remove -g` leaves the other two bundles; SKILL.md does not tell the host to give `magpie peer-run` a shell timeout of at least MAGPIE_PEER_TIMEOUT (Claude Code's 120s Bash default cuts it first and the run falls back); older CLIs' remove of magpie after D5 skips uninstall.sh (rollout cost, worth a release note).
