import { beforeAll, expect, test } from 'bun:test'
import type { Highlighter } from 'shiki'
import { getHighlighter } from '../highlight.ts'
import { renderFindingsHtml } from '../render-findings.ts'
import { DEFAULT_TOP_N } from '../render-issues-list.ts'
import type { PrBrief, ReviewFinding } from '../types.ts'

function f(p: Partial<ReviewFinding> & { id: string; title: string }): ReviewFinding {
  return {
    id: p.id,
    file: p.file ?? 'src/a.ts',
    line: p.line ?? 1,
    severity: p.severity ?? 'medium',
    risk: p.risk ?? {
      impact: 'medium',
      likelihood: 'possible',
      confidence: 'medium',
      action: 'should-fix',
    },
    title: p.title,
    description: p.description ?? '',
    suggestion: p.suggestion,
    domain: p.domain ?? 'bugs',
    mergedFrom: p.mergedFrom,
  }
}

const SAMPLE_FINDINGS: ReviewFinding[] = [
  f({ id: 'a', title: 'null deref', severity: 'high', file: 'src/a.ts', line: 2 }),
  f({
    id: 'b',
    title: 'magic number',
    severity: 'low',
    file: 'src/a.ts',
    line: 4,
    risk: { impact: 'low', likelihood: 'unknown', confidence: 'medium', action: 'optional' },
  }),
]

const SAMPLE_DIFF = `--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 line1
-old
+new
+added
 line3
`

let hl: Highlighter
beforeAll(async () => {
  hl = await getHighlighter()
})

test('empty findings renders the page shell with an empty-state message', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('class="pr-header"')
  expect(html).toContain('No findings')
})

test('a finding in selectedIds renders its checkbox checked and the others unchecked', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    selectedIds: new Set(['a']),
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toMatch(/data-finding-id="a" checked aria-label/)
  expect(html).not.toMatch(/data-finding-id="b" checked/)
})

test('emits the two-tab segmented control with Files and All Issues buttons', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-action="set-view"')
  expect(html).toContain('data-view="files"')
  expect(html).toContain('data-view="all-issues"')
})

test('sets body data attributes for default view, diff-mode, and suggestions visibility', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-page="findings"')
  expect(html).toContain('data-view="files"')
  expect(html).toContain('data-diff-mode="unified"')
  expect(html).toContain('data-show-suggestions="false"')
})

test('renders one file pane per PrFileEntry, hidden by default', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    files: [
      { path: 'src/a.ts', additions: 3, deletions: 1 },
      { path: 'src/b.ts', additions: 1, deletions: 0 },
    ],
    diff: SAMPLE_DIFF,
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-file-pane="src/a.ts"')
  expect(html).toContain('data-file-pane="src/b.ts"')
  expect(html).toMatch(/data-file-pane="src\/a\.ts"[^>]*hidden/)
})

test('renders an Overview pane mapped to data-file-pane=""', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-file-pane=""')
})

test('renders a per-file toolbar with breadcrumb, deltas, finding-nav and diff-mode toggle', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    files: [{ path: 'src/a.ts', additions: 3, deletions: 1 }],
    diff: SAMPLE_DIFF,
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('+3')
  expect(html).toContain('-1')
  expect(html).toContain('data-action="prev-finding"')
  expect(html).toContain('data-action="next-finding"')
  expect(html).toContain('data-action="set-diff-mode"')
  expect(html).toContain('data-mode="unified"')
  expect(html).toContain('data-mode="split"')
})

test('renders both unified and split diff containers per file', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    files: [{ path: 'src/a.ts', additions: 3, deletions: 1 }],
    diff: SAMPLE_DIFF,
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-diff-mode="unified"')
  expect(html).toContain('data-diff-mode="split"')
})

test('places an inline annotation at the affected diff line', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    files: [{ path: 'src/a.ts', additions: 3, deletions: 1 }],
    diff: SAMPLE_DIFF,
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-finding-id="a"')
  expect(html).toContain('class="annot')
})

test('mounts the All Issues pane', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-role="issues-list"')
})

test('mounts the action bar at the page bottom', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-role="action-bar"')
  expect(html).toContain('Post Recommended')
})

test('marks posted findings with data-posted="true"', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: { a: 'posted' },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('data-posted="true"')
})

test('renders the suggestion code block in the annotation', () => {
  const html = renderFindingsHtml({
    findings: [
      f({
        id: 'x',
        title: 'with patch',
        suggestion: { body: 'if (!y) return', startLine: 10, endLine: 11 },
      }),
    ],
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  // Shiki tokenizes identifiers into separate spans; check for a known token
  expect(html).toContain('return')
  expect(html).toContain('Suggested change')
})

test('parses labelled paragraphs into section headers', () => {
  const html = renderFindingsHtml({
    findings: [
      f({
        id: 'a',
        title: 'unsafe userId',
        description:
          'Observation: client picks userId.\n\nWhy it matters: leak risk.\n\nSuggested direction: drop arg.',
      }),
    ],
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('Observation')
  expect(html).toContain('Why it matters')
  expect(html).toContain('Suggested direction')
})

test('renders pr meta when supplied', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    pr: { number: 42, branch: 'feat/x', headSha: 'deadbeefdeadbeef0000111122223333' },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('PR #42')
  expect(html).toContain('feat/x')
  expect(html).toContain('deadbeefdead')
})

const SAMPLE_BRIEF: PrBrief = {
  purpose:
    'Adds bounded retries to the upload path so transient S3 failures stop surfacing to users.',
  changes: ['Wraps the S3 put in a bounded retry', 'Adds a jittered backoff helper'],
  watchItems: ['The PR body claims idempotency but no request key is sent'],
  unclear: ['Whether the retry budget interacts with the outer request timeout'],
  reviewRules: [],
}

test('brief header renders purpose and changes', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: SAMPLE_BRIEF,
  })
  expect(html).toContain('class="pr-brief"')
  expect(html).toContain('Adds bounded retries to the upload path')
  expect(html).toContain('Wraps the S3 put in a bounded retry')
})

test('brief header omits watchItems and unclear, which are prompt-only', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: SAMPLE_BRIEF,
  })
  expect(html).not.toContain('no request key is sent')
  expect(html).not.toContain('outer request timeout')
})

test('no brief means no brief header at all', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).not.toContain('class="pr-brief"')
})

test('brief header renders on the empty-findings page too', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: SAMPLE_BRIEF,
  })
  expect(html).toContain('No findings')
  expect(html).toContain('class="pr-brief"')
})

test('linked issues render as links when supplied', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: SAMPLE_BRIEF,
    issues: [
      { number: 42, title: 'Uploads fail intermittently', url: 'https://example.test/issues/42' },
    ],
  })
  expect(html).toContain('https://example.test/issues/42')
  expect(html).toContain('#42')
})

test('brief content is HTML-escaped', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: { ...SAMPLE_BRIEF, purpose: 'Fixes <script>alert(1)</script> handling' },
  })
  expect(html).not.toContain('<script>alert(1)</script>')
  expect(html).toContain('&lt;script&gt;')
})

test('issue title escapes quotes in its title="" attribute context', () => {
  const html = renderFindingsHtml({
    findings: SAMPLE_FINDINGS,
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
    brief: SAMPLE_BRIEF,
    issues: [
      {
        number: 42,
        title: 'fails intermittently" onmouseover="alert(2)',
        url: 'https://example.test/issues/42',
      },
    ],
  })
  // Raw quote-breakout must never appear unescaped in the attribute.
  expect(html).not.toContain('intermittently" onmouseover="alert(2)')
  // Escaped form must appear instead.
  expect(html).toContain('intermittently&quot; onmouseover=&quot;alert(2)')
  // purpose escaping (already covered above) must remain intact alongside this.
  expect(html).toContain('Adds bounded retries to the upload path')
})

test('findings header notes a locally-built diff', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    diffSource: { source: 'git', mergeBase: 'a'.repeat(40) },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('local clone')
  expect(html).toContain('aaaaaaaaaaaa')
})

test('findings header carries the previous-run line on a re-review', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    previousRun: 'Last review: 3 posted · 2 on changed code · 1 on unchanged code',
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain('Last review: 3 posted · 2 on changed code · 1 on unchanged code')
})

test('the page lists findings a passing test disproved, folded, with reason and repro', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    disproved: [
      {
        id: 'bugs-2',
        file: 'src/cache.ts',
        line: 40,
        title: 'Cache <never> evicts',
        reason: 'evict() runs on every put at cache.ts:12',
        repro: {
          path: 'cache.magpie-proof-bugs-2.test.ts',
          command: 'bun test cache.magpie-proof-bugs-2.test.ts',
          source: 'expect(size()).toBe(1)',
          output: '1 pass',
        },
      },
    ],
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain(
    '<details class="pr-brief disproved"><summary class="brief-summary">Disproved by test (1)</summary>',
  )
  expect(html).toContain(
    '<li><code>src/cache.ts:40</code> Cache &lt;never&gt; evicts: evict() runs on every put at cache.ts:12',
  )
  expect(html).toContain('<code>bun test cache.magpie-proof-bugs-2.test.ts</code>')
  expect(html).toContain('<pre class="repro">expect(size()).toBe(1)</pre>')
  expect(html).toContain('<pre class="repro">1 pass</pre>')
})

test('the page has no disproved panel when proof dropped nothing', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).not.toContain('Disproved by test')
})

test('findings header names the shards nobody reviewed, with their files on hover', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    unreviewed: { skipped: [{ id: 3, files: ['docs/d.md', 'src/<x>.ts'] }] },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).toContain(
    '<span class="diff-source" title="docs/d.md, src/&lt;x&gt;.ts">Not reviewed: shard 3 (2 files)</span>',
  )
})

test('findings header stays quiet when the diff came from gh', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    diffSource: { source: 'gh', mergeBase: null },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).not.toContain('local clone')
})

test('findings header stays quiet when there is no diff source at all', () => {
  const html = renderFindingsHtml({
    findings: [],
    postStatus: {},
    pr: { number: 7, branch: 'feature-x', headSha: 'abc123abc123' },
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter: hl,
  })
  expect(html).not.toContain('local clone')
})

test('only the issues view folds and recommends; the file view lists every finding unranked', () => {
  const twelve = Array.from({ length: 12 }, (_, i) =>
    f({
      id: `n${i}`,
      title: `t${i}`,
      line: i + 1,
      risk: { impact: 'high', likelihood: 'likely', confidence: 'high', action: 'must-fix' },
    }),
  )
  const html = renderFindingsHtml({
    findings: twelve,
    postStatus: {},
    files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
    dismissed: new Map(),
    topN: 10,
    highlighter: hl,
  })
  expect((html.match(/class="recommended-slot" data-recommended="true"/g) ?? []).length).toBe(10)
  expect((html.match(/class="more-findings"/g) ?? []).length).toBe(1)
  const filePane = html.slice(
    html.indexOf('data-file-pane="src/a.ts"'),
    html.indexOf('issues-view'),
  )
  expect((filePane.match(/class="[^"]*issue-card[^"]*" data-finding-id=/g) ?? []).length).toBe(12)
})
