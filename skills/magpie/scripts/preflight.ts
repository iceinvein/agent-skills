import { type PeerProvider, peerConfigFromEnv } from './peer-run.ts'

export type Deps = { bun: string; gh: string; git: string } & Partial<Record<PeerProvider, string>>

export type PreflightResult = {
  ok: boolean
  /** Required binaries that did not resolve; any entry here aborts the run. */
  missing: string[]
  /** Optional binaries that did not resolve; these only degrade features, they never abort. */
  missingOptional: string[]
  resolved: Partial<Record<keyof Deps, string | null>>
}

// The peer provider only powers the optional peer-review stage; a missing one
// degrades that stage to a subagent of the host's own model family rather than
// blocking the run.
const OPTIONAL_DEPS: ReadonlySet<keyof Deps> = new Set<keyof Deps>(['codex', 'claude', 'agy'])

export async function preflight(deps: Deps): Promise<PreflightResult> {
  const resolved: Partial<Record<keyof Deps, string | null>> = {}
  for (const key of Object.keys(deps) as Array<keyof Deps>) {
    const bin = deps[key]
    if (bin !== undefined) resolved[key] = Bun.which(bin)
  }
  const unresolved = (Object.keys(resolved) as Array<keyof Deps>).filter(
    (k) => resolved[k] === null,
  )
  const missing = unresolved.filter((k) => !OPTIONAL_DEPS.has(k))
  const missingOptional = unresolved.filter((k) => OPTIONAL_DEPS.has(k))
  return { ok: missing.length === 0, missing, missingOptional, resolved }
}

const HINTS: Record<string, string> = {
  bun: 'bun: install from https://bun.sh',
  gh: 'gh: install from https://cli.github.com (run `gh auth login` after)',
  codex: 'codex: install the Codex CLI per Codex docs (run `codex auth login` after)',
  claude: 'claude: install Claude Code per its docs (run `claude` once to log in)',
  agy: 'agy: install the Antigravity CLI per its docs and log in',
  git: 'git: install via your package manager',
}

export function renderInstallHint(missing: string[]): string {
  return missing.map((m) => HINTS[m] ?? `${m}: not found on PATH`).join('\n')
}

export function defaultDeps(env: Record<string, string | undefined> = process.env): Deps {
  const peer = peerConfigFromEnv(env)
  return {
    bun: env.MAGPIE_BUN_BIN || 'bun',
    gh: env.MAGPIE_GH_BIN || 'gh',
    git: env.MAGPIE_GIT_BIN || 'git',
    [peer.provider]: peer.bin,
  }
}
