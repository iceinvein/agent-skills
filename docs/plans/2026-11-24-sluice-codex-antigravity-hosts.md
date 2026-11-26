# Host facts: sluice on Codex and Antigravity

Observed 2026-11-25 on this machine, codex-cli 0.171.0 and agy 1.5.16, from throwaway repos under the session scratch directory. Each answer gives the command that produced it. Probe directories under `~/.codex` and `~/.gemini` were deleted afterwards.

## Codex

**Hooks load from config, not from an untrusted project's `.codex/hooks.json`.** `codex exec --json --sandbox workspace-write --dangerously-bypass-hook-trust` in a repo holding `.codex/hooks.json` ran neither hook, both without project trust and with `-c 'projects."<repo>".trust_level="trusted"'` (trust that is not persisted). The same run with the hooks passed inline, `-c 'hooks.SessionStart=[{hooks=[{type="command",command="...",timeout=10}]}]'` and the same for `Stop`, ran both. So:
- a global install writing `~/.codex/hooks.json` is loaded (the documented path, and the one Orca and rex already use on this machine);
- a project install's `.codex/hooks.json` loads only in a project the user has trusted, which a headless run cannot grant without persisting it (`--trust` writes to `~/.codex/config.toml`);
- the eval runner must pass the hooks inline with `-c hooks.<Event>=...` plus `--dangerously-bypass-hook-trust`, not write a project hooks file.

**SessionStart stdin:** `{"session_id","transcript_path","cwd","hook_event_name":"SessionStart","model","permission_mode","source":"startup"}`.
**Stop stdin:** `{"session_id","turn_id","transcript_path","cwd","hook_event_name":"Stop","model","permission_mode","stop_hook_active":false,"last_assistant_message"}`. The names are Claude's.
**Hooks run outside the sandbox.** Under `workspace-write` the hook appended to files under `~/.codex/` and `~/.gemini/`. The hook's own environment carries no `CODEX_*` variable; it has stdin.

**Shell commands the agent runs** get `CODEX_THREAD_ID` and `CODEX_SESSION_ID`, both equal to the session id (`env | grep ^CODEX_` inside `codex exec`). Also `CODEX_SANDBOX=seatbelt` and `CODEX_SANDBOX_NETWORK_DISABLED=1`.

**Rollout** `~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<session id>.jsonl`:
- `event_msg` / `item_completed` with `payload.item.type`:
  - `AgentMessage` (`content`)
  - `CommandExecution` (`command` is an argv array, for example `["/bin/zsh","-lc","echo hi"]`)
  - `FileChange` (`changes` is an object keyed by absolute path, each value `{"type":"add","content":...}` or `{"type":"update","unified_diff":...}`)
  - `SubAgentActivity` (`kind` `started`/`completed`, `agent_thread_id`, `agent_path`, and on `started` also `model` and `reasoning_effort`)
- `token_usage_record` lines carry `payload.usage.output_tokens` per response (and a cumulative `payload.turn_token_usage`). Sum `payload.usage.output_tokens`.
- A subagent's own rollout is the file whose name ends in its `agent_thread_id`.

**Skill load evidence:** Codex lists skills in the context and the model reads the file itself: a `CommandExecution` whose command reads `.agents/skills/<name>/SKILL.md` (seen as `cat <abs path>/.agents/skills/probe/SKILL.md` in both probe runs). No dedicated skill-load record exists.

**Subagents:** the tool is `spawn_agent` (`task_name`, `message`, optional `model`, `reasoning_effort`, `fork_turns`), then `wait_agent`. The role text Codex injects says all agents share one working directory, that `model` or `reasoning_effort` are to be set only when the user, `AGENTS.md` or skill instructions ask, and that an override needs `fork_turns: "none"` (a full-history fork inherits and refuses overrides). Default concurrency 4. No built-in explorer agent type was visible; an explorer on Codex is a `spawn_agent` told to read only. `codex exec --json` emits the spawn as a `collab_tool_call` item, not as its own event.

**Question tool:** `functions.request_user_input` is present in the tool set.

## Antigravity

**Workspace hooks load headless.** `agy -p ... --output-format stream-json` in a repo holding `.agents/hooks.json` (`{"probe": {"SessionStart": [{type, command, timeout}], "Stop": [...]}}`) ran both, with no trust step. The hook process's working directory is `<workspace>/.agents`, not the workspace.

**SessionStart stdin:** `{"artifactDirectoryPath","conversationId","cwd","hookEventName":"SessionStart","lastUserInput","modelName","transcriptPath","workspacePaths":[...]}`. **`cwd` is present**, so D2 needs no `workspacePaths` mapping for it. No `source`.
**Stop stdin:** adds `"continuationActive": false` (camelCase, **not** `continuation_active`), `"fullyIdle"`, `"terminationReason"`, `"executionNum"`, `"error"`.
**`transcriptPath` names `transcript_full.jsonl`**, beside a `transcript.jsonl` with the same line kinds. Both are in `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/`.

**A subagent fires its own SessionStart and Stop under its own `conversationId`** (`8be40bcf...` against the parent's `6b07b250...`), with `lastUserInput: ""`. So spec D6's guard (refuse only the run's own session) is sound, and Task 1 is not blocked.
**The parent fired Stop twice with `fullyIdle: false`** while it waited on its subagent, and the subagent's own final Stop had `fullyIdle: true`. A `fullyIdle: false` Stop is the agent pausing on outstanding work, not handing back, so the guard must let it through without refusing.
**Hooks run outside the terminal sandbox** (enabled on this machine): the hook appended under `~/.gemini/`. `ANTIGRAVITY_CONVERSATION_ID` is set in the hook's environment and in shell commands the agent runs.

**Transcript lines** (`transcript_full.jsonl`): `USER_INPUT`, `PLANNER_RESPONSE` (`content` or `tool_calls[{name, args}]`, plus `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `created_at`, `step_index`), `GENERIC`, `SYSTEM_MESSAGE`. Tool names, with `args` a JSON string:
- `run_command` (`CommandLine`) maps to `Bash`
- `write_file` (`Path`, `Content`, `Overwrite`) maps to `Write`
- `edit_file` (`Path`, `Target`, `Replacement`) maps to `Edit`
- `read_file` (`Path`)
- `invoke_subagent` (`Prompt`, `Role`, `TypeName`) maps to `Agent`

**Subagent link:** the `GENERIC` step after an `invoke_subagent` call holds `Created the following subagent:` and a JSON object with `"conversationId"` and `"logAbsoluteUri"`; the subagent's transcript is in its own `brain/<that id>/.system_generated/logs/`.

**Skill load evidence:** a `read_file` tool call whose `Path` ends in `/.agents/skills/<name>/SKILL.md` (or `skills/<name>/SKILL.md` under the global skills root).

**Status line:** `agy -p 'Reply OK' --settings <file with statusLine.command>` never ran the command, so headless mode draws no status line and its stdin could not be observed here. The documented fields (`session_id`, `workspace.current_dir`) stand unverified until an interactive session in the hunt.

**Headless output:** `--output-format stream-json` emits `step_update` events with per-step `usage` and a final `result` event (`conversation_id`, `status`, `response`, `usage`). `agy -p` exited normally with stdin closed (`< /dev/null`); the reported pipe hang did not reproduce with stdin closed.
