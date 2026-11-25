# Design: magpie on Codex and Antigravity

## Intent

Request, verbatim, across the thread:

> let summarise the magpie workings and how it can be adapted to different tooling and models such as codex, claude, antigravity etc with different models

> go find out about codex and antigravity

> go  (in reply to: "(a) fix the codex and gemini/antigravity install adapters to copy the bundle into `.agents/skills/magpie/` and run postinstall; (b) make SKILL.md's dispatch wording host-neutral; (c) add JSON schemas and a peer runner that can be configured. Want me to plan that?")

Questions asked through `AskUserQuestion`, with answers:

- *How should the installer target Antigravity?* **New antigravity tool**: add `antigravity` to `TOOL_NAMES` with its own adapter, project installs to `.agents/skills/<name>`, global installs to `~/.gemini/config/skills/<name>`. The `gemini` tool and its skills stay as they are.
- *How should magpie install under Codex?* **Real skill dir**: `SKILL.md` and the bundle go into `.agents/skills/magpie/` and `install.sh` runs. This supersedes the August sluice spec's `AGENTS.md` append for bundled skills only; prose skills keep appending.
- *How much of the model-choice work should this round include?* **Peer runner only**: peer review becomes a configured command (codex / claude / agy, with a model) instead of hardcoded `codex exec`, and the fallback rule generalises. Specialists, critic and proof keep using the host's subagents. Schemas are dropped from this round.

| Ask | Delivered by |
|-----|--------------|
| (a) installer puts a working magpie (bundle + CLI on PATH) on Codex | D1, D2, D5 |
| (a) installer puts a working magpie on Antigravity | D1, D3, D4, D5, D8 |
| (b) SKILL.md dispatch wording host-neutral | D6 |
| (c) peer runner that can be configured, with model choice | D7 |
| magpie keeps installing for existing users while hosts are added | D5 (rollout), D8 |
| (c) JSON schemas | Out of scope: dropped by the "Peer runner only" answer |
| "different models" for specialists, critic, proof | Out of scope: the host's own agent config decides, per the "Peer runner only" answer |

## Context

- `docs/specs/2026-08-23-sluice-cross-harness.md`: designed `src/cli/adapters/bundle.ts` as the one bundle writer all adapters call, and found `bundleRoot`, `shouldBeExecutable` and `postinstall` exist only in the claude adapter. Its plan (`docs/plans/2026-08-23-sluice-cross-harness-record.md`) stopped at pre-flight; `bundle.ts` does not exist. This design builds that module. It also assumed Codex had no subagents and no skills directory, which is no longer true (developers.openai.com/codex/subagents, /codex/skills, read 2026-11-24), so its "Codex keeps its AGENTS.md append" decision is superseded here for bundled skills only. It left magpie out because its `install.sh` "need[s] the postinstall question answered separately": D2 and D3 answer it.
- `docs/specs/2026-10-18-magpie-local-mode.md` (~line 136) and `skills/magpie/SKILL.md:281`: a session that cannot dispatch subagents stops rather than reviewing single-handed. Kept, reworded (D6).
- `docs/specs/2026-10-19-plugin-marketplace.md` (lines 86-120): under a Claude plugin install `install.sh` does not run and `bin/magpie` installs deps on first run; the marketplace lists only skills whose `tools` include `claude` (`scripts/marketplace.ts:76`). Untouched.
- `docs/specs/2026-11-20-magpie-panel.md`: the panel is Claude-only and already optional ("if available"). Untouched.
- `src/cli/adapters/claude.ts`: `shouldBeExecutable` (6-11), `runScript` (13-21, missing script counts as success), bundle loop (375-389), postinstall (439-444, logs on failure, does not throw), remove runs postremove first then deletes and prunes empty dirs, stopping at `.claude`, `cwd` or `bundleRoot/..` (451-486).
- `src/cli/github.ts:27` and `src/cli/types.ts:109-112`: the CLI fetches `skill.json` from master and `validateManifest` rejects any tool name not in that CLI's `TOOL_NAMES`. `Adapter` type lives here (335-344).
- `src/cli/adapters/codex.ts`: writes no files; only appends the prompt to `AGENTS.md` between markers when `append` is set, and its remove only strips that section.
- `src/cli/adapters/gemini.ts`, `cursor.ts`: prompt + `supporting` + MCP; no bundle.
- `src/cli/types.ts`: `TOOL_NAMES` (line 1); `ToolInstallConfig` already carries `bundleRoot`, `postinstall`, `postremove` for every tool (31-39); `validateManifest` checks tool names and bundle shape only.
- `src/cli/index.ts:216`: `isGlobal = installDir === homedir()`; `-g` installs relative to `homedir()`. `TOOL_DIRS` (113-117) picks the dir the picker creates. `src/cli/commands/update.ts:40` calls `installSkill` with no global flag.
- `src/cli/detect.ts`: codex is detected by `AGENTS.md`, nothing detects `.agents/`.
- `src/cli/commands/remove.ts`: matches lockfile files to a tool by `prompt`, `supporting` and the `bundleRoot/` prefix, then calls that adapter's `remove`.
- `skills/magpie/install.sh` / `uninstall.sh`: resolve their own dir, so they run unchanged from any bundle root; a second install re-points the PATH link and the first bundle's uninstall leaves a link that no longer points into it.
- `skills/magpie/scripts/preflight.ts`: `codex` is the one optional dep (`MAGPIE_CODEX_BIN`); `scripts/__tests__/preflight.test.ts` pins that a missing codex is optional.
- `skills/magpie/scripts/__tests__/skill-lint.test.ts:146`: pins `Write tool` in the critic block; D6 changes that wording, so the assertion is updated by hand to the new wording.
- `skills/magpie/evals/codex-missing-falls-back`: graders require `"provider": "claude"` in `log.jsonl` on the fallback, no `"status": "error"`, the Claude preamble in `peer-prompt.md`, and `findings.final.json`. D7 keeps all four true.
- Host facts read 2026-11-24: Codex 0.171 loads skills from `.agents/skills` (repo, up to root) and `$HOME/.agents/skills`, spawns subagents when skill instructions ask, `codex exec` reads the prompt from stdin with `-`, takes `-m`, defaults to a read-only sandbox. Antigravity (`agy` 1.5.15) loads skills from `<workspace>/.agents/skills` and `~/.gemini/config/skills` (not `~/.agents/skills`), dispatches with `invoke_subagent`, headless is `agy -p` with `--model` and `--print-timeout`; a third-party report says `agy -p` can hang under a pipe.
- Constraints: `bun test` is the suite (`package.json`); the only CI is `.github/workflows/publish.yml` on tags; `scripts/release.sh` fails if `skills/index.json` is stale or a changed skill is un-bumped; commits are `type(scope): lowercase imperative`, skill bumps are their own `chore(<skill>): <version>` commit.

## Decisions

### D1. One bundle module for every adapter

`src/cli/adapters/bundle.ts` takes `shouldBeExecutable`, `runScript`, the bundle-write loop and the remove-side delete-and-prune walk out of `claude.ts`. The walk takes its stop directories as a parameter: every adapter passes `cwd` and `bundleRoot/..`, and the claude adapter also passes `.claude`, as it stops today. The claude adapter's behaviour, including every existing claude adapter test, is unchanged. Three callers (claude, codex, antigravity) is what earns the extraction.

### D2. Codex installs a skill directory when its block says so

When `install.codex` names a `prompt` without `append`, the codex adapter writes the prompt there, writes the bundle under `bundleRoot` through D1, and runs `postinstall`. Its remove runs `postremove`, deletes the skill's files and prunes empty directories. A block with `append: true` behaves exactly as today, so the 33 prose skills do not move.

### D3. A new `antigravity` tool

`TOOL_NAMES` gains `antigravity` and `src/cli/adapters/antigravity.ts` installs prompt, bundle and postinstall through D1, and removes them the same way. A block carrying `mcpServers` or `append` is refused with an error naming the key, not skipped. The picker creates `.agents` for it. It is not auto-detected: `.agents/` is read by Codex too, so a marker there would guess. Refusing rather than warning-and-skipping (the codex adapter's older habit) is because an install that silently drops part of a skill reads as a working install.

### D4. Per-tool global paths

`ToolInstallConfig` gains an optional `global: { prompt?: string; bundleRoot?: string }`. One function, `resolveInstallConfig(config, isGlobal)`, returns the block with those two paths replaced when `isGlobal` and the block as written otherwise. `installSkill` and `removeSkill` both take `isGlobal` and hand each adapter the resolved block, so install, `postremove`, the file match and the prune stops all use the same root. A global lockfile lives in `homedir()` and a project one in the project, so the callers derive the flag with the rule `index.ts:216` already uses, `cwd === homedir()`: `index.ts` passes the flag it computes, and `update.ts` and the remove command derive it the same way. `validateManifest` checks `global` is an object of strings when present.

### D5. magpie ships to all three hosts

`skills/magpie/skill.json`: `tools: ["claude", "codex", "antigravity"]`; `install.codex` = prompt `.agents/skills/magpie/SKILL.md`, `bundleRoot` `.agents/skills/magpie`, `postinstall` `install.sh`, `postremove` `uninstall.sh`; `install.antigravity` the same plus `global` = `.gemini/config/skills/magpie/SKILL.md` and `.gemini/config/skills/magpie`. Version 0.18.0. Both descriptions (`SKILL.md` frontmatter and `skill.json`) drop "codex/Claude peer review" for wording that names a configured peer, since hosts load the skill by its description. `skills/index.json` rebuilt.

Rollout: a CLI older than this change fetches the manifest from master and `validateManifest` rejects the unknown `antigravity` tool, so magpie would stop installing on every older CLI, Claude included. So D5 lands in a second merge, after a CLI release that carries D1 to D4 and D8 is published; the first merge leaves magpie's manifest as it is. A CLI pinned below that release still cannot install magpie once D5 lands; `bunx` with no version resolves the latest. The repo README's install notes and magpie's README say which hosts it runs on, which binaries each peer provider needs, and what each host's sandbox must allow (D6).

### D6. Host-neutral SKILL.md and references

Also covers the Prerequisites paragraph (`SKILL.md:11`), which today names codex and a Claude subagent.


A short **Hosts** section maps "dispatch a subagent" to each host once: Claude Code, the Agent tool with `general-purpose`; Codex, spawn a subagent; Antigravity, `invoke_subagent`. Every stage, `references/critic.md`, `references/proof.md` and `references/peer-review.md` then say "dispatch a subagent" and "write the file" instead of naming Claude tools; the lint assertion on `Write tool` moves to the new wording. Stage 2: a host that cannot keep a background process tells the user to run `magpie serve "$RUN_DIR"` themselves and carries on, since nothing depends on the server. The stop rule becomes "cannot dispatch subagents". Prerequisites name what the host's sandbox must allow (network for `gh`, writes to `~/.magpie` and to the repo's `.git` for the worktree) and keep the rule that setup's stderr is shown verbatim on failure.

### D7. A configured peer runner

`magpie peer-run "$RUN_DIR" [--batch <k>]` runs the batch's `peer-prompt[-k].md` through one preset and writes `peer[-k].out`. The preset comes from `MAGPIE_PEER` (`codex` | `claude` | `agy`, default `codex`), the model from `MAGPIE_PEER_MODEL` (omitted: the provider's own default), the time limit from `MAGPIE_PEER_TIMEOUT` seconds (default 600):

- `codex`: `codex exec [-m <model>] -`, prompt on stdin
- `claude`: `claude -p [--model <model>]`, prompt on stdin
- `agy`: `agy -p <prompt> [--model <model>]`

Each preset's binary is overridable as the others are today: `MAGPIE_CODEX_BIN` (kept), `MAGPIE_CLAUDE_BIN`, `MAGPIE_AGY_BIN`. An unknown `MAGPIE_PEER` is an error naming the three values. A non-zero exit or the time limit ends the run with exit 1 and the provider's first stderr line. Preflight checks the configured provider's binary as the optional dependency, names that provider in `missingOptional` and prints that provider's install hint, so the default still logs `["codex"]` and `preflight.test.ts` stays green.

The fallback generalises rather than staying Claude-shaped. Stage 7 calls `peer-run` when the provider is not in `missingOptional`; when it is missing, or `peer-run` exits non-zero, that batch goes to a subagent, logged as `status: fallback` as today. `<<PRIMARY_PROVIDER>>` is the host's family (`claude` under Claude Code, `codex` under Codex, `antigravity` under Antigravity), and so is the provider the fallback logs. A successful `peer-run` logs `provider: <preset>`; a run where both happened logs `mixed`, as today. The preamble block is renamed `magpie-peer-review-same-family-preamble` and says "the same model family" instead of naming Claude; its opening sentence, which the eval grader matches ("fresh, independent second-opinion reviewer"), is kept word for word, and any lint test naming the old block name moves to the new one. Under Claude Code every logged value and file the codex-missing-falls-back graders read is what it is today.

When the configured preset is the host's own family, SKILL.md says so in the terminal once. That is the one addition beyond the ask, and it follows from why a peer exists: its value is a second model family, and a same-family peer quietly loses that.

### D8. Unknown tool names stop breaking older CLIs

`validateManifest` drops a `tools` entry it does not know, with a warning naming it, instead of rejecting the whole manifest, and fails only when no known tool remains. A manifest that adds the next host then degrades to the hosts this CLI knows rather than refusing to install anywhere. It does not help CLIs older than this change (D5's rollout covers those).

## Out of scope

- JSON Schemas and `--output-schema` / `--json-schema`: dropped by the "Peer runner only" answer. Peer output is still the fenced `review-peer-review` block.
- Model choice for specialists, critic and proof, and a `magpie dispatch` runner: the host's own agent config (`.codex/agents/*.toml`, `.agents/agents/*.md`, Claude Code's model) decides, per the same answer.
- The `gemini` tool and the 33 prose skills' install blocks: unchanged by the "New antigravity tool" and "Real skill dir" answers.
- sluice and migrate on Codex or Antigravity: D1 to D4 unblock them, but their manifests and their Claude hook and transcript dependencies are their own designs.
- Codex and Antigravity plugin marketplaces: install is through this repo's CLI only.
- magpie-panel off Claude Code: it is a Claude Code mod and already optional.
- Auto-detecting Antigravity: `.agents/` is shared with Codex (D3).
- Changing any sandbox setting on the user's behalf: D6 states the need, the user grants it.

## Trace

**The example.** The request gives none, so the acceptance case is: in a repo, `bunx @iceinvein/agent-skills install magpie --tool codex`, then in Codex `$magpie 42` with `MAGPIE_PEER=claude`; the same with `--tool antigravity -g` and `/magpie 42` in `agy`.

**Through the system as it stands.**

1. `index.ts`: `--tool codex` passes (`TOOL_NAMES` has codex); `--tool antigravity` is rejected today ("unknown tool"). D3.
2. `fetchAllSkillFiles` (`github.ts:46-71`) fetches the prompt and the bundle tree from the manifest, regardless of tool. No change needed.
3. `installSkill` (`commands/install.ts:17`) filters by `manifest.tools`; magpie's is `["claude"]`, so today it returns "does not support any of: codex". D5.
4. With the tool allowed, `codexAdapter.install` writes nothing for a block without `append` and returns `[]`, so the lockfile records an install with no files: a silent no-op. D2.
5. `install.sh` resolves `SOURCE_DIR` from its own path, runs `bun install`, links `bin/magpie` onto PATH and records the link inside the bundle. Host-neutral as read; with Claude and Codex both installed the link points at whichever ran last, and `uninstall.sh` already leaves a link pointing elsewhere alone.
6. Global Antigravity: `installDir` is `homedir()` and every path joins it, so `.agents/skills/magpie` would land in `~/.agents/skills`, which Antigravity does not read. `installSkill` has no global flag to choose another path, and `update.ts` calls it without one. D4.
7. Remove: `removeSkill` hands the codex adapter the files under `bundleRoot/`, but `codexAdapter.remove` only strips an `AGENTS.md` section, so the bundle and the PATH link would stay. For a global Antigravity install the files sit under `.gemini/config/skills/magpie`, which the project `bundleRoot` prefix does not match, and the adapter would look for `uninstall.sh` under the project root, find nothing, and count that as success, leaving the PATH link. D2, and D4 resolving the block on remove as on install.
7b. Publishing: an older CLI reading the new manifest from master rejects `antigravity` and refuses magpie altogether. D5's rollout, D8.
8. In Codex, the skill is found in `.agents/skills/magpie`. Stage 1 runs `magpie setup` writing `$HOME/.magpie/...`, calling `gh` over the network and adding a git worktree. Codex's sandbox can block all three. Codex subagents inherit that sandbox and write `findings/*.json` into the same `$RUN_DIR`. Setup already exits non-zero with stderr, which SKILL.md shows verbatim. D6 states the requirement and adds no workaround. **Not run live**: this needs a real Codex session and is left to the hunt after the flip.
9. Stage 2 asks for Bash `run_in_background`, which Codex and Antigravity do not have under that name. D6.
10. Stages 3, 4, 6 and 7b say "Agent tool, `general-purpose`"; `critic.md` and `proof.md` say to use the Write tool. Codex follows skill text asking for delegation; the tool names are wrong there. D6.
11. Stage 7 runs `codex exec < peer-prompt.md > peer.out` as agent prose. Under a Codex host that is the same family as the findings. D7 makes it `magpie peer-run` with `MAGPIE_PEER=claude` → `claude -p`.

**What each reused path requires and writes.** `runScript` treats a missing script as success, so a second `postremove` (Codex and Antigravity sharing `.agents/skills/magpie` in one project) after the first deleted the bundle is harmless. `addSkillToLockfile` concatenates every tool's files, so a shared project path appears twice; deletion tolerates an already-missing file in the claude walk (D1 carries that into the shared module). The postinstall marker in `node_modules` makes a second `install.sh` skip `bun install`. Run a second time (`update`): `update.ts` reinstalls over the same paths, now with `isGlobal` derived (D4).

**What the walk ruled out.**

- Detecting a global install inside an adapter from `cwd === homedir()`: the rule belongs where `index.ts` already applies it, and is passed down (D4).
- Reusing the gemini adapter for Antigravity: its paths and flat `.md` layout are a different host's (answer 1).
- A peer preset passing `--print-timeout` to `agy` only: a hung `codex` or `claude` is the same failure, so the time limit lives in `peer-run` for every preset (D7).
- Logging the subagent fallback as `provider: subagent`: it would break the eval's `"provider": "claude"` grader for no gain (D7).
- Confirmed by reading only, to be checked by a plan step before D7's presets are final: that `claude -p` with no prompt argument takes the prompt from stdin.
