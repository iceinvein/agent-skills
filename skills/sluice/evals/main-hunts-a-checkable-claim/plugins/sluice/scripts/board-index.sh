#!/usr/bin/env bash
# sluice board index: which trees hold a live run and which sessions are
# routed where, kept in one place so a board can list them without walking
# every worktree on the machine.
#
#   board-index.sh run-add <tree>
#   board-index.sh run-drop <tree>
#   board-index.sh session <id> <fast|main|deep> <tree>
#   board-index.sh handback <id> [--keep-deep]
#   board-index.sh prune
#
# Entries are written under $SLUICE_BOARD_DIR, else under the board of the host
# this runs in (host.sh's sluice_state_root, plus /board), with Claude's board
# standing in outside any host, where every entry went before there were others.
# prune sweeps every host's board. A board whose root would be built from an
# empty HOME is nowhere safe to write, so with no root at all every verb exits 0
# having written nothing. Runs live at
# <root>/runs/<key>, one line naming the tree, where <key> is the tree with %
# encoded as %25 and / as %2F. Sessions live at <root>/sessions/<id>.json.
#
# `--keep-deep` is for a stop while the session's run is live: the board draws
# that run's bar for a deep session, so its entry stays as it is.
#
# Exit: 0 ok, 1 could not write, 4 bad arguments, 5 jq missing.

set -u

source "$(dirname "$0")/host.sh"

err() { echo "board-index.sh: $*" >&2; }

usage() {
	echo "usage: board-index.sh run-add <tree> | run-drop <tree> | session <id> <fast|main|deep> <tree> | handback <id> [--keep-deep] | prune" >&2
	exit 4
}

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

key() {
	local k="${1//%/%25}"
	echo "${k//\//%2F}"
}

# Writes $2 to $1 through a temp file so a reader never sees half an entry. The
# temp is dotted so the runs/* and sessions/*.json globs never match it. Never
# call this on the right of a pipe: its exit would end only the subshell.
put() {
	local tmp
	tmp="$(dirname "$1")/.$(basename "$1").tmp.$$"
	if ! { printf '%s\n' "$2" >"$tmp"; } 2>/dev/null || ! mv "$tmp" "$1" 2>/dev/null; then
		rm -f "$tmp"
		err "could not write $1"
		exit 1
	fi
}

need_jq() {
	command -v jq >/dev/null 2>&1 || { err "jq is required"; exit 5; }
}

verb="${1:-}"
[ $# -gt 0 ] && shift
case "$verb" in
	run-add|run-drop) [ $# -eq 1 ] || usage ;;
	handback)
		[ $# -eq 1 ] || { [ $# -eq 2 ] && [ "$2" = --keep-deep ]; } || usage
		;;
	session) [ $# -eq 3 ] || usage ;;
	prune) [ $# -eq 0 ] || usage ;;
	*) usage ;;
esac

# A root built from an empty HOME would sit at the filesystem root, so a host
# counts only when HOME, or the variable it reads in place of HOME, is set.
anchored() { # <host>
	case "$1" in
		claude) [ -n "${CLAUDE_CONFIG_DIR:-}" ] || [ -n "${HOME:-}" ] ;;
		codex) [ -n "${CODEX_HOME:-}" ] || [ -n "${HOME:-}" ] ;;
		*) [ -n "${HOME:-}" ] ;;
	esac
}

if [ -n "${SLUICE_BOARD_DIR:-}" ]; then
	ROOT="$SLUICE_BOARD_DIR"
	ROOTS=("$ROOT")
else
	host="$(sluice_host)"
	[ "$host" != unknown ] || host=claude
	anchored "$host" || exit 0
	ROOT="$(sluice_state_root "$host")" || exit 4
	ROOT="$ROOT/board"
	ROOTS=()
	for h in claude codex antigravity; do
		anchored "$h" && ROOTS+=("$(sluice_state_root "$h")/board")
	done
fi

case "$verb" in
	run-add)
		[ -n "$1" ] || exit 0
		path="$ROOT/runs/$(key "$1")"
		mkdir -p "$ROOT/runs" 2>/dev/null || { err "could not write $path"; exit 1; }
		put "$path" "$1"
		;;
	run-drop)
		[ -n "$1" ] || exit 0
		path="$ROOT/runs/$(key "$1")"
		# Checked rather than read off rm's status: GNU rm -f takes "not a
		# directory" for "nothing there" and exits 0 where BSD rm fails.
		for dir in "$ROOT" "$ROOT/runs"; do
			[ ! -e "$dir" ] || [ -d "$dir" ] || { err "could not remove $path"; exit 1; }
		done
		rm -f "$path" 2>/dev/null && [ ! -e "$path" ] || { err "could not remove $path"; exit 1; }
		;;
	session)
		id="$1" channel="$2" tree="$3"
		case "$id" in
			*/*|.*) err "bad session id: $id"; exit 4 ;;
		esac
		case "$channel" in
			fast|main|deep) ;;
			*) err "unknown channel: $channel"; exit 4 ;;
		esac
		[ -n "$id" ] && [ -n "$tree" ] || exit 0
		need_jq
		path="$ROOT/sessions/$id.json"
		mkdir -p "$ROOT/sessions" 2>/dev/null || { err "could not write $path"; exit 1; }
		t="$(now)"
		entry="$(jq -n --arg s "$id" --arg c "$channel" --arg tr "$tree" --arg t "$t" \
			'{session: $s, channel: $c, tree: $tr, routed: $t, state: "working", updated: $t}')"
		put "$path" "$entry"
		;;
	handback)
		id="$1" keep_deep="${2:-}"
		case "$id" in
			''|*/*|.*) exit 0 ;;
		esac
		path="$ROOT/sessions/$id.json"
		[ -f "$path" ] || exit 0
		need_jq
		channel="$(jq -r '.channel' "$path" 2>/dev/null)" || exit 0
		[ -n "$keep_deep" ] && [ "$channel" = deep ] && exit 0
		updated="$(jq --arg t "$(now)" '.state = "handed back" | .updated = $t' "$path")" || exit 0
		put "$path" "$updated"
		;;
	prune)
		need_jq
		for root in "${ROOTS[@]}"; do
			# The builtin read rather than a process per pointer, because prune runs
			# on every init and route and pointers pile up; read whole, so a tree
			# path holding a newline still names its tree. read -d '' stops at EOF
			# with a non-zero status, so a failed open is told from a short read by
			# whether the file is readable; a pointer that cannot be read is kept.
			for f in "$root"/runs/*; do
				[ -f "$f" ] || continue
				tree=""
				{ IFS= read -r -d '' tree; } 2>/dev/null <"$f" || [ -n "$tree" ] || [ -r "$f" ] || continue
				tree="${tree%$'\n'}"
				[ -f "$tree/.sluice/run.json" ] || rm -f "$f"
			done
			# One jq for every session rather than one each, because prune runs on
			# every route and a jq per file made each route slower than the last day
			# of sessions. Contents go on stdin as NUL-separated name and contents
			# records, as board.sh feeds them, so no count of files meets the argv
			# limit. Anything unreadable or unparseable comes back to be removed.
			for f in "$root"/sessions/*.json; do
				[ -f "$f" ] || continue
				entry=""
				{ IFS= read -r -d '' entry; } 2>/dev/null <"$f"
				printf '%s\0%s\0' "$f" "$entry"
			done | jq -R -s -j '
				(split("\u0000") | .[:-1]) as $p
				| range(0; $p | length; 2)
				| select(($p[. + 1] | try (fromjson | (now - (.updated | fromdateiso8601)) <= 86400) catch false) != true)
				| $p[.] + "\u0000"
			' 2>/dev/null | while IFS= read -r -d '' f; do
				rm -f "$f"
			done
		done
		;;
esac
exit 0
