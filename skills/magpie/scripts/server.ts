import { appendFile, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { foldSelection, parseVia, readJsonLines } from './labels.ts'
import { parseRepoFromUrl, postFindingsAsReview } from './post-cmd.ts'

export type ServerHandle = {
  url: string
  port: number
  stop: () => Promise<void>
}

export type StartServerInput = {
  runDir: string
  idleMs: number
  host?: string
}

const FINDINGS_HTML_RE = /^findings(-v\d+)?\.html$/

/**
 * Once a findings page exists it is what the user came for, so it wins even
 * though stage 8 re-renders progress after it; until then the newest page does.
 */
async function newestScreenPath(runDir: string): Promise<string | null> {
  const dir = join(runDir, 'screen')
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return null
  }
  const findings = entries.filter((name) => FINDINGS_HTML_RE.test(name))
  const candidates = findings.length > 0 ? findings : entries
  let bestPath: string | null = null
  let bestMtime = -Infinity
  for (const name of candidates) {
    if (!name.endsWith('.html')) continue
    const path = join(dir, name)
    const s = await stat(path)
    if (s.mtimeMs > bestMtime) {
      bestMtime = s.mtimeMs
      bestPath = path
    }
  }
  return bestPath
}

/** post-status.json is written by the post routes; a run that has posted nothing has none. */
async function readPostStatus(runDir: string): Promise<Record<string, unknown>> {
  let text: string
  try {
    text = await readFile(join(runDir, 'post-status.json'), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw err
  }
  return JSON.parse(text) as Record<string, unknown>
}

const HELPER_PATH = new URL('./helper.js', import.meta.url).pathname

async function readScreenHtml(htmlPath: string): Promise<string> {
  const body = await readFile(htmlPath, 'utf8')
  if (body.includes('<html')) return body
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>magpie</title></head><body>${body}</body></html>`
}

export async function startServer(input: StartServerInput): Promise<ServerHandle> {
  const { runDir, idleMs } = input
  let lastActivity = Date.now()
  let stopped = false
  const events = join(runDir, 'state', 'events')
  const serverInfo = join(runDir, 'state', 'server-info')
  const serverStopped = join(runDir, 'state', 'server-stopped')

  await unlink(serverStopped).catch(() => {})

  const server = Bun.serve({
    hostname: input.host ?? '127.0.0.1',
    port: 0,
    fetch: async (req) => {
      lastActivity = Date.now()
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/events') {
        const body = await req.text()
        await appendFile(events, `${body.trim()}\n`)
        return new Response('ok')
      }
      if (req.method === 'GET' && url.pathname === '/selection') {
        try {
          const selected = foldSelection(await readJsonLines(events))
          const postStatus = await readPostStatus(runDir)
          const posted = Object.keys(postStatus).filter((id) => postStatus[id] === 'posted')
          return Response.json({ selected: Array.from(selected), posted })
        } catch (err) {
          return Response.json({ error: (err as Error).message ?? String(err) }, { status: 500 })
        }
      }
      if (req.method === 'POST' && url.pathname === '/heartbeat') {
        return new Response('ok')
      }
      if (req.method === 'POST' && url.pathname === '/post') {
        try {
          const body = (await req.json()) as {
            findingIds?: unknown
            dryRun?: unknown
            includeSummary?: unknown
            via?: unknown
          }
          if (!Array.isArray(body?.findingIds) || body.findingIds.length === 0) {
            return Response.json(
              { ok: false, error: 'body.findingIds must be a non-empty array of strings' },
              { status: 400 },
            )
          }
          const ids = body.findingIds.filter((x): x is string => typeof x === 'string')
          if (ids.length === 0) {
            return Response.json(
              { ok: false, error: 'no string ids in body.findingIds' },
              { status: 400 },
            )
          }
          const includeSummary =
            body.includeSummary === 'always' ||
            body.includeSummary === 'never' ||
            body.includeSummary === 'auto'
              ? body.includeSummary
              : undefined
          // An unknown via only loses the label source; the post itself goes ahead.
          const via = parseVia(body.via)
          const { runPost } = await import('./post-cmd.ts')
          const outcome = await runPost({
            runDir,
            findingIds: ids,
            dryRun: body.dryRun === true,
            ...(includeSummary ? { includeSummary } : {}),
            ...(via ? { via } : {}),
          })
          return Response.json(outcome, { status: outcome.ok ? 200 : 500 })
        } catch (err) {
          return Response.json(
            { ok: false, error: (err as Error).message ?? String(err) },
            { status: 400 },
          )
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/post-review') {
        try {
          const body = (await req.json()) as { findingIds?: unknown; via?: unknown }
          if (!Array.isArray(body?.findingIds)) {
            return new Response(JSON.stringify({ error: 'findingIds must be an array' }), {
              status: 400,
              headers: { 'content-type': 'application/json' },
            })
          }
          const ids = (body.findingIds as unknown[]).filter(
            (x): x is string => typeof x === 'string',
          )
          if (ids.length === 0) {
            return new Response(JSON.stringify({ error: 'no string ids in findingIds' }), {
              status: 400,
              headers: { 'content-type': 'application/json' },
            })
          }
          const prJson = JSON.parse(await readFile(join(runDir, 'pr.json'), 'utf8')) as {
            number: number
            headRefOid: string
            url?: string
          }
          const repo = prJson.url ? parseRepoFromUrl(prJson.url) : null
          if (!repo) {
            return new Response(
              JSON.stringify({
                error: 'Cannot resolve target repo from pr.json (missing or unparseable url).',
              }),
              { status: 500, headers: { 'content-type': 'application/json' } },
            )
          }
          const via = parseVia(body.via)
          const result = await postFindingsAsReview({
            runDir,
            findingIds: ids,
            prNumber: prJson.number,
            headSha: prJson.headRefOid,
            repo,
            dryRun: process.env.MAGPIE_DRY_RUN_POST === '1',
            ...(via ? { via } : {}),
          })
          // A null reviewId is a failure only when gh was asked for a review; with
          // every id already posted or no finding, nothing was sent.
          const nothingSent = result.comments.every(
            (c) => c.status === 'already-posted' || c.status === 'unknown-id',
          )
          const status =
            result.reviewId == null && process.env.MAGPIE_DRY_RUN_POST !== '1' && !nothingSent
              ? 502
              : 200
          return new Response(JSON.stringify(result), {
            status,
            headers: { 'content-type': 'application/json' },
          })
        } catch (err) {
          return new Response(JSON.stringify({ error: String(err) }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        }
      }
      if (req.method === 'GET' && url.pathname === '/helper.js') {
        const src = await readFile(HELPER_PATH, 'utf8')
        return new Response(src, { headers: { 'Content-Type': 'application/javascript' } })
      }
      if (req.method === 'GET' && url.pathname === '/favicon.ico') {
        return new Response(null, { status: 204 })
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const newest = await newestScreenPath(runDir)
        if (!newest) {
          return new Response('<h1>Waiting for first render</h1>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          })
        }
        const html = await readScreenHtml(newest)
        return new Response(html, { headers: { 'Content-Type': 'text/html' } })
      }
      return new Response('not found', { status: 404 })
    },
  })

  const port = server.port
  if (typeof port !== 'number') {
    throw new Error('Bun.serve did not assign a port')
  }
  const url = `http://${input.host ?? '127.0.0.1'}:${port}`
  await writeFile(serverInfo, JSON.stringify({ url, port, pid: process.pid }))

  const idleTimer = setInterval(
    async () => {
      if (stopped) return
      if (Date.now() - lastActivity >= idleMs) {
        stopped = true
        clearInterval(idleTimer)
        server.stop(true)
        await writeFile(serverStopped, String(Date.now()))
        await unlink(serverInfo).catch(() => {})
      }
    },
    Math.max(50, Math.min(idleMs / 4, 5000)),
  )

  return {
    url,
    port,
    stop: async () => {
      if (stopped) return
      stopped = true
      clearInterval(idleTimer)
      server.stop(true)
      await writeFile(serverStopped, String(Date.now()))
      await unlink(serverInfo).catch(() => {})
    },
  }
}
