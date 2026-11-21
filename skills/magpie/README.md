# magpie

Interactive Claude Code skill that runs a multi-stage PR review pipeline inside the user's Claude Code conversation.

## What it does

Given a GitHub PR number, dispatches five specialist subagents in parallel (security, bugs, performance, code-smells, architecture), each quoting an evidence snippet for every anchored finding, plus one checks pass per PR that reviews the tests, harnesses and controls for ways they can pass without proving what they exist for. Dedupe drops findings whose snippet is not in the file and groups nearby findings from different domains as merge candidates. Critic subagents then re-check each surviving finding against the worktree, keep, drop or merge it, and set its risk label, from which the severity is derived. Peer review runs via `codex exec` (falling back to a Claude second-opinion subagent when codex is unavailable). The interactive HTML report puts the top recommended findings first, lets the user dismiss findings with a reason, and posts the ones they select via `gh`; cleanup records what was posted, dismissed or ignored in `labels.json`.

## Requirements

- `bun` on PATH (https://bun.sh)
- `gh` on PATH, authenticated (`gh auth status`)
- `git` on PATH
- `codex` on PATH, authenticated (optional; if absent the peer-review stage falls back to a Claude second-opinion subagent)

## Install

```
bunx @iceinvein/agent-skills install magpie -g
```

As a Claude Code plugin, after `/plugin marketplace add iceinvein/agent-skills`:

```
/plugin install magpie@iceinvein-skills
```

This skill ships in two parts: the prompt (SKILL.md) and a companion Bun CLI (bin + scripts). The agent-skills installer writes both into `~/.claude/skills/magpie/` and then runs the bundled `install.sh` as a postinstall step, which symlinks `bin/magpie` onto your PATH (preferring `/usr/local/bin`, falling back to `~/.local/bin`). Set `MAGPIE_BIN_DIR` to link into that directory instead; it is created if missing, and install.sh fails rather than falling back when it cannot link there. Removing the skill with `agent-skills remove magpie -g` runs `uninstall.sh` first to undo the PATH symlink.

Under a Claude Code plugin install, the plugin's `bin/` puts `magpie` on your PATH, and `bin/magpie` installs its runtime dependencies on first run (Bun required). `install.sh` and `MAGPIE_BIN_DIR` apply only to the bunx install.

If you cloned this repo and want to run from source, you can also invoke `./install.sh` directly: it does the PATH-link step against the local source tree.

## Use

Inside Claude Code, ask: "Review PR 1234" (or paste a PR URL). The agent reads SKILL.md and walks the pipeline; the CLI runs as `magpie setup`, `magpie serve`, etc.

An implementing or orchestrating agent can also ask for a review of its own branch before a PR exists: local mode (`magpie setup <run-dir> --local [--base <ref>]`) reviews the merge base to working tree diff in place and hands the ranked findings back as terminal text via `magpie handoff`, with no server, report or posting. `/magpie` with no arguments runs local mode; pass a PR number or URL to review a PR.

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
