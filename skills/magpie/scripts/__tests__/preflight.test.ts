import { expect, test } from 'bun:test'
import { defaultDeps, preflight, renderInstallHint } from '../preflight.ts'

test('returns ok when all binaries resolve', async () => {
  const result = await preflight({
    bun: 'bun',
    gh: 'echo',
    codex: 'echo',
    git: 'git',
  })
  expect(result.ok).toBe(true)
  expect(result.missing).toEqual([])
  expect(result.missingOptional).toEqual([])
})

test('returns missing list when required binaries do not resolve', async () => {
  const result = await preflight({
    bun: 'bun',
    gh: 'definitely-not-a-binary-xyz123',
    codex: 'echo',
    git: 'git',
  })
  expect(result.ok).toBe(false)
  expect(result.missing).toContain('gh')
})

test('missing codex is optional and does not abort the run', async () => {
  const result = await preflight({
    bun: 'bun',
    gh: 'echo',
    codex: 'also-not-real-abc456',
    git: 'git',
  })
  expect(result.ok).toBe(true)
  expect(result.missing).not.toContain('codex')
  expect(result.missingOptional).toContain('codex')
})

test('renderInstallHint produces a single-line message per missing tool', () => {
  const { renderInstallHint } = require('../preflight.ts')
  const out = renderInstallHint(['gh', 'codex'])
  expect(out).toContain('gh:')
  expect(out).toContain('codex:')
  expect(out.split('\n').length).toBeGreaterThanOrEqual(2)
})

test('the configured peer provider is the optional dependency', async () => {
  const result = await preflight(
    defaultDeps({ MAGPIE_PEER: 'claude', MAGPIE_CLAUDE_BIN: 'no-such-claude-bin-789' }),
  )
  expect(result.ok).toBe(true)
  expect(result.missing).toEqual([])
  expect(result.missingOptional).toEqual(['claude'])
})

test('renderInstallHint gives agy an install line rather than the not-on-PATH fallback', () => {
  const hint = renderInstallHint(['agy'])
  expect(hint).toStartWith('agy: install')
  expect(hint).not.toContain('not found on PATH')
})

test('with no MAGPIE_PEER the codex binary is the optional dependency', async () => {
  const result = await preflight(defaultDeps({ MAGPIE_CODEX_BIN: 'no-such-codex-bin' }))
  expect(result.ok).toBe(true)
  expect(result.missingOptional).toEqual(['codex'])
})
