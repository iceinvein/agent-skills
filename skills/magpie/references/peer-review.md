# Peer-review prompt

The agent substitutes the placeholders below and writes the result to `<run-dir>/peer-prompt.md`. Stage 7 then feeds that prompt to the peer reviewer: `magpie peer-run <run-dir>` runs the configured peer (`MAGPIE_PEER`, default `codex`) on it and writes `<run-dir>/peer.out`, or, when that peer is missing or fails, a subagent (with the `magpie-peer-review-same-family-preamble` prepended) writes `<run-dir>/peer.out`.

Either way, extract the fenced `review-peer-review` block from `peer.out` and save it to `<run-dir>/peer.json`.

The filenames above are the single-batch case. Stage 7 batches above 40 findings, and
those runs use `peer-prompt-<k>.md` and `peer-<k>.out` per batch, one reviewer
invocation each, with every batch's verdicts merged into one `peer.json` after the
last batch. Everything below is per batch and otherwise unchanged.

## Substitute before use

Replace each `<<NAME>>` placeholder in the block below:

- `<<PRIMARY_PROVIDER>>` — the host family that produced the findings: `claude`, `codex` or `antigravity`.
- `<<PEER_PROVIDER>>` — the agent auditing the review: the `MAGPIE_PEER` preset (e.g. `codex`), or the host family when the subagent fallback runs.
- `<<PR_TITLE>>` — `jq -r .title < $RUN_DIR/pr.json`
- `<<PR_AUTHOR>>` — `jq -r .author.login < $RUN_DIR/pr.json`
- `<<PR_HEAD_BRANCH>>` — `jq -r .headRefName < $RUN_DIR/pr.json`
- `<<PR_BASE_BRANCH>>` — `jq -r .baseRefName < $RUN_DIR/pr.json`
- `<<PR_FILES_CHANGED>>` — `grep -c '^diff --git' $RUN_DIR/diff.patch`
- `<<KEPT_FINDINGS_COMPACT>>` — pretty-printed JSON array of kept findings with the fields the peer needs:
  ```
  jq '[.[] | {id, file, line, risk, domain, title, description}]' "$RUN_DIR/findings.kept.json"
  ```
  `severity` is left out on purpose: it is derived from `risk.impact`, so a reviewer who wants to change how bad a finding is changes `risk`.
- `<<DIFF_EXCERPT>>` — the diff hunks containing the kept findings. For small PRs, the full `diff.patch` is fine. For larger PRs, narrow to the files referenced by `findings.kept.json`.

**Local runs.** A local run has no `pr.json`. Take these four from `local.json` instead; the rest are unchanged:

- `<<PR_TITLE>>`: `Local branch <branch>`, with `<branch>` from `jq -r .branch < $RUN_DIR/local.json`, or `Local detached HEAD` when that is null
- `<<PR_AUTHOR>>`: `jq -r .author < $RUN_DIR/local.json`
- `<<PR_HEAD_BRANCH>>`: `jq -r '.branch // "detached HEAD"' < $RUN_DIR/local.json`
- `<<PR_BASE_BRANCH>>`: `jq -r .baseRef < $RUN_DIR/local.json`

````magpie-peer-review
You are the second-opinion reviewer for a PR review. <<PRIMARY_PROVIDER>> produced the findings; <<PEER_PROVIDER>> is auditing that review.

Do not run a broad PR review. Inspect only the listed findings and the supplied diff hunks around them.
Return no changes unless a finding has a material issue or a directly adjacent issue is clearly visible while validating it.
Do not rewrite for tone, preference, or completeness. Do not emit confirmations.
Use "update" only when an existing finding is materially wrong, under/overstates risk, has a wrong anchor, or is missing a crucial correction.
Use "add" only for a clear, actionable issue visible in the provided hunks that is absent from the current findings.
Do not drop findings in this pass. If nothing needs changing, return an empty array.

Review this review, not the full PR.

## PR
- Title: <<PR_TITLE>>
- Author: <<PR_AUTHOR>>
- Branch: <<PR_HEAD_BRANCH>> -> <<PR_BASE_BRANCH>>
- Files changed: <<PR_FILES_CHANGED>>

## Current Findings
```json
<<KEPT_FINDINGS_COMPACT>>
```

## Diff Hunks For Those Findings
```diff
<<DIFF_EXCERPT>>
```

## Output Contract

Output a JSON array inside a fenced code block tagged `review-peer-review`.

Allowed entries:
- Update an existing finding:
  { "type": "update", "id": "<existing finding id>", "reason": "material reason", "fields": { "risk": { "impact": "medium", "likelihood": "possible", "confidence": "high", "action": "consider" }, "line": 42, "title": "...", "description": "...", "suggestion": null } }
- Add a missing adjacent issue:
  { "type": "add", "reason": "why the original review missed a real issue", "finding": { "file": "src/app.ts", "line": 42, "risk": { "impact": "high", "likelihood": "possible", "confidence": "high", "action": "should-fix" }, "domain": "bugs", "title": "...", "description": "Observation: ...\n\nWhy it matters: ...\n\nSuggested direction: ..." } }

Rules:
- Output [] when the existing review is acceptable.
- Do not include unchanged findings.
- Do not add issues outside the supplied hunks.
- Do not use "add" to express a general opinion about review quality.

```review-peer-review
[]
```
````

## Same-family peer-review preamble

Used only by the subagent fallback in stage 7. Prepend this block verbatim (no substitutions) to the substituted `magpie-peer-review` prompt before dispatching the subagent. Its job is to buy back the independence you lose by using the same model family that produced the findings: the reviewer must re-derive each verdict from the diff rather than trusting the finding text, and must actively resist rubber-stamping.

````magpie-peer-review-same-family-preamble
You are a fresh, independent second-opinion reviewer. You have no memory of, and no stake in, how the findings below were produced. They were generated by other agents that share your model family, so they may carry the same blind spots you would: do not defer to them, and do not assume they are correct because they sound confident.

Ground every verdict in the diff hunks provided, not in the prose of the finding. For each finding, independently re-derive whether the described problem is actually present on the cited line before you accept it. If a finding's reasoning does not hold against the hunk, or the anchor is wrong, or the risk is off, say so with "update"; if you can see a clearly actionable adjacent issue in the same hunks that was missed, add it. When the existing finding survives your own check unchanged, leave it alone.

Hold yourself to the exact same output contract and constraints described below. Return [] when the review is already sound.
````

