import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { filePathMatches, parseUnifiedDiffToHunks, splitDiffByFile } from './diff-utils.ts'
import { foldSelection, readDismissed, readJsonLines } from './labels.ts'
import { rankActionable } from './render-issues-list.ts'
import { readTarget } from './target.ts'
import { type PostStatusMap, parseFinding, type ReviewFinding } from './types.ts'

export type ViewFinding = {
  id: string
  file: string
  line: number | null
  severity: string
  action: string
  title: string
  description: string
  suggestion: { body: string } | null
  proof: unknown | null
  hunk: string | null
  fileDiff: string | null
  postStatus: 'posted' | 'failed' | null
  postMessage: string | null
  dismissed: string | null
  selected: boolean
  recommended: boolean
}

export type View = {
  pr: { number: number; title: string; url: string }
  findings: ViewFinding[]
}

function fail(message: string): number {
  process.stderr.write(`view: ${message}\n`)
  return 2
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function readPr(path: string): Promise<View['pr']> {
  if (!existsSync(path)) throw new Error(`${path} is missing`)
  const raw = await readJson(path)
  if (typeof raw !== 'object' || raw === null) throw new Error(`${path}: expected an object`)
  const { number, title, url } = raw as Record<string, unknown>
  if (typeof number !== 'number') throw new Error(`${path}: number must be a number`)
  if (typeof title !== 'string') throw new Error(`${path}: title must be a string`)
  if (typeof url !== 'string') throw new Error(`${path}: url must be a string`)
  return { number, title, url }
}

/** The hunk, header included, whose new-side range holds `line`. */
function hunkAt(section: string, line: number): string | null {
  const hunks = parseUnifiedDiffToHunks(section)
  const blocks = section.split(/^(?=@@ )/m).filter((block) => block.startsWith('@@ '))
  const index = hunks.findIndex((h) => line >= h.newStart && line < h.newStart + h.newLines)
  return blocks[index] ?? null
}

function postFields(status: PostStatusMap[string] | undefined): {
  postStatus: ViewFinding['postStatus']
  postMessage: string | null
} {
  if (status === 'posted') return { postStatus: 'posted', postMessage: null }
  if (status?.status === 'failed') return { postStatus: 'failed', postMessage: status.message }
  return { postStatus: null, postMessage: null }
}

export async function runView(runDir: string, top: number): Promise<number> {
  try {
    const target = await readTarget(runDir)
    if (target.mode === 'local') return fail(`${runDir} is a local run; there is nothing to post`)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  const findingsPath = join(runDir, 'findings.final.json')
  if (!existsSync(findingsPath)) {
    process.stderr.write(`view: ${findingsPath} is missing\n`)
    return 4
  }

  let findings: ReviewFinding[]
  let pr: View['pr']
  let selected: Set<string>
  let dismissed: Map<string, string>
  try {
    const raw = await readJson(findingsPath)
    if (!Array.isArray(raw)) throw new Error(`${findingsPath}: expected an array of findings`)
    findings = raw.map(parseFinding)
    pr = await readPr(join(runDir, 'pr.json'))
    selected = foldSelection(await readJsonLines(join(runDir, 'state', 'events')))
    dismissed = await readDismissed(runDir)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }

  const statusPath = join(runDir, 'post-status.json')
  let postStatus: PostStatusMap = {}
  if (existsSync(statusPath)) {
    try {
      postStatus = (await readJson(statusPath)) as PostStatusMap
    } catch (err) {
      return fail(
        `${statusPath} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  const diffPath = join(runDir, 'diff.patch')
  const sections = existsSync(diffPath)
    ? splitDiffByFile(await readFile(diffPath, 'utf8'))
    : new Map<string, string>()
  const recommended = new Set(
    rankActionable(findings, postStatus, dismissed, top).recommended.map((f) => f.id),
  )

  const view: View = {
    pr,
    findings: findings.map((f): ViewFinding => {
      const fileDiff = [...sections].find(([path]) => filePathMatches(path, f.file))?.[1] ?? null
      return {
        id: f.id,
        file: f.file,
        line: f.line,
        severity: f.severity,
        action: f.risk.action,
        title: f.title,
        description: f.description,
        suggestion: f.suggestion ? { body: f.suggestion.body } : null,
        proof: f.proof ?? null,
        hunk: fileDiff !== null && f.line !== null ? hunkAt(fileDiff, f.line) : null,
        fileDiff,
        ...postFields(postStatus[f.id]),
        dismissed: dismissed.get(f.id) ?? null,
        selected: selected.has(f.id),
        recommended: recommended.has(f.id),
      }
    }),
  }
  process.stdout.write(`${JSON.stringify(view)}\n`)
  return 0
}
