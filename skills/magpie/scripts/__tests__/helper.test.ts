import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'

const HELPER = new URL('../helper.js', import.meta.url).pathname

test('helper.js wires change + click + select/deselect events for the /events queue', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('addEventListener')
  expect(src).toContain("addEventListener('change'")
  expect(src).toContain("addEventListener('click'")
  expect(src).toContain("fetch('/events'")
  expect(src).toContain("'select'")
  expect(src).toContain("'deselect'")
})

test('helper.js wires the /post endpoint with a confirm flow', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain("fetch('/post'")
  expect(src).toContain('openConfirm')
  expect(src).toContain('performPost')
  // Confirm bar action keys
  expect(src).toContain('cancel-post')
  expect(src).toContain('confirm-post')
})

test('confirm-post captures pending ids before closeConfirm clears them', async () => {
  const src = await readFile(HELPER, 'utf8')
  // The slice() must happen before closeConfirm() and the slice must be
  // what gets passed to performPost(). Regression for a bug where these
  // two calls ran in the wrong order and performPost saw an empty queue.
  const confirmIdx = src.indexOf("'confirm-post'")
  expect(confirmIdx).toBeGreaterThan(-1)
  // Inspect the lines following the case label.
  const block = src.slice(confirmIdx, confirmIdx + 400)
  const sliceIdx = block.indexOf('pendingPostIds.slice()')
  const closeIdx = block.indexOf('closeConfirm()')
  const performIdx = block.indexOf('performPost(')
  expect(sliceIdx).toBeGreaterThan(-1)
  expect(closeIdx).toBeGreaterThan(-1)
  expect(performIdx).toBeGreaterThan(-1)
  expect(sliceIdx).toBeLessThan(closeIdx)
  expect(closeIdx).toBeLessThan(performIdx)
  // performPost must be called with an argument (ids), not bare.
  expect(block).toMatch(/performPost\(\s*ids\s*\)/)
})

test('bulk selection routes through the notifying setter so /events stays complete', async () => {
  const src = await readFile(HELPER, 'utf8')
  // `state/events` is the only channel the orchestrator has for reading a UI
  // selection when the user types `post` in the terminal. Programmatic
  // `cb.checked = true` fires no change event, so the bulk handlers must emit
  // the select record themselves or terminal posts silently drop findings.
  expect(src).toMatch(/function setCheckedAndNotify\(/)
  const notifyStart = src.indexOf('function setCheckedAndNotify(')
  const notifyBlock = src.slice(notifyStart, notifyStart + 600)
  expect(notifyBlock).toContain('post({')
  expect(notifyBlock).toMatch(/'select'/)
  expect(notifyBlock).toMatch(/'deselect'/)

  for (const handler of ['function handleSelectSev(', 'function handleSelectRecommended(']) {
    const start = src.indexOf(handler)
    expect(start).toBeGreaterThan(-1)
    const block = src.slice(start, src.indexOf('\n  }', start))
    expect(block).toContain('setCheckedAndNotify(')
    // A bare setChecked() here is the regression: silent selection.
    expect(block).not.toMatch(/[^d]\bsetChecked\(/)
  }
})

test('selection changes persist to localStorage so a reload restores them', async () => {
  const src = await readFile(HELPER, 'utf8')
  // restoreSelection() runs at bind time, so every path that mutates a
  // checkbox has to go through recountSelected() (which writes localStorage),
  // not the bare counter update.
  const changeStart = src.indexOf("addEventListener('change'")
  expect(changeStart).toBeGreaterThan(-1)
  const changeBlock = src.slice(changeStart, src.indexOf('\n    })', changeStart))
  expect(changeBlock).toContain('recountSelected()')

  for (const handler of ['function handleSelectSev(', 'function handleSelectRecommended(']) {
    const start = src.indexOf(handler)
    const block = src.slice(start, src.indexOf('\n  }', start))
    expect(block).toContain('recountSelected()')
  }
})

test('recountSelected ignores disabled checkboxes (posted findings)', async () => {
  const src = await readFile(HELPER, 'utf8')
  // Posted findings get checked+disabled; they must not count as an active
  // selection, otherwise "clear" cannot clear them and the counter stays
  // pinned at the post-status total.
  expect(src).toMatch(/allCheckboxes\(\)\.filter\(\(el\)\s*=>\s*el\.checked\s*&&\s*!el\.disabled\)/)
})

test('helper.js sends periodic heartbeats', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain("fetch('/heartbeat'")
  expect(src).toMatch(/setInterval/)
})

test('helper.js dispatches set-view and toggles body.dataset.view', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleSetView')
  expect(src).toMatch(/document\.body\.dataset\.view\s*=\s*view/)
})

test('helper.js handles select-file by toggling [data-file-pane] hidden', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleSelectFile')
  expect(src).toContain('data-file-pane')
})

test('helper.js handles set-diff-mode by toggling .diff-unified / .diff-split', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleSetDiffMode')
  expect(src).toContain('diff-unified')
  expect(src).toContain('diff-split')
})

test('helper.js implements per-file finding navigation', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('navigateFinding')
  expect(src).toContain('fileFindingIdx')
  expect(src).toContain('is-focused')
})

test('helper.js toggles suggestions visibility via body.dataset.showSuggestions', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleToggleSuggestions')
  expect(src).toContain('showSuggestions')
})

test('helper.js toggles severity filter via body.hide-sev-* classes', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleFilterSev')
  expect(src).toContain('hide-sev-')
})

test('helper.js wires select-sev and select-recommended', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('handleSelectSev')
  expect(src).toContain('handleSelectRecommended')
})

test('helper.js updates selected-count via [data-role="selected-count"]', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('updateSelectedCount')
  expect(src).toContain('selected-count')
})

test('helper.js POSTs to /api/post-review when Post Selected is wired', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('/api/post-review')
  expect(src).toContain('handlePostSelected')
  expect(src).toContain('handlePostRecommended')
})

test('helper.js applies review result to data-posted on matching annotations', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toContain('applyReviewResult')
  expect(src).toContain("setAttribute('data-posted'")
})

function functionBlock(src: string, signature: string): string {
  const start = src.indexOf(signature)
  expect(start).toBeGreaterThan(-1)
  return src.slice(start, src.indexOf('\n  }\n', start))
}

test('the dismiss handler posts a dismiss event with the reason and deselects the card', async () => {
  const src = await readFile(HELPER, 'utf8')
  const block = functionBlock(src, 'function handleDismiss(')
  expect(block).toMatch(/post\(\{\s*type: 'dismiss',\s*findingId: id,\s*reason,/)
  expect(block).toContain('setCheckedAndNotify(id, false)')
  expect(block).toContain("setAttribute('data-dismissed', reason)")
})

test('the undismiss handler posts an undismiss event and clears the dismissed state', async () => {
  const src = await readFile(HELPER, 'utf8')
  const block = functionBlock(src, 'function handleUndismiss(')
  expect(block).toMatch(/post\(\{\s*type: 'undismiss',\s*findingId: id,/)
  expect(block).toContain("removeAttribute('data-dismissed')")
})

test('dismiss controls do nothing on an archived page', async () => {
  const src = await readFile(HELPER, 'utf8')
  for (const sig of [
    'function handleDismissMenu(',
    'function handleDismiss(',
    'function handleUndismiss(',
  ]) {
    expect(functionBlock(src, sig)).toContain('if (!isLive) return')
  }
})

test('select and post recommended skip dismissed findings', async () => {
  const src = await readFile(HELPER, 'utf8')
  for (const sig of ['function handleSelectRecommended(', 'function handlePostRecommended(']) {
    expect(functionBlock(src, sig)).toContain("el.hasAttribute('data-dismissed')")
  }
})

test('select by severity skips dismissed findings', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(functionBlock(src, 'function handleSelectSev(')).toContain(
    "el.hasAttribute('data-dismissed')",
  )
})

test('select and post recommended only take findings inside a recommended slot', async () => {
  const src = await readFile(HELPER, 'utf8')
  for (const sig of ['function handleSelectRecommended(', 'function handlePostRecommended(']) {
    expect(functionBlock(src, sig)).toContain(
      `'[data-recommended="true"] [data-finding-id][data-suggestion="false"]'`,
    )
  }
})

test('the toggle-more button reveals the folded findings', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(src).toMatch(/case 'toggle-more':\s*handleToggleMore\(action\)/)
  const block = functionBlock(src, 'function handleToggleMore(')
  expect(block).toContain('.more-findings')
  expect(block).toContain('fold.hidden = !fold.hidden')
})

test('each page post path sends its via to the server', async () => {
  const src = await readFile(HELPER, 'utf8')
  expect(functionBlock(src, 'async function handlePostSelected(')).toContain(
    "postToReview(ids, 'selected')",
  )
  expect(functionBlock(src, 'async function handlePostRecommended(')).toContain(
    "postToReview(ids, 'recommended')",
  )
  expect(src).toContain("openConfirm([id], 'one')")
  expect(functionBlock(src, 'async function postToReview(')).toContain(
    'JSON.stringify({ findingIds, via })',
  )
  expect(functionBlock(src, 'async function performPost(')).toContain(
    'JSON.stringify({ findingIds: ids, via })',
  )
})

// A page small enough to run helper.js against: two findings, each with a card
// and a checkbox, plus the action bar's count, status line and post button.
type FakeResponse = { ok: boolean; status: number; body: unknown }

class FakeElement {
  tagName: string
  attrs: Map<string, string>
  dataset: Record<string, string> = {}
  checked = false
  disabled = false
  hidden = false
  className = ''
  private text = ''
  onText: (() => void) | null = null

  constructor(tag: string, attrs: Record<string, string>) {
    this.tagName = tag.toUpperCase()
    this.attrs = new Map(Object.entries(attrs))
    for (const [name, value] of Object.entries(attrs)) {
      if (!name.startsWith('data-')) continue
      const key = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      this.dataset[key] = value
    }
  }

  get type(): string | undefined {
    return this.attrs.get('type')
  }

  get textContent(): string {
    return this.text
  }

  set textContent(value: string) {
    this.text = value
    this.onText?.()
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  querySelector(): null {
    return null
  }

  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : null
  }

  // Only compound tag and attribute selectors, which is all the paths under test use.
  matches(selector: string): boolean {
    const m = selector.match(/^(\w+)?((?:\[[^\]]+\])*)(?::not\((\w+)\))?$/)
    if (!m) return false
    const [, tag, attrPart, notTag] = m
    if (tag && tag.toUpperCase() !== this.tagName) return false
    if (notTag && notTag.toUpperCase() === this.tagName) return false
    for (const [, name, value] of (attrPart ?? '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      if (name === undefined || !this.attrs.has(name)) return false
      if (value !== undefined && this.attrs.get(name) !== value) return false
    }
    return true
  }
}

type Page = {
  checkbox: (id: string) => FakeElement
  card: (id: string) => FakeElement
  status: FakeElement
  postSelected: FakeElement
  requests: string[]
  answers: Record<string, FakeResponse>
  focus: () => void
  click: (el: FakeElement) => void
  selectionApplied: (n: number) => Promise<void>
  statusShown: (match: RegExp) => Promise<void>
}

async function openPage(opts: {
  protocol?: string
  persisted?: string[]
  answers: Record<string, FakeResponse>
}): Promise<Page> {
  const src = await readFile(HELPER, 'utf8')
  const elements: FakeElement[] = []
  for (const id of ['bugs-1', 'perf-2']) {
    elements.push(new FakeElement('div', { 'data-finding-id': id }))
    elements.push(new FakeElement('input', { type: 'checkbox', 'data-finding-id': id }))
  }
  const count = new FakeElement('span', { 'data-role': 'selected-count' })
  const status = new FakeElement('p', { 'data-role': 'post-status' })
  const postSelected = new FakeElement('button', { 'data-action': 'post-selected' })
  elements.push(count, status, postSelected)

  const requests: string[] = []
  const answers = opts.answers
  let selectionAnswers = 0
  let selectionApplied = 0
  const appliedWaiters: Array<{ n: number; resolve: () => void }> = []
  count.onText = () => {
    selectionApplied = selectionAnswers
    for (const w of appliedWaiters.splice(0)) {
      if (selectionApplied >= w.n) w.resolve()
      else appliedWaiters.push(w)
    }
  }
  const statusWaiters: Array<{ match: RegExp; resolve: () => void }> = []
  status.onText = () => {
    for (const w of statusWaiters.splice(0)) {
      if (w.match.test(status.textContent)) w.resolve()
      else statusWaiters.push(w)
    }
  }

  const docListeners = new Map<string, Array<(e: unknown) => void>>()
  const winListeners = new Map<string, Array<(e: unknown) => void>>()
  const listen =
    (map: Map<string, Array<(e: unknown) => void>>) => (type: string, fn: (e: unknown) => void) => {
      map.set(type, [...(map.get(type) ?? []), fn])
    }
  const document = {
    readyState: 'complete',
    body: { dataset: { runId: 'pr-1337-test' } },
    documentElement: { dataset: {} as Record<string, string> },
    querySelectorAll: (sel: string) => elements.filter((el) => el.matches(sel)),
    querySelector: (sel: string) => elements.find((el) => el.matches(sel)) ?? null,
    addEventListener: listen(docListeners),
  }
  const window = { addEventListener: listen(winListeners) }
  const store = new Map<string, string>()
  if (opts.persisted) store.set('magpie:selection:pr-1337-test', JSON.stringify(opts.persisted))
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  }
  const fetch = async (url: string) => {
    requests.push(url)
    const answer = answers[url]
    if (!answer) throw new Error(`no answer for ${url}`)
    if (url === '/selection') selectionAnswers++
    return { ok: answer.ok, status: answer.status, json: async () => answer.body }
  }
  const noTimer = () => 0
  new Function(
    'document',
    'window',
    'location',
    'localStorage',
    'fetch',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'HTMLTextAreaElement',
    'setInterval',
    'setTimeout',
    'clearTimeout',
    src,
  )(
    document,
    window,
    { protocol: opts.protocol ?? 'http:' },
    localStorage,
    fetch,
    FakeElement,
    FakeElement,
    FakeElement,
    class {},
    noTimer,
    noTimer,
    noTimer,
  )

  const find = (tag: string, id: string) => {
    const el = elements.find((e) => e.tagName === tag && e.getAttribute('data-finding-id') === id)
    if (!el) throw new Error(`no ${tag} for ${id}`)
    return el
  }
  return {
    checkbox: (id) => find('INPUT', id),
    card: (id) => find('DIV', id),
    status,
    postSelected,
    requests,
    answers,
    focus: () => {
      for (const fn of winListeners.get('focus') ?? []) fn({})
    },
    click: (el) => {
      for (const fn of docListeners.get('click') ?? []) fn({ target: el })
    },
    selectionApplied: (n) =>
      new Promise((resolve) => {
        if (selectionApplied >= n) resolve()
        else appliedWaiters.push({ n, resolve })
      }),
    statusShown: (match) =>
      new Promise((resolve) => {
        if (match.test(status.textContent)) resolve()
        else statusWaiters.push({ match, resolve })
      }),
  }
}

const live = { ok: true, status: 200, body: null }

function selection(selected: string[], posted: string[] = []): FakeResponse {
  return { ok: true, status: 200, body: { selected, posted } }
}

test('a live page ticks the ids /selection answers and posts no event for them', async () => {
  const page = await openPage({
    answers: { '/heartbeat': live, '/selection': selection(['bugs-1']) },
  })
  await page.selectionApplied(1)
  expect(page.checkbox('bugs-1').checked).toBe(true)
  expect(page.checkbox('perf-2').checked).toBe(false)
  expect(page.requests).not.toContain('/events')
})

test('a focus after the selection changes to empty unticks the finding', async () => {
  const page = await openPage({
    answers: { '/heartbeat': live, '/selection': selection(['bugs-1']) },
  })
  await page.selectionApplied(1)
  page.answers['/selection'] = selection([])
  page.focus()
  await page.selectionApplied(2)
  expect(page.checkbox('bugs-1').checked).toBe(false)
  expect(page.requests).not.toContain('/events')
})

test('a focus answer listing a finding as posted leaves it checked and disabled', async () => {
  const page = await openPage({
    answers: { '/heartbeat': live, '/selection': selection([]) },
  })
  await page.selectionApplied(1)
  page.answers['/selection'] = selection([], ['bugs-1'])
  page.focus()
  await page.selectionApplied(2)
  expect(page.checkbox('bugs-1').checked).toBe(true)
  expect(page.checkbox('bugs-1').disabled).toBe(true)
})

test('a live page takes its ticks from /selection, not from localStorage', async () => {
  const page = await openPage({
    persisted: ['perf-2'],
    answers: { '/heartbeat': live, '/selection': selection([]) },
  })
  await page.selectionApplied(1)
  expect(page.checkbox('perf-2').checked).toBe(false)
})

test('a report opened from file still ticks from localStorage', async () => {
  const page = await openPage({ protocol: 'file:', persisted: ['perf-2'], answers: {} })
  expect(page.checkbox('perf-2').checked).toBe(true)
  expect(page.requests).toEqual([])
})

test('a failed /selection fetch shows the status line', async () => {
  const page = await openPage({
    answers: {
      '/heartbeat': live,
      '/selection': { ok: false, status: 500, body: { error: 'bad events line' } },
    },
  })
  await page.statusShown(/bad events line/)
  expect(page.status.hidden).toBe(false)
})

test('an already-posted result from Post Selected marks the finding posted', async () => {
  const page = await openPage({
    answers: {
      '/heartbeat': live,
      '/selection': selection(['bugs-1']),
      '/api/post-review': {
        ok: true,
        status: 200,
        body: { reviewId: null, comments: [{ id: 'bugs-1', status: 'already-posted' }] },
      },
    },
  })
  await page.selectionApplied(1)
  page.click(page.postSelected)
  await page.statusShown(/already posted/)
  expect(page.card('bugs-1').getAttribute('data-posted')).toBe('true')
  expect(page.checkbox('bugs-1').disabled).toBe(true)
})
