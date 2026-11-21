import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  computeEffortScore,
  formatConversationBody,
  formatInlineBody,
  formatPostBody,
  formatReviewSummaryBody,
  parseRepoFromUrl,
  postFindingsAsReview,
  runPost,
  runPostReview,
} from '../post-cmd.ts'

let runDir: string

beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), 'magpie-post-'))
})

afterEach(async () => {
  await rm(runDir, { recursive: true, force: true })
})

const findingA = {
  id: 'sec-1',
  file: 'apps/server/.env',
  line: 1,
  severity: 'blocker',
  risk: { impact: 'critical', likelihood: 'likely', confidence: 'high', action: 'must-fix' },
  title: 'Hardcoded secret',
  description:
    'Observation: A .env file with a production-shaped secret is committed.\n\nWhy it matters: Leaks credentials to anyone with repo access.\n\nSuggested direction: Move the value to a managed secret store and rotate.',
  suggestion: { body: 'DB_CONNECTION_SECRET=replace-me', startLine: 1, endLine: 1 },
  domain: 'security',
}

const findingB = {
  id: 'bug-1',
  file: 'src/x.ts',
  line: null,
  severity: 'high',
  risk: { impact: 'high', likelihood: 'likely', confidence: 'high', action: 'must-fix' },
  title: 'Unanchored finding',
  description:
    'Observation: No specific line; goes to the top-level PR comment.\n\nWhy it matters: General regression risk worth raising.',
  domain: 'bugs',
}

async function seedRunDir(): Promise<void> {
  await writeFile(
    join(runDir, 'pr.json'),
    JSON.stringify({
      number: 42,
      headRefOid: 'deadbeef00112233',
      url: 'https://github.com/iceinvein/pylon/pull/42',
    }),
  )
  await writeFile(join(runDir, 'findings.final.json'), JSON.stringify([findingA, findingB]))
}

test('parseRepoFromUrl extracts owner/repo from a github PR url', () => {
  expect(parseRepoFromUrl('https://github.com/iceinvein/pylon/pull/42')).toBe('iceinvein/pylon')
  expect(parseRepoFromUrl('https://github.com/Org/the-repo/pull/1')).toBe('Org/the-repo')
  expect(parseRepoFromUrl('https://gitlab.com/x/y/pull/1')).toBeNull()
  expect(parseRepoFromUrl('not a url')).toBeNull()
})

test('formatInlineBody renders severity header, risk metaline, parsed sections and a suggestion block', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    suggestion: { body: 'fixed code', startLine: 12, endLine: 12 },
  } as never)
  expect(body).toContain('### 🔴 Blocker: Hardcoded secret')
  expect(body).toContain(
    '<sub>Impact · critical · Likelihood · likely · Confidence · high · Action · must-fix · Focus · Security</sub>',
  )
  expect(body).toContain(
    '**Observation:** A .env file with a production-shaped secret is committed.',
  )
  expect(body).toContain('**Why it matters:** Leaks credentials to anyone with repo access.')
  expect(body).toContain(
    '**Suggested direction:** Move the value to a managed secret store and rotate.',
  )
  expect(body).toContain('```suggestion\nfixed code\n```')
  expect(body).toMatch(/<!-- magpie:finding id=sec-1 hash=[0-9a-f]{16} -->/)
})

test('formatConversationBody leads with the severity heading and includes a Location metaline', () => {
  const body = formatConversationBody({ ...findingB } as never)
  expect(body.startsWith('### 🟠 High: Unanchored finding')).toBe(true)
  expect(body).toContain('Location · `src/x.ts`')
  expect(body).toContain('**Observation:** No specific line; goes to the top-level PR comment.')
})

test('formatPostBody dispatches inline vs conversation by anchor', () => {
  const inline = formatPostBody({ ...findingA, line: 5 } as never)
  expect(inline.startsWith('### 🔴 Blocker:')).toBe(true)
  const convo = formatPostBody({ ...findingB } as never)
  // Unanchored findings include a Location metaline; inline ones do not.
  expect(convo).toContain('Location · `src/x.ts`')
})

test('formatPostBody omits the suggestion block when no suggestion is set', () => {
  const body = formatPostBody({ ...findingB } as never)
  expect(body).toContain('Unanchored finding')
  expect(body).not.toContain('```suggestion')
})

test('formatInlineBody extracts an embedded fenced code block out of the suggestion body', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    suggestion: {
      body: 'Switch to the inference profile and widen IAM:\n\n```hcl\nstatement {\n  effect = "Allow"\n}\n```\n\nAt minimum, log the failure.',
      startLine: 12,
      endLine: 12,
    },
  } as never)
  // Prose appears as ordinary markdown, not inside the suggestion fence.
  expect(body).toContain('Switch to the inference profile and widen IAM:')
  expect(body).toContain('At minimum, log the failure.')
  // The suggestion body contains only the extracted code, not the prose.
  expect(body).toContain('```suggestion\nstatement {\n  effect = "Allow"\n}\n```')
  // The hidden finding marker stays inside an HTML comment, not a code block.
  const markerIdx = body.indexOf('<!-- magpie:finding')
  expect(markerIdx).toBeGreaterThan(-1)
  // After the marker the body must be balanced; no dangling open fence above it.
  const beforeMarker = body.slice(0, markerIdx)
  const fenceCount = (beforeMarker.match(/```/g) ?? []).length
  expect(fenceCount % 2).toBe(0)
})

test('formatInlineBody handles a fenced suggestion that contains no surrounding prose', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    suggestion: {
      body: '```ts\nconst safe = true;\n```',
      startLine: 12,
      endLine: 12,
    },
  } as never)
  expect(body).toContain('```suggestion\nconst safe = true;\n```')
  // No stray, unterminated fence above the magpie marker.
  const markerIdx = body.indexOf('<!-- magpie:finding')
  const beforeMarker = body.slice(0, markerIdx)
  expect((beforeMarker.match(/```/g) ?? []).length % 2).toBe(0)
})

test('buildSuggestion uses a longer outer fence when the code body contains triple backticks', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    suggestion: {
      body: 'const md = "```inline```"',
      startLine: 12,
      endLine: 12,
    },
  } as never)
  // 3 backticks in body → outer fence must be at least 4 to avoid premature close.
  expect(body).toContain('````suggestion\nconst md = "```inline```"\n````')
})

test('runPost rejects when pr.json is missing', async () => {
  const outcome = await runPost({ runDir, findingIds: ['anything'] })
  expect(outcome.ok).toBe(false)
  expect(outcome.error).toMatch(/Cannot read pr.json/)
})

test('runPost rejects when url cannot be parsed to repo', async () => {
  await writeFile(
    join(runDir, 'pr.json'),
    JSON.stringify({ number: 1, headRefOid: 'abc', url: 'not-a-github-url' }),
  )
  await writeFile(join(runDir, 'findings.final.json'), JSON.stringify([findingA]))
  const outcome = await runPost({ runDir, findingIds: ['sec-1'] })
  expect(outcome.ok).toBe(false)
  expect(outcome.error).toMatch(/Missing PR target/)
})

test('runPost dry-run records commands per id without spawning gh', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1', 'bug-1'],
    dryRun: true,
    includeSummary: 'never',
  })
  expect(outcome.ok).toBe(true)
  expect(outcome.target).toEqual({ repo: 'iceinvein/pylon', number: 42 })
  expect(outcome.results).toHaveLength(2)
  // First (anchored) uses gh api with path/line/side; second (unanchored) uses gh pr comment.
  expect(outcome.results[0]?.command?.[0]).toBe('api')
  expect(outcome.results[0]?.command).toContain('path=apps/server/.env')
  expect(outcome.results[0]?.command).toContain('line=1')
  expect(outcome.results[1]?.command?.slice(0, 3)).toEqual(['pr', 'comment', '42'])
  // post-status.json persists posted state.
  const status = JSON.parse(await readFile(join(runDir, 'post-status.json'), 'utf8'))
  expect(status['sec-1']).toBe('posted')
  expect(status['bug-1']).toBe('posted')
})

test('runPost reports unknown-id for ids not present in findings.final.json', async () => {
  await seedRunDir()
  const outcome = await runPost({ runDir, findingIds: ['ghost'], dryRun: true })
  expect(outcome.ok).toBe(true)
  expect(outcome.results[0]).toEqual({ id: 'ghost', status: 'unknown-id' })
})

test('runPost skips ids already marked as posted', async () => {
  await seedRunDir()
  await writeFile(join(runDir, 'post-status.json'), JSON.stringify({ 'sec-1': 'posted' }))
  const outcome = await runPost({ runDir, findingIds: ['sec-1', 'bug-1'], dryRun: true })
  expect(outcome.results.find((r) => r.id === 'sec-1')?.status).toBe('already-posted')
  expect(outcome.results.find((r) => r.id === 'bug-1')?.status).toBe('posted')
})

test('runPost surfaces gh failure per finding (here: gh binary missing)', async () => {
  await seedRunDir()
  // Point ghBin at a path that does not exist. runGh treats ENOENT as exit 127.
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1'],
    ghBin: '/does/not/exist/gh-binary',
    includeSummary: 'never',
  })
  expect(outcome.ok).toBe(true) // overall request succeeds; per-id reflects gh's failure
  expect(outcome.results[0]?.status).toBe('failed')
  expect(typeof outcome.results[0]?.message).toBe('string')
  expect(outcome.results[0]?.message?.length).toBeGreaterThan(0)
  const status = JSON.parse(await readFile(join(runDir, 'post-status.json'), 'utf8'))
  expect(typeof status['sec-1']).toBe('object')
  expect((status['sec-1'] as { status: string }).status).toBe('failed')
})

test('runPost falls back to a top-level PR comment when GitHub rejects the inline line (422)', async () => {
  await seedRunDir()
  // Build a tiny fake `gh` that fails 422 on the inline POST and succeeds on
  // the fallback `gh pr comment`.
  const fakeGh = join(runDir, 'fake-gh.sh')
  await writeFile(
    fakeGh,
    [
      '#!/usr/bin/env bash',
      '# args: "api repos/.../comments -X POST ..." -> fail 422',
      '# args: "pr comment 42 --repo ... --body ..." -> succeed',
      'if [[ "$1" == "api" ]]; then',
      '  >&2 echo "gh: HTTP 422: pull_request_review_thread.line is not part of the diff"',
      '  exit 1',
      'elif [[ "$1" == "pr" && "$2" == "comment" ]]; then',
      '  echo "https://github.com/iceinvein/pylon/pull/42#issuecomment-stub"',
      '  exit 0',
      'fi',
      'exit 2',
    ].join('\n'),
  )
  await Bun.spawn(['chmod', '+x', fakeGh]).exited

  const outcome = await runPost({ runDir, findingIds: ['sec-1'], ghBin: fakeGh })
  expect(outcome.ok).toBe(true)
  const sec1 = outcome.results.find((r) => r.id === 'sec-1')
  expect(sec1?.status).toBe('posted')
  expect(sec1?.message).toMatch(/posted as PR comment/i)
  const status = JSON.parse(await readFile(join(runDir, 'post-status.json'), 'utf8'))
  expect(status['sec-1']).toBe('posted')
  const log = await readFile(join(runDir, 'log.jsonl'), 'utf8')
  expect(log).toContain('"status":"fallback-ok"')
})

test('runPost reports a combined failure when both inline and fallback gh calls fail', async () => {
  await seedRunDir()
  const fakeGh = join(runDir, 'fake-gh-doublefail.sh')
  await writeFile(
    fakeGh,
    [
      '#!/usr/bin/env bash',
      'if [[ "$1" == "api" ]]; then >&2 echo "gh: HTTP 422 bad line"; exit 1; fi',
      'if [[ "$1" == "pr" ]]; then >&2 echo "gh: HTTP 404 repo not found"; exit 1; fi',
      'exit 2',
    ].join('\n'),
  )
  await Bun.spawn(['chmod', '+x', fakeGh]).exited
  const outcome = await runPost({ runDir, findingIds: ['sec-1'], ghBin: fakeGh })
  const sec1 = outcome.results.find((r) => r.id === 'sec-1')
  expect(sec1?.status).toBe('failed')
  expect(sec1?.message).toMatch(/inline.*fallback also failed/i)
})

test('formatReviewSummaryBody renders verdict, Needs Attention and Risk breakdown', () => {
  const body = formatReviewSummaryBody(
    [
      { ...findingA, line: 5 } as never,
      { ...findingB } as never,
      {
        ...findingA,
        id: 'sec-2',
        line: 9,
        severity: 'medium',
        title: 'less severe',
      } as never,
    ],
    { commitId: 'deadbeef00112233' },
  )
  expect(body.startsWith('⚠️ **1 blocking issue**')).toBe(true)
  expect(body).toContain('⚠️ **1 blocking issue**')
  expect(body).toContain('Reviewed at `deadbee`')
  expect(body).toContain('### Needs Attention')
  expect(body).toContain('🔴 **Blocker: Hardcoded secret**')
  expect(body).toContain('🟠 **High: Unanchored finding**')
  expect(body).toContain('<summary><b>Risk breakdown</b> (3 findings)</summary>')
  expect(body).toContain('| 🔴 Blocker | 1 |')
  expect(body).toContain('| 🟠 High | 1 |')
  expect(body).toContain('| 🟡 Medium | 1 |')
  expect(body).toContain('<!-- magpie:summary -->')
})

test('formatReviewSummaryBody handles the empty case', () => {
  const body = formatReviewSummaryBody([])
  expect(body).toContain('✅ **No issues found.**')
  expect(body).not.toContain('Needs Attention')
  expect(body).not.toContain('Risk breakdown')
})

test('formatReviewSummaryBody includes effort score when files are provided', () => {
  const body = formatReviewSummaryBody([], {
    files: [{ path: 'src/a.ts', additions: 5, deletions: 0 }],
  })
  expect(body).toContain('Review effort')
  expect(body).toMatch(/\d\/5/)
})

test('formatReviewSummaryBody renders walkthrough table sorted by churn', () => {
  const body = formatReviewSummaryBody([], {
    files: [
      { path: 'small.ts', additions: 1, deletions: 0 },
      { path: 'big.ts', additions: 200, deletions: 100 },
    ],
  })
  expect(body).toContain('Files changed')
  expect(body).toContain('big.ts')
  const bigIdx = body.indexOf('big.ts')
  const smallIdx = body.indexOf('small.ts')
  expect(bigIdx).toBeLessThan(smallIdx)
})

test('formatReviewSummaryBody surfaces risk hotspots when 2+ findings per file', () => {
  const findings = [
    {
      ...findingA,
      id: 'h1',
      file: 'src/hot.ts',
      line: 5,
    },
    {
      ...findingA,
      id: 'h2',
      file: 'src/hot.ts',
      line: 10,
    },
    {
      ...findingA,
      id: 'h3',
      file: 'src/cool.ts',
      line: 1,
    },
  ] as Parameters<typeof formatReviewSummaryBody>[0]
  const body = formatReviewSummaryBody(findings)
  expect(body).toContain('Risk hotspots')
  expect(body).toContain('src/hot.ts')
  expect(body).not.toContain('- `src/cool.ts`')
})

test('formatReviewSummaryBody renders incremental trailer with new commits', () => {
  const body = formatReviewSummaryBody([], {
    incremental: { previousSha: 'abcdef0123456', sameSha: false },
  })
  expect(body).toContain('Incremental review since')
  expect(body).toContain('abcdef0')
})

test('formatReviewSummaryBody carries the previous-run line under the incremental trailer', () => {
  const body = formatReviewSummaryBody([], {
    incremental: { previousSha: 'abcdef0123456', sameSha: false },
    previousRun: 'Last review: 3 posted · 2 on changed code · 1 on unchanged code',
  })
  expect(body).toContain(
    '<sub>Incremental review since `abcdef0`</sub>\n\n<sub>Last review: 3 posted · 2 on changed code · 1 on unchanged code</sub>',
  )
})

test('formatReviewSummaryBody says which shards went unreviewed', () => {
  const body = formatReviewSummaryBody([], {
    unreviewed: 'Not reviewed: shards 2, 3 (3 files)',
  })
  expect(body).toContain('<sub>Not reviewed: shards 2, 3 (3 files)</sub>')
})

test('formatReviewSummaryBody renders re-review trailer when sameSha', () => {
  const body = formatReviewSummaryBody([], {
    incremental: { previousSha: 'abcdef0123456', sameSha: true },
  })
  expect(body).toContain('Re-review')
})

test('computeEffortScore: small PR = 1, huge PR = 5', () => {
  expect(computeEffortScore([])).toBe(1)
  expect(computeEffortScore([{ path: 'a', additions: 5, deletions: 5 }])).toBe(1)
  const huge = Array.from({ length: 25 }, (_, i) => ({
    path: `f${i}.ts`,
    additions: 100,
    deletions: 0,
  }))
  expect(computeEffortScore(huge)).toBe(5)
})

test('runPost auto-posts the review summary on any non-empty batch', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1', 'bug-1'],
    dryRun: true,
  })
  expect(outcome.ok).toBe(true)
  const summaryResult = outcome.results.find((r) => r.id === '__summary__')
  expect(summaryResult?.status).toBe('posted')
  expect(summaryResult?.command?.slice(0, 3)).toEqual(['pr', 'comment', '42'])
  const status = JSON.parse(await readFile(join(runDir, 'post-status.json'), 'utf8'))
  expect(status.__summary__).toBe('posted')
})

test('runPost auto-posts the summary even on single-finding batches', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1'],
    dryRun: true,
  })
  expect(outcome.results.find((r) => r.id === '__summary__')?.status).toBe('posted')
})

test('runPost auto-skips the summary when the batch has zero findings', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['nope-id'],
    dryRun: true,
  })
  expect(outcome.results.find((r) => r.id === '__summary__')).toBeUndefined()
})

test('runPost with includeSummary: always posts the summary even on empty batches', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: [],
    dryRun: true,
    includeSummary: 'always',
  })
  expect(outcome.results.find((r) => r.id === '__summary__')?.status).toBe('posted')
})

test('runPost forces the summary when includeSummary: always', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1'],
    dryRun: true,
    includeSummary: 'always',
  })
  expect(outcome.results.find((r) => r.id === '__summary__')?.status).toBe('posted')
})

test('runPost suppresses the summary when includeSummary: never', async () => {
  await seedRunDir()
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1', 'bug-1'],
    dryRun: true,
    includeSummary: 'never',
  })
  expect(outcome.results.find((r) => r.id === '__summary__')).toBeUndefined()
})

test('runPost does not re-post the summary when previously posted', async () => {
  await seedRunDir()
  await writeFile(join(runDir, 'post-status.json'), JSON.stringify({ __summary__: 'posted' }))
  const outcome = await runPost({
    runDir,
    findingIds: ['sec-1', 'bug-1'],
    dryRun: true,
  })
  const summaryResult = outcome.results.find((r) => r.id === '__summary__')
  expect(summaryResult?.status).toBe('already-posted')
})

test('runPost appends post stage events to log.jsonl', async () => {
  await seedRunDir()
  await runPost({ runDir, findingIds: ['sec-1', 'bug-1'], dryRun: true })
  const log = await readFile(join(runDir, 'log.jsonl'), 'utf8')
  expect(log).toContain('"stage":"post"')
  expect(log).toContain('"status":"start"')
  expect(log).toContain('"status":"dry-run"')
})

// ---------------------------------------------------------------------------
// postFindingsAsReview
// ---------------------------------------------------------------------------

async function scaffoldRunDir(findings: unknown[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'magpie-post-review-'))
  await writeFile(join(dir, 'findings.json'), JSON.stringify(findings))
  return dir
}

const inlineFinding = (id: string, line: number) => ({
  id,
  file: 'src/a.ts',
  line,
  severity: 'high',
  title: `Finding ${id}`,
  description: 'd',
  risk: { impact: 'high', likelihood: 'likely', confidence: 'high', action: 'must-fix' },
  domain: 'security',
})

describe('postFindingsAsReview', () => {
  test('builds a payload with N inline comments under dryRun', async () => {
    const dir = await scaffoldRunDir([
      inlineFinding('1', 10),
      inlineFinding('2', 20),
      inlineFinding('3', 30),
    ])
    const r = await postFindingsAsReview({
      runDir: dir,
      findingIds: ['1', '2', '3'],
      prNumber: 42,
      headSha: 'abc123',
      dryRun: true,
    })
    expect(r.command?.[0]).toBe('gh')
    expect(r.command?.[2]).toBe('repos/{owner}/{repo}/pulls/42/reviews')
    expect(r.payload).toBeDefined()
    const parsed = JSON.parse(r.payload as string) as {
      comments: Array<{ path: string; line: number; side: string }>
    }
    expect(parsed.comments).toHaveLength(3)
    expect(parsed.comments[0]).toMatchObject({ path: 'src/a.ts', line: 10, side: 'RIGHT' })
    expect(parsed.comments[1]).toMatchObject({ path: 'src/a.ts', line: 20, side: 'RIGHT' })
    expect(parsed.comments[2]).toMatchObject({ path: 'src/a.ts', line: 30, side: 'RIGHT' })
    await rm(dir, { recursive: true, force: true })
  })

  test('routes line-less findings into the review body', async () => {
    const dir = await scaffoldRunDir([
      {
        id: '1',
        file: null,
        line: null,
        severity: 'high',
        title: 'general note',
        description: 'd',
        risk: { impact: 'high', likelihood: 'likely', confidence: 'high', action: 'must-fix' },
        domain: 'architecture',
      },
    ])
    const r = await postFindingsAsReview({
      runDir: dir,
      findingIds: ['1'],
      prNumber: 42,
      headSha: 'abc123',
      dryRun: true,
    })
    const parsed = JSON.parse(r.payload as string) as { body: string; comments: unknown[] }
    expect(parsed.comments).toHaveLength(0)
    expect(parsed.body).toContain('general note')
    await rm(dir, { recursive: true, force: true })
  })

  test('returns comments for unknown ids under dryRun', async () => {
    const dir = await scaffoldRunDir([])
    const r = await postFindingsAsReview({
      runDir: dir,
      findingIds: ['missing'],
      prNumber: 42,
      headSha: 'abc123',
      dryRun: true,
    })
    expect(r.comments.find((c) => c.id === 'missing')).toBeDefined()
    await rm(dir, { recursive: true, force: true })
  })

  test('logs a post entry per id with the given via once the review lands', async () => {
    const dir = await scaffoldRunDir([inlineFinding('1', 10), inlineFinding('2', 20)])
    const fakeGh = join(dir, 'fake-gh.sh')
    await writeFile(fakeGh, '#!/usr/bin/env bash\ncat >/dev/null\necho \'{"id": 99}\'\nexit 0\n')
    await Bun.spawn(['chmod', '+x', fakeGh]).exited

    await postFindingsAsReview({
      runDir: dir,
      findingIds: ['1', '2'],
      prNumber: 42,
      headSha: 'abc123',
      ghBin: fakeGh,
      via: 'selected',
    })
    const ok = (await logEntries(dir)).filter((e) => e.stage === 'post' && e.status === 'ok')
    expect(ok.map((e) => ({ id: e.id, via: e.via }))).toEqual([
      { id: '1', via: 'selected' },
      { id: '2', via: 'selected' },
    ])
    await rm(dir, { recursive: true, force: true })
  })
})

async function logEntries(dir: string): Promise<Array<Record<string, unknown>>> {
  const text = await readFile(join(dir, 'log.jsonl'), 'utf8')
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)
}

test('runPost writes the given via onto each successful post log entry', async () => {
  await seedRunDir()
  const fakeGh = join(runDir, 'fake-gh.sh')
  await writeFile(fakeGh, '#!/usr/bin/env bash\necho ok\nexit 0\n')
  await Bun.spawn(['chmod', '+x', fakeGh]).exited

  await runPost({
    runDir,
    findingIds: ['sec-1'],
    ghBin: fakeGh,
    includeSummary: 'never',
    via: 'cli',
  })
  const ok = (await logEntries(runDir)).filter((e) => e.status === 'ok')
  expect(ok.map((e) => ({ id: e.id, via: e.via }))).toEqual([{ id: 'sec-1', via: 'cli' }])
})

test('formatInlineBody folds a reproduced finding repro into a details block', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    proof: {
      status: 'reproduced',
      reason: 'fails as described',
      repro: {
        path: 'secret.test.ts',
        command: 'bun test secret.test.ts',
        source: 'expect(env).not.toContain("sk_")',
        output: 'expected not to contain sk_',
      },
    },
  } as never)
  expect(body).toContain(
    [
      '<details><summary>Reproduced with <code>bun test secret.test.ts</code></summary>',
      '',
      '```',
      'expect(env).not.toContain("sk_")',
      '```',
      '',
      '```',
      'expected not to contain sk_',
      '```',
      '',
      '</details>',
    ].join('\n'),
  )
})

test('formatInlineBody leaves a not-proven note out of the posted comment', () => {
  const body = formatInlineBody({
    ...findingA,
    line: 12,
    proof: { status: 'not-proven', reason: 'needs a live database' },
  } as never)
  expect(body).not.toContain('needs a live database')
})

// ---------------------------------------------------------------------------
// post --review on the example-pr fixture
// ---------------------------------------------------------------------------

const FIXTURE = new URL('../../fixtures/example-pr', import.meta.url).pathname
const CLI = new URL('../../bin/magpie.ts', import.meta.url).pathname

async function fixtureRunDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'magpie-post-fixture-'))
  await cp(FIXTURE, dir, { recursive: true })
  return dir
}

/** A gh that records each review payload it is sent, one per line, and answers review 501. */
async function recordingGh(dir: string): Promise<{ bin: string; calls: () => Promise<string[]> }> {
  const bin = join(dir, 'recording-gh.sh')
  const callsPath = join(dir, 'gh-calls')
  await writeFile(
    bin,
    `#!/usr/bin/env bash\ncat >> '${callsPath}'\necho >> '${callsPath}'\necho '{"id": 501}'\n`,
  )
  await Bun.spawn(['chmod', '+x', bin]).exited
  return {
    bin,
    calls: async () => {
      if (!existsSync(callsPath)) return []
      return (await readFile(callsPath, 'utf8')).split('\n').filter(Boolean)
    },
  }
}

async function failingGh(dir: string): Promise<string> {
  const bin = join(dir, 'failing-gh.sh')
  await writeFile(
    bin,
    '#!/usr/bin/env bash\ncat >/dev/null\necho "HTTP 502: bad gateway" >&2\nexit 1\n',
  )
  await Bun.spawn(['chmod', '+x', bin]).exited
  return bin
}

async function runCli(
  args: string[],
  ghBin: string,
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, 'post', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, MAGPIE_GH_BIN: ghBin },
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { exit, stdout, stderr }
}

describe('postFindingsAsReview with ids already posted', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fixtureRunDir()
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('sends a review holding only the ids not yet posted', async () => {
    const gh = await recordingGh(dir)
    await postFindingsAsReview({
      runDir: dir,
      findingIds: ['security-1', 'bugs-1'],
      prNumber: 1337,
      headSha: '9f3a8c0211dbb5fe7a82a2c1b08e0a45c2d1ee01',
      repo: 'example/repo',
      ghBin: gh.bin,
    })
    const calls = await gh.calls()
    expect(calls).toHaveLength(1)
    const payload = JSON.parse(calls[0] as string) as {
      body: string
      comments: Array<{ path: string; line: number }>
    }
    expect(payload.comments.map((c) => ({ path: c.path, line: c.line }))).toEqual([
      { path: 'src/cache/invalidation.ts', line: 142 },
    ])
    expect(payload.body).not.toContain('Session token written to Redis')
  })

  test('reports an id already posted as already-posted', async () => {
    const gh = await recordingGh(dir)
    const r = await postFindingsAsReview({
      runDir: dir,
      findingIds: ['security-1', 'bugs-1'],
      prNumber: 1337,
      headSha: '9f3a8c0211dbb5fe7a82a2c1b08e0a45c2d1ee01',
      repo: 'example/repo',
      ghBin: gh.bin,
    })
    expect(r.comments).toEqual([
      { id: 'security-1', status: 'already-posted' },
      { id: 'bugs-1', status: 'posted' },
    ])
  })

  test('posting the same id twice invokes gh once', async () => {
    const gh = await recordingGh(dir)
    const input = {
      runDir: dir,
      findingIds: ['bugs-1'],
      prNumber: 1337,
      headSha: '9f3a8c0211dbb5fe7a82a2c1b08e0a45c2d1ee01',
      repo: 'example/repo',
      ghBin: gh.bin,
    }
    await postFindingsAsReview(input)
    const second = await postFindingsAsReview(input)
    expect(await gh.calls()).toHaveLength(1)
    expect(second.reviewId).toBeNull()
    expect(second.comments).toEqual([{ id: 'bugs-1', status: 'already-posted' }])
  })
})

describe('runPostReview', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fixtureRunDir()
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('posts the review to the PR named in pr.json and returns its id', async () => {
    const gh = await recordingGh(dir)
    const r = await runPostReview({ runDir: dir, findingIds: ['bugs-1'], ghBin: gh.bin })
    expect(r).toEqual({
      ok: true,
      reviewId: '501',
      results: [{ id: 'bugs-1', status: 'posted' }],
    })
  })

  test('fails with an error when pr.json has no head SHA', async () => {
    const prJson = JSON.parse(await readFile(join(dir, 'pr.json'), 'utf8'))
    delete prJson.headRefOid
    await writeFile(join(dir, 'pr.json'), JSON.stringify(prJson))
    const gh = await recordingGh(dir)
    const r = await runPostReview({ runDir: dir, findingIds: ['bugs-1'], ghBin: gh.bin })
    expect(r.ok).toBe(false)
    expect(r.reviewId).toBeNull()
    expect(r.error).toContain('headSha')
    expect(await gh.calls()).toHaveLength(0)
  })

  test('is not ok when gh fails to create the review', async () => {
    const r = await runPostReview({
      runDir: dir,
      findingIds: ['bugs-1'],
      ghBin: await failingGh(dir),
    })
    expect(r.ok).toBe(false)
    expect(r.reviewId).toBeNull()
    expect(r.results).toEqual([
      { id: 'bugs-1', status: 'failed', message: 'HTTP 502: bad gateway' },
    ])
  })

  test('reports an id that is no finding as unknown-id and sends no review', async () => {
    const gh = await recordingGh(dir)
    const r = await runPostReview({ runDir: dir, findingIds: ['no-such-finding'], ghBin: gh.bin })
    expect(r).toEqual({
      ok: true,
      reviewId: null,
      results: [{ id: 'no-such-finding', status: 'unknown-id' }],
    })
    expect(await gh.calls()).toHaveLength(0)
  })

  test('never records an id that is no finding in post-status.json', async () => {
    const gh = await recordingGh(dir)
    await runPostReview({ runDir: dir, findingIds: ['no-such-finding', 'bugs-1'], ghBin: gh.bin })
    const status = JSON.parse(await readFile(join(dir, 'post-status.json'), 'utf8'))
    expect(status['no-such-finding']).toBeUndefined()
    expect(status['bugs-1']).toBe('posted')
  })

  test('posts an id given twice as one inline comment and reports it once', async () => {
    const gh = await recordingGh(dir)
    const r = await runPostReview({ runDir: dir, findingIds: ['bugs-1', 'bugs-1'], ghBin: gh.bin })
    const calls = await gh.calls()
    const payload = JSON.parse(calls[0] as string) as { comments: unknown[] }
    expect(calls).toHaveLength(1)
    expect(payload.comments).toHaveLength(1)
    expect(r.results).toEqual([{ id: 'bugs-1', status: 'posted' }])
  })

  test('is ok with no review when every id was already posted', async () => {
    const gh = await recordingGh(dir)
    const r = await runPostReview({
      runDir: dir,
      findingIds: ['security-1', 'arch-1'],
      ghBin: gh.bin,
    })
    expect(r).toEqual({
      ok: true,
      reviewId: null,
      results: [
        { id: 'security-1', status: 'already-posted' },
        { id: 'arch-1', status: 'already-posted' },
      ],
    })
    expect(await gh.calls()).toHaveLength(0)
  })
})

describe('magpie post CLI', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fixtureRunDir()
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('post --review prints the review id and per-id results as JSON', async () => {
    const gh = await recordingGh(dir)
    const r = await runCli([dir, '--ids', 'security-1,bugs-1', '--review'], gh.bin)
    expect(r.exit).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({
      ok: true,
      reviewId: '501',
      results: [
        { id: 'security-1', status: 'already-posted' },
        { id: 'bugs-1', status: 'posted' },
      ],
    })
  })

  test('post --review exits 2 when pr.json has no PR number', async () => {
    const prJson = JSON.parse(await readFile(join(dir, 'pr.json'), 'utf8'))
    delete prJson.number
    await writeFile(join(dir, 'pr.json'), JSON.stringify(prJson))
    const gh = await recordingGh(dir)
    const r = await runCli([dir, '--ids', 'bugs-1', '--review'], gh.bin)
    expect(r.exit).toBe(2)
    expect(r.stderr).toStartWith('post: ')
  })

  test('post --review exits 1 when gh fails to create the review', async () => {
    const r = await runCli([dir, '--ids', 'bugs-1', '--review'], await failingGh(dir))
    expect(r.exit).toBe(1)
    expect(JSON.parse(r.stdout).ok).toBe(false)
  })

  test('post --review exits 0 when every id was already posted', async () => {
    const gh = await recordingGh(dir)
    const r = await runCli([dir, '--ids', 'security-1', '--review'], gh.bin)
    expect(r.exit).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({
      ok: true,
      reviewId: null,
      results: [{ id: 'security-1', status: 'already-posted' }],
    })
  })

  test('post --review --via one records via one on the post log entries', async () => {
    const gh = await recordingGh(dir)
    await runCli([dir, '--ids', 'bugs-1', '--review', '--via', 'one'], gh.bin)
    const ok = (await logEntries(dir)).filter((e) => e.stage === 'post' && e.status === 'ok')
    expect(ok.map((e) => ({ id: e.id, via: e.via }))).toEqual([{ id: 'bugs-1', via: 'one' }])
  })

  test('post --via selected records via selected on the comment route', async () => {
    const gh = await recordingGh(dir)
    await runCli([dir, '--ids', 'bugs-1', '--via', 'selected'], gh.bin)
    const ok = (await logEntries(dir)).filter((e) => e.status === 'ok' && e.id === 'bugs-1')
    expect(ok.map((e) => e.via)).toEqual(['selected'])
  })

  test('post without --via records via cli on the comment route', async () => {
    const gh = await recordingGh(dir)
    await runCli([dir, '--ids', 'bugs-1'], gh.bin)
    const ok = (await logEntries(dir)).filter((e) => e.status === 'ok' && e.id === 'bugs-1')
    expect(ok.map((e) => e.via)).toEqual(['cli'])
  })

  test('post with an unknown --via exits 2 and posts nothing', async () => {
    const gh = await recordingGh(dir)
    const r = await runCli([dir, '--ids', 'bugs-1', '--review', '--via', 'bogus'], gh.bin)
    expect(r.exit).toBe(2)
    expect(r.stderr).toBe('post: invalid --via bogus (want recommended|selected|one|cli)\n')
    expect(await gh.calls()).toHaveLength(0)
  })
})
