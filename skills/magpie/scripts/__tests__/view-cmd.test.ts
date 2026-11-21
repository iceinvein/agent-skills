import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runView } from '../view-cmd.ts'

const FIXTURE = new URL('../../fixtures/example-pr', import.meta.url).pathname
const CLI = new URL('../../bin/magpie.ts', import.meta.url).pathname

type ViewFinding = {
  id: string
  hunk: string | null
  fileDiff: string | null
  postStatus: 'posted' | 'failed' | null
  postMessage: string | null
  dismissed: string | null
  selected: boolean
  recommended: boolean
}
type View = { pr: { number: number; title: string; url: string }; findings: ViewFinding[] }

let runDir: string

beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), 'magpie-view-'))
  await cp(FIXTURE, runDir, { recursive: true })
  await writeFile(join(runDir, 'target.json'), JSON.stringify({ mode: 'pr', root: '/wt' }))
})

afterEach(async () => {
  await rm(runDir, { recursive: true, force: true })
})

async function view(
  args: string[] = [],
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, 'view', runDir, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const exit = await proc.exited
  const stdout = await new Response(proc.stdout).text()
  const stderr = await new Response(proc.stderr).text()
  return { exit, stdout, stderr }
}

async function viewOk(args: string[] = []): Promise<View> {
  const result = await view(args)
  expect(result.stderr).toBe('')
  expect(result.exit).toBe(0)
  return JSON.parse(result.stdout) as View
}

function finding(v: View, id: string): ViewFinding {
  const f = v.findings.find((x) => x.id === id)
  if (!f) throw new Error(`no finding ${id} in view`)
  return f
}

async function writeEvents(lines: string[]): Promise<void> {
  await mkdir(join(runDir, 'state'), { recursive: true })
  await writeFile(join(runDir, 'state', 'events'), `${lines.join('\n')}\n`)
}

test('view prints the PR number, title and url from pr.json', async () => {
  const v = await viewOk()
  expect(v.pr).toEqual({
    number: 1337,
    title: 'Migrate session store to Redis and introduce TextOnlyPrompt abstraction',
    url: 'https://github.com/example/repo/pull/1337',
  })
})

test('view lists findings in findings.final.json order', async () => {
  const v = await viewOk()
  expect(v.findings.map((f) => f.id)).toEqual([
    'security-1',
    'bugs-1',
    'perf-1',
    'code-smells-1',
    'arch-1',
    'bugs-2',
    'code-smells-2',
    'perf-2',
  ])
})

test('the hunk of a finding is the diff.patch hunk whose new side holds its line', async () => {
  const hunk = finding(await viewOk(), 'security-1').hunk
  expect(
    hunk?.startsWith('@@ -80,20 +80,35 @@ function validateToken(token: string): boolean {\n'),
  ).toBe(true)
  expect(hunk).toContain("+  await redis.set(key, token, 'EX', SESSION_TTL_SECONDS)")
  expect(hunk).not.toContain('diff --git')
})

test('the fileDiff of a finding is the whole diff --git section of its file', async () => {
  const fileDiff = finding(await viewOk(), 'security-1').fileDiff
  expect(fileDiff?.startsWith('diff --git a/src/api/session.ts b/src/api/session.ts\n')).toBe(true)
  expect(fileDiff).not.toContain('src/cache/invalidation.ts')
})

test('a finding in a file diff.patch does not cover has a null hunk and fileDiff', async () => {
  const f = finding(await viewOk(), 'code-smells-1')
  expect(f.hunk).toBeNull()
  expect(f.fileDiff).toBeNull()
})

test('without diff.patch every hunk and fileDiff is null', async () => {
  await rm(join(runDir, 'diff.patch'))
  const v = await viewOk()
  expect(v.findings.every((f) => f.hunk === null && f.fileDiff === null)).toBe(true)
})

test('a finding stored as posted has postStatus posted and no message', async () => {
  const f = finding(await viewOk(), 'security-1')
  expect(f.postStatus).toBe('posted')
  expect(f.postMessage).toBeNull()
})

test('a finding stored as failed has postStatus failed with the stored message', async () => {
  const f = finding(await viewOk(), 'perf-1')
  expect(f.postStatus).toBe('failed')
  expect(f.postMessage).toBe('HTTP 422: pull_request_review_thread: line out of diff')
})

test('a finding with no post record has postStatus null', async () => {
  expect(finding(await viewOk(), 'bugs-1').postStatus).toBeNull()
})

test('with no events file nothing is selected', async () => {
  const v = await viewOk()
  expect(v.findings.filter((f) => f.selected)).toEqual([])
})

test('a select event for a finding makes it selected', async () => {
  await writeEvents([JSON.stringify({ type: 'select', findingId: 'bugs-1', timestamp: 1 })])
  const v = await viewOk()
  expect(v.findings.filter((f) => f.selected).map((f) => f.id)).toEqual(['bugs-1'])
})

test('a dismiss event sets the finding dismissed with its reason', async () => {
  await writeEvents([
    JSON.stringify({ type: 'dismiss', findingId: 'bugs-2', reason: 'not-worth-it', timestamp: 1 }),
  ])
  const v = await viewOk()
  expect(v.findings.filter((f) => f.dismissed !== null).map((f) => [f.id, f.dismissed])).toEqual([
    ['bugs-2', 'not-worth-it'],
  ])
})

// Risk scores from the fixture: security-1 10 (posted), bugs-1 8.8, arch-1 7.2 (posted),
// perf-1 6.4, code-smells-1 6.2, bugs-2 4.4; code-smells-2 and perf-2 are suggestions.
test('--top 2 recommends the two highest-ranked actionable findings', async () => {
  const v = await viewOk(['--top', '2'])
  expect(v.findings.filter((f) => f.recommended).map((f) => f.id)).toEqual(['security-1', 'bugs-1'])
})

test('a dismissed finding drops out of the recommended set', async () => {
  await writeEvents([
    JSON.stringify({ type: 'dismiss', findingId: 'bugs-1', reason: 'wrong', timestamp: 1 }),
  ])
  const v = await viewOk(['--top', '2'])
  expect(v.findings.filter((f) => f.recommended).map((f) => f.id)).toEqual(['security-1', 'arch-1'])
})

test('a malformed events line exits 2 naming the line', async () => {
  await writeEvents([
    JSON.stringify({ type: 'select', findingId: 'bugs-1', timestamp: 1 }),
    '{nope',
  ])
  const result = await view()
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain(`${join(runDir, 'state', 'events')}:2 is not valid JSON`)
})

test('a malformed post-status.json exits 2 with one stderr line naming it', async () => {
  await writeFile(join(runDir, 'post-status.json'), '{ not json')
  const result = await view()
  expect(result.exit).toBe(2)
  expect(result.stderr).toStartWith(`view: ${join(runDir, 'post-status.json')}`)
  expect(result.stderr.trimEnd().split('\n')).toHaveLength(1)
})

test('a run without pr.json exits 2', async () => {
  await rm(join(runDir, 'pr.json'))
  const result = await view()
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('pr.json')
})

test('a pr.json without a url exits 2', async () => {
  await writeFile(join(runDir, 'pr.json'), JSON.stringify({ number: 1337, title: 'x' }))
  const result = await view()
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('url')
})

test('--top 0 exits 2', async () => {
  expect((await view(['--top', '0'])).exit).toBe(2)
})

test('--top x exits 2', async () => {
  expect((await view(['--top', 'x'])).exit).toBe(2)
})

test('a local run exits 2', async () => {
  await writeFile(join(runDir, 'target.json'), JSON.stringify({ mode: 'local', root: '/repo' }))
  const result = await view()
  expect(result.exit).toBe(2)
  expect(result.stderr).toContain('local')
})

test('a run without findings.final.json exits 4', async () => {
  await rm(join(runDir, 'findings.final.json'))
  expect((await view()).exit).toBe(4)
})

test('runView returns 4 when findings.final.json is missing', async () => {
  await rm(join(runDir, 'findings.final.json'))
  expect(await runView(runDir, 10)).toBe(4)
})
