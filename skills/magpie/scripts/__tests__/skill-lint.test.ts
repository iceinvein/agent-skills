import { expect, test } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'

const SKILL = new URL('../../SKILL.md', import.meta.url).pathname
const SKILL_JSON = new URL('../../skill.json', import.meta.url).pathname
const ref = (name: string) => new URL(`../../references/${name}`, import.meta.url).pathname
const FOCUSES = ['security', 'bugs', 'performance', 'code-smells', 'architecture'] as const

test('every references/ path SKILL.md cites exists on disk', async () => {
  const text = await readFile(SKILL, 'utf8')
  const cited = [...text.matchAll(/references\/[a-z0-9-]+\.md/g)].map((m) => m[0])
  expect(cited.length).toBeGreaterThan(0)
  for (const rel of new Set(cited)) {
    const body = await readFile(new URL(`../../${rel}`, import.meta.url).pathname, 'utf8')
    expect(body.length).toBeGreaterThan(0)
  }
})

test('references/ ships in the install bundle', async () => {
  // resolveBundlePaths silently drops include entries that match nothing, so a
  // missing entry here would install a SKILL.md whose prompts are all 404s.
  const manifest = JSON.parse(await readFile(SKILL_JSON, 'utf8')) as {
    bundle: { include: string[] }
  }
  const covers = (p: string) =>
    manifest.bundle.include.some((inc) => inc === p || p.startsWith(`${inc}/`))
  for (const name of ['specialists.md', 'critic.md', 'peer-review.md', 'scout.md', 'proof.md']) {
    expect(covers(`references/${name}`)).toBe(true)
  }
})

test('references/specialists.md has a block for every focus', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  for (const focus of FOCUSES) {
    const tag = `magpie-specialist-${focus}`
    const fence = `\`\`\`${tag}`
    expect(text).toContain(fence)
    const start = text.indexOf(fence)
    const end = text.indexOf('```', start + tag.length + 3)
    const block = text.slice(start, end)
    expect(block).toContain('Output Contract')
    expect(block).toContain(focus)
  }
})

test('references/specialists.md carries the output contract next to the blocks', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  // The contract has to travel with the prompts: the orchestrator assembles
  // both into one subagent prompt from this single file.
  const contract = text.slice(0, text.indexOf('```magpie-specialist-'))
  expect(contract).toContain('## Output Contract')
  expect(contract).toMatch(/findings\/<focus>\.json/)
  expect(contract).toMatch(/Write findings to/i)
  // Impact, likelihood, confidence, action enums must all be listed.
  expect(contract).toMatch(/"critical".*"high".*"medium".*"low"/)
  expect(contract).toMatch(/"likely".*"possible".*"edge-case".*"unknown"/)
  expect(contract).toMatch(/"must-fix".*"should-fix".*"consider".*"optional"/)
  expect(contract).toMatch(/"impact"[\s\S]*"likelihood"[\s\S]*"confidence"[\s\S]*"action"/)
  expect(contract).toMatch(/"body"[\s\S]*"startLine"[\s\S]*"endLine"/)
  // Anti-patterns flagged explicitly so subagents don't repeat the JSON-shape mistakes.
  expect(contract).toMatch(/NOT "lines"/)
  expect(contract).toMatch(/NOT "recommendation"/)
})

test('the output contract asks for evidence and leaves severity to the code', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  const contract = text.slice(text.indexOf('## Output Contract'), text.indexOf('## Focus blocks'))
  // dedupe drops an anchored finding with no evidence, so the schema must ask for it.
  expect(contract).toMatch(/"evidence":/)
  // Severity is derived from risk.impact; a schema field for it invites a second opinion
  // that parseFinding throws away.
  expect(contract).not.toMatch(/"severity":/)
  expect(contract).not.toContain('"blocker"')
})

test('the specialist brief block renders the repository review rules', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  const preamble = text.slice(0, text.indexOf('\n## Output Contract'))
  expect(preamble).toContain('Repository review rules:')
  expect(preamble).toContain('- <rule> (<source>)')
})

test('references/critic.md carries every placeholder critic-prompt fills', async () => {
  const text = await readFile(ref('critic.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-critic\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  expect(block.length).toBeGreaterThan(0)
  for (const ph of [
    '<<CANDIDATES>>',
    '<<MERGE_CANDIDATES>>',
    '<<REVIEW_RULES>>',
    '<<ALREADY_RAISED>>',
    '<<WORKTREE>>',
    '<<DIFF_PATH>>',
    '<<OUTPUT_PATH>>',
  ]) {
    expect(block).toContain(ph)
  }
})

test('references/specialists.md has the orchestrator fill in the focus id', async () => {
  // A bugs specialist left to fill in <focus> itself wrote correctness.shard-4.json,
  // which nothing reads.
  const text = await readFile(ref('specialists.md'), 'utf8')
  expect(text).toMatch(/Replace every `<RUN_DIR>`, `<WORKTREE>`, `<TARGET>` and `<focus>`/)
  expect(text).not.toContain('Leave `<focus>` as written')
})

test('references/proof.md carries every placeholder proof-prompt fills', async () => {
  const text = await readFile(ref('proof.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-proof\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  expect(block.length).toBeGreaterThan(0)
  for (const ph of ['<<FINDING>>', '<<WORKTREE>>', '<<DIFF_PATH>>', '<<OUTPUT_PATH>>']) {
    expect(block).toContain(ph)
  }
})

test("references/proof.md keeps each prover's scratch output in a directory of its own", async () => {
  // On PR 254 a prover picked up another prover's run output from the session
  // scratchpad every subagent shares, and nearly reported it as its own.
  const text = await readFile(ref('proof.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-proof\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  expect(block).toContain('mktemp -d')
  expect(block).toMatch(/never a scratchpad or\s+temp path another session shares/)
})

test('references/proof.md asks for the result shape proof-apply accepts', async () => {
  const text = await readFile(ref('proof.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-proof\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  for (const outcome of ['"reproduced"', '"disproved"', '"not-proven"']) {
    expect(block).toContain(outcome)
  }
  for (const field of ['"path"', '"command"', '"source"', '"output"']) {
    expect(block).toContain(field)
  }
})

test('references/critic.md asks for the verdict shape critic-apply accepts', async () => {
  const text = await readFile(ref('critic.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-critic\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  for (const field of ['"id"', '"verdict"', '"reason"', '"mergeInto"', '"risk"', '"checked"']) {
    expect(block).toContain(field)
  }
  expect(block).toMatch(/"keep".*"drop".*"merge"/)
  expect(block).toMatch(/"impact"[\s\S]*"likelihood"[\s\S]*"confidence"[\s\S]*"action"/)
  // The subagent writes the file itself; the old in-conversation fenced reply is gone.
  expect(block).toMatch(/[Ww]rite the file/)
  expect(block).toContain('critic: <kept> kept, <dropped> dropped, <merged> merged')
  expect(block).not.toContain('review-critic')
})

test('references/critic.md drops only refuted findings and downgrades low-value ones', async () => {
  // Replays showed the critic deleting true findings it judged minor, which the
  // reviewer then wanted. Value calls belong in the label, where the report's
  // ranking and fold can act on them, not in a drop the reviewer never sees.
  const text = await readFile(ref('critic.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-critic\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  const section = (heading: string) => {
    const start = block.indexOf(heading)
    expect(start).toBeGreaterThan(-1)
    const next = block.indexOf('\n## ', start + heading.length)
    return block.slice(start, next === -1 ? undefined : next)
  }
  const drop = section('## When to drop')
  const downgrade = section('## When to keep and downgrade')
  for (const valueCall of ['micro-optimization', 'stylistic preference', 'breaking change']) {
    expect(drop).not.toContain(valueCall)
    expect(downgrade).toContain(valueCall)
  }
  expect(downgrade).toMatch(/"consider"[\s\S]*"optional"|"optional"[\s\S]*"consider"/)
  expect(block).not.toContain('When in doubt,\ndrop')
})

test('references/critic.md keeps confirmed defects actionable and names what is not a refutation', async () => {
  // Hand labels showed the critic setting confirmed security and correctness
  // defects to "consider", and dropping findings on a pre-existing instance of
  // the same mistake or on the branch's state instead of the base revision.
  const text = await readFile(ref('critic.md'), 'utf8')
  const block = text.match(/^(`{3,4})magpie-critic\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  const section = (heading: string) => {
    const start = block.indexOf(heading)
    expect(start).toBeGreaterThan(-1)
    const next = block.indexOf('\n## ', start + heading.length)
    return block.slice(start, next === -1 ? undefined : next)
  }
  expect(block).not.toMatch(/unsure[^.]*downgrade/i)
  expect(section('## Risk on keep')).toMatch(/confirmed defect[\s\S]*"should-fix"/)
  const drop = section('## When to drop')
  expect(drop).toMatch(/base revision/)
  expect(drop).toMatch(/already exists elsewhere/)
  expect(drop).toMatch(/what the test checks/)
})

test('references/peer-review.md holds the prompt and the same-family preamble', async () => {
  const text = await readFile(ref('peer-review.md'), 'utf8')
  expect(text).toContain('```magpie-peer-review')
  expect(text).toContain('```magpie-peer-review-same-family-preamble')
  expect(text).toContain('review-peer-review')
  for (const ph of ['<<PRIMARY_PROVIDER>>', '<<PEER_PROVIDER>>', '<<KEPT_FINDINGS_COMPACT>>']) {
    expect(text).toContain(ph)
  }
})

test('the peer-review compact list and examples leave severity out', async () => {
  const text = await readFile(ref('peer-review.md'), 'utf8')
  const jq = text.match(/jq '\[\.\[\] \| \{([^}]*)\}\]' "\$RUN_DIR\/findings\.kept\.json"/)
  expect(jq?.[1]).toBeDefined()
  expect(jq?.[1]).toContain('risk')
  expect(jq?.[1]).not.toContain('severity')
  expect(text).not.toContain('"severity":')
})

test('references/scout.md holds the scout prompt and the brief contract', async () => {
  const text = await readFile(ref('scout.md'), 'utf8')
  expect(text).toContain('```magpie-scout')
  expect(text).toContain('brief.json')
  for (const key of ['purpose', 'changes', 'watchItems', 'unclear', 'reviewRules']) {
    expect(text).toContain(key)
  }
  expect(text).toContain('brief: <N> changes, <K> watch items, <R> review rules')
  expect(text).not.toContain('"subsystems"')
  for (const ph of ['<<RUN_DIR>>', '<<WORKTREE>>', '<<TARGET>>']) {
    expect(text).toContain(ph)
  }
  // watchItems are context for specialists, not findings in their own right.
  expect(text).toMatch(/not a finding/i)
})

test('no shipped magpie doc or prompt mentions code intelligence', async () => {
  const refs = (await readdir(new URL('../../references/', import.meta.url).pathname)).map(ref)
  const README = new URL('../../README.md', import.meta.url).pathname
  for (const path of [SKILL, README, ...refs]) {
    const text = await readFile(path, 'utf8')
    expect(text).not.toMatch(
      /code[- ]?intel|codebase[- ]intelligence|bind_workspace|approve_indexing/i,
    )
  }
})

test('SKILL.md sends each stage to the reference file it needs', async () => {
  const text = await readFile(SKILL, 'utf8')
  const section = (heading: string) => {
    const start = text.indexOf(heading)
    expect(start).toBeGreaterThan(-1)
    const next = text.indexOf('\n### ', start + heading.length)
    return text.slice(start, next === -1 ? undefined : next)
  }
  expect(section('### 3. Context')).toContain('references/scout.md')
  expect(section('### 4. Specialists')).toContain('references/specialists.md')
  expect(section('### 6. Critic')).toContain('references/critic.md')
  expect(section('### 7. Peer review')).toContain('references/peer-review.md')
  expect(section('### 7b. Proof')).toContain('references/proof.md')
})

test('a bare /magpie is routed to local mode and the hint says so', async () => {
  const text = await readFile(SKILL, 'utf8')
  expect(text).toMatch(/^argument-hint: ".*local \(default\).*"$/m)
  const start = text.indexOf('### 0. Identify the PR')
  const routing = text.slice(start, text.indexOf('\n### ', start + 1))
  expect(routing).toMatch(/bare invocation \(no arguments and no PR named\)[^.]*is local mode/)
})

test('SKILL.md no longer inlines the prompt bodies it moved out', async () => {
  const text = await readFile(SKILL, 'utf8')
  for (const tag of [
    'magpie-specialist-',
    'magpie-critic',
    'magpie-peer-review',
    'magpie-scout',
    'magpie-proof',
  ]) {
    expect(text).not.toContain(`\`\`\`${tag}`)
  }
  // The walkthrough is the always-read part; keep it small enough to be cheap.
  // Raised from 2600 when the sharded-dispatch and fallback-diff prose was added:
  // that's real, load-bearing procedure, not bloat. Raised from 3000 for the
  // local-mode section, which the walkthrough already sat 3 words under.
  expect(text.split(/\s+/).length).toBeLessThan(3500)
})

test('styles.css declares a prefers-color-scheme:dark block that overrides core tokens', async () => {
  const STYLES = new URL('../../templates/styles.css', import.meta.url).pathname
  const css = await readFile(STYLES, 'utf8')
  expect(css).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/)
  const darkBlockStart = css.search(/@media\s*\(prefers-color-scheme:\s*dark\)/)
  expect(darkBlockStart).toBeGreaterThan(-1)
  const darkBlock = css.slice(darkBlockStart)
  for (const token of ['--surface:', '--card:', '--ink:', '--line:', '--accent:']) {
    expect(darkBlock).toContain(token)
  }
  // Severity chips must be re-tuned for dark contrast, not left at the light values.
  expect(darkBlock).toContain('--sev-blocker-bg:')
  expect(darkBlock).toContain('--sev-medium-bg:')
  // Card shadow drops to none in dark.
  expect(darkBlock).toMatch(/--shadow-card:\s*none/)
})

test('rendered HTML opts into light/dark with a color-scheme meta tag', async () => {
  const { renderFindingsHtml } = await import('../render-findings.ts')
  const { renderProgressHtml } = await import('../render-progress.ts')
  const { getHighlighter } = await import('../highlight.ts')
  const { DEFAULT_TOP_N } = await import('../render-issues-list.ts')
  const highlighter = await getHighlighter()
  const findings = renderFindingsHtml({
    findings: [],
    postStatus: {},
    dismissed: new Map(),
    topN: DEFAULT_TOP_N,
    highlighter,
  })
  const progress = renderProgressHtml({
    prNumber: 1,
    headSha: 'deadbeef0011',
    branch: 'main',
    stages: {
      setup: 'done',
      context: 'pending',
      specialists: 'pending',
      dedupe: 'pending',
      critic: 'pending',
      'peer-review': 'pending',
      proof: 'pending',
      report: 'pending',
      post: 'pending',
    },
    specialistCounts: {},
  })
  for (const html of [findings, progress]) {
    expect(html).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"/)
  }
})

test('styles.css honors the HTML `hidden` attribute even on flex/grid elements', async () => {
  const STYLES = new URL('../../templates/styles.css', import.meta.url).pathname
  const css = await readFile(STYLES, 'utf8')
  // Specifically guards against the regression where .confirm-bar with
  // display: flex stayed visible despite a `hidden` attribute on the element.
  expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/)
})

test('severity chips and submit button no longer hardcode `color: white` (must flip with theme)', async () => {
  const STYLES = new URL('../../templates/styles.css', import.meta.url).pathname
  const css = await readFile(STYLES, 'utf8')
  // White text on saturated chips is fine in light, broken in dark; we now drive
  // chip ink from --sev-*-ink so it adapts. Don't allow `color: white` to creep back.
  for (const selector of [
    '.sev-blocker',
    '.sev-high',
    '.step.error',
    '.submit-btn',
    '.badge.failed',
  ]) {
    const start = css.indexOf(selector + ' {')
    if (start === -1) continue
    const end = css.indexOf('}', start)
    const block = css.slice(start, end)
    expect(block).not.toMatch(/color:\s*white\b/)
  }
})

test('SKILL.md checks for a resumable run before minting a new run id', async () => {
  const text = await readFile(SKILL, 'utf8')
  // §0 always computed a fresh `pr-<n>-<epoch>` id, so the resume section
  // (which keyed off that brand-new directory) could never fire.
  const setupSection = text.slice(0, text.indexOf('### 1. Setup'))
  expect(setupSection).toContain('magpie --list-runs')
  expect(setupSection).toMatch(/active/i)
})

test('SKILL.md does not gate resume on state/server-info', async () => {
  const text = await readFile(SKILL, 'utf8')
  const start = text.indexOf('## Resuming a crashed run')
  expect(start).toBeGreaterThan(-1)
  const section = text.slice(start, text.indexOf('## Aborting', start))
  // server-info is deleted when the server idles out, so a resumable run
  // fails that check. log.jsonl is the durable signal.
  expect(section).toContain('log.jsonl')
  expect(section).not.toMatch(/if .*server-info.* exists/i)
  // Resuming must restart the server; the old one is gone.
  expect(section).toContain('magpie serve')
  // `context` re-runs on resume too (a conditional scout dispatch); the
  // resume section must still call it out explicitly.
  expect(section).toContain('context')
})

test('SKILL.md names the report buttons that actually exist', async () => {
  const text = await readFile(SKILL, 'utf8')
  const actionBar = await readFile(
    new URL('../render-action-bar.ts', import.meta.url).pathname,
    'utf8',
  )
  for (const label of ['Post Selected', 'Post Recommended']) {
    expect(actionBar).toContain(label)
    expect(text).toContain(label)
  }
  // The old label was never rendered anywhere.
  expect(text).not.toContain('Post to PR')
})

test('SKILL.md has the stage walkthrough', async () => {
  const text = await readFile(SKILL, 'utf8')
  expect(text).toContain('## Stage walkthrough')
  expect(text).toMatch(/magpie setup/)
  expect(text).toMatch(/magpie serve/)
  expect(text).toMatch(/magpie dedupe/)
  expect(text).toMatch(/magpie render/)
  expect(text).toMatch(/magpie cleanup/)
})

test('the output contract tells specialists to look before they hedge', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  const contract = text.slice(0, text.indexOf('```magpie-specialist-'))
  expect(contract).toContain('Needs verification:')
  expect(contract).toMatch(/look before .*hedg/i)
})

test('the output contract documents both findings filenames', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  const contract = text.slice(0, text.indexOf('```magpie-specialist-'))
  // The pre-existing assertion must keep holding.
  expect(contract).toMatch(/findings\/<focus>\.json/)
  expect(contract).toMatch(/findings\/<focus>\.shard-<n>\.json/)
})

test('the run header documents the shard lines', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  expect(text).toContain('Shard: <n> of <N>')
  expect(text).toContain('shards/shard-<n>.patch')
})

test('specialists are told excluded files are still reachable', async () => {
  const text = await readFile(ref('specialists.md'), 'utf8')
  expect(text).toContain('diff.full.patch')
  expect(text).toContain('excluded-files.json')
})

test('stage 4 pins the shard field on the specialist log entry', async () => {
  const text = await readFile(SKILL, 'utf8')
  const start = text.indexOf('### 4. Specialists')
  expect(start).toBeGreaterThan(-1)
  const section = text.slice(start, text.indexOf('\n### 5.', start))
  // render-cmd sums per-focus findings counts keyed on this field. Drop it from a
  // sharded run and every shard of a focus lands in one 'all' bucket,
  // last-write-wins, so the progress page under-reports by up to the shard count
  // with no error anywhere. This prose is the only thing that produces the field.
  expect(section).toMatch(/\{stage: specialist,[^}]*\bshard: <n>/)
  // ... and the unsharded path must still omit it, or 'all' would never be used.
  expect(section).toMatch(/omit `shard`/i)
})

test('stage 4 reconciles the expected findings files before dedupe', async () => {
  const text = await readFile(SKILL, 'utf8')
  const start = text.indexOf('### 4. Specialists')
  const section = text.slice(start, text.indexOf('\n### 5.', start))
  // Stage 4 fails only when every specialist fails, so losing 1 of 30 agents
  // otherwise renders a report indistinguishable from a complete one.
  expect(section).toMatch(/findings\/<focus>\.shard-<n>\.json/)
  expect(section).toMatch(/5 × <shard count>/)
})

test('the stage-4 gate offers only options the pipeline can carry out', async () => {
  const text = await readFile(SKILL, 'utf8')
  const start = text.indexOf('**More than four shards')
  expect(start).toBeGreaterThan(-1)
  const gate = text.slice(start, text.indexOf('\n\n', start))
  // Option 2: --max-files is what binds on a PR of many small files, so naming
  // only --budget sends the user back to an unchanged shard count.
  expect(gate).toContain('--budget')
  expect(gate).toContain('--max-files')
  // Option 3 must name a mechanism that exists. There is no unreviewed marker in
  // the report, so the record is a diagnostic log entry, on a stage outside
  // status-cmd's ladders (a local run can hit the same gate) and never
  // `status: error`.
  const { ORDER, LOCAL_ORDER } = await import('../status-cmd.ts')
  const stage = gate.match(/\{stage: ([a-z-]+), status: ([a-z-]+)/)
  expect(stage?.[1]).toBeDefined()
  expect(ORDER as readonly string[]).not.toContain(stage?.[1])
  expect(LOCAL_ORDER as readonly string[]).not.toContain(stage?.[1])
  expect(stage?.[2]).not.toBe('error')
  expect(gate).toMatch(/skipped/)
})

test('the excluded-files note is part of the specialist prompt, not commentary', async () => {
  const spec = await readFile(ref('specialists.md'), 'utf8')
  // Every other specialist-directed line lives in a fenced block; this one used to
  // sit unfenced between two numbered assembly parts, where an assembling agent
  // reads it as a note to itself and the specialist never sees it.
  const fences = [...spec.matchAll(/^```[a-z-]*\n([\s\S]*?)^```/gm)].map((m) => m[1] ?? '')
  const inFence = fences.some((body) => body.includes('diff.full.patch'))
  expect(inFence).toBe(true)
  // And it must be a numbered part of the assembly list, not floating text.
  expect(spec).toMatch(/^\d+\. The excluded-files block below/m)
})

test('the specialist assembly list is numbered contiguously from 1', async () => {
  const spec = await readFile(ref('specialists.md'), 'utf8')
  // Anchor on the heading, not on item 3's inline `## Output Contract` reference.
  const preamble = spec.slice(0, spec.indexOf('\n## Output Contract'))
  const numbers = [...preamble.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]))
  expect(numbers.length).toBeGreaterThan(4)
  expect(numbers).toEqual(numbers.map((_, i) => i + 1))
})

test('SKILL.md documents the shard manifest and the fan-out gate', async () => {
  const text = await readFile(SKILL, 'utf8')
  expect(text).toContain('shards/manifest.json')
  expect(text).toContain('diff.patch')
  // The confirmation gate above four shards is the design's only interactive stop.
  expect(text).toMatch(/more than four shards/i)
})

const skillSection = async (heading: string) => {
  const text = await readFile(SKILL, 'utf8')
  const start = text.indexOf(heading)
  expect(start).toBeGreaterThan(-1)
  const next = text.indexOf('\n### ', start + heading.length)
  return text.slice(start, next === -1 ? undefined : next)
}

test('stage 5 names merge candidates and the evidence drop reasons', async () => {
  const section = await skillSection('### 5. Dedupe')
  expect(section).toContain('merge-candidates.json')
  for (const reason of ['missing-evidence', 'evidence-not-found']) {
    expect(section).toContain(reason)
  }
})

test('stage 6 runs the critic through critic-prompt and critic-apply subagents', async () => {
  const section = await skillSection('### 6. Critic')
  expect(section).toContain('magpie critic-prompt "$RUN_DIR"')
  expect(section).toContain('magpie critic-apply "$RUN_DIR"')
  expect(section).toContain('dispatch a subagent')
  // critic-apply logs its own done entry; a second one from the agent double-counts.
  expect(section).not.toMatch(/\{stage: critic, status: done\}/)
  // The in-conversation rubric and its batching paragraph are gone.
  expect(section).not.toContain('<<DIFF_EXCERPT>>')
  expect(section).not.toMatch(/more than 40/i)
})

test('stage 7 says a peer severity is ignored', async () => {
  const section = await skillSection('### 7. Peer review')
  expect(section).toMatch(/fields\.severity[^\n]*ignored/)
})

test('stages 8 to 10 name the top-N fold, Dismiss, and labels.json', async () => {
  expect(await skillSection('### 8. Report')).toContain('--top')
  const post = await skillSection('### 9. Post')
  expect(post).toContain('Dismiss')
  expect(post).toMatch(/Post Recommended[^\n]*top/)
  expect(await skillSection('### 10. Cleanup')).toContain('labels.json')
})

test('stage 8 opens the magpie panel with the run dir, magpie path and PATH when the mod is installed', async () => {
  const section = await skillSection('### 8. Report')
  expect(section).toContain('mcp__magpie-panel__show_findings')
  // The mod runs magpie without a shell, so it needs the resolved binary and
  // the Bash tool's PATH rather than variable names it cannot expand.
  expect(section).toContain('command -v magpie')
  expect(section).toMatch(/runDir[\s\S]*magpieBin[\s\S]*path/)
})

test("stage 8's closing line names both the report URL and the panel", async () => {
  const section = await skillSection('### 8. Report')
  const closing = section.match(/^Print to the terminal: .*$/gm) ?? []
  expect(closing.some((line) => line.includes('<url>') && /panel/i.test(line))).toBe(true)
})

test('stage 9 takes the selection from magpie view rather than folding state/events by hand', async () => {
  const section = await skillSection('### 9. Post')
  expect(section).toContain('magpie view "$RUN_DIR"')
  expect(section).toContain('`selected`')
  expect(section).not.toMatch(/LAST event/i)
  expect(section).not.toContain('state/events')
})

const hostsSection = (text: string) => {
  const start = text.indexOf('\n## Hosts\n')
  expect(start).toBeGreaterThan(-1)
  const next = text.indexOf('\n## ', start + 1)
  return text.slice(start, next === -1 ? undefined : next)
}

test('SKILL.md maps subagent dispatch onto each host in a Hosts section', async () => {
  const hosts = hostsSection(await readFile(SKILL, 'utf8'))
  expect(hosts).toContain('Agent tool')
  expect(hosts).toContain('invoke_subagent')
  expect(hosts).toContain('Codex')
})

test('stage 7 runs the peer through magpie peer-run rather than codex exec', async () => {
  const text = await readFile(SKILL, 'utf8')
  expect(text).toContain('magpie peer-run')
  expect(text).not.toContain('codex exec <')
})

test('references/peer-review.md opens its same-family preamble as a fresh independent reviewer', async () => {
  const text = await readFile(ref('peer-review.md'), 'utf8')
  const block =
    text.match(/^(`{3,4})magpie-peer-review-same-family-preamble\n([\s\S]*?)\n\1[ \t]*$/m)?.[2] ?? ''
  expect(block).toContain('fresh, independent second-opinion reviewer')
})

test('only the Hosts section names a host-specific subagent type', async () => {
  const text = await readFile(SKILL, 'utf8')
  expect(text.replace(hostsSection(text), '')).not.toContain('general-purpose')
  const dir = new URL('../../references/', import.meta.url).pathname
  for (const name of await readdir(dir)) {
    expect(await readFile(ref(name), 'utf8')).not.toContain('general-purpose')
  }
})

test('stage 7 fallback prepends the same-family preamble to the batch prompt file', async () => {
  const section = await skillSection('### 7. Peer review')
  expect(section).toMatch(/prepend the `magpie-peer-review-same-family-preamble`[^\n]*peer-prompt/)
})
