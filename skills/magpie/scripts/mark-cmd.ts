import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DISMISS_REASONS } from './labels.ts'
import { parseFinding } from './types.ts'

export const MARK_VERBS = ['select', 'deselect', 'dismiss', 'undismiss'] as const

function fail(message: string): number {
  process.stderr.write(`mark: ${message}\n`)
  return 2
}

/** Appends one event in the shape the HTML report's POST /events writes. */
export async function runMark(input: {
  runDir: string
  id: string
  verb: string
  reason?: string
}): Promise<number> {
  const verb = MARK_VERBS.find((v) => v === input.verb)
  if (!verb) return fail(`unknown action ${input.verb} (want ${MARK_VERBS.join('|')})`)
  // readDismissed throws on a dismiss line with an unknown reason, so one must never be written.
  const reason = DISMISS_REASONS.find((r) => r === input.reason)
  if (verb === 'dismiss' && !reason) {
    return fail(`invalid dismiss reason ${input.reason} (want ${DISMISS_REASONS.join('|')})`)
  }
  if (verb !== 'dismiss' && input.reason !== undefined) {
    return fail(
      `unexpected ${input.reason} after ${verb} (usage: mark <run-dir> <id> select|deselect|undismiss | dismiss <reason>)`,
    )
  }

  const findingsPath = join(input.runDir, 'findings.final.json')
  if (!existsSync(findingsPath)) return fail(`${findingsPath} is missing`)
  let ids: string[]
  try {
    const raw: unknown = JSON.parse(await readFile(findingsPath, 'utf8'))
    if (!Array.isArray(raw)) throw new Error(`${findingsPath}: expected an array of findings`)
    ids = raw.map((f) => parseFinding(f).id)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  if (!ids.includes(input.id)) return fail(`no finding ${input.id} in ${findingsPath}`)

  const event = {
    type: verb,
    findingId: input.id,
    ...(verb === 'dismiss' ? { reason } : {}),
    timestamp: Date.now(),
  }
  const stateDir = join(input.runDir, 'state')
  await mkdir(stateDir, { recursive: true })
  await appendFile(join(stateDir, 'events'), `${JSON.stringify(event)}\n`)
  return 0
}
