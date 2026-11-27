# @iceinvein/agent-skills

[![npm version](https://img.shields.io/npm/v/@iceinvein/agent-skills)](https://www.npmjs.com/package/@iceinvein/agent-skills)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Claude Code](https://img.shields.io/badge/Claude_Code-supported-blueviolet)](https://claude.ai/code)
[![Cursor](https://img.shields.io/badge/Cursor-supported-blue)](https://cursor.com)
[![Codex](https://img.shields.io/badge/Codex-supported-green)](https://openai.com/codex)
[![Gemini CLI](https://img.shields.io/badge/Gemini_CLI-supported-orange)](https://github.com/google-gemini/gemini-cli)

Thinking frameworks from foundational software engineering texts, installed as skills for AI coding agents.

Each skill encodes a specific design methodology (Brooks, Parnas, Rams, Feathers, etc.) so your agent doesn't just write code; it reasons about structure, coupling, complexity, and perception the way these authors taught us to.

## Install

Requires [Bun](https://bun.sh). Install it with `curl -fsSL https://bun.sh/install | bash`.

```bash
bunx @iceinvein/agent-skills install <skill> [<skill> ...]   # one or more
bunx @iceinvein/agent-skills install                         # no args: opens picker
```

Auto-detects Claude Code, Cursor, Codex, or Gemini CLI. With `-g` it also detects Antigravity (from `~/.gemini/antigravity-cli` or `~/.gemini/antigravity`), and reads Gemini CLI from `~/.gemini/settings.json` since Antigravity shares `~/.gemini`. In a project Antigravity is not auto-detected; install for it with `--tool antigravity`. Use `--tool claude` to target one, `-g` to install globally.

sluice runs on Claude Code, Codex and Antigravity. The installer wires its hooks on each when activation is `global` (the default); a `session` install wires none. Host notes:

- Codex runs the hooks only after you trust them once: open `/hooks` in Codex after installing.
- Codex loads a project install's `.codex/hooks.json` only in a project you have trusted. A `-g` install writes `~/.codex/hooks.json`, which Codex always loads.
- Codex draws no status line. sluice's statusline segment shows on Claude Code, and on Antigravity for a `-g` install (wired there, not yet confirmed in an interactive session).
- The statusline segment is opt-in: add `--statusline` to an install with global activation to put it in an empty `statusLine` slot (`bunx @iceinvein/agent-skills install sluice -g --statusline`). The choice survives `update`, and a slot an earlier install already claimed is kept. `--no-statusline` on a later install gives the slot back and clears the choice, so updates leave it empty.
- A Claude install with global activation also sets `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in `settings.json` unless the key is already set, because Claude Code withholds its task list tools on current models without it. Removing the skill takes the key back if it still holds the value it wrote.

### Claude Code plugin

Each skill is also a plugin in the `iceinvein-skills` marketplace:

```
/plugin marketplace add iceinvein/agent-skills
/plugin install <skill>@iceinvein-skills
```

- Plugin skills are namespaced: invoke them as `/<skill>:<skill>` (e.g. `/sluice:sluice`).
- Third-party marketplaces do not auto-update by default. Update from `/plugin`.
- Activation modes do not apply: sluice's hooks always run while the plugin is enabled, and terse is never auto-activated.
- Do not install sluice through both routes, or its hooks run twice. Its statusline segment is bunx-only.
- For sluice's task list mirror under the plugin route, set `"CLAUDE_CODE_ENABLE_TODO_TOOLS": "1"` in the `env` block of your own `settings.json`; the plugin does not set it.
- magpie, migrate and scope-estimate need Bun on PATH.
- The magpie-panel mod shows a magpie PR review in a pane beside the chat. It needs the magpie plugin: `/plugin install magpie-panel@iceinvein-skills`.
- improve-my-codebase's plugin carries every audit, so under the plugin route its audits do not need installing separately.

## Skills

### Migration

| Skill | What it does |
|-------|--------------|
| **migrate** | Walks a legacy codebase through probe, enumerate, seam, extract, parity, queue, adjudicate and handoff: measured surface coverage, an empirically derived capability seam, cited requirements, a parity plan, a batch decision queue, and work items emitted to markdown, GitHub or a flow target with coverage and forecast read back. Bundles a Bun CLI that enforces the coverage arithmetic and phase ordering instead of trusting it. Claude Code only. |
| **scope-estimate** | The lighter path for a proposal: read-only discovery, a capability register with status and disposition, sized functional requirements, contracts-first work packages, and a build schedule across engineers x worktrees at fast, planning and floor rates. Bundles a Bun scheduler that refuses a plan missing or double-counting a requirement, so every figure comes from one reproducible run. Claude Code only. |

### Code Architecture

Skills that analyze how code is structured: module boundaries, coupling, complexity, contracts, and evolution over time.

| Skill | Based on | What it does |
|-------|----------|--------------|
| **complexity-accountant** | Ousterhout, *A Philosophy of Software Design* | Treats complexity as a finite budget. Every abstraction must justify itself by being deep (simple interface, rich functionality), not shallow. |
| **contract-enforcer** | Meyer, *Object-Oriented Software Construction* | Before writing non-trivial functions, articulates preconditions, postconditions, invariants, and failure contracts, then verifies the implementation satisfies them. |
| **module-secret-auditor** | Parnas, *On the Criteria for Decomposing Systems into Modules* | Every module should hide exactly one design decision that's likely to change. Boundaries drawn by change-reason, not by noun or technical layer. |
| **coupling-auditor** | Constantine & Yourdon, *Structured Design* | Classifies coupling between modules on the spectrum (data > stamp > control > common > content) and recommends one step down. |
| **simplicity-razor** | Hickey, *Simple Made Easy* | Distinguishes simple (not interleaved) from easy (familiar). Names the strands, detects complecting, and decomplects or justifies. |
| **error-strategist** | Duffy & Abrahams | Classifies errors (bug/recoverable/fatal), assigns exception safety guarantees (nothrow/strong/basic), and designs recovery boundaries. |
| **seam-finder** | Feathers, *Working Effectively with Legacy Code* | Before changing existing code, finds seams: places where behavior can be altered without editing the code at that point. Minimal incision, preserve the unknown. |
| **evolution-analyzer** | Lehman, *Laws of Software Evolution* | Evaluates changes through the Laws of Software Evolution: assessing trajectory, debt impact, and whether the system is adapting or accreting. |
| **cohesion-analyzer** | Constantine & Yourdon, *Structured Design* | Classifies module focus on the 7-level cohesion spectrum (coincidental → functional), identifies mixed responsibilities, and proposes specific split lines. |
| **demeter-enforcer** | Lieberherr, *Law of Demeter* | Detects chain violations, parameter drilling, and hidden traversal. Fixes with "tell, don't ask" or parameter narrowing to reduce structural coupling. |
| **dependency-direction-auditor** | Martin, *Clean Architecture* | Traces imports across architectural layers, classifies direction violations by severity (hard/soft/transitive), and recommends specific inversions. |
| **type-driven-designer** | Wlaschin, *Domain Modeling Made Functional*; Minsky, "Make Illegal States Unrepresentable" | Uses the type system to encode business rules: branded types for validated values, discriminated unions for state machines, elimination of primitive obsession. |
| **cqs-auditor** | Meyer, *Object-Oriented Software Construction* | Classifies functions as commands (change state) or queries (return data), detects mixed violations, and separates side effects from return values. |

### UI & Visual Design

Skills that evaluate interfaces through perception, cognition, and design principles.

| Skill | Based on | What it does |
|-------|----------|--------------|
| **rams-design-audit** | Dieter Rams, *Ten Principles of Good Design* | Every visual element must earn its presence. If removing it loses nothing, remove it. Less but better. |
| **cognitive-load-auditor** | Jeff Johnson, *Designing with the Mind in Mind* | Evaluates UI against Miller's Law (working memory), Hick's Law (decision time), Fitts's Law (target size), and cognitive load theory. |
| **gestalt-reviewer** | Gestalt psychology | Checks that visual grouping matches logical grouping through proximity, similarity, closure, continuity, and figure-ground analysis. |

### System Design & Integration

Skills for reviewing high-level architecture, messaging patterns, and data flow.

| Skill | Based on | What it does |
|-------|----------|--------------|
| **design-review** | Brooks, *The Design of Design* | Interactive interview that tests conceptual integrity, constraint exploitation, removal discipline, and scope control. |
| **codebase-architecture** | – | Architecture review for existing codebases or structured design for new projects. Includes a comprehensive patterns reference. |
| **integration-pattern-auditor** | Hohpe & Woolf, *Enterprise Integration Patterns* | Names the integration pattern (channel, router, transformer, endpoint), verifies delivery guarantees, and identifies missing infrastructure like dead letter queues and idempotency. |
| **unidirectional-flow-enforcer** | Elm Architecture | Enforces unidirectional state flow in UI applications: events up, state down, mutations in one place. Detects bidirectional mutations and cascading effects. |
| **event-design-reviewer** | Evans, Vernon, Dahan (DDD) | Events should describe what happened in the domain, not what changed in the database. Applies the domain expert test, evaluates payload design, and catches CRUD naming smells. |
| **bounded-context-auditor** | Evans, *Domain-Driven Design* | Detects linguistic fractures (polysemous terms, contested models), draws context maps with relationship types, and identifies leaking language and shared model pollution. |
| **port-adapter-auditor** | Cockburn, *Hexagonal Architecture* | Maps driving and driven ports, classifies boundary health (clean/missing/leaking/wrong-language), and ensures core testability and infrastructure swappability. |
| **idempotency-guardian** | Helland, *Idempotence Is Not a Medical Condition* | Audits mutation endpoints and event handlers for retry safety: classifies natural idempotency, checks protection mechanisms, and evaluates side effect safety. |
| **composability-auditor** | McIlroy, Pike, Thompson (Unix Philosophy) | Identifies reuse blockers (hidden I/O, non-standard interfaces, statefulness) and decomposes self-sufficient units into composable pieces. |
| **temporal-coupling-detector** | Beck, Fowler (software engineering canon) | Detects hidden ordering dependencies (two-phase init, method order, invisible preconditions) and enforces them through types, parameters, and factory patterns. |

### Verification

Skills that check code does what it was meant to do, with evidence rather than opinion.

| Skill | Based on | What it does |
|-------|----------|--------------|
| **bug-hunter** | QA scenario testing; intent-first reproduction | Proves logic bugs with failing repros checked against stated intent. Writes scenarios before reading the code, and reports bugs, ambiguities, and covered scenarios. Claude Code only. |
| **test-redundancy-auditor** | Mutation testing; test subsumption | Measures how much of a suite is redundant. Gives each test a verdict (unique, duplicate, subsumed, vacuous, layer echo) with evidence, and writes a cost-weighted deletion list. Optional mutation mode verifies verdicts with a per-test kill matrix. Report only. Claude Code only. |

### Communication

Skills that control how the agent communicates: output compression, token efficiency, and response style.

| Skill | Based on | What it does |
|-------|----------|--------------|
| **terse** | Caveman (refined) | Professional output compression: cuts ~20-30% of tokens by eliminating LLM verbosity habits (preambles, hedging, trailing summaries) while keeping proper grammar. Three levels: clean, tight, sharp. |

### Career & Writing

Skills for producing job application materials that read like a human wrote them, match the role, and align with the resume.

| Skill | Role | What it does |
|-------|------|--------------|
| **cover-letter** | Suite router | Dispatches to write, audit, rewrite, or persona subcommands. Shares conventions for file I/O (PDF, DOCX, MD/MDX, URL), output formats, and writing principles across the suite. |
| **cover-letter-write** | Generator | Generates a cover letter from resume + job description. Outputs markdown, DOCX, and PDF. Enforces human prose (burstiness, concrete verbs, no filler openers), maps every claim to a resume bullet, and covers top JD requirements without keyword stuffing. |
| **cover-letter-audit** | Scorer | Scores a letter on 100 points across content/fit, structure, voice/humanness, and correctness. Detects AI-generated-content signals (burstiness, 50+ AI phrases including sentimental cliches, TTR, em-dashes, passive voice) and produces prioritized fixes. |
| **cover-letter-rewrite** | Reviser | Audit-driven targeted rewrite of an existing letter. Focus modes: humanize, align, tighten, structure, tone. Preserves voice where it already works. |
| **cover-letter-persona** | Voice profile | Reusable writing personas using the NNGroup 4-dimension tone framework (funny-serious, formal-casual, respectful-irreverent, enthusiastic-matter-of-fact) adapted for professional correspondence. |

### Workflow

Skills that shape how work gets done rather than analyzing code.

| Skill | What it does |
|-------|--------------|
| **sluice** | Routes work by change shape into four channels (`bypass`, `fast`, `main`, `deep`) and applies only the rules each channel needs, so a one-line fix does not pay the cost of a multi-subsystem build. Eight rules live as one-liners in the router; the full treatment sits in references read only on friction. Each run closes with a ledger read out of the session transcript: elapsed, tools, tokens, and what every dispatched agent cost. Runs on Claude Code, Codex and Antigravity. Conflicts with the superpowers plugin, which requires its own fixed pipeline up front for anything that adds to or changes what the software does, not just code edits; disable superpowers before installing. |

### Orchestration

Skills that compose the other audit skills into higher-level workflows.

| Skill | What it does |
|-------|--------------|
| **improve-my-codebase** | Runs every applicable audit skill in parallel against your codebase, ranks findings by convergence (multiple audits agreeing) and per-file rollup, and writes a prioritized improvement report. Default sweeps everything; positional args switch modes (`quick`, `diff`, `interactive`) or narrow scope (`focus <area>`, `module <path>`). |
| **magpie** | Interactive PR review pipeline. Runs five parallel specialist subagents (security, bugs, performance, code-smells, architecture), dedupes findings, applies a critic rubric, peer-reviews through a configured provider (`codex`, `claude` or `agy`), and serves an interactive HTML report for selecting findings to post via `gh`, mirrored in a pane beside the chat when the magpie-panel mod is installed. A local mode reviews the current branch diff before a PR exists and hands the findings back in the terminal. Claude Code, Codex and Antigravity. |

## Commands

```
bunx @iceinvein/agent-skills install <skill> [<skill> ...] [--tool <tool>] [--activation <mode>] [-g]
bunx @iceinvein/agent-skills install                                                          # picker
bunx @iceinvein/agent-skills browse                                                           # alias
bunx @iceinvein/agent-skills remove <skill> [-g]
bunx @iceinvein/agent-skills update <skill> [-g]
bunx @iceinvein/agent-skills list
bunx @iceinvein/agent-skills info <skill>
```

`install` accepts multiple skill names and installs each in turn. Run `install` (or `browse`) with no args to open an interactive picker: arrow keys to navigate, space to toggle, enter to install all selected, Esc to cancel.

| Flag | |
|------|---|
| `--tool <tool>` | Target a specific tool: `claude`, `cursor`, `codex`, `gemini`, `antigravity` |
| `--activation <mode>` | For skills that support it: `session` (manual `/skill`) or `global` (auto via `SessionStart` hook). Claude Code only. |
| `-g, --global` | Install to home directory (available in all projects) |

## Updating Skills

Each skill is versioned independently (see `skill.json` inside each skill). The CLI tracks what you installed in `.agent-skills.lock` and can pull newer versions from GitHub.

```bash
bunx @iceinvein/agent-skills update <skill>     # update one skill
bunx @iceinvein/agent-skills update --all       # update everything in the lockfile
bunx @iceinvein/agent-skills list               # show installed versions
```

`update` re-fetches the latest manifest and files from this repo, removes the old install, and re-installs cleanly. Your chosen activation mode (session vs. global) is preserved across updates, as is the set of tools you installed for. Use `-g` to update globally-installed skills.

After any command other than `update`, the CLI runs a background freshness check (at most once every 24 hours) and prints a one-line notice if anything is out of date:

```
⚠ Updates available: some-skill (v0.2.0 → v0.3.0)
  Run: agent-skills update --all
```

The check is best-effort: it silently skips on network failure and only hits GitHub once per day per project. To force a re-check sooner, delete the `lastUpdateCheck` field in `.agent-skills.lock` (or just run any command after 24 hours have elapsed).

To pin to the current version, do nothing: skills are not auto-updated. `update` is opt-in.

## Activation Modes (Claude Code)

Some skills (like `terse` and `sluice`) support activation modes. Pick one at install time:

- **session**: invoke the skill manually with `/<skill>` each session
- **global**: auto-activate every Claude Code session via a `SessionStart` hook in `.claude/settings.json`

Each skill declares its own default: `terse` defaults to session, `sluice` defaults to global because a router that is not always on does not route.

If a skill declares activation support and you're installing for Claude Code interactively, the CLI prompts you. Use `--activation session` or `--activation global` for scripted installs. `remove` strips the hook cleanly; `update` preserves your choice across version bumps.

## Supported Tools

Claude Code, Cursor, Codex, Gemini CLI and Antigravity. Most skills install into each of them; bug-hunter, migrate, scope-estimate and test-redundancy-auditor are Claude Code only, magpie and sluice run on Claude Code, Codex and Antigravity, and the CLI skips the other tools for them.

## How It Works

The CLI fetches skills from GitHub and installs them into the right locations for your tool:

| Tool | Install path |
|------|-------------|
| Claude Code | `.claude/skills/` + `.claude/settings.json` |
| Cursor | `.cursor/rules/` + `.cursor/mcp.json` |
| Codex | Appended to `AGENTS.md` |
| Gemini CLI | `.gemini/skills/` + `.gemini/settings.json` |

Skills install to the **current project** by default. Use `-g` to install to your **home directory** so the skill is available everywhere. A `.agent-skills.lock` file tracks installations for update and remove.

## Contributing

- [Releasing](docs/RELEASING.md): how versions are bumped, tagged, and published to npm

## License

MIT
