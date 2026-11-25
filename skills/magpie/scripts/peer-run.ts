import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type PeerProvider = 'codex' | 'claude' | 'agy'

const PROVIDERS: readonly PeerProvider[] = ['codex', 'claude', 'agy']

const BIN_VARS: Record<PeerProvider, string> = {
  codex: 'MAGPIE_CODEX_BIN',
  claude: 'MAGPIE_CLAUDE_BIN',
  agy: 'MAGPIE_AGY_BIN',
}

const DEFAULT_TIMEOUT_SEC = 600

export type PeerConfig = { provider: PeerProvider; model: string | null; timeoutSec: number; bin: string }

export function peerConfigFromEnv(env: Record<string, string | undefined>): PeerConfig {
  const name = env.MAGPIE_PEER || 'codex'
  const provider = PROVIDERS.find((p) => p === name)
  if (!provider) {
    throw new Error(`unknown MAGPIE_PEER ${name} (want one of ${PROVIDERS.join(', ')})`)
  }
  let timeoutSec = DEFAULT_TIMEOUT_SEC
  const rawTimeout = env.MAGPIE_PEER_TIMEOUT
  if (rawTimeout !== undefined && rawTimeout !== '') {
    timeoutSec = Number(rawTimeout)
    if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
      throw new Error(`invalid MAGPIE_PEER_TIMEOUT ${rawTimeout} (want a positive number of seconds)`)
    }
  }
  return {
    provider,
    model: env.MAGPIE_PEER_MODEL || null,
    timeoutSec,
    bin: env[BIN_VARS[provider]] || provider,
  }
}

export function peerArgv(
  provider: PeerProvider,
  bin: string,
  model: string | null,
  prompt: string,
): { argv: string[]; stdin: string | null } {
  if (provider === 'codex') {
    return { argv: [bin, 'exec', ...(model ? ['-m', model] : []), '-'], stdin: prompt }
  }
  if (provider === 'claude') {
    return { argv: [bin, '-p', ...(model ? ['--model', model] : [])], stdin: prompt }
  }
  // agy reads no prompt from stdin, so it goes in as the -p argument.
  return { argv: [bin, '-p', prompt, ...(model ? ['--model', model] : [])], stdin: null }
}

export function killProviderGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (err) {
    // The group exiting on its own between the check and the kill is the goal reached.
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err
  }
}

export async function runPeer(
  runDir: string,
  batch: number | null,
  env: Record<string, string | undefined>,
): Promise<{ ok: true; outPath: string } | { ok: false; error: string }> {
  let config: PeerConfig
  try {
    config = peerConfigFromEnv(env)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  const suffix = batch === null ? '' : `-${batch}`
  const promptPath = join(runDir, `peer-prompt${suffix}.md`)
  const outPath = join(runDir, `peer${suffix}.out`)
  let prompt: string
  try {
    prompt = await readFile(promptPath, 'utf8')
  } catch (err) {
    return { ok: false, error: `cannot read ${promptPath}: ${err instanceof Error ? err.message : String(err)}` }
  }
  const { argv, stdin } = peerArgv(config.provider, config.bin, config.model, prompt)
  let proc: ReturnType<typeof Bun.spawn>
  try {
    // Its own process group, so a timeout can kill whatever the provider started:
    // npm-installed codex and claude are node wrappers around the real process.
    proc = Bun.spawn(argv, {
      detached: true,
      stdin: stdin === null ? 'ignore' : new Blob([stdin]),
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (err) {
    return { ok: false, error: `cannot run ${config.bin}: ${err instanceof Error ? err.message : String(err)}` }
  }
  const stdoutText = new Response(proc.stdout as ReadableStream).text()
  const stderrText = new Response(proc.stderr as ReadableStream).text()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), config.timeoutSec * 1000)
  })
  // The detached group no longer receives the terminal's Ctrl-C or hangup, so an
  // interrupt has to stop the provider by hand or it keeps running and spending tokens.
  const pid = proc.pid
  const stopOnInterrupt = (code: number) => () => {
    killProviderGroup(pid)
    process.exit(code)
  }
  const onSigint = stopOnInterrupt(130)
  const onSigterm = stopOnInterrupt(143)
  const onSighup = stopOnInterrupt(129)
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  process.on('SIGHUP', onSighup)
  try {
    const outcome = await Promise.race([proc.exited, timedOut])
    // A background child the provider left behind would hold the pipes open and
    // outlive peer-run, so the group goes as soon as the provider is done.
    if (outcome !== 'timeout') killProviderGroup(pid)
    // A child that left the group escapes that kill and can still hold the pipes,
    // so the time limit bounds the drain too.
    const output = outcome === 'timeout' ? 'timeout' : await Promise.race([Promise.all([stdoutText, stderrText]), timedOut])
    if (output === 'timeout') {
      // A grandchild can hold the pipes open until it is reaped, so the pending
      // reads are abandoned rather than awaited.
      killProviderGroup(pid)
      await proc.exited
      return { ok: false, error: `timed out after ${config.timeoutSec}s` }
    }
    const [stdout, stderr] = output
    if (outcome !== 0) {
      const firstLine = stderr.split('\n').find((line) => line.trim() !== '')
      return { ok: false, error: firstLine ?? `${config.bin} exited with code ${outcome}` }
    }
    await writeFile(outPath, stdout)
    return { ok: true, outPath }
  } finally {
    clearTimeout(timer)
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
    process.off('SIGHUP', onSighup)
  }
}
