import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DismissReason, Target, View, ViewFinding } from '../types'

const PANE = 'magpie-findings'
const COMMAND = 'magpie-panel'
const DISMISS_REASONS: readonly DismissReason[] = ['wrong', 'not-worth-it', 'duplicate', 'style']

// Change a tag when its value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const target = atom({ plugin: 'magpie-panel', key: 'target' } as const, null, { shape: 'target-1' })
const view = atom({ plugin: 'magpie-panel', key: 'view' } as const, null, { shape: 'view-1' })
const focusedId = atom({ plugin: 'magpie-panel', key: 'focusedId' } as const, null, { shape: 'focused-1' })
const showFileDiff = atom({ plugin: 'magpie-panel', key: 'showFileDiff' } as const, false, {
  shape: 'file-diff-1',
})
const error = atom({ plugin: 'magpie-panel', key: 'error' } as const, null, { shape: 'error-1' })
// The run dir magpie cleanup renamed away, so the pane can say why it went blank.
const archived = atom({ plugin: 'magpie-panel', key: 'archived' } as const, null, { shape: 'archived-1' })

type Run = { ok: true; stdout: string } | { ok: false; message: string }

// The engine's PATH carries neither a plugin's bin/ nor bun, so every magpie
// call runs with the PATH of the Bash tool that the skill handed over.
async function magpie($: EngineInterface, t: Target, args: string[]): Promise<Run> {
  const ran = await $.process.run([t.magpieBin, ...args], { env: { PATH: t.path } })
  // post --review reports a failed gh call as JSON on stdout, not on stderr.
  if (ran.exitCode !== 0) return { ok: false, message: ran.stderr.trim() || ran.stdout.trim() }
  return { ok: true, stdout: ran.stdout }
}

async function fail($: EngineInterface, message: string): Promise<void> {
  await update($, error, () => message)
  $.ui.toast(message)
}

async function refresh($: EngineInterface, t: Target): Promise<void> {
  const ran = await magpie($, t, ['view', t.runDir])
  if (!ran.ok) return fail($, ran.message)
  await update($, view, () => JSON.parse(ran.stdout) as View)
  await update($, error, () => null)
}

// Runs one magpie action, then reads the run again so the pane shows what the
// action left on disk rather than what the pane guessed it would.
async function act($: EngineInterface, args: string[]): Promise<void> {
  const t = await read($, target)
  if (t === null) return fail($, 'No magpie run has been shown in this session yet.')
  const ran = await magpie($, t, args)
  // A failed post still records its failure in post-status.json, so the run
  // is read again either way.
  await refresh($, t)
  if (!ran.ok) await fail($, ran.message)
}

function postIds(findings: ViewFinding[], pick: (f: ViewFinding) => boolean): string[] {
  return findings.filter(f => pick(f) && f.postStatus !== 'posted').map(f => f.id)
}

function rowLabel(f: ViewFinding): string {
  const where = f.line === null ? f.file : `${f.file}:${f.line}`
  const marks = [
    f.recommended && 'recommended',
    f.postStatus,
    f.dismissed && `dismissed: ${f.dismissed}`,
  ].filter(Boolean)
  const tail = marks.length > 0 ? ` [${marks.join(', ')}]` : ''

  return `${f.severity} ${where} ${f.title}${tail}`
}

// Code reads hunks from their @@ line; a section's diff --git and index lines
// would make it draw the whole section as plain text. A binary, mode-only or
// pure-rename section has no hunk at all, so there is nothing to draw.
function fromFirstHunk(section: string): string | null {
  const start = section.indexOf('@@')
  return start === -1 ? null : section.slice(start)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'show_findings',
      description:
        'Show a magpie PR review run in the magpie-panel pane, where the person can read each finding with its diff, select, dismiss and post. Pass the run directory and `command -v magpie` as absolute paths, and the Bash tool\'s $PATH.',
      inputSchema: {
        type: 'object',
        properties: {
          runDir: { type: 'string', description: 'Absolute path of the magpie run directory' },
          magpieBin: { type: 'string', description: 'Absolute path of the magpie executable' },
          path: { type: 'string', description: "The Bash tool's $PATH" },
        },
        required: ['runDir', 'magpieBin', 'path'],
      },
      isDeferred: false,
    })
    await $.command.register({
      name: COMMAND,
      description: 'Reopen the magpie findings pane for the run shown in this session',
    })

    return next(e)
  })

  on('tool.run', { tool: 'mcp__magpie-panel__show_findings' }, async ($, e) => {
    const { runDir, magpieBin, path } = e
    if (typeof runDir !== 'string' || !runDir.startsWith('/')) {
      return { deny: `show_findings: runDir must be an absolute path` }
    }
    if (typeof magpieBin !== 'string' || !magpieBin.startsWith('/')) {
      return { deny: `show_findings: magpieBin must be an absolute path` }
    }
    if (typeof path !== 'string' || path === '') {
      return { deny: `show_findings: path must be the Bash tool's $PATH` }
    }
    const t: Target = { runDir, magpieBin, path }
    const ran = await magpie($, t, ['view', runDir])
    if (!ran.ok) return { deny: ran.message }
    const shown = JSON.parse(ran.stdout) as View
    await update($, target, () => t)
    await update($, view, () => shown)
    await update($, focusedId, () => shown.findings[0]?.id ?? null)
    await update($, error, () => null)
    await update($, archived, () => null)
    await $.ui.open({ id: PANE, title: `magpie: PR #${shown.pr.number}` })

    return { result: `Showing ${shown.findings.length} findings of PR #${shown.pr.number} in the magpie pane.` }
  })

  on('command.run', { command: COMMAND }, async $ => {
    const shown = await read($, view)
    if ((await read($, target)) === null || shown === null) {
      return { text: 'No magpie run has been shown in this session yet.' }
    }
    await $.ui.open({ id: PANE, title: `magpie: PR #${shown.pr.number}` })

    return { text: `magpie pane opened for PR #${shown.pr.number}.` }
  })

  // No file watch exists, so a magpie command the agent runs is the signal
  // that the run on disk may have changed.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    const t = await read($, target)
    if (t === null || !e.command.includes('magpie')) return ran
    // magpie cleanup renames the run dir, after which every view would fail.
    if (!(await $.fs.exists(t.runDir))) {
      await update($, target, () => null)
      await update($, archived, () => t.runDir)
      return ran
    }
    await refresh($, t)

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown, Code, Select } = $.ui.resolve(e)
    const shown = await read($, view)
    const t = await read($, target)
    const lastError = await read($, error)
    if (shown === null || t === null) {
      const gone = await read($, archived)
      if (gone !== null) return <Text dimColor>The magpie run {gone} was archived.</Text>
      return <Text dimColor>No magpie run has been shown in this session yet.</Text>
    }
    const focusId = await read($, focusedId)
    const wholeFile = await read($, showFileDiff)
    const focused = shown.findings.find(f => f.id === focusId) ?? shown.findings[0]
    const selectedIds = postIds(shown.findings, f => f.selected)
    const recommendedIds = postIds(shown.findings, f => f.recommended && f.dismissed === null)
    const wholeDiff = focused?.fileDiff == null ? null : fromFirstHunk(focused.fileDiff)
    const post = (ids: string[], via: string) => () =>
      act($, ['post', t.runDir, '--review', '--ids', ids.join(','), '--via', via])

    return (
      <Box flexDirection="column">
        {lastError !== null && <Text color="error">{lastError}</Text>}
        {shown.findings.map(f => (
          <Box flexDirection="row">
            <Button
              key={`toggle-${f.id}`}
              label={f.selected ? '[x]' : '[ ]'}
              onPress={() => act($, ['mark', t.runDir, f.id, f.selected ? 'deselect' : 'select'])}
            />
            <Button
              key={`focus-${f.id}`}
              label={rowLabel(f)}
              plain
              dimColor={f.dismissed !== null}
              onPress={() => update($, focusedId, () => f.id)}
            />
          </Box>
        ))}
        <Box flexDirection="row">
          {selectedIds.length > 0 ? (
            <Button key="post-selected" label={`Post selected (${selectedIds.length})`} onPress={post(selectedIds, 'selected')} />
          ) : (
            <Text dimColor>Post selected (0)</Text>
          )}
          {recommendedIds.length > 0 ? (
            <Button
              key="post-recommended"
              label={`Post recommended (${recommendedIds.length})`}
              onPress={post(recommendedIds, 'recommended')}
            />
          ) : (
            <Text dimColor>Post recommended (0)</Text>
          )}
          <Button key="refresh" label="Refresh" onPress={() => refresh($, t)} />
        </Box>
        {focused !== undefined && (
          <Box flexDirection="column">
            <Text bold>{focused.title}</Text>
            <Markdown text={focused.description} />
            <Button
              key="diff-toggle"
              label={wholeFile ? 'Show hunk' : 'Show whole file'}
              onPress={() => update($, showFileDiff, shownWhole => !shownWhole)}
            />
            {wholeFile ? (
              focused.fileDiff === null ? (
                <Text dimColor>diff.patch has no section for this file</Text>
              ) : wholeDiff === null ? (
                <Text dimColor>diff.patch has no hunks for this file</Text>
              ) : (
                <Code format="diff" source={wholeDiff} />
              )
            ) : focused.hunk === null ? (
              <Text dimColor>
                {focused.fileDiff === null
                  ? 'diff.patch has no section for this file'
                  : 'diff.patch has no hunk for this line'}
              </Text>
            ) : (
              <Code format="diff" source={focused.hunk} />
            )}
            {focused.suggestion !== null && <Code source={focused.suggestion.body} path={focused.file} />}
            <Text>
              {focused.proof === null ? 'Proof: none' : `Proof: ${focused.proof.status}, ${focused.proof.reason}`}
            </Text>
            {focused.postStatus === 'failed' && <Text color="error">Post failed: {focused.postMessage}</Text>}
            {focused.dismissed === null ? (
              <Select
                key="dismiss"
                label="Dismiss as"
                options={DISMISS_REASONS.map(reason => ({ value: reason }))}
                onSelect={reason => act($, ['mark', t.runDir, focused.id, 'dismiss', reason])}
              />
            ) : (
              <Button key="undismiss" label="Undismiss" onPress={() => act($, ['mark', t.runDir, focused.id, 'undismiss'])} />
            )}
            {focused.postStatus !== 'posted' && (
              <Button key="post-one" label="Post this one" onPress={post([focused.id], 'one')} />
            )}
          </Box>
        )}
      </Box>
    )
  })
}
