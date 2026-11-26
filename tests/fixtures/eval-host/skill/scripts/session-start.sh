#!/usr/bin/env bash
# Leaves the stamp the real sluice SessionStart hook leaves, in the codex
# state root, so the runner can tell the hook fired.
set -uo pipefail

sid="$(jq -r '.session_id // empty')"
[ -n "$sid" ] || exit 0
dir="${CODEX_HOME:-$HOME/.codex}/sluice/stamps"
mkdir -p "$dir" && : >"$dir/$sid"
