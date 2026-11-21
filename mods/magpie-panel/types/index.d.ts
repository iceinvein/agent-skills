// The shape `magpie view <run-dir>` prints, as far as the pane reads it.
export type Severity = 'blocker' | 'high' | 'medium' | 'low'
export type DismissReason = 'wrong' | 'not-worth-it' | 'duplicate' | 'style'

export type ViewFinding = {
  id: string
  file: string
  line: number | null
  severity: Severity
  title: string
  description: string
  suggestion: { body: string } | null
  proof: { status: string; reason: string } | null
  hunk: string | null
  fileDiff: string | null
  postStatus: 'posted' | 'failed' | null
  postMessage: string | null
  dismissed: DismissReason | null
  selected: boolean
  recommended: boolean
}

export type View = {
  pr: { number: number; title: string; url: string }
  findings: ViewFinding[]
}

// The run the pane shows and the environment every magpie call runs in.
export type Target = { runDir: string; magpieBin: string; path: string }

declare module 'claude-code' {
  interface PluginState {
    'magpie-panel': {
      target: Shaped<Target | null>
      view: Shaped<View | null>
      focusedId: Shaped<string | null>
      showFileDiff: Shaped<boolean>
      error: Shaped<string | null>
      archived: Shaped<string | null>
    }
  }
}
