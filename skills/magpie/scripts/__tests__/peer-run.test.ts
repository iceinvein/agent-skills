import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { killProviderGroup, peerArgv, peerConfigFromEnv, runPeer } from '../peer-run.ts'

const CLI = new URL('../../bin/magpie.ts', import.meta.url).pathname
const P = 'review these findings'

async function fakeProvider(body: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'magpie-peer-bin-'))
  const bin = join(dir, 'fake-codex')
  await writeFile(bin, `#!/bin/sh\n${body}\n`)
  await chmod(bin, 0o755)
  return bin
}

// A killed grandchild is reparented and reaped asynchronously, so for a moment it
// can linger as exiting (E) or a zombie (Z); both count as stopped, since it runs nothing.
function isRunning(pid: number): boolean {
  const stat = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return stat !== '' && !stat.startsWith('Z') && !stat.startsWith('E')
}

async function runDirWith(files: Record<string, string>): Promise<string> {
  const runDir = await mkdtemp(join(tmpdir(), 'magpie-peer-run-'))
  for (const [name, text] of Object.entries(files)) await writeFile(join(runDir, name), text)
  return runDir
}

test('codex preset runs exec with the model and reads the prompt from stdin', () => {
  expect(peerArgv('codex', 'codex', 'm1', P)).toEqual({
    argv: ['codex', 'exec', '-m', 'm1', '-'],
    stdin: P,
  })
})

test('codex preset without a model leaves out the -m pair', () => {
  expect(peerArgv('codex', 'codex', null, P)).toEqual({ argv: ['codex', 'exec', '-'], stdin: P })
})

test('claude preset runs print mode with the model and reads the prompt from stdin', () => {
  expect(peerArgv('claude', 'claude', 'm2', P)).toEqual({
    argv: ['claude', '-p', '--model', 'm2'],
    stdin: P,
  })
})

test('agy preset passes the prompt as an argument and nothing on stdin', () => {
  expect(peerArgv('agy', 'agy', 'm3', P)).toEqual({
    argv: ['agy', '-p', P, '--model', 'm3'],
    stdin: null,
  })
})

test('an empty environment configures codex with no model, 600s and the codex binary', () => {
  expect(peerConfigFromEnv({})).toEqual({ provider: 'codex', model: null, timeoutSec: 600, bin: 'codex' })
})

test('MAGPIE_PEER, MAGPIE_PEER_MODEL and the provider bin variable pick the peer', () => {
  expect(
    peerConfigFromEnv({
      MAGPIE_PEER: 'agy',
      MAGPIE_PEER_MODEL: 'm9',
      MAGPIE_PEER_TIMEOUT: '30',
      MAGPIE_AGY_BIN: '/opt/agy',
      MAGPIE_CODEX_BIN: '/opt/codex',
    }),
  ).toEqual({ provider: 'agy', model: 'm9', timeoutSec: 30, bin: '/opt/agy' })
})

test('an unknown MAGPIE_PEER throws naming the known providers', () => {
  expect(() => peerConfigFromEnv({ MAGPIE_PEER: 'gpt' })).toThrow('codex, claude, agy')
})

test('a non-positive MAGPIE_PEER_TIMEOUT throws', () => {
  expect(() => peerConfigFromEnv({ MAGPIE_PEER_TIMEOUT: '0' })).toThrow('MAGPIE_PEER_TIMEOUT')
})

test('a non-numeric MAGPIE_PEER_TIMEOUT throws', () => {
  expect(() => peerConfigFromEnv({ MAGPIE_PEER_TIMEOUT: 'soon' })).toThrow('MAGPIE_PEER_TIMEOUT')
})

test('runPeer writes the provider stdout to peer.out', async () => {
  const bin = await fakeProvider('cat')
  const runDir = await runDirWith({ 'peer-prompt.md': 'single batch prompt' })
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin })
  expect(result).toEqual({ ok: true, outPath: join(runDir, 'peer.out') })
  expect(await readFile(join(runDir, 'peer.out'), 'utf8')).toBe('single batch prompt')
})

test('peer-run --batch 2 reads peer-prompt-2.md and writes peer-2.out', async () => {
  const bin = await fakeProvider('cat')
  const runDir = await runDirWith({ 'peer-prompt.md': 'wrong', 'peer-prompt-2.md': 'second batch' })
  const proc = Bun.spawn(['bun', CLI, 'peer-run', runDir, '--batch', '2'], {
    env: { ...process.env, MAGPIE_PEER: 'codex', MAGPIE_CODEX_BIN: bin },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect(await proc.exited).toBe(0)
  expect(await readFile(join(runDir, 'peer-2.out'), 'utf8')).toBe('second batch')
})

test('a provider exiting non-zero yields its first stderr line as the error', async () => {
  const bin = await fakeProvider('echo boom >&2\necho later >&2\nexit 3')
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin })
  expect(result.ok).toBe(false)
  expect(!result.ok && result.error).toContain('boom')
  expect(!result.ok && result.error).not.toContain('later')
})

test('peer-run exits 1 printing the provider stderr line', async () => {
  const bin = await fakeProvider('echo boom >&2\nexit 3')
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const proc = Bun.spawn(['bun', CLI, 'peer-run', runDir], {
    env: { ...process.env, MAGPIE_PEER: 'codex', MAGPIE_CODEX_BIN: bin },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect(await proc.exited).toBe(1)
  expect(await new Response(proc.stderr).text()).toContain('boom')
})

test('a timed-out provider is killed along with the processes it started', async () => {
  const pidFile = join(await mkdtemp(join(tmpdir(), 'magpie-peer-pid-')), 'child.pid')
  const bin = await fakeProvider(`sleep 30 &\necho $! > ${pidFile}\nwait`)
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '1' })
  const childPid = Number(await readFile(pidFile, 'utf8'))
  expect(isRunning(childPid)).toBe(false)
})

test('a provider running past MAGPIE_PEER_TIMEOUT is reported as timed out', async () => {
  const bin = await fakeProvider('sleep 5')
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '1' })
  expect(result.ok).toBe(false)
  expect(!result.ok && result.error).toContain('timed out after 1s')
})

test('SIGTERM to peer-run kills the provider group and exits 143', async () => {
  const pidFile = join(await mkdtemp(join(tmpdir(), 'magpie-peer-pid-')), 'child.pid')
  const bin = await fakeProvider(`sleep 30 &\necho $! > ${pidFile}\nwait`)
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const proc = Bun.spawn(['bun', CLI, 'peer-run', runDir], {
    env: { ...process.env, MAGPIE_PEER: 'codex', MAGPIE_CODEX_BIN: bin },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const deadline = Date.now() + 5000
  while (!existsSync(pidFile) || (await readFile(pidFile, 'utf8')).trim() === '') {
    if (Date.now() > deadline) throw new Error('fake provider never wrote its child pid')
    await Bun.sleep(20)
  }
  const childPid = Number(await readFile(pidFile, 'utf8'))
  proc.kill('SIGTERM')
  expect(await proc.exited).toBe(143)
  expect(isRunning(childPid)).toBe(false)
})

test('SIGHUP to peer-run kills the provider group and exits 129', async () => {
  const pidFile = join(await mkdtemp(join(tmpdir(), 'magpie-peer-pid-')), 'child.pid')
  const bin = await fakeProvider(`sleep 30 &\necho $! > ${pidFile}\nwait`)
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const proc = Bun.spawn(['bun', CLI, 'peer-run', runDir], {
    env: { ...process.env, MAGPIE_PEER: 'codex', MAGPIE_CODEX_BIN: bin },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const deadline = Date.now() + 5000
  while (!existsSync(pidFile) || (await readFile(pidFile, 'utf8')).trim() === '') {
    if (Date.now() > deadline) throw new Error('fake provider never wrote its child pid')
    await Bun.sleep(20)
  }
  const childPid = Number(await readFile(pidFile, 'utf8'))
  proc.kill('SIGHUP')
  expect(await proc.exited).toBe(129)
  expect(isRunning(childPid)).toBe(false)
})

test('killing a provider group that has already exited does not throw', async () => {
  const gone = Bun.spawn(['true'], { detached: true })
  await gone.exited
  expect(() => killProviderGroup(gone.pid)).not.toThrow()
})

test('a provider that exits 0 but leaves a child holding its output returns its output within the time limit', async () => {
  const bin = await fakeProvider('sleep 20 &\necho OUT\nexit 0')
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const started = Date.now()
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '2' })
  expect(Date.now() - started).toBeLessThan(3000)
  expect(result).toEqual({ ok: true, outPath: join(runDir, 'peer.out') })
  expect(await readFile(join(runDir, 'peer.out'), 'utf8')).toBe('OUT\n')
}, 30000)

test('a provider that exits 0 does not leave the child it started running', async () => {
  const pidFile = join(await mkdtemp(join(tmpdir(), 'magpie-peer-pid-')), 'child.pid')
  const bin = await fakeProvider(`sleep 20 >/dev/null 2>&1 &\necho $! > ${pidFile}\nexit 0`)
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '2' })
  const childPid = Number(await readFile(pidFile, 'utf8'))
  expect(isRunning(childPid)).toBe(false)
}, 30000)

test('a provider that exits non-zero but leaves a child holding its stderr fails within the time limit', async () => {
  const bin = await fakeProvider('sleep 20 &\necho boom >&2\nexit 4')
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const started = Date.now()
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '2' })
  expect(Date.now() - started).toBeLessThan(3000)
  expect(result).toEqual({ ok: false, error: 'boom' })
}, 30000)

test('a child that leaves the provider group and holds its output still ends the run at the time limit', async () => {
  const pidFile = join(await mkdtemp(join(tmpdir(), 'magpie-peer-pid-')), 'child.pid')
  const bin = await fakeProvider(
    // The provider waits for the pid file so the child has left the group before the provider exits.
    `perl -e 'setpgrp(0, 0); open(my $f, ">", $ARGV[0]); print $f $$; close $f; exec "sleep", "20"' ${pidFile} &\nwhile [ ! -s ${pidFile} ]; do sleep 0.05; done\necho OUT\nexit 0`,
  )
  const runDir = await runDirWith({ 'peer-prompt.md': 'p' })
  const started = Date.now()
  const result = await runPeer(runDir, null, { MAGPIE_CODEX_BIN: bin, MAGPIE_PEER_TIMEOUT: '2' })
  const elapsed = Date.now() - started
  // setpgrp made the child its own group leader, so its pid names its group.
  killProviderGroup(Number(await readFile(pidFile, 'utf8')))
  expect(elapsed).toBeLessThan(3000)
  expect(result).toEqual({ ok: false, error: 'timed out after 2s' })
}, 30000)
