#!/usr/bin/env bun

import pkg from '../package.json' with { type: 'json' }

const VERSION = (pkg as { version: string }).version

const USAGE = `Usage: magpie <subcommand> [args]

Subcommands:
  setup <run-dir> --pr <n>   Pre-flight, fetch PR, create worktree
  setup <run-dir> --local [--base <ref>] [--intent-file <path>]
                             Review the current branch in place against <ref>
                             (default origin/HEAD), committed and uncommitted
  target <run-dir>           Print the directory findings are anchored against
  handoff <run-dir>          Print local review findings as a ranked list
  view <run-dir> [--top N]   Print a PR run's findings with diff hunks, post status and
                             selection as JSON (recommends the top N, default 10)
  mark <run-dir> <id> select|deselect|undismiss
  mark <run-dir> <id> dismiss <reason>
                             Record a selection or dismissal in state/events, as the
                             HTML report does (reason: wrong|not-worth-it|duplicate|style)
  history <run-dir>          Print what is already on the PR (open threads, comments,
                             dismissals, failing checks) for the specialist prompts
  serve <run-dir-or-id>      Start the HTML server (accepts active or archived run id)
  dedupe <run-dir>           Merge specialist findings into deduped set
  critic-prompt <run-dir> [--batch-size N]
                             Write one critic prompt per batch, print prompt and output paths
  peer-run <run-dir> [--batch K]
                             Run the peer reviewer ($MAGPIE_PEER: codex, claude or agy) on
                             peer-prompt[-K].md, write its stdout to peer[-K].out
  critic-apply <run-dir> [--design-cap N]
                             Apply critic verdicts, write findings.kept.json (no cap on
                             code-smells + architecture keeps unless --design-cap is given)
  proof-prompt <run-dir>     Write one proof prompt per must-fix or should-fix finding, print
                             prompt and output paths
  proof-apply <run-dir>      Fold proof results into findings.final.json, drop the disproved
  shard <run-dir> [--budget N] [--max-files N]
                             Re-split diff.patch into budgeted shards (and the
                             impact map's per-shard files, when impact.json exists)
  impact <run-dir>           Write impact.json and impact*.md: what outside the diff
                             the change touches
  render <run-dir> <page> [--top N]
                             Render progress.html or findings.html (findings recommends
                             the top N, default 10, and folds the rest)
  labels <run-dir>           Write labels.json (posted, dismissed, ignored per finding)
  cleanup <run-dir>          Remove worktree, stop server, write labels, archive run,
                             delete saved refs of closed PRs
  status <run-dir>           Print highest completed stage
  open [id]                  Open findings.html in your browser (defaults to latest run)
  post <run-dir> --ids a,b [--review] [--via recommended|selected|one|cli] [--dry-run]
                             Post the given finding ids via gh (rich body + optional
                             summary); --review posts them as one GitHub review, as the
                             HTML report does, and prints its id and per-id results
  preview [opts]             Render the UI from a bundled fixture (no PR needed). See --help-preview.
  --list-runs                List archived runs
  --cleanup-run <id>         Delete an archived run
  --version                  Print the magpie version
  --help                     Show this message`

const USAGE_PREVIEW = `Usage: magpie preview [options]

Render the findings and/or progress pages from a bundled example PR fixture so
you can iterate on the UI without running a real review.

Options:
  --page <findings|progress|both>   Which page to render (default: both)
  --stage <preset>                  Pipeline state preset for the progress page
                                    (default: report-done)
  --fixture <dir>                   Override the fixture directory
  --out <dir>                       Where to write the HTML (default: ~/.magpie/preview-<ts>)
  --no-open                         Don't open the page in your browser
  --dry-run                         Print the paths that would be written, write nothing
  --list-stages                     List the known --stage presets and exit
  --help                            Show this message

Stage presets: fresh, setup-running, setup-done, context-skipped,
specialists-running, specialists-done, dedupe-done, critic-done,
peer-review-error, report-done, post-done.`

type Handler = (args: string[]) => Promise<number> | number

const HANDLERS: Record<string, Handler> = {
  setup: async (args) => {
    const runDir = args[0]
    const prFlag = args.indexOf('--pr')
    const isLocal = args.includes('--local')
    // A flag in the run-dir slot is usually an unset, unquoted $RUN_DIR.
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write(
        'setup: missing <run-dir> (--pr <n> | --local [--base <ref>] [--intent-file <path>]) [--repo <path>]\n',
      )
      return 2
    }
    if ((prFlag !== -1) === isLocal) {
      process.stderr.write('setup: pass exactly one of --pr <n> or --local\n')
      return 2
    }
    const flagValue = (name: string): string | undefined | null => {
      const idx = args.indexOf(name)
      if (idx === -1) return undefined
      const value = args[idx + 1]
      if (!value || value.startsWith('--')) {
        process.stderr.write(`setup: ${name} needs a value\n`)
        return null
      }
      return value
    }
    const repoValue = flagValue('--repo')
    if (repoValue === null) return 2
    const repoPath = repoValue ?? process.cwd()
    const { runSetup } = await import('../scripts/setup-cmd.ts')
    if (isLocal) {
      const baseRef = flagValue('--base')
      if (baseRef === null) return 2
      const intentFile = flagValue('--intent-file')
      if (intentFile === null) return 2
      return runSetup({
        mode: 'local',
        runDir,
        repoPath,
        ...(baseRef !== undefined ? { baseRef } : {}),
        ...(intentFile !== undefined ? { intentFile } : {}),
      })
    }
    const prValue = flagValue('--pr')
    if (prValue === null || prValue === undefined) return 2
    const prNumber = Number(prValue)
    if (!Number.isFinite(prNumber)) {
      process.stderr.write(`setup: invalid PR number ${prValue}\n`)
      return 2
    }
    return runSetup({ mode: 'pr', runDir, prNumber, repoPath })
  },
  target: async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('target: missing <run-dir>\n')
      return 2
    }
    const { reviewRoot } = await import('../scripts/target.ts')
    try {
      process.stdout.write(`${await reviewRoot(runDir)}\n`)
    } catch (err) {
      process.stderr.write(`target: ${err instanceof Error ? err.message : String(err)}\n`)
      return 2
    }
    return 0
  },
  handoff: async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('handoff: missing <run-dir>\n')
      return 2
    }
    const { readTarget } = await import('../scripts/target.ts')
    try {
      await readTarget(runDir)
    } catch (err) {
      process.stderr.write(`handoff: ${err instanceof Error ? err.message : String(err)}\n`)
      return 2
    }
    const { runHandoff } = await import('../scripts/handoff-cmd.ts')
    return runHandoff(runDir, { gitBin: process.env.MAGPIE_GIT_BIN || 'git' })
  },
  view: async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('view: missing <run-dir> [--top <n>]\n')
      return 2
    }
    const flag = args.indexOf('--top')
    const raw = flag !== -1 ? args[flag + 1] : undefined
    const { DEFAULT_TOP_N } = await import('../scripts/render-issues-list.ts')
    let topN = DEFAULT_TOP_N
    if (flag !== -1) {
      const n = Number(raw)
      if (!Number.isInteger(n) || n <= 0) {
        process.stderr.write(`view: invalid --top ${raw} (want a positive integer)\n`)
        return 2
      }
      topN = n
    }
    const { runView } = await import('../scripts/view-cmd.ts')
    return runView(runDir, topN)
  },
  mark: async (args) => {
    const [runDir, id, verb, reason] = args
    if (!runDir || runDir.startsWith('-') || !id || !verb) {
      process.stderr.write(
        'mark: missing <run-dir> <id> (select|deselect|undismiss | dismiss <reason>)\n',
      )
      return 2
    }
    const { runMark } = await import('../scripts/mark-cmd.ts')
    return runMark({ runDir, id, verb, ...(reason !== undefined ? { reason } : {}) })
  },
  serve: async (args) => {
    const idOrPath = args[0]
    if (!idOrPath) {
      process.stderr.write('serve: missing <run-dir-or-id>\n')
      return 2
    }
    const idleFlag = args.indexOf('--idle-ms')
    const idleRaw = idleFlag !== -1 ? args[idleFlag + 1] : undefined
    const idleMs = idleRaw !== undefined ? Number(idleRaw) : 30 * 60 * 1000
    if (!Number.isFinite(idleMs) || idleMs <= 0) {
      process.stderr.write(`serve: invalid --idle-ms ${idleRaw}\n`)
      return 2
    }
    const hostFlag = args.indexOf('--host')
    const host = hostFlag !== -1 ? args[hostFlag + 1] : undefined
    let runDir: string
    if (idOrPath.includes('/') || idOrPath.startsWith('.')) {
      runDir = idOrPath
    } else {
      const { resolveRunDir } = await import('../scripts/resolve-run.ts')
      try {
        runDir = (await resolveRunDir(idOrPath)).path
      } catch (err) {
        process.stderr.write(`serve: ${err instanceof Error ? err.message : String(err)}\n`)
        return 2
      }
    }
    // Auto-refresh: re-render findings.html with the currently-shipped CSS/JS
    // so serving an old archive picks up new report features. A failed refresh
    // leaves the previous page in place, so serve keeps going after reporting why.
    const { refreshFindings } = await import('../scripts/refresh.ts')
    try {
      await refreshFindings(runDir)
    } catch (err) {
      process.stderr.write(
        `serve: refresh failed, serving the previous page: ${err instanceof Error ? err.message : String(err)}\n`,
      )
    }
    const { runServe } = await import('../scripts/serve-cmd.ts')
    return runServe({ runDir, idleMs, host })
  },
  dedupe: async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('dedupe: missing <run-dir> [--threshold <0-10>]\n')
      return 2
    }
    const thresholdFlag = args.indexOf('--threshold')
    const thresholdRaw = thresholdFlag !== -1 ? args[thresholdFlag + 1] : undefined
    let threshold: number | undefined
    if (thresholdRaw !== undefined) {
      const n = Number(thresholdRaw)
      if (!Number.isFinite(n) || n < 0 || n > 10) {
        process.stderr.write(`dedupe: invalid --threshold ${thresholdRaw} (want 0-10)\n`)
        return 2
      }
      threshold = n
    }
    const { runDedupe } = await import('../scripts/dedupe-cmd.ts')
    return runDedupe(runDir, threshold !== undefined ? { threshold } : {})
  },
  'peer-run': async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('peer-run: missing <run-dir> [--batch <k>]\n')
      return 2
    }
    const flag = args.indexOf('--batch')
    const raw = flag !== -1 ? args[flag + 1] : undefined
    let batch: number | null = null
    if (flag !== -1) {
      const n = Number(raw)
      if (!Number.isInteger(n) || n <= 0) {
        process.stderr.write(`peer-run: invalid --batch ${raw} (want a positive integer)\n`)
        return 2
      }
      batch = n
    }
    const { runPeer } = await import('../scripts/peer-run.ts')
    const result = await runPeer(runDir, batch, process.env)
    if (!result.ok) {
      process.stderr.write(`peer-run: ${result.error}\n`)
      return 1
    }
    return 0
  },
  'critic-prompt': async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('critic-prompt: missing <run-dir> [--batch-size <n>]\n')
      return 2
    }
    const flag = args.indexOf('--batch-size')
    const raw = flag !== -1 ? args[flag + 1] : undefined
    let batchSize: number | undefined
    if (flag !== -1) {
      const n = Number(raw)
      if (!Number.isInteger(n) || n <= 0) {
        process.stderr.write(
          `critic-prompt: invalid --batch-size ${raw} (want a positive integer)\n`,
        )
        return 2
      }
      batchSize = n
    }
    const { runCriticPrompt } = await import('../scripts/critic-cmd.ts')
    return runCriticPrompt(runDir, batchSize !== undefined ? { batchSize } : {})
  },
  'critic-apply': async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('critic-apply: missing <run-dir> [--design-cap <n>]\n')
      return 2
    }
    const flag = args.indexOf('--design-cap')
    const raw = flag !== -1 ? args[flag + 1] : undefined
    let designCap: number | undefined
    if (flag !== -1) {
      const n = Number(raw)
      if (!Number.isInteger(n) || n < 0) {
        process.stderr.write(`critic-apply: invalid --design-cap ${raw} (want an integer >= 0)\n`)
        return 2
      }
      designCap = n
    }
    const { runCriticApply } = await import('../scripts/critic-cmd.ts')
    return runCriticApply(runDir, designCap !== undefined ? { designCap } : {})
  },
  'proof-prompt': async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('proof-prompt: missing <run-dir>\n')
      return 2
    }
    const { runProofPrompt } = await import('../scripts/proof-cmd.ts')
    return runProofPrompt(runDir)
  },
  'proof-apply': async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('proof-apply: missing <run-dir>\n')
      return 2
    }
    const { runProofApply } = await import('../scripts/proof-cmd.ts')
    return runProofApply(runDir)
  },
  shard: async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('shard: missing <run-dir> [--budget <n>] [--max-files <n>]\n')
      return 2
    }
    const numFlag = (name: string): number | undefined | null => {
      const idx = args.indexOf(name)
      if (idx === -1) return undefined
      const n = Number(args[idx + 1])
      if (!Number.isFinite(n) || n <= 0) {
        process.stderr.write(`shard: invalid ${name} ${args[idx + 1]} (want a positive number)\n`)
        return null
      }
      return n
    }
    const budget = numFlag('--budget')
    if (budget === null) return 2
    const maxFiles = numFlag('--max-files')
    if (maxFiles === null) return 2
    // `shardDiff` tolerates a missing diff.patch (setup calls it before the diff
    // can exist) and mkdirs `shards/` on the way, so a typo'd run directory would
    // otherwise be invented on disk and reported as a successful zero-shard split.
    const { stat } = await import('node:fs/promises')
    const isRunDir = await stat(runDir)
      .then((s) => s.isDirectory())
      .catch(() => false)
    if (!isRunDir) {
      process.stderr.write(`shard: no such run directory: ${runDir}\n`)
      return 2
    }
    const { shardDiff } = await import('../scripts/shard.ts')
    const manifest = await shardDiff(runDir, {
      ...(budget !== undefined ? { budget } : {}),
      ...(maxFiles !== undefined ? { maxFiles } : {}),
    })
    process.stdout.write(
      `${manifest.shards.length} shard(s), ${manifest.totalFiles} files, ${manifest.totalLines} patch lines\n`,
    )
    // The impact map's per-shard files name shard ids, which the re-split just renumbered.
    // runImpact reports its own outcome; the split itself has already succeeded.
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    if (existsSync(join(runDir, 'impact.json'))) {
      const { runImpact } = await import('../scripts/impact-cmd.ts')
      await runImpact(runDir)
    }
    return 0
  },
  impact: async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('impact: missing <run-dir>\n')
      return 2
    }
    const { runImpact } = await import('../scripts/impact-cmd.ts')
    return runImpact(runDir)
  },
  render: async (args) => {
    const runDir = args[0]
    const page = args[1]
    if (!runDir || (page !== 'progress' && page !== 'findings')) {
      process.stderr.write('render: missing <run-dir> <progress|findings> [--top <n>]\n')
      return 2
    }
    const flag = args.indexOf('--top')
    const raw = flag !== -1 ? args[flag + 1] : undefined
    let topN: number | undefined
    if (flag !== -1) {
      const n = Number(raw)
      if (!Number.isInteger(n) || n <= 0) {
        process.stderr.write(`render: invalid --top ${raw} (want a positive integer)\n`)
        return 1
      }
      topN = n
    }
    const { runRender } = await import('../scripts/render-cmd.ts')
    return runRender(runDir, page, topN !== undefined ? { topN } : {})
  },
  history: async (args) => {
    const runDir = args[0]
    if (!runDir || runDir.startsWith('-')) {
      process.stderr.write('history: missing <run-dir>\n')
      return 2
    }
    const { readHistory, renderHistory } = await import('../scripts/history.ts')
    try {
      const text = renderHistory(await readHistory(runDir))
      if (text !== '') process.stdout.write(`${text}\n`)
    } catch (err) {
      process.stderr.write(`history: ${err instanceof Error ? err.message : String(err)}\n`)
      return 1
    }
    return 0
  },
  labels: async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('labels: missing <run-dir>\n')
      return 2
    }
    const { runLabels } = await import('../scripts/labels-cmd.ts')
    return runLabels(runDir)
  },
  cleanup: async (args) => {
    const runDir = args[0]
    const repoFlag = args.indexOf('--repo')
    const graceFlag = args.indexOf('--kill-grace-ms')
    if (!runDir) {
      process.stderr.write('cleanup: missing <run-dir> [--repo <path>] [--kill-grace-ms <n>]\n')
      return 2
    }
    const repoPath = (repoFlag !== -1 ? args[repoFlag + 1] : undefined) ?? process.cwd()
    const killGraceRaw = graceFlag !== -1 ? args[graceFlag + 1] : undefined
    const killGraceMs = killGraceRaw !== undefined ? Number(killGraceRaw) : undefined
    if (killGraceMs !== undefined && (!Number.isFinite(killGraceMs) || killGraceMs < 0)) {
      process.stderr.write(`cleanup: invalid --kill-grace-ms ${killGraceRaw}\n`)
      return 2
    }
    const { runCleanup } = await import('../scripts/cleanup-cmd.ts')
    return runCleanup({
      runDir,
      repoPath,
      gitBin: process.env.MAGPIE_GIT_BIN || 'git',
      ghBin: process.env.MAGPIE_GH_BIN || 'gh',
      killGraceMs,
    })
  },
  status: async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write('status: missing <run-dir>\n')
      return 2
    }
    const { readTarget } = await import('../scripts/target.ts')
    try {
      await readTarget(runDir)
    } catch (err) {
      process.stderr.write(`status: ${err instanceof Error ? err.message : String(err)}\n`)
      return 2
    }
    const { runStatus } = await import('../scripts/status-cmd.ts')
    const result = await runStatus(runDir)
    process.stdout.write(`${JSON.stringify(result)}\n`)
    return 0
  },
  open: async (args) => {
    const dryRun = args.includes('--dry-run')
    const positional = args.filter((a) => !a.startsWith('--'))
    const idOrPath = positional[0]
    const { runOpen } = await import('../scripts/open-cmd.ts')
    return runOpen({ idOrPath, dryRun })
  },
  post: async (args) => {
    const runDir = args[0]
    if (!runDir) {
      process.stderr.write(
        'post: missing <run-dir> --ids <a,b,c> [--review] [--via recommended|selected|one|cli] [--include-summary auto|always|never] [--dry-run]\n',
      )
      return 2
    }
    const idsFlag = args.indexOf('--ids')
    const idsRaw = idsFlag !== -1 ? args[idsFlag + 1] : undefined
    if (!idsRaw) {
      process.stderr.write('post: missing --ids <a,b,c>\n')
      return 2
    }
    const findingIds = idsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (findingIds.length === 0) {
      process.stderr.write('post: --ids is empty\n')
      return 2
    }
    const summaryFlag = args.indexOf('--include-summary')
    const summaryRaw = summaryFlag !== -1 ? args[summaryFlag + 1] : undefined
    const includeSummary =
      summaryRaw === 'auto' || summaryRaw === 'always' || summaryRaw === 'never'
        ? summaryRaw
        : undefined
    if (summaryRaw !== undefined && includeSummary === undefined) {
      process.stderr.write(`post: invalid --include-summary ${summaryRaw}\n`)
      return 2
    }
    const viaFlag = args.indexOf('--via')
    const viaRaw = viaFlag !== -1 ? args[viaFlag + 1] : undefined
    const { POST_VIAS, parseVia } = await import('../scripts/labels.ts')
    const via = viaFlag !== -1 ? parseVia(viaRaw) : 'cli'
    if (!via) {
      process.stderr.write(`post: invalid --via ${viaRaw} (want ${POST_VIAS.join('|')})\n`)
      return 2
    }
    const dryRun = args.includes('--dry-run')
    if (args.includes('--review')) {
      const { runPostReview } = await import('../scripts/post-cmd.ts')
      const review = await runPostReview({ runDir, findingIds, via, dryRun })
      if (review.error) {
        process.stderr.write(`post: ${review.error}\n`)
        return 2
      }
      const { ok, reviewId, results } = review
      process.stdout.write(`${JSON.stringify({ ok, reviewId, results })}\n`)
      return ok ? 0 : 1
    }
    const { runPost } = await import('../scripts/post-cmd.ts')
    const outcome = await runPost({
      runDir,
      findingIds,
      dryRun,
      via,
      ...(includeSummary ? { includeSummary } : {}),
    })
    process.stdout.write(`${JSON.stringify(outcome)}\n`)
    return outcome.ok ? 0 : 1
  },
  preview: async (args) => {
    if (args.includes('--help') || args.includes('-h')) {
      process.stdout.write(`${USAGE_PREVIEW}\n`)
      return 0
    }
    const { KNOWN_STAGE_PRESETS, DEFAULT_STAGE, runPreview } = await import(
      '../scripts/preview-cmd.ts'
    )
    if (args.includes('--list-stages')) {
      for (const s of KNOWN_STAGE_PRESETS) process.stdout.write(`${s}\n`)
      return 0
    }
    const pageFlag = args.indexOf('--page')
    const pageRaw = pageFlag !== -1 ? args[pageFlag + 1] : 'both'
    if (pageRaw !== 'findings' && pageRaw !== 'progress' && pageRaw !== 'both') {
      process.stderr.write(`preview: invalid --page ${pageRaw} (want findings|progress|both)\n`)
      return 2
    }
    const stageFlag = args.indexOf('--stage')
    const stageRaw = stageFlag !== -1 ? args[stageFlag + 1] : DEFAULT_STAGE
    if (!stageRaw || !KNOWN_STAGE_PRESETS.includes(stageRaw as never)) {
      process.stderr.write(
        `preview: invalid --stage ${stageRaw}. Use --list-stages to see available presets.\n`,
      )
      return 2
    }
    const fixtureFlag = args.indexOf('--fixture')
    const outFlag = args.indexOf('--out')
    const result = await runPreview({
      page: pageRaw,
      stage: stageRaw as never,
      ...(fixtureFlag !== -1 && args[fixtureFlag + 1] ? { fixtureDir: args[fixtureFlag + 1] } : {}),
      ...(outFlag !== -1 && args[outFlag + 1] ? { outDir: args[outFlag + 1] } : {}),
      openInBrowser: !args.includes('--no-open') && !args.includes('--dry-run'),
      dryRun: args.includes('--dry-run'),
    })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 0
  },
  '--list-runs': async () => {
    const { listRuns } = await import('../scripts/housekeeping-cmd.ts')
    const runs = await listRuns()
    for (const r of runs) {
      process.stdout.write(`${r.id}\t${r.archived ? 'archived' : 'active'}\t${r.path}\n`)
    }
    return 0
  },
  '--cleanup-run': async (args) => {
    const id = args[0]
    if (!id) {
      process.stderr.write('--cleanup-run: missing <id>\n')
      return 2
    }
    const { cleanupRun } = await import('../scripts/housekeeping-cmd.ts')
    return cleanupRun(undefined, id)
  },
}

async function main(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === '--help' || sub === '-h') {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  if (sub === '--version' || sub === '-V') {
    process.stdout.write(`magpie ${VERSION}\n`)
    return 0
  }
  if (!sub) {
    process.stderr.write(`${USAGE}\n`)
    return 2
  }
  const handler = HANDLERS[sub]
  if (!handler) {
    process.stderr.write(`Unknown subcommand: ${sub}\n${USAGE}\n`)
    return 2
  }
  return await handler(rest)
}

const code = await main(process.argv.slice(2))
process.exit(code)
