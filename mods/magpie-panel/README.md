# magpie-panel

A Claude Code mod that shows a [magpie](../../skills/magpie) PR review run in a pane beside the chat, alongside magpie's HTML report.

The pane lists the run's findings with their severity, `file:line`, title and markers for selected, recommended, posted, failed and dismissed. For the focused finding it shows the description, the diff hunk the finding sits in (with a toggle to the file's whole section of `diff.patch`), the suggestion and the proof outcome. From the pane you can select and deselect findings, dismiss one with a reason or undismiss it, and post the selected set, the recommended set or one finding to the PR as a single GitHub review, exactly as the HTML report's buttons do.

Selections live in the run's `state/events`, shared with the HTML report. The pane reads the run again after each of its own actions, after any Bash call whose command mentions `magpie`, and on Refresh. Nothing polls.

## Install

```
/plugin install magpie-panel@iceinvein-skills
```

It needs the magpie skill: the mod reads and changes a run only through the `magpie` CLI (`view`, `mark`, `post --review`).

## Use

At stage 8 of a PR review, magpie calls the mod's `mcp__magpie-panel__show_findings` tool with the run directory, `command -v magpie` and the Bash tool's `$PATH`, which opens the pane. `/magpie-panel` reopens it for the run already shown in the session.

Local reviews post nothing, so they have no pane.
