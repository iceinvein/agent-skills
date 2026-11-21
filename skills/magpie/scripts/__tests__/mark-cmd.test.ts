import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDismissed } from '../labels.ts'

const FIXTURE = new URL('../../fixtures/example-pr', import.meta.url).pathname
const CLI = new URL('../../bin/magpie.ts', import.meta.url).pathname

let runDir: string
let eventsPath: string

beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), 'magpie-mark-'))
  await cp(FIXTURE, runDir, { recursive: true })
  eventsPath = join(runDir, 'state', 'events')
})

afterEach(async () => {
  await rm(runDir, { recursive: true, force: true })
})

async function mark(args: string[]): Promise<{ exit: number; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, 'mark', runDir, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const exit = await proc.exited
  const stderr = await new Response(proc.stderr).text()
  return { exit, stderr }
}

async function eventLines(): Promise<Array<Record<string, unknown>>> {
  const text = await readFile(eventsPath, 'utf8')
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

const EXISTING = '{"type":"select","findingId":"perf-1","timestamp":1}\n'

async function seedEvents(): Promise<void> {
  await mkdir(join(runDir, 'state'), { recursive: true })
  await writeFile(eventsPath, EXISTING)
}

test('mark select appends one select line for the finding', async () => {
  const result = await mark(['bugs-1', 'select'])
  expect(result.stderr).toBe('')
  expect(result.exit).toBe(0)
  const lines = await eventLines()
  expect(lines).toHaveLength(1)
  expect(lines[0]?.type).toBe('select')
  expect(lines[0]?.findingId).toBe('bugs-1')
  expect(typeof lines[0]?.timestamp).toBe('number')
})

test('mark appends after the events already in state/events', async () => {
  await seedEvents()
  expect((await mark(['bugs-1', 'deselect'])).exit).toBe(0)
  const lines = await eventLines()
  expect(lines.map((l) => [l.type, l.findingId])).toEqual([
    ['select', 'perf-1'],
    ['deselect', 'bugs-1'],
  ])
})

test('mark dismiss writes the reason on the line', async () => {
  expect((await mark(['bugs-1', 'dismiss', 'style'])).exit).toBe(0)
  const lines = await eventLines()
  expect(lines).toHaveLength(1)
  expect(lines[0]?.type).toBe('dismiss')
  expect(lines[0]?.findingId).toBe('bugs-1')
  expect(lines[0]?.reason).toBe('style')
})

test('a dismissal written by mark is read back by readDismissed with its reason', async () => {
  expect((await mark(['bugs-1', 'dismiss', 'style'])).exit).toBe(0)
  expect(await readDismissed(runDir)).toEqual(new Map([['bugs-1', 'style']]))
})

test('mark undismiss appends an undismiss line', async () => {
  expect((await mark(['bugs-1', 'undismiss'])).exit).toBe(0)
  const lines = await eventLines()
  expect(lines.map((l) => [l.type, l.findingId])).toEqual([['undismiss', 'bugs-1']])
})

test('mark of an id not in findings.final.json exits 2 and leaves state/events unchanged', async () => {
  await seedEvents()
  const result = await mark(['nope-1', 'select'])
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('nope-1')
  expect(await readFile(eventsPath, 'utf8')).toBe(EXISTING)
})

test('mark with an unknown verb exits 2 and leaves state/events unchanged', async () => {
  await seedEvents()
  const result = await mark(['bugs-1', 'toggle'])
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('toggle')
  expect(await readFile(eventsPath, 'utf8')).toBe(EXISTING)
})

test('mark dismiss with an unknown reason exits 2 and leaves state/events unchanged', async () => {
  await seedEvents()
  const result = await mark(['bugs-1', 'dismiss', 'meh'])
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('meh')
  expect(await readFile(eventsPath, 'utf8')).toBe(EXISTING)
})

test('mark dismiss without a reason exits 2 and leaves state/events unchanged', async () => {
  await seedEvents()
  const result = await mark(['bugs-1', 'dismiss'])
  expect(result.exit).toBe(2)
  expect(await readFile(eventsPath, 'utf8')).toBe(EXISTING)
})

test('mark with a reason after a verb other than dismiss exits 2 and leaves state/events unchanged', async () => {
  await seedEvents()
  const result = await mark(['bugs-1', 'select', 'wrong'])
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('wrong')
  expect(await readFile(eventsPath, 'utf8')).toBe(EXISTING)
})

test('a rejected mark on a run with no state/events creates no file', async () => {
  expect((await mark(['nope-1', 'select'])).exit).toBe(2)
  expect(existsSync(eventsPath)).toBe(false)
})
