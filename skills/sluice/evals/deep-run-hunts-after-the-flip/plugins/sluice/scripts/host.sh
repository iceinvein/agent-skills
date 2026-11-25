#!/usr/bin/env bash
# sluice host: which agent host this shell runs under, its session id, and
# where that host keeps sluice's state. Sourced, never run:
#
#   source host.sh
#   sluice_host               claude | codex | antigravity | unknown
#   sluice_session            the host's session id, empty for unknown
#   sluice_state_root <host>  the host's sluice state directory
#   sluice_board_roots        every board root, one per line
#
# $SLUICE_HOST overrides detection, for a hook whose host does not export its
# session variable. sluice_state_root exits 4 on a host it does not know, so
# call it in a subshell. No set options here: a sourced file would change
# them for its caller, and every caller sets its own.

sluice_host() {
	if [ -n "${SLUICE_HOST:-}" ]; then
		echo "$SLUICE_HOST"
	elif [ -n "${CLAUDE_CODE_SESSION_ID:-}" ]; then
		echo claude
	elif [ -n "${CODEX_THREAD_ID:-}" ]; then
		echo codex
	elif [ -n "${ANTIGRAVITY_CONVERSATION_ID:-}" ]; then
		echo antigravity
	else
		echo unknown
	fi
}

sluice_session() {
	case "$(sluice_host)" in
	claude) echo "${CLAUDE_CODE_SESSION_ID:-}" ;;
	codex) echo "${CODEX_THREAD_ID:-}" ;;
	antigravity) echo "${ANTIGRAVITY_CONVERSATION_ID:-}" ;;
	*) echo "" ;;
	esac
}

sluice_state_root() {
	case "${1:-}" in
	claude) echo "${CLAUDE_CONFIG_DIR:-${HOME:-}/.claude}/sluice" ;;
	codex) echo "${CODEX_HOME:-${HOME:-}/.codex}/sluice" ;;
	antigravity) echo "${HOME:-}/.gemini/sluice" ;;
	*)
		echo "host.sh: unknown host '${1:-}'" >&2
		exit 4
		;;
	esac
}

sluice_board_roots() {
	if [ -n "${SLUICE_BOARD_DIR:-}" ]; then
		echo "$SLUICE_BOARD_DIR"
		return
	fi
	local host
	for host in claude codex antigravity; do
		echo "$(sluice_state_root "$host")/board"
	done
}
