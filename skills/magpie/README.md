# magpie

Skill that runs a multi-stage PR review pipeline inside the user's agent conversation. It runs under Claude Code, Codex and Antigravity.

## What it does

Given a GitHub PR number, dispatches five specialist subagents in parallel (security, bugs, performance, code-smells, architecture), each quoting an evidence snippet for every anchored finding, plus one checks pass per PR that reviews the tests, harnesses and controls for ways they can pass without proving what they exist for. Dedupe drops findings whose snippet is not in the file and groups nearby findings from different domains as merge candidates. Critic subagents then re-check each surviving finding against the worktree, keep, drop or merge it, and set its risk label, from which the severity is derived. Peer review runs through the configured peer provider (`codex`, `claude` or `agy`), falling back to a second-opinion subagent when that provider is unavailable. The interactive HTML report puts the top recommended findings first, lets the user dismiss findings with a reason, and posts the ones they select via `gh`; cleanup records what was posted, dismissed or ignored in `labels.json`.

## Requirements

- `bun` on PATH (https://bun.sh)
- `gh` on PATH, authenticated (`gh auth status`)
- `git` on PATH
- the peer provider's binary on PATH, authenticated (optional; if absent the peer-review stage falls back to a second-opinion subagent). See [Peer review settings](#peer-review-settings) for which binary each preset needs.

## Install

```
bunx @iceinvein/agent-skills install magpie -g                       # Claude Code: ~/.claude/skills/magpie/
bunx @iceinvein/agent-skills install magpie --tool codex -g         # Codex: ~/.agents/skills/magpie/
bunx @iceinvein/agent-skills install magpie --tool antigravity -g   # Antigravity: ~/.gemini/config/skills/magpie/
```

Without `-g`, the skill lands in the current project instead: `.claude/skills/magpie/` for Claude Code, and `.agents/skills/magpie/` for both Codex and Antigravity.

As a Claude Code plugin, after `/plugin marketplace add iceinvein/agent-skills`:

```
/plugin install magpie@iceinvein-skills
```

This skill ships in two parts: the prompt (SKILL.md) and a companion Bun CLI (bin + scripts). The agent-skills installer writes both into the host's skill directory (above) and then runs the bundled `install.sh` as a postinstall step, which symlinks `bin/magpie` onto your PATH (preferring `/usr/local/bin`, falling back to `~/.local/bin`). Set `MAGPIE_BIN_DIR` to link into that directory instead; it is created if missing, and install.sh fails rather than falling back when it cannot link there. Removing the skill with `agent-skills remove magpie -g` runs `uninstall.sh` first to undo the PATH symlink.

Under a Claude Code plugin install, the plugin's `bin/` puts `magpie` on your PATH, and `bin/magpie` installs its runtime dependencies on first run (Bun required). `install.sh` and `MAGPIE_BIN_DIR` apply only to the bunx install.

If you cloned this repo and want to run from source, you can also invoke `./install.sh` directly: it does the PATH-link step against the local source tree.

## Use

Inside Claude Code, Codex or Antigravity, ask: "Review PR 1234" (or paste a PR URL). The agent reads SKILL.md and walks the pipeline; the CLI runs as `magpie setup`, `magpie serve`, etc.

An implementing or orchestrating agent can also ask for a review of its own branch before a PR exists: local mode (`magpie setup <run-dir> --local [--base <ref>]`) reviews the merge base to working tree diff in place and hands the ranked findings back as terminal text via `magpie handoff`, with no server, report or posting. `/magpie` with no arguments runs local mode; pass a PR number or URL to review a PR.

### Peer review settings

Stage 7 sends the review to a second model through `magpie peer-run`. These environment variables pick it:

- `MAGPIE_PEER`: the provider preset, `codex` (default), `claude` or `agy`. `codex` runs `codex exec` and needs the `codex` binary; `claude` runs `claude -p` and needs the `claude` binary (Claude Code); `agy` runs `agy -p` and needs the `agy` binary (Antigravity). `MAGPIE_CODEX_BIN`, `MAGPIE_CLAUDE_BIN` and `MAGPIE_AGY_BIN` point a preset at a binary elsewhere than PATH.
- `MAGPIE_PEER_MODEL`: the model passed to the provider (`-m` for codex, `--model` for claude and agy). Unset, the provider's own default applies.
- `MAGPIE_PEER_TIMEOUT`: the provider's time limit in seconds (default 600).

An unknown `MAGPIE_PEER` or a non-positive `MAGPIE_PEER_TIMEOUT` fails setup. A missing provider binary only moves peer review to a subagent.

### Host sandbox

Whichever host runs it, its sandbox must allow network access for `gh` (and for the peer provider, which calls its own API), writes to `~/.magpie` (the run directories) and to the repository's `.git` (PR mode adds a worktree), and running the peer provider's binary. A Codex or Antigravity sandbox that blocks these makes setup or posting fail rather than degrade.

### Review panel

The [magpie-panel](../../mods/magpie-panel) mod shows a PR run's findings in a pane beside the chat, alongside the HTML report. With it installed, stage 8 opens the pane; without it nothing changes.

```
/plugin install magpie-panel@iceinvein-skills
```

The pane and the report share their ticks through the run's `state/events`, and the pane reaches the run only through these commands, which also work on their own:

- `magpie view <run-dir> [--top N]` prints a PR run's findings as one JSON object, each with its diff hunk, post status, dismissal and whether it is selected or recommended. Stage 9 reads the selection from it when you reply `post`.
- `magpie mark <run-dir> <id> select|deselect|undismiss` and `magpie mark <run-dir> <id> dismiss <reason>` record a selection or dismissal event, as the report's checkboxes and Dismiss button do.
- `magpie post <run-dir> --ids a,b --review [--via recommended|selected|one|cli]` posts the findings as one GitHub review, as the report's Post buttons do, skipping ids already posted; `--via` records which button the post came from in `labels.json`. Without `--review`, `post` keeps posting separate inline comments plus a summary comment.

## Development

```
bun install           # Installs @types/bun
bun test              # Run all tests
bun run lint          # Biome check
bun run typecheck     # tsc --noEmit
```

### Previewing the UI

Use the bundled example PR fixture to render either page without a real review. Useful for design iteration.

```
magpie preview                                  # render both pages, open findings.html
magpie preview --page progress --stage fresh    # progress page at "everything pending"
magpie preview --page progress --stage specialists-running
magpie preview --page progress --stage peer-review-error
magpie preview --no-open --out /tmp/magpie-ui   # write files only
magpie preview --list-stages                    # see all stage presets
```

The fixture lives at `fixtures/example-pr/` (pr.json + findings.final.json + post-status.json) and covers all four severities, all five focus domains, every section combination (with/without suggestion code block, with/without verification, raw-prose fallback), and a mix of posted / failed / fresh badges.

## Layout

- `SKILL.md` is the agent-facing prompt: the stage walkthrough and nothing else. Installed by the agent-skills CLI.
- `references/` holds the prompt bodies the walkthrough loads on demand, one file per stage that needs one: `scout.md` (stage 3, the PR-brief prompt and the `brief.json` contract, including the repository review rules), `checks.md` (stage 3, the once-per-PR checks pass that writes `findings/checks.json`), `specialists.md` (stage 4, the five focus blocks plus the shared output contract), `critic.md` (stage 6, the critic subagent prompt `magpie critic-prompt` fills), `peer-review.md` (stage 7, including the Claude-fallback preamble). They ship in the bundle and sit next to `SKILL.md` once installed.
- `skill.json` is the agent-skills manifest.
- `bin/magpie` is the CLI invoked by the agent during stages; symlinked onto PATH by `install.sh`.
- `scripts/` holds the implementation (server, dedupe, render, setup, cleanup, etc.).
- `templates/styles.css` is the HTML report stylesheet.
- `fixtures/` holds canned PR data; `fixtures/example-pr/` ships with the bundle (it powers `magpie preview`), the rest exists for tests.
- `install.sh` is run as a postinstall step by the agent-skills installer; symlinks `bin/magpie` onto PATH and records the location.
- `uninstall.sh` is run as a postremove step; removes the PATH symlink if it still points back into this bundle.


## Run directory layout

Each invocation creates `~/.magpie/pr-<n>-<ts>/` (`~/.magpie/local-<branch-slug>-<ts>/` for a local run, with `local.json` and `target.json`, no `pr.json` and no worktree) with `pr.json`, `diff.patch`, `findings/`, `findings.deduped.json`, `merge-candidates.json`, `critic-prompt.md` and `critic.json` (numbered per batch when there is more than one), `findings.kept.json`, `critic-dropped.json`, `findings.final.json`, `labels.json`, `screen/`, `state/`, `log.jsonl`. On completion the directory is renamed to `<run-dir>.archived-<timestamp>` rather than deleted, so logs survive for postmortem.
