;(() => {
  let isLive = false

  const fileFindingIdx = new Map()

  function isLikelyArchived() {
    return location.protocol === 'file:' || location.protocol === 'about:'
  }

  function runId() {
    return document.body?.dataset?.runId || 'unknown'
  }

  function selectionKey() {
    return `magpie:selection:${runId()}`
  }

  function readPersistedSelection() {
    try {
      const raw = localStorage.getItem(selectionKey())
      if (!raw) return new Set()
      return new Set(JSON.parse(raw))
    } catch {
      return new Set()
    }
  }

  function writePersistedSelection(ids) {
    try {
      localStorage.setItem(selectionKey(), JSON.stringify(Array.from(ids)))
    } catch {
      // Quota or denied; non-fatal.
    }
  }

  function allCheckboxes() {
    return Array.from(document.querySelectorAll('input[type="checkbox"][data-finding-id]'))
  }

  function cssEscape(s) {
    // Minimal CSS attr-selector escape: backslash-escape backslashes and quotes.
    return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  }

  function post(payload) {
    if (!isLive) return Promise.resolve()
    return fetch('/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {})
  }

  let statusTimer = null
  let pendingPostIds = []
  // Which page path opened the confirm bar; sent with the post so labels can
  // record where the decision came from.
  let pendingPostVia

  function showStatus(message, tone, sticky) {
    const el = document.querySelector('[data-role="post-status"]')
    if (!(el instanceof HTMLElement)) return
    el.textContent = message
    el.hidden = false
    el.dataset.tone = tone || 'info'
    if (statusTimer) {
      clearTimeout(statusTimer)
      statusTimer = null
    }
    if (!sticky) {
      statusTimer = setTimeout(() => {
        el.hidden = true
      }, 7000)
    }
  }

  function targetLabel() {
    // Best-effort: derive from runId or fall back to "the PR".
    const id = runId()
    const m = id.match(/^pr-(\d+)-/)
    return m ? `PR #${m[1]}` : 'the PR'
  }

  function openConfirm(ids, via) {
    pendingPostIds = ids
    pendingPostVia = via
    const bar = document.querySelector('[data-role="confirm-bar"]')
    const text = document.querySelector('[data-role="confirm-text"]')
    const submit = document.querySelector('[data-action="post"]')
    if (!(bar instanceof HTMLElement) || !(text instanceof HTMLElement)) return
    const noun = ids.length === 1 ? 'comment' : 'comments'
    text.textContent = `Post ${ids.length} ${noun} to ${targetLabel()}? Visible to the author.`
    bar.hidden = false
    if (submit instanceof HTMLButtonElement) submit.disabled = true
  }

  function closeConfirm() {
    const bar = document.querySelector('[data-role="confirm-bar"]')
    if (bar instanceof HTMLElement) bar.hidden = true
    pendingPostIds = []
    recountSelected() // re-enables the submit button if any selections remain
  }

  function isConfirmOpen() {
    const bar = document.querySelector('[data-role="confirm-bar"]')
    return bar instanceof HTMLElement && !bar.hidden
  }

  function applyResult(result) {
    if (!result?.id) return
    const containers = findAnnotation(result.id)
    if (containers.length === 0) return
    if (result.status === 'posted' || result.status === 'already-posted') {
      for (const el of containers) {
        el.setAttribute('data-posted', 'true')
        const chip = el.querySelector('.status-chip')
        if (chip) {
          chip.className = 'status-chip posted'
          chip.textContent = 'POSTED'
        }
      }
      for (const cb of findCheckboxes(result.id)) {
        cb.checked = true
        cb.disabled = true
      }
    } else if (result.status === 'failed' || result.status === 'unknown-id') {
      const msg = result.message || (result.status === 'unknown-id' ? 'unknown id' : 'gh failed')
      for (const el of containers) {
        el.setAttribute('data-failed', 'true')
        const chip = el.querySelector('.status-chip')
        if (chip) {
          chip.className = 'status-chip failed'
          chip.textContent = `FAILED: ${msg}`
        }
      }
    }
  }

  async function performPost(idsArg) {
    // Accept ids explicitly (preferred) but fall back to the global queue
    // for any legacy caller.
    const ids = Array.isArray(idsArg) && idsArg.length > 0 ? idsArg.slice() : pendingPostIds.slice()
    const via = pendingPostVia
    pendingPostIds = []
    pendingPostVia = undefined
    if (ids.length === 0) return
    showStatus(`Posting ${ids.length}...`, 'info', /*sticky*/ true)
    let response
    try {
      const r = await fetch('/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ findingIds: ids, via }),
      })
      response = await r.json()
      if (!r.ok && !response.results) {
        showStatus(`Post failed: ${response.error || `HTTP ${r.status}`}`, 'warn', /*sticky*/ true)
        return
      }
    } catch (err) {
      showStatus(`Post failed: ${err?.message || err}`, 'warn', true)
      return
    }
    let ok = 0
    let failed = 0
    let summaryStatus = null
    for (const result of response.results || []) {
      if (result.id === '__summary__') {
        summaryStatus = result.status
        continue
      }
      applyResult(result)
      if (result.status === 'posted' || result.status === 'already-posted') ok++
      else failed++
    }
    const summaryNote =
      summaryStatus === 'posted'
        ? ' + summary'
        : summaryStatus === 'already-posted'
          ? ' (summary already posted)'
          : summaryStatus === 'failed'
            ? ' (summary failed)'
            : ''
    if (failed === 0) {
      showStatus(`Posted ${ok}${summaryNote}. Done.`, 'ok')
    } else {
      showStatus(
        `Posted ${ok}${summaryNote}, failed ${failed}. See per-finding badges.`,
        'warn',
        true,
      )
    }
    recountSelected()
  }

  function recountSelected() {
    // Posted findings are checked+disabled; they're permanent state, not an
    // active selection. Exclude them so "clear" actually clears, the counter
    // reflects only what's actionable, and localStorage doesn't pin them.
    const activelyChecked = allCheckboxes().filter((el) => el.checked && !el.disabled)
    writePersistedSelection(activelyChecked.map((el) => el.dataset.findingId))
    updateSelectedCount()
  }

  // ---------------------------------------------------------------------------
  // New Pylon-style selection count
  // ---------------------------------------------------------------------------

  function updateSelectedCount() {
    // Count unique finding ids that have any checked checkbox.
    const ids = new Set()
    for (const cb of document.querySelectorAll('input[type="checkbox"][data-finding-id]')) {
      if (cb.checked && !cb.disabled) ids.add(cb.getAttribute('data-finding-id'))
    }
    const node = document.querySelector('[data-role="selected-count"]')
    if (node) node.textContent = String(ids.size)
    const postSel = document.querySelector('[data-action="post-selected"]')
    if (postSel) postSel.disabled = ids.size === 0
  }

  // Ticks already live in state/events, so applying them must not post events
  // back; posted ids get the checked, disabled state a fresh render gives them.
  function applySelection(selection) {
    const selected = new Set(selection.selected)
    const posted = new Set(selection.posted)
    for (const id of posted) applyResult({ id, status: 'posted' })
    for (const cb of allCheckboxes()) {
      if (cb.disabled) continue
      cb.checked = selected.has(cb.dataset.findingId)
    }
    recountSelected()
  }

  async function syncSelection() {
    let selection
    try {
      const r = await fetch('/selection')
      selection = await r.json()
      if (!r.ok) {
        showStatus(
          `Could not load selection: ${selection?.error || `HTTP ${r.status}`}`,
          'warn',
          true,
        )
        return
      }
    } catch (err) {
      showStatus(`Could not load selection: ${err?.message || err}`, 'warn', true)
      return
    }
    applySelection(selection)
  }

  function restoreSelection() {
    const persisted = readPersistedSelection()
    if (persisted.size === 0) return
    for (const cb of allCheckboxes()) {
      if (cb.disabled) continue
      if (persisted.has(cb.dataset.findingId)) cb.checked = true
    }
  }

  // ---------------------------------------------------------------------------
  // Tab switching
  // ---------------------------------------------------------------------------

  function handleSetView(btn) {
    const view = btn.getAttribute('data-view')
    if (!view) return
    document.body.dataset.view = view
    for (const s of document.querySelectorAll('[data-action="set-view"]')) {
      s.setAttribute('aria-pressed', s.getAttribute('data-view') === view ? 'true' : 'false')
    }
  }

  // ---------------------------------------------------------------------------
  // File selection
  // ---------------------------------------------------------------------------

  function handleSelectFile(btn) {
    const path = btn.getAttribute('data-file') ?? ''
    document.body.dataset.selectedFile = path
    for (const p of document.querySelectorAll('[data-file-pane]')) {
      p.hidden = p.getAttribute('data-file-pane') !== path
    }
    for (const b of document.querySelectorAll('[data-action="select-file"]')) {
      b.classList.toggle('active', b.getAttribute('data-file') === path)
    }
    // Reset finding nav for new file.
    fileFindingIdx.set(path, -1)
  }

  // ---------------------------------------------------------------------------
  // Diff-mode toggle
  // ---------------------------------------------------------------------------

  function handleSetDiffMode(btn) {
    const mode = btn.getAttribute('data-mode')
    if (!mode) return
    document.body.dataset.diffMode = mode
    for (const b of document.querySelectorAll('[data-action="set-diff-mode"]')) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === mode ? 'true' : 'false')
    }
    // Toggle visibility of .diff-unified and .diff-split inside each file pane.
    for (const el of document.querySelectorAll('.diff-unified')) {
      el.hidden = mode !== 'unified'
    }
    for (const el of document.querySelectorAll('.diff-split')) {
      el.hidden = mode !== 'split'
    }
  }

  // ---------------------------------------------------------------------------
  // Finding navigation (per file)
  // ---------------------------------------------------------------------------

  function annotsInActiveFile() {
    const path = document.body.dataset.selectedFile ?? ''
    const pane = document.querySelector(`[data-file-pane="${cssEscape(path)}"]`)
    if (!pane) return []
    // Use the visible diff-mode container so split mode finds its own annotations.
    const mode = document.body.dataset.diffMode ?? 'unified'
    const container = pane.querySelector(`[data-diff-mode="${mode}"]`) || pane
    return Array.from(container.querySelectorAll('.annot'))
  }

  function navigateFinding(direction) {
    const annots = annotsInActiveFile()
    if (annots.length === 0) return
    const path = document.body.dataset.selectedFile ?? ''
    const cur = fileFindingIdx.get(path) ?? -1
    let next
    if (cur === -1) {
      next = direction > 0 ? 0 : annots.length - 1
    } else {
      next = cur + direction
      if (next < 0) next = annots.length - 1
      if (next >= annots.length) next = 0
    }
    fileFindingIdx.set(path, next)
    for (const a of annots) a.classList.remove('is-focused')
    const target = annots[next]
    if (target) {
      target.classList.add('is-focused')
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }

  // ---------------------------------------------------------------------------
  // Suggestions toggle
  // ---------------------------------------------------------------------------

  function handleToggleSuggestions(btn) {
    const cur = document.body.dataset.showSuggestions === 'true'
    document.body.dataset.showSuggestions = cur ? 'false' : 'true'
    btn.setAttribute('aria-pressed', cur ? 'false' : 'true')
  }

  // ---------------------------------------------------------------------------
  // Top-N fold
  // ---------------------------------------------------------------------------

  function handleToggleMore(btn) {
    const fold = btn.parentElement?.querySelector('.more-findings')
    if (!(fold instanceof HTMLElement)) return
    fold.hidden = !fold.hidden
    btn.setAttribute('aria-expanded', fold.hidden ? 'false' : 'true')
    btn.textContent = fold.hidden ? `Show ${btn.dataset.count} more` : 'Show fewer'
  }

  // ---------------------------------------------------------------------------
  // Severity filter (hide-sev-*)
  // ---------------------------------------------------------------------------

  function handleFilterSev(btn) {
    const sev = btn.getAttribute('data-sev')
    if (!sev) return
    const cls = `hide-sev-${sev}`
    const wasHidden = document.body.classList.contains(cls)
    document.body.classList.toggle(cls, !wasHidden)
    btn.setAttribute('aria-pressed', wasHidden ? 'true' : 'false')
  }

  // ---------------------------------------------------------------------------
  // Checkbox helpers
  // ---------------------------------------------------------------------------

  // findAnnotation returns all non-input elements for a given finding id.
  function findAnnotation(id) {
    return Array.from(document.querySelectorAll(`[data-finding-id="${cssEscape(id)}"]:not(input)`))
  }

  function findCheckboxes(id) {
    return Array.from(
      document.querySelectorAll(`input[type="checkbox"][data-finding-id="${cssEscape(id)}"]`),
    )
  }

  function setChecked(id, checked) {
    for (const cb of findCheckboxes(id)) {
      if (cb.disabled) continue
      cb.checked = checked
    }
  }

  function isSelected(id) {
    return findCheckboxes(id).some((cb) => cb.checked && !cb.disabled)
  }

  // Assigning `cb.checked` in script fires no change event, so any programmatic
  // selection has to emit its own /events record. `state/events` is the only
  // channel the orchestrator can read when the user types `post` in the
  // terminal instead of using the in-page buttons; a silent set drops the
  // finding from that post.
  function setCheckedAndNotify(id, checked) {
    const before = isSelected(id)
    setChecked(id, checked)
    const after = isSelected(id)
    if (after === before) return
    post({ type: after ? 'select' : 'deselect', findingId: id, timestamp: Date.now() })
  }

  // ---------------------------------------------------------------------------
  // Bulk selection
  // ---------------------------------------------------------------------------

  function handleSelectSev(btn) {
    const sev = btn.getAttribute('data-sev')
    if (!sev) return
    const ids = new Set()
    for (const el of document.querySelectorAll(
      `[data-finding-id][data-severity="${sev}"][data-suggestion="false"]`,
    )) {
      if (el.tagName.toLowerCase() === 'input') continue
      if (el.getAttribute('data-posted') === 'true') continue
      if (el.hasAttribute('data-dismissed')) continue
      ids.add(el.getAttribute('data-finding-id'))
    }
    for (const id of ids) setCheckedAndNotify(id, true)
    recountSelected()
  }

  function handleSelectRecommended() {
    const ids = new Set()
    for (const el of document.querySelectorAll(
      '[data-recommended="true"] [data-finding-id][data-suggestion="false"]',
    )) {
      if (el.tagName.toLowerCase() === 'input') continue
      if (el.getAttribute('data-posted') === 'true') continue
      if (el.hasAttribute('data-dismissed')) continue
      ids.add(el.getAttribute('data-finding-id'))
    }
    for (const id of ids) setCheckedAndNotify(id, true)
    recountSelected()
  }

  // ---------------------------------------------------------------------------
  // Dismiss with a reason
  // ---------------------------------------------------------------------------

  // The inline .annot and the .issue-card copies of one finding; findAnnotation
  // would also return the buttons inside them, which carry the id too.
  function findCards(id) {
    return findAnnotation(id).filter((el) => el.matches('.annot, .issue-card'))
  }

  function handleDismissMenu(btn) {
    if (!isLive) return
    const menu = btn.parentElement?.querySelector('[data-role="dismiss-menu"]')
    if (menu instanceof HTMLElement) menu.hidden = !menu.hidden
  }

  function handleDismiss(btn) {
    if (!isLive) return
    const id = btn.getAttribute('data-finding-id')
    const reason = btn.getAttribute('data-reason')
    if (!id || !reason) return
    setCheckedAndNotify(id, false)
    for (const card of findCards(id)) {
      card.setAttribute('data-dismissed', reason)
      const label = card.querySelector('[data-role="dismissed-reason"]')
      if (label) label.textContent = `Dismissed: ${reason}`
      const menu = card.querySelector('[data-role="dismiss-menu"]')
      if (menu instanceof HTMLElement) menu.hidden = true
    }
    post({ type: 'dismiss', findingId: id, reason, timestamp: Date.now() })
    recountSelected()
  }

  function handleUndismiss(btn) {
    if (!isLive) return
    const id = btn.getAttribute('data-finding-id')
    if (!id) return
    for (const card of findCards(id)) card.removeAttribute('data-dismissed')
    post({ type: 'undismiss', findingId: id, timestamp: Date.now() })
  }

  // ---------------------------------------------------------------------------
  // Toggle focused finding's checkbox
  // ---------------------------------------------------------------------------

  function toggleFocusedFinding() {
    const path = document.body.dataset.selectedFile ?? ''
    const idx = fileFindingIdx.get(path) ?? -1
    if (idx === -1) return
    const annots = annotsInActiveFile()
    const annot = annots[idx]
    if (!annot) return
    const id = annot.getAttribute('data-finding-id')
    if (!id) return
    const cbs = findCheckboxes(id)
    if (cbs.length === 0) return
    const cb = cbs[0]
    if (cb.disabled) return
    setCheckedAndNotify(id, !cb.checked)
    recountSelected()
  }

  // ---------------------------------------------------------------------------
  // Pylon-style bulk post via /api/post-review
  // ---------------------------------------------------------------------------

  async function postToReview(findingIds, via) {
    if (!isLive) {
      showStatus(
        'Cannot post from an archived view. Run `magpie serve <run-dir>` first.',
        'warn',
        true,
      )
      return null
    }
    showStatus(`Posting ${findingIds.length} as a single review...`, 'info', true)
    try {
      const r = await fetch('/api/post-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ findingIds, via }),
      })
      const data = await r.json()
      if (!r.ok) {
        showStatus(`Post failed: ${data?.error || `HTTP ${r.status}`}`, 'warn', true)
        return null
      }
      return data
    } catch (err) {
      showStatus(`Post failed: ${err?.message || err}`, 'warn', true)
      return null
    }
  }

  function applyReviewResult(result) {
    if (!result) return
    for (const c of result.comments || []) {
      if (c.status === 'posted' || c.status === 'already-posted') {
        for (const el of findAnnotation(c.id)) {
          el.setAttribute('data-posted', 'true')
          const chip = el.querySelector('.status-chip')
          if (chip) {
            chip.className = 'status-chip posted'
            chip.textContent = 'POSTED'
          }
        }
        for (const cb of findCheckboxes(c.id)) {
          cb.checked = false
          cb.disabled = true
        }
      } else if (c.status === 'failed') {
        for (const el of findAnnotation(c.id)) {
          el.setAttribute('data-failed', 'true')
          const chip = el.querySelector('.status-chip')
          if (chip) {
            chip.className = 'status-chip failed'
            chip.textContent = 'FAILED'
          }
        }
      }
    }
    updateSelectedCount()
    const okCount = (result.comments || []).filter((c) => c.status === 'posted').length
    const alreadyCount = (result.comments || []).filter((c) => c.status === 'already-posted').length
    const failCount = (result.comments || []).filter((c) => c.status === 'failed').length
    const reviewBit = result.reviewId ? ` (review ${result.reviewId})` : ''
    const alreadyBit = alreadyCount > 0 ? `, ${alreadyCount} already posted` : ''
    if (failCount === 0) {
      showStatus(`Posted ${okCount}${alreadyBit}${reviewBit}.`, 'ok')
    } else {
      showStatus(`Posted ${okCount}${alreadyBit}, ${failCount} failed${reviewBit}.`, 'warn', true)
    }
  }

  async function handlePostSelected() {
    const ids = []
    const seen = new Set()
    for (const cb of document.querySelectorAll('input[type="checkbox"][data-finding-id]')) {
      if (!cb.checked || cb.disabled) continue
      const id = cb.getAttribute('data-finding-id')
      if (id && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
    if (ids.length === 0) {
      showStatus('Nothing selected yet.', 'info')
      return
    }
    const result = await postToReview(ids, 'selected')
    applyReviewResult(result)
  }

  async function handlePostRecommended() {
    const ids = []
    const seen = new Set()
    for (const el of document.querySelectorAll(
      '[data-recommended="true"] [data-finding-id][data-suggestion="false"]',
    )) {
      if (el.tagName.toLowerCase() === 'input') continue
      if (el.getAttribute('data-posted') === 'true') continue
      if (el.hasAttribute('data-dismissed')) continue
      const id = el.getAttribute('data-finding-id')
      if (id && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
    if (ids.length === 0) {
      showStatus('Nothing to post.', 'info')
      return
    }
    const result = await postToReview(ids, 'recommended')
    applyReviewResult(result)
  }

  // ---------------------------------------------------------------------------
  // Event binding
  // ---------------------------------------------------------------------------

  function bind() {
    document.addEventListener('change', (event) => {
      const target = event.target
      if (!(target instanceof HTMLInputElement)) return
      if (target.type !== 'checkbox') return
      if (!target.dataset.findingId) return
      const id = target.dataset.findingId
      // Sync the paired copy (inline .annot and .issue-card share the same id).
      for (const cb of findCheckboxes(id)) {
        if (cb === target) continue
        if (cb.disabled) continue
        cb.checked = target.checked
      }
      recountSelected()
      post({
        type: target.checked ? 'select' : 'deselect',
        findingId: id,
        timestamp: Date.now(),
      })
    })

    document.addEventListener('click', (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return

      // Click outside the confirm popup dismisses it.
      if (isConfirmOpen()) {
        const insidePopup = target.closest('[data-role="confirm-bar"]')
        const onTrigger = target.closest('[data-action="post"]')
        if (!insidePopup && !onTrigger) {
          closeConfirm()
        }
      }

      const action = target.closest('[data-action]')
      if (!(action instanceof HTMLElement)) return
      switch (action.dataset.action) {
        // -----------------------------------------------------------------------
        // New Pylon-style actions
        // -----------------------------------------------------------------------
        case 'set-view':
          handleSetView(action)
          break
        case 'select-file':
          handleSelectFile(action)
          break
        case 'set-diff-mode':
          handleSetDiffMode(action)
          break
        case 'prev-finding':
          navigateFinding(-1)
          break
        case 'next-finding':
          navigateFinding(1)
          break
        case 'toggle-suggestions':
          handleToggleSuggestions(action)
          break
        case 'toggle-more':
          handleToggleMore(action)
          break
        case 'filter-sev':
          handleFilterSev(action)
          break
        case 'select-sev':
          handleSelectSev(action)
          break
        case 'select-recommended':
          handleSelectRecommended()
          break
        case 'post-selected':
          void handlePostSelected()
          break
        case 'post-recommended':
          void handlePostRecommended()
          break
        case 'dismiss-menu':
          handleDismissMenu(action)
          break
        case 'dismiss':
          handleDismiss(action)
          break
        case 'undismiss':
          handleUndismiss(action)
          break
        case 'post-one': {
          // Legacy per-finding send icon (hover button).
          const id = action.getAttribute('data-finding-id')
          if (id && isLive) {
            openConfirm([id], 'one')
          } else if (!isLive) {
            showStatus(
              `Cannot post from an archived view. Run \`magpie serve ${runId()}\` to make this live.`,
              'warn',
            )
          }
          break
        }

        // -----------------------------------------------------------------------
        // Legacy actions (kept so action-key strings remain present for tests;
        // the new markup does not emit these data-action values).
        // -----------------------------------------------------------------------
        case 'post': {
          const checked = allCheckboxes()
            .filter((el) => el.checked)
            .map((el) => el.dataset.findingId)
          if (checked.length === 0) {
            showStatus('Nothing selected yet. Tick a finding or use `all visible`.', 'info')
            break
          }
          if (!isLive) {
            showStatus(
              `Cannot post from an archived view. Run \`magpie serve ${runId()}\` to make this live.`,
              'warn',
            )
            break
          }
          openConfirm(checked)
          break
        }
        case 'cancel-post':
          closeConfirm()
          break
        case 'confirm-post': {
          // Capture ids BEFORE closeConfirm wipes the queue, then post.
          const ids = pendingPostIds.slice()
          closeConfirm()
          performPost(ids)
          break
        }
        case 'select-visible':
          // Legacy; no-op in new layout.
          break
        case 'select-priority':
          // Legacy; no-op in new layout.
          break
        case 'select-none': {
          // Legacy: deselect all.
          for (const cb of allCheckboxes()) {
            if (cb.disabled) continue
            if (cb.checked) {
              cb.checked = false
              post({ type: 'deselect', findingId: cb.dataset.findingId, timestamp: Date.now() })
            }
          }
          updateSelectedCount()
          break
        }
        case 'clear-filters':
          // Legacy; no-op in new layout (filter-sev handles individual toggles).
          break
      }
    })

    document.addEventListener('keydown', (event) => {
      const t = event.target
      const isTyping = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement
      if (isTyping) {
        if (event.key === 'Escape') t.blur()
        return
      }
      switch (event.key) {
        case 'j':
          event.preventDefault()
          navigateFinding(1)
          break
        case 'k':
          event.preventDefault()
          navigateFinding(-1)
          break
        case 'x':
        case ' ':
          event.preventDefault()
          toggleFocusedFinding()
          break
        case 'Escape':
          event.preventDefault()
          if (isConfirmOpen()) {
            closeConfirm()
          } else {
            // Clear focused annotation.
            for (const el of document.querySelectorAll('.annot.is-focused')) {
              el.classList.remove('is-focused')
            }
            const path = document.body.dataset.selectedFile ?? ''
            fileFindingIdx.set(path, -1)
          }
          break
      }
    })

    // While live, state/events holds the ticks (syncSelection); localStorage
    // seeds only a report opened with no server behind it.
    if (!isLive) restoreSelection()
    recountSelected()
  }

  function probeAndStart() {
    if (isLikelyArchived()) {
      document.documentElement.dataset.mode = 'archived'
      bind()
      return
    }
    fetch('/heartbeat', { method: 'POST' })
      .then((r) => {
        isLive = r.ok
        if (!isLive) document.documentElement.dataset.mode = 'archived'
        bind()
        if (isLive) {
          // Switching back from the terminal is when panel ticks may have changed.
          void syncSelection()
          window.addEventListener('focus', () => void syncSelection())
          setInterval(() => {
            fetch('/heartbeat', { method: 'POST' }).catch(() => {})
          }, 30_000)
        }
      })
      .catch(() => {
        document.documentElement.dataset.mode = 'archived'
        bind()
      })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', probeAndStart)
  } else {
    probeAndStart()
  }
})()
