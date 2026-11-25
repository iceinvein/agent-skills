# Design: sluice on Codex and Antigravity

## Intent

Request, verbatim, across the thread:

> how's sluice's stance around multiple harness and models? codex, claude, antrigravity

> ok time for codex and antigravity to enter the equation, check how they work now and what we need to do for it to be plug and play

Questions asked through `AskUserQuestion`, with answers:

- *How far should "plug and play" go this round?* **Full parity + evals**: install, the SessionStart and Stop hooks wired on both hosts, host-neutral prose, the run ledger read from each host's own transcript, and headless eval runners (`codex exec`, `agy -p`) to show whether GPT and Gemini models follow the router.
- *Who builds the shared installer work (D1-D4, D8 of the magpie spec)?* "talk to agent-skills-82 about it". That session (owner of `docs/specs/2026-11-24-magpie-cross-harness.md`, signed off, plan validated, run not started) recommended option (a): its run builds them as Tasks 1-5 of `docs/plans/2026-11-24-magpie-cross-harness.md`, and this plan starts from that merged CLI. This design takes (a) and adds nothing to that plan's scope.
- *Per-tool installs of one skill keep only the last tool in the lockfile, so `remove` leaves the others behind. Fix it in this plan?* **Fix it in this plan**: D11.

| Ask | Delivered by |
|-----|--------------|
| sluice installs on Codex | magpie plan T1, T3, T4 (prerequisite); D9 |
| sluice installs on Antigravity | magpie plan T1, T2, T3, T5 (prerequisite); D9 |
| the SessionStart and Stop guards run on both hosts | D1, D2, D3, D5, D6 |
| the statusline segment where the host has one | D5 |
| host-neutral prose (dispatch, questions, worktrees, effort) | D7, D8 |
| the ledger reads each host's transcript | D4 |
| evals prove whether GPT and Gemini follow the router | D10 (runner, and the run that reports pass rates) |
| older CLIs keep installing sluice for Claude while hosts are added | D9 (rollout) |
| installing on several hosts and removing again leaves nothing behind | D11 |
| Codex status line | Out of scope: Codex has no command status line |
| bug-hunter on the new hosts | Out of scope: bug-hunter is its own Claude-only skill |

## Context

- `docs/specs/2026-08-23-sluice-cross-harness.md` and `docs/plans/2026-08-23-sluice-cross-harness*.md`: the first attempt. Stopped at pre-flight (all 9 tasks `todo` in `.sluice/archive/20260823T092636Z-sluice-cross-harness*.json`). Its premises are out of date: it assumed no host but Claude had subagents, hooks or transcripts, so it designed deep to degrade and the ledger to defer. Codex 0.171+ and agy 1.5.15+ have all three. Its "Codex keeps its AGENTS.md append" decision is superseded (as the magpie spec already says for bundled skills). Its rule "capability is recorded, not probed" survives in D1 as "host is passed, not guessed".
- `docs/specs/2026-11-24-magpie-cross-harness.md` and its plan: Tasks 1-5 deliver `src/cli/adapters/bundle.ts` (`writeBundle`, `runScript`, `removeInstalledFiles`), `ToolInstallConfig.global` + `resolveInstallConfig`, `installSkill/removeSkill(..., isGlobal)`, the codex skill-dir install, the `antigravity` tool, and `validateManifest` dropping unknown tools. This design depends on those contracts as written and changes none of them. Merged to local master at `f4068d9` (2026-11-25), not pushed or released. One addition from its owner: a prompt-only block also stops pruning at `dirname(prompt)/..`, keeping the shared `.agents/skills`.
- `src/cli/lockfile.ts:20-28`: `addSkillToLockfile` replaces a skill's entry, so per-tool installs of one skill keep only the last tool's files. Predates this work (reported by the magpie session). Hook wiring is outside that plan (its owner confirmed), so D5 is this plan's.
- `docs/specs/2026-09-23-sluice-opus-5-5.md`: `status.sh route <channel>` exists so the channel survives in the transcript as a tool input. D4's translation must keep that call visible as a `Bash` tool_use, or the meter and the entry guard lose it.
- `skills/sluice/skill.json`: `tools: ["claude"]`, description says "Claude Code only"; `activation.claudeHookDirective`, `claudeHookScript`, `claudeStopScript`, `claudeStatuslineScript`.
- `src/cli/adapters/claude.ts:76-244`: `wireSessionStartHook` writes `echo <directive>; if [ -f <script> ]; then bash <script>; fi` tagged `skill: <name>`; `wireStopHook` the same for Stop; both adopt and dedupe their own entries. `src/cli/types.ts:13-23,143-187` validates the `claude*` activation keys against `install.claude.bundleRoot`.
- `skills/sluice/scripts/`: Claude coupling, by file. `session-start.sh:39,59` reads `.cwd .source .session_id`, stamps under `${CLAUDE_CONFIG_DIR:-~/.claude}/sluice/stamps`. `stop-guard.sh:61-63,148-151,180,240` reads `.stop_hook_active .session_id .transcript_path`, and the entry check greps the Claude transcript for `status.sh route` in a `Bash` tool_use. `status.sh:112,592-597` takes `CLAUDE_CODE_SESSION_ID`. `run-stats.sh:37-47` finds `~/.claude/projects/*/<sid>.jsonl` and parses Claude's message, usage and `toolUseResult.agentId` shape, with sub-agent logs in `<sid>/subagents/agent-<id>.jsonl`. `board.sh:57-60`, `board-index.sh:70-73` root the board at `$SLUICE_BOARD_DIR`, else `$CLAUDE_CONFIG_DIR/sluice/board`, else `~/.claude/sluice/board`. `status.sh:400-411` folds a failed board write into a printed note, it is not silent. `postinstall.sh` reads Claude's `settings.json` statusLine.
- `skills/sluice/SKILL.md` (14.8 KB) and references name `AskUserQuestion` (SKILL.md 34, 76, 132, 212; intent.md 3; finish.md 26, 62; deep-channel.md 186, 247, 351), the Agent tool and `subagent_type` (deep-channel.md 548, 596-598), an Explore agent (222), `.claude/worktrees/` (550-552), the Skill tool (review.md 79). `agents/sluice-implementer-low.md` is `effort: low`, `model: inherit`.
- `skills/sluice/evals/`: 25 cases run by `claude plugin eval`; `scripts/eval-freshness.ts:185` shells out to it. Graders: 50 `regex` (20 on `trace`, 28 on a file, 2 on `last_message`), 43 `tool_used` (Skill 26, Bash 7, Write 4, Edit 4, Agent 2), 30 `llm`, 6 `file_exists`, 3 `tool_order`. Trace regexes match Claude's serialised form (`"name":"Write"`, `"command":"..."`). No grader engine exists in this repo; `claude plugin eval` owns it.
- `skills/bug-hunter/skill.json`: `tools: ["claude"]`. `references/review.md:79` already says what to do without bug-hunter.
- Host facts, read 2026-11-24 from the docs and from this machine (codex-cli 0.171.0, agy 1.5.16 installed; `~/.codex/hooks.json` and `~/.gemini/config/hooks.json` exist and carry Orca/rex entries a wiring must not disturb):
  - **Codex.** Skills in `.agents/skills` (cwd up to the repo root) and `$HOME/.agents/skills`. Hooks in `~/.codex/hooks.json`, or `.codex/hooks.json` in a trusted project, the same nesting as Claude's (`{"hooks": {"Stop": [{"hooks": [{type, command, timeout}]}]}}`); stdin carries `session_id`, `transcript_path`, `cwd`, `source` (`startup|resume|clear|compact|fork`), `stop_hook_active`; Stop blocks with `{"decision":"block","reason":...}`; hooks run only after the user trusts them in `/hooks`, or with `--dangerously-bypass-hook-trust` (developers.openai.com/codex/hooks). Shell commands get `CODEX_THREAD_ID` (source, not docs). `spawn_agent` takes `reasoning_effort` per call. `request_user_input`: 1-3 questions, 2-3 options, "Other" added by the client. Rollouts at `~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<thread id>.jsonl` (filename id equals `session_meta.payload.id`, checked on one file), documented as unstable: `event_msg/item_completed` items of type `AgentMessage` (`content`), `CommandExecution` (`command`, `exit_code`), `FileChange` (`changes`), `SubAgentActivity` (`agent_thread_id`, `model`, `reasoning_effort`), plus `token_usage_record` (`turn_token_usage`). No command status line. `codex exec` defaults to a read-only sandbox; `workspace-write` blocks writes outside the workspace and may keep `.git` read-only.
  - **Antigravity.** Skills in `<workspace>/.agents/skills` and `~/.gemini/config/skills` (not `~/.agents/skills`). Hooks in `~/.gemini/config/hooks.json`, or `<workspace>/.agents/hooks.json`, as named groups (antigravity.google/docs/hooks) (`{"<group>": {"Stop": [{type, command, timeout}]}}`); stdin is camelCase: `conversationId`, `workspacePaths[]`, `transcriptPath`; Stop adds `continuation_active` and keeps the agent going with `{"decision":"continue","reason":...}`; SessionStart has no startup/resume/compact distinction and injects context through `injectSteps`. Known report (issue #1527, unconfirmed): subagents fire Stop and SessionStart under the parent. Shell commands get `ANTIGRAVITY_CONVERSATION_ID` (observed). `invoke_subagent` takes no effort; model only through an agent file (`inherit|flash|pro`); `Workspace: branch` gives a subagent its own worktree. `ask_question` tool. Status line: `statusLine.command` in `~/.gemini/antigravity-cli/settings.json` (null here), stdin with `session_id`, `workspace.current_dir`. Transcript at `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl`: `PLANNER_RESPONSE` lines carry `content`, `tool_calls[{name, args}]` (`run_command` → `args.CommandLine`), `model`, `input_tokens`, `output_tokens`. `agy -p` takes `--model`, `--effort`, `--output-format stream-json`, `--print-timeout`; a third-party report says it can hang under a pipe.
- Constraints: `bun test` is the suite; shell scripts are tested from `tests/sluice-*.test.ts` by running them on fixtures. `scripts/release.sh` fails on a stale `skills/index.json` or an un-bumped changed skill. Commits `type(scope): lowercase imperative`; skill bumps are their own `chore(sluice): <version>` commit. A manifest naming a tool an older CLI does not know breaks that CLI's install of the skill for every tool (magpie spec D5, D8).

## Decisions

### D1. The host is passed to hooks and read from the environment by everything else

A new sourced file, `scripts/host.sh`, defines `sluice_host`, `sluice_session` and `sluice_state_root`. Hook commands carry the host explicitly (`stop-guard.sh --host codex`), because the installer knows which config file it wrote into, and a guess there decides whether a stop is refused. Scripts the agent runs (`status.sh`, `run-stats.sh`, `statusline.sh`) read the host from whichever session variable is set: `CLAUDE_CODE_SESSION_ID` → claude, `CODEX_THREAD_ID` → codex, `ANTIGRAVITY_CONVERSATION_ID` → antigravity, and that variable's value is the session id. With none set the host is `unknown` and the session empty, which is what every script already handles today when `CLAUDE_CODE_SESSION_ID` is unset. `--session` still overrides. Under Claude, every script reads exactly what it reads now.

### D2. Hook input and output are translated at the edge

`session-start.sh` and `stop-guard.sh` translate stdin once, at the top, into the field names they already read: for antigravity, `conversationId` → `session_id`, `workspacePaths[0]` → `cwd`, `transcriptPath` → `transcript_path`, `continuation_active` → `stop_hook_active`. Codex already sends the Claude names. Output goes through one function per hook: a Stop refusal prints `{"decision":"block","reason":...}` for claude and codex and `{"decision":"continue","reason":...}` for antigravity; SessionStart text goes to stdout for claude and codex and as an `injectSteps` system message for antigravity. Nothing between the top and the exit changes.

`statusline-command.sh` needs no translation: agy's statusLine stdin already carries `session_id` and `workspace.current_dir`, the names it reads today, and it passes the session to `statusline.sh` as `--session`, so the status line does not depend on any environment variable. That agy sends those fields as documented is on Task 1's live list.

Antigravity sends no `source`, so a SessionStart for a session id that already has a stamp keeps it, as `compact` does today. Re-stamping there would read work already done as an untouched tree, which is the worse error.

### D3. State lives under the host's own config directory

`sluice_state_root` is `${CLAUDE_CONFIG_DIR:-~/.claude}/sluice` for claude (unchanged), `${CODEX_HOME:-~/.codex}/sluice` for codex, `~/.gemini/sluice` for antigravity. Stamps go under it. The board stays one view of the machine: `board.sh` reads the board directory under all three roots, and `$SLUICE_BOARD_DIR` still overrides all of them. A board write that Codex's `workspace-write` sandbox refuses already comes back as a printed note (`status.sh:400-411`), so no new failure path is added. Moving Claude's state to a neutral root was considered and rejected: it migrates every existing install to gain nothing a merged read does not give.

### D4. Other hosts' transcripts are translated into the shape the ledger already reads

`scripts/transcript.sh --host <codex|antigravity> <path>` prints JSONL in the subset of Claude's transcript shape that `run-stats.sh` and `stop-guard.sh` read: `type` user or assistant, `timestamp`, `message.content` of `text` and `tool_use {name, input}`, `message.model`, `message.usage`, and `toolUseResult.agentId` on a dispatch. Mapping:

| Claude shape | Codex rollout | Antigravity transcript |
|---|---|---|
| assistant `text` | `AgentMessage.content` | `PLANNER_RESPONSE.content` |
| `tool_use Bash {command}` | `CommandExecution.command` | `tool_calls[].name == run_command`, `args.CommandLine` |
| `tool_use Write` (file added) / `Edit` (otherwise) | `FileChange`, by each change's kind | the file-writing tool calls, names read in Task 1 |
| `tool_use Agent` + agent log | `SubAgentActivity` (`agent_thread_id` → that thread's rollout) | `invoke_subagent` (its conversation's transcript) |
| `message.usage.output_tokens` | `token_usage_record.turn_token_usage` | `output_tokens` |

`run-stats.sh` and the entry check in `stop-guard.sh` pipe a non-Claude transcript through it and then run their existing jq unchanged. A transcript that translates to no assistant line fails with "transcript format not recognised for <host>", because Codex calls its format unstable and a ledger of zeros would read as a run that did nothing. Locating the transcript without a hook: codex globs `~/.codex/sessions/*/*/*/rollout-*-<thread id>.jsonl`; antigravity builds the brain path from the conversation id.

### D5. The installer wires hooks on Codex and Antigravity

The manifest gains `activation.hooks: { sessionStart?: string; stop?: string; statusline?: string }`, script paths resolved against the tool's `bundleRoot`, validated as the `claude*` keys are. The claude adapter and the `claude*` keys do not change. With `activation: global`:

- **codex** merges a SessionStart and a Stop entry into `<installDir>/.codex/hooks.json` (`~/.codex/hooks.json` globally, the project's `.codex/hooks.json`, read only once the project is trusted, otherwise), each running `echo <claudeHookDirective>; bash <script> --host codex` the way `wireSessionStartHook` builds its command. Codex rejects unknown keys, so an entry is recognised as ours by the bundle path in its command, not by a `skill` tag. Other entries (Orca, rex) are left as they are. After install the CLI prints that Codex runs them only once trusted in `/hooks`. The CLI does not bypass that trust.
- **antigravity** writes one group, `"sluice"`, into `~/.gemini/config/hooks.json` for a global install and into `<project>/.agents/hooks.json` for a project install (agy reads one or the other by scope), with `SessionStart` running `bash <script> --host antigravity --directive <claudeHookDirective>` and `Stop` running `bash <script> --host antigravity`. agy does not inject plain stdout, so the directive cannot be an `echo` there: `session-start.sh` puts it first in the `injectSteps` message D2 builds, and a test pins that the directive is in that message. On a global install only, the adapter also claims `statusLine` in `~/.gemini/antigravity-cli/settings.json` when it is absent or null; a project install leaves the status line alone, as agy documents no project-scope status line, as Claude's empty-slot rule does.

Remove takes out exactly what install added: the codex entries carrying the bundle path, the antigravity `sluice` group, and the status line only when it still points at the bundle. Session-mode installs wire nothing, as on Claude.

### D6. On Antigravity the Stop guard refuses only its own conversation

Because a subagent's Stop may arrive at the parent's hook (#1527), `stop-guard.sh --host antigravity` refuses only when the stop's `conversationId` equals the `session` recorded in `run.json` (deep) or in the session's stamp (fast and main). On Claude and Codex the guard is unchanged. Whether a subagent's Stop on 1.5.16 carries its own id or the parent's is checked live in Task 1. If it carries the parent's, the two cannot be told apart, and that task is marked blocked and comes back to the user rather than shipping a guard that refuses subagents.

### D7. The prose names each host's tools in one place

SKILL.md gains a `## Hosts` table: the question tool (`AskUserQuestion` / `request_user_input` / `ask_question`), dispatching a subagent (Agent tool / `spawn_agent` / `invoke_subagent`), a read-only explorer (Explore / `spawn_agent` with `agent_type` explorer / `invoke_subagent`), and the worktree (Claude's worktree tool / `git worktree add` / `Workspace: branch` for implementers and `git worktree add` for the controller). Every other mention in SKILL.md and the references becomes "the question tool", "dispatch a subagent", "the explorer", "the worktree". On Codex, a question carries at most three options with the recommendation first, and a call carries at most three questions, so a longer set goes out in successive calls; Claude and Antigravity keep today's limits. Where a sandbox refuses `git worktree add` (Codex `workspace-write`, agy terminal sandbox), the pre-flight workspace question says so and offers working in the main tree. `.claude/worktrees/` becomes "the host's worktree directory, or `.sluice/worktrees/` where the host has none". The `installs` line in each reference that names a Claude path (`status.md:403,417,505`) names the path per host.

### D8. Low effort per host

Claude keeps `agents/sluice-implementer-low.md`. On Codex a task marked `**Effort:** low` is dispatched with `spawn_agent` and `reasoning_effort: "low"`, so no second copy of the implementer's instructions is shipped as TOML to drift from the Markdown one. Antigravity cannot set effort on a subagent, so there a low task runs at the session's effort, and pre-flight says so in the count it already gives. It does not downshift to `flash`: sluice retired model downshifts (`plan.sh` rejects a Model mark) and this does not bring them back.

### D9. sluice declares Codex and Antigravity

`skills/sluice/skill.json`: `tools: ["claude", "codex", "antigravity"]`. `install.codex`: prompt `.agents/skills/sluice/SKILL.md`, `bundleRoot` `.agents/skills/sluice` (a global install lands in `~/.agents/skills/sluice`, which Codex reads, so no `global` override). `install.antigravity`: the same, plus `global` `.gemini/config/skills/sluice/SKILL.md` and `.gemini/config/skills/sluice`. `activation.hooks` names `scripts/session-start.sh`, `scripts/stop-guard.sh`, and `scripts/statusline-command.sh`. The description drops "Claude Code only" and names the three hosts. Version bumped in its own commit; `skills/index.json` rebuilt.

Rollout: like magpie's Task 9, this lands on a stacked branch held until a CLI release carrying magpie's Task 5 (the `antigravity` tool), magpie D8 and this plan's D5 is published, because an older CLI reading the master manifest rejects `antigravity` and stops installing sluice for Claude too.

### D10. A headless eval runner for Codex and Antigravity

`scripts/eval-host.ts --host <codex|antigravity> --model <m> [--effort <e>] [--case <glob>] [--runs <n>]`. For each case: a temp directory, the case's `fixture.sh`, sluice installed project-scope through this repo's CLI, the hooks written project-scope (`.codex/hooks.json`, `.agents/hooks.json`), then one headless run with `prompt.md`:

- codex: `codex exec --json --sandbox workspace-write -m <m> [-c model_reasoning_effort=<e>] -`, prompt on stdin, `--dangerously-bypass-hook-trust` on this throwaway directory only, because there is no one to answer `/hooks`
- antigravity: `agy -p <prompt> --output-format stream-json --model <m> [--effort <e>] --print-timeout <limit>`, under the runner's own time limit as well, for the reported hang

The run's transcript goes through D4 and is graded with the case's own graders: `regex` on `trace` (the translated transcript, serialised as Claude's is), on a file and on `last_message`; `tool_used` and `tool_order` on the translated tool names, with `Skill` meaning the host loaded sluice's `SKILL.md` (the evidence in each host's transcript is read in Task 1); `file_exists`; `llm` judged by `claude -p --model claude-opus-5-5`, a judge from another family than the model under test. Results go to `skills/sluice/evals/results/host-<host>-<model>-<timestamp>.json`, a standalone file (per case: runs, grader results, pass rate; plus host version, model and effort). `eval-freshness.ts` does not read them; it compares two arms and these have one. A grader kind the runner does not know fails the case with its name rather than being skipped. A case whose SessionStart hook left no stamp in the run's state root fails as "hooks did not fire", rather than being graded as an unguarded run, and so does a host binary that rejects `--dangerously-bypass-hook-trust`.

The plan's last task runs it: all 25 cases, `--runs 3`, once on Codex and once on Antigravity, each on the model the host defaults to at run time (recorded in the file), and the handback reports per-case pass rates for both beside the Claude baseline in `evals/baselines/claude-opus-5-5.json`. A low pass rate is a finding for the handback, not a failed task: it is what the evals are for.

### D11. The lockfile keeps every tool's install of a skill

`LockfileEntry` gains `tools: Record<ToolName, { files: string[]; version: string; activation?: ActivationMode }>`, filled from the `installed[tool]` lists `install.ts` already builds. An install for a tool replaces that tool's record and leaves the others; it no longer replaces the whole entry. An entry written before this (flat `files`, one `version`, one `activation`) is read as one record of those values shared by each tool it lists, and is rewritten in the new shape on its next install. `update.ts` reinstalls each tool at its own recorded activation.

`remove` (there is no per-tool remove, and none is added) removes every tool's install: each adapter gets its own record's files and its own resolved block, then the entry goes. The manifest-unavailable fallback in `remove.ts`, which today unwires only Claude's hook and status line, also removes D5's codex entries by the bundle path in their command and the antigravity `sluice` group by name. Changes sit in `src/cli/types.ts`, `src/cli/lockfile.ts`, `src/cli/commands/install.ts`, `src/cli/commands/update.ts` and `src/cli/commands/remove.ts`. Two tests pin it: installing claude then codex keeps both tools' records with their own files; and installing on claude, codex and antigravity then running `remove` leaves no skill file and no hook entry in any of the three hosts' config files.

## Out of scope

- Codex status line: Codex has no command status line (only built-in items and an experimental MCP one).
- bug-hunter on Codex and Antigravity: it is its own Claude-only skill. sluice's existing "no bug-hunter" path (`references/review.md:79`) applies, and says so in the announcement.
- The no-plugin ablation arm and baselines for the new hosts: D10 runs the skill arm only, which answers whether the router is followed. A rules-earn-their-place comparison per host is a later round.
- Changing the magpie plan: its Tasks 1-5 are taken as written.
- Renaming the `claude*` activation keys: Claude keeps them. Folding them into `activation.hooks` would break every older CLI reading the manifest.
- Cursor and Gemini CLI.
- Auto-trusting Codex hooks or turning off either host's sandbox for a real install.

## Trace

**The example.** The request gives none, so the acceptance case is: after the CLI release, `bunx @iceinvein/agent-skills install sluice --tool codex -g`, open Codex in a repo, ask for a one-flag change; and the same with `--tool antigravity -g` in `agy`.

1. **Install (codex, global).** With magpie T1-T5 merged: `validateManifest` keeps `codex` and `antigravity` (T2); `installSkill(..., isGlobal=true)` resolves the codex block (no `global`, so `~/.agents/skills/sluice`) (T3); the codex adapter writes SKILL.md, `references/`, `scripts/` with the executable bit, and runs `postinstall.sh` with the bundle as cwd (T4). `postinstall.sh` looks for `../../settings.json`, finds none under `~/.agents`, and exits 0 silently: correct for Codex. Nothing wires a hook. D5 adds the merge into `~/.codex/hooks.json`, which today holds Orca and rex groups under the same event names, so the merge appends a group and never rewrites one it does not own.
2. **Session start (codex).** After `/hooks` trust, Codex runs `echo <directive>; bash .../session-start.sh --host codex` with `{session_id, cwd, source:"startup", ...}`. `session-start.sh:39` reads those same names. Today it stamps under `~/.claude/sluice/stamps`, a Claude directory on a Codex session; D3 moves it under `~/.codex/sluice`.
3. **Routing.** The model reads SKILL.md, runs `bash <skill-dir>/scripts/status.sh route fast`. `<skill-dir>` is resolved by the model from the skill path Codex lists, as Claude does. `status.sh:112` reads `CLAUDE_CODE_SESSION_ID`, unset under Codex, so the session is empty and `route` records no session today; D1 reads `CODEX_THREAD_ID`. The rollout records the call as a `CommandExecution` whose `command` holds the string, which is what D4 maps to a `Bash` tool_use so `run-stats.sh`'s `route` pattern still matches.
4. **Verify and stop.** `status.sh verify -- npm test` writes `.sluice/verified` in the repo (inside the workspace, so allowed under `workspace-write`). At Stop, Codex sends `stop_hook_active` and `transcript_path` under the names `stop-guard.sh:61-63` reads; the entry check reads that transcript as Claude JSONL and finds no `"name":"Bash"` lines, so today it would read every Codex session as never having routed and refuse once. D4 is what makes it see the route. The refusal is printed as `{"decision":"block"}`, which Codex accepts as is.
5. **Antigravity, same steps.** Install resolves the `global` override to `~/.gemini/config/skills/sluice` (T2/T3), which agy reads; `~/.agents/skills` would not have been. SessionStart stdin is `{conversationId, workspacePaths, ...}`: `session-start.sh` reads `.cwd` (absent) and falls back to `$PWD`, the hook's cwd, which may not be the workspace; D2 maps `workspacePaths[0]`. Its plain stdout is not how agy injects context; D2's `injectSteps`. At Stop, `stop-guard.sh` reads `.stop_hook_active` (absent → false), so a second refusal in the same turn is not suppressed and the guard could loop until agy's continuation cap; D2 maps `continuation_active`. Its `{"decision":"block"}` is not a decision agy knows; D2 prints `continue`. A subagent's Stop, if it arrives here (#1527), would be refused as if it were the controller's; D6.
6. **Handback.** `run-stats.sh` exits 1, "CLAUDE_CODE_SESSION_ID is unset" (`run-stats.sh:37-40`) on both hosts. D1 finds the session, D4 finds and translates the transcript.
7. **Run again (`update`).** `update.ts` reinstalls over the same paths (magpie T3 passes `isGlobal`). D5's merge must find its own entries by bundle path and replace them, not append a second pair, the way `wireSessionStartHook` adopts its own.

**What each reused path requires and writes.** `writeBundle` returns paths relative to `cwd`, which the lockfile records, and `removeInstalledFiles` prunes up to `bundleRoot/..`: the hook entries are outside both, so D5's remove has to take them out explicitly. `runScript` treats a missing `postinstall` as success. `status.sh`'s board write already reports a refusal rather than hiding it. `run-stats.sh` reads only `type`, `timestamp`, `isMeta`, `isSidechain`, `message.{id, content, usage, model}` and `toolUseResult`, so D4 emits exactly those and nothing it would have to invent: lines with no counterpart (Codex reasoning, agy `GENERIC`) are dropped, not faked.

**What the walk ruled out.**

- Reusing the August spec's "deep degrades without dispatch": both hosts dispatch, so it would throw away parity for nothing.
- One neutral state root for every host (D3).
- Recognising codex hook entries by a `skill` key, as the claude adapter does: Codex's schema does not document extra keys, and a rejected hooks file disables every hook on the machine, Orca's and rex's included.
- Rewriting `run-stats.sh` against a neutral event model: three readers would be needed anyway, and translating two formats into the one the 427 lines already read is the smaller and more boring diff.
- Shipping a TOML twin of the low-effort implementer for Codex (D8).
- Grading with `claude plugin eval` on another host's run: it only drives Claude sessions, so D10 runs the graders itself.
- **Not run live, left to Task 1 and the hunt:** that Codex and agy hooks run outside the agent's sandbox (stamps are written from the hook); which id a subagent's Stop carries on agy (D6); how a skill load shows in each transcript (D10's `Skill`); agy's file-writing tool names and Codex's `FileChange` kind field (D4); agy's statusLine stdin fields (D2); and that project-scope `.codex/hooks.json` with `--dangerously-bypass-hook-trust`, and `.agents/hooks.json`, fire in a headless run (D10).
