import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The kit runs with no process or file system, so magpie is played here by a
// process.run hook that keeps the run's selection and post status in memory.
// Its findings are the example-pr fixture's (skills/magpie/fixtures/example-pr),
// written out by hand as `magpie view` prints them.
const RUN = '/tmp/magpie-run'
const BIN = '/opt/magpie/bin/magpie'
const PATH = '/opt/fake-gh:/opt/bun/bin:/usr/bin:/bin'
const SURFACES = ['terminal', 'desktop'] as const

// diff.patch's hunk for src/api/session.ts as the fixture holds it. Its header
// counts disagree with its body, so the engine draws it as plain code.
const SECURITY_HUNK = [
  "@@ -80,20 +80,35 @@ function validateToken(token: string): boolean {",
  "   return token.length > 16",
  " }",
  "",
  "-export async function createSession(userId: string, token: string) {",
  "-  // Session key uses tenant id for isolation",
  "-  const key = `session:${userId}`",
  "-  await redis.set(key, token)",
  "-  return {",
  "-    userId,",
  "-    createdAt: new Date(),",
  "-  }",
  "+const SESSION_TTL_SECONDS = 60 * 60 * 8 // 8h",
  "+const sessionKey = (tenantId: string, userId: string) => `t:${tenantId}:session:${userId}`",
  "+",
  "+export async function createSession(tenantId: string, userId: string, token: string) {",
  "+  const key = sessionKey(tenantId, userId)",
  "+  await redis.set(key, token, 'EX', SESSION_TTL_SECONDS)",
  "+  const sessionToken = await redis.get(key)",
  "+  return {",
  "+    tenantId,",
  "+    userId,",
  "+    token: sessionToken,",
  "+    createdAt: new Date(),",
  "+    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),",
  "+  }",
  " }",
].join('\n')

type Row = [id: string, file: string, line: number, severity: string, title: string, recommended: boolean]

const ROWS: Row[] = [
  ['security-1', 'src/api/session.ts', 87, 'blocker', 'Session token written to Redis with no TTL', true],
  ['bugs-1', 'src/cache/invalidation.ts', 142, 'high', 'invalidate() reads then writes the cache version', true],
  ['perf-1', 'src/dashboard/recent-activity.tsx', 58, 'high', 'RecentActivity rebuilds the timeline', true],
  ['code-smells-1', 'src/lib/parser.ts', 156, 'medium', 'Three near-identical parseX functions', true],
  ['arch-1', 'src/services/auth/index.ts', 24, 'medium', 'AuthService imports from src/db/users', true],
  ['bugs-2', 'src/utils/format-currency.ts', 8, 'medium', 'formatCurrency loses zero-decimal currencies', true],
  ['code-smells-2', 'src/components/Button.tsx', 12, 'low', 'Button takes three boolean variant flags', false],
  ['perf-2', 'vendor/legacy/heavy-parser.js', 412, 'low', 'Synchronous regex compilation in a hot loop', false],
]

// The person typing /magpie-panel at the prompt.
const SLASH_COMMAND = {
  command: 'magpie-panel',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 200 },
} as const

type TestEngine = Parameters<TestBody>[0]
type TestOn = Parameters<TestBody>[1]

type Run = { argv: readonly string[]; env: Record<string, string> | undefined }

function fakeMagpie(
  on: TestOn,
  opts: { missingFindings?: boolean; gh?: 'ok' | 'fails'; fileDiffs?: Record<string, string> } = {},
) {
  const runs: Run[] = []
  // magpie cleanup renames the run dir away, so a fs.exists hook stands in for the disk.
  let archived = false
  const selected = new Set<string>()
  const dismissed = new Map<string, string>()
  const posted = new Set(['security-1', 'arch-1'])
  const exit = (exitCode: number, stdout: string, stderr = '') => ({
    value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
  })
  const view = () => ({
    pr: { number: 1337, title: 'Migrate session store to Redis', url: 'https://github.com/example/repo/pull/1337' },
    findings: ROWS.map(([id, file, line, severity, title, recommended]) => ({
      id,
      file,
      line,
      severity,
      title,
      description: `Observation about ${id}.`,
      suggestion: null,
      proof: null,
      hunk: id === 'security-1' ? SECURITY_HUNK : null,
      fileDiff:
        opts.fileDiffs?.[id] ??
        (id === 'security-1' ? `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n${SECURITY_HUNK}` : null),
      postStatus: posted.has(id) ? 'posted' : id === 'perf-1' ? 'failed' : null,
      postMessage: id === 'perf-1' ? 'HTTP 422: pull_request_review_thread: line out of diff' : null,
      dismissed: dismissed.get(id) ?? null,
      selected: selected.has(id),
      recommended: recommended && !dismissed.has(id),
    })),
  })
  on('process.run', (_, e) => {
    runs.push({ argv: e.argv, env: e.init?.env })
    const [, verb, , ...rest] = e.argv
    if (verb === 'view') {
      if (archived) return exit(2, '', `view: ${RUN} is not a magpie run\n`)
      if (opts.missingFindings) return exit(4, '', `view: ${RUN}/findings.final.json is missing\n`)
      return exit(0, JSON.stringify(view()))
    }
    if (verb === 'mark') {
      const [id, action, reason] = rest as [string, string, string | undefined]
      if (action === 'select') selected.add(id)
      if (action === 'deselect') selected.delete(id)
      if (action === 'dismiss') dismissed.set(id, reason as string)
      if (action === 'undismiss') dismissed.delete(id)
      return exit(0, '')
    }
    if (verb === 'post') {
      if (opts.gh === 'fails') {
        return exit(1, '{"ok":false,"reviewId":null,"results":[{"id":"bugs-1","status":"failed","message":"HTTP 502: bad gateway"}]}\n')
      }
      for (const id of (rest[2] as string).split(',')) posted.add(id)
      return exit(0, '{"reviewId":501}')
    }
    return exit(2, '', `fake magpie: unexpected ${e.argv.join(' ')}`)
  })
  on('fs.exists', (_, e) => ({ value: e.path === RUN && !archived }))

  return {
    runs,
    // A selection the HTML report or the agent records without the pane.
    selectOutside: (id: string) => selected.add(id),
    // What `magpie cleanup` does to the run dir.
    archive: () => {
      archived = true
    },
  }
}

function engine(on: TestOn) {
  const opened: string[] = []
  const toasts: string[] = []
  on('tool.register', (_, e) => ({ value: { tool: `mcp__magpie-panel__${e.name}` } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { opened, toasts }
}

const PANE = {
  plugin: 'magpie-panel',
  component: 'Pane',
  requestId: 'magpie-findings',
  props: {
    title: 'magpie: PR #1337',
    isFocused: true,
    bodyColumns: 120,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const


async function start($: TestEngine) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
}

function showFindings($: TestEngine, input: Record<string, string> = { runDir: RUN, magpieBin: BIN, path: PATH }) {
  return $.tool.run({ tool: 'mcp__magpie-panel__show_findings', tool_use_id: 'call-1', ...input })
}

test('calling show_findings opens the pane listing the 8 findings', async ($, on) => {
  const { opened } = engine(on)
  fakeMagpie(on)
  await start($)
  await showFindings($)
  expect(opened).toEqual(['magpie-findings'])

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const rows = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('focus-'))
    expect(rows.map(r => r.key)).toEqual([
      'focus-security-1',
      'focus-bugs-1',
      'focus-perf-1',
      'focus-code-smells-1',
      'focus-arch-1',
      'focus-bugs-2',
      'focus-code-smells-2',
      'focus-perf-2',
    ])
    await ui.unmount()
  }
})

test('show_findings runs magpie view with the PATH it was given', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  await start($)
  await showFindings($)
  expect(magpie.runs).toEqual([{ argv: [BIN, 'view', RUN], env: { PATH } }])
})

test('a run dir without findings.final.json answers an error naming it and opens nothing', async ($, on) => {
  const { opened } = engine(on)
  fakeMagpie(on, { missingFindings: true })
  await start($)
  const answer = await showFindings($)
  expect(answer).toEqual({ deny: `view: ${RUN}/findings.final.json is missing` })
  expect(opened).toEqual([])
})

test('a relative run dir is refused before magpie runs', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  await start($)
  const answer = await showFindings($, { runDir: 'runs/1337', magpieBin: BIN, path: PATH })
  expect(answer).toEqual({ deny: 'show_findings: runDir must be an absolute path' })
  expect(magpie.runs).toEqual([])
})

test('focusing security-1 draws its hunk', async ($, on) => {
  engine(on)
  fakeMagpie(on)
  await start($)
  await showFindings($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'focus-security-1' })
    const code = await ui.find({ type: 'Code' })
    expect(code?.text.startsWith('@@ -80,20 +80,35 @@')).toBe(true)
    await ui.unmount()
  }
})

test('focusing code-smells-1 says diff.patch has no section for its file', async ($, on) => {
  engine(on)
  fakeMagpie(on)
  await start($)
  await showFindings($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'focus-code-smells-1' })
    expect(await ui.find({ type: 'Text', text: 'diff.patch has no section for this file' })).toBeDefined()
    expect(await ui.find({ type: 'Code' })).toBeUndefined()
    await ui.unmount()
  }
})

test('pressing toggle on bugs-1 records a select and the row shows selected', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  await start($)
  await showFindings($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'toggle-bugs-1' }))?.props.label).toBe('[ ]')
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'toggle-bugs-1' })
  expect(magpie.runs.slice(1)).toEqual([
    { argv: [BIN, 'mark', RUN, 'bugs-1', 'select'], env: { PATH } },
    { argv: [BIN, 'view', RUN], env: { PATH } },
  ])
  expect((await ui.find({ key: 'toggle-bugs-1' }))?.props.label).toBe('[x]')
  await ui.unmount()
})

test('choosing a dismiss reason records a dismissal and the row shows it', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'focus-bugs-2' })
  await ui.select({ key: 'dismiss', value: 'style' })
  expect(magpie.runs[1]).toEqual({ argv: [BIN, 'mark', RUN, 'bugs-2', 'dismiss', 'style'], env: { PATH } })
  expect((await ui.find({ key: 'focus-bugs-2' }))?.props.label).toContain('dismissed: style')
  await ui.unmount()
})

test('Post selected is not offered while nothing is selected', async ($, on) => {
  engine(on)
  fakeMagpie(on)
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'post-selected' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Post selected (0)' })).toBeDefined()
  await ui.unmount()
})

test('Post selected posts the selected ids as one review and the row shows posted', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on, { gh: 'ok' })
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'toggle-bugs-1' })
  await ui.press({ key: 'post-selected' })
  expect(magpie.runs[3]).toEqual({
    argv: [BIN, 'post', RUN, '--review', '--ids', 'bugs-1', '--via', 'selected'],
    env: { PATH },
  })
  expect((await ui.find({ key: 'focus-bugs-1' }))?.props.label).toContain('posted')
  await ui.unmount()
})

test('a failing gh shows its error in the pane and as a toast', async ($, on) => {
  const { toasts } = engine(on)
  fakeMagpie(on, { gh: 'fails' })
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'focus-bugs-1' })
  await ui.press({ key: 'post-one' })
  expect(await ui.find({ type: 'Text', text: /HTTP 502: bad gateway/ })).toBeDefined()
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toContain('HTTP 502: bad gateway')
  await ui.unmount()
})

test('a Bash call running magpie redraws a selection made outside the pane', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  on('tool.call', () => ({ result: {} }))
  await start($)
  await showFindings($)
  magpie.selectOutside('code-smells-1')
  await $.tool.call({ tool: 'Bash', command: `magpie mark ${RUN} code-smells-1 select` })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'toggle-code-smells-1' }))?.props.label).toBe('[x]')
  await ui.unmount()
})

test('a Bash call after the run dir was archived runs no view, toasts nothing and the pane says archived', async ($, on) => {
  const { toasts } = engine(on)
  const magpie = fakeMagpie(on)
  on('tool.call', () => ({ result: {} }))
  await start($)
  await showFindings($)
  magpie.archive()
  await $.tool.call({ tool: 'Bash', command: `magpie cleanup ${RUN}` })
  await $.tool.call({ tool: 'Bash', command: 'magpie --version' })
  expect(magpie.runs).toHaveLength(1)
  expect(toasts).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: `The magpie run ${RUN} was archived.` })).toBeDefined()
  await ui.unmount()
})

test('/magpie-panel after the run dir was archived says no run has been shown', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  on('tool.call', () => ({ result: {} }))
  await start($)
  await showFindings($)
  magpie.archive()
  await $.tool.call({ tool: 'Bash', command: `magpie cleanup ${RUN}` })
  const answer = await $.command.run(SLASH_COMMAND)
  expect(answer).toEqual({ text: 'No magpie run has been shown in this session yet.' })
})

test('a binary file shown whole says its diff has no hunks', async ($, on) => {
  engine(on)
  fakeMagpie(on, { fileDiffs: { 'perf-2': 'diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n' } })
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'focus-perf-2' })
  await ui.press({ key: 'diff-toggle' })
  expect(await ui.find({ type: 'Text', text: "diff.patch has no hunks for this file" })).toBeDefined()
  expect(await ui.find({ type: 'Code' })).toBeUndefined()
  await ui.unmount()
})

test('pressing Refresh runs magpie view once', async ($, on) => {
  engine(on)
  const magpie = fakeMagpie(on)
  await start($)
  await showFindings($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'refresh' })
  expect(magpie.runs.slice(1)).toEqual([{ argv: [BIN, 'view', RUN], env: { PATH } }])
  await ui.unmount()
})

test('/magpie-panel reopens the pane for the run shown', async ($, on) => {
  const { opened } = engine(on)
  fakeMagpie(on)
  await start($)
  await showFindings($)
  const answer = await $.command.run(SLASH_COMMAND)
  expect(answer).toEqual({ text: 'magpie pane opened for PR #1337.' })
  expect(opened).toEqual(['magpie-findings', 'magpie-findings'])
})

test('/magpie-panel with no run shown says so', async ($, on) => {
  const { opened } = engine(on)
  await start($)
  const answer = await $.command.run(SLASH_COMMAND)
  expect(answer).toEqual({ text: 'No magpie run has been shown in this session yet.' })
  expect(opened).toEqual([])
})
