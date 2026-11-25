#!/usr/bin/env bash
# Translate a Codex rollout or an Antigravity transcript into the subset of
# Claude's transcript shape that run-stats.sh and stop-guard.sh read, so their
# jq runs unchanged on every host.
#
# Usage: transcript.sh --host <codex|antigravity> <path>
#        transcript.sh --host <codex|antigravity> --locate <session id>
#        transcript.sh --host <codex|antigravity> --agents <path>
#
# Exit 0 printed the translation, the path, or the agent list. 1 the
# transcript could not be read or found. 4 a usage error, an unknown host
# included.

set -uo pipefail

err() {
	printf 'transcript: %s\n' "$1" >&2
}

usage() {
	err "$1"
	err "usage: transcript.sh --host <codex|antigravity> <path> | --locate <session id> | --agents <path>"
	exit 4
}

HOST=""
MODE="translate"
ARG=""

# shift 2 with one argument left fails without shifting, and the loop would
# then spin forever on the same flag.
while [ $# -gt 0 ]; do
	case "$1" in
		--host|--locate|--agents) [ $# -ge 2 ] || usage "$1 needs a value" ;;
	esac
	case "$1" in
		--host) HOST="$2"; shift 2 ;;
		--locate) MODE="locate"; ARG="$2"; shift 2 ;;
		--agents) MODE="agents"; ARG="$2"; shift 2 ;;
		-*) usage "unknown argument '$1'" ;;
		*) ARG="$1"; shift ;;
	esac
done

case "$HOST" in
	codex|antigravity) ;;
	*) usage "unknown host '$HOST'" ;;
esac
[ -n "$ARG" ] || usage "no path or session id given"

if ! command -v jq >/dev/null 2>&1; then
	err "jq is required and was not found on PATH"
	exit 1
fi

# The two hosts keep a session's transcript where the session id alone names
# it, so a lookup needs no hook to have recorded the path.
locate() {
	local id="$1" path
	case "$HOST" in
		codex)
			path="$(ls "${CODEX_HOME:-$HOME/.codex}"/sessions/*/*/*/rollout-*-"$id".jsonl 2>/dev/null | head -1)"
			;;
		antigravity)
			path="$HOME/.gemini/antigravity-cli/brain/$id/.system_generated/logs/transcript_full.jsonl"
			;;
	esac
	if [ -z "$path" ] || [ ! -f "$path" ]; then
		err "no $HOST transcript found for session $id"
		return 1
	fi
	printf '%s\n' "$path"
}

# Shared by the translation and --agents: Antigravity records a subagent's id
# only in the step after the call, so calls and created ids are paired in order.
AGY_SUBAGENTS='[ .[] | select(.type == "GENERIC" and ((.content // "") | test("Created the following subagent:")))
	| (.content | capture("\"conversationId\"[[:space:]]*:[[:space:]]*\"(?<id>[^\"]+)\"").id) ]'

CODEX_JQ='
def assistant($ts; $id; $model; $content):
	{ type: "assistant", timestamp: $ts, message: { id: $id, model: $model, content: [ $content ] } };
def text_of: if type == "array" then [ .[]? | .text? // empty ] | join("\n") else (. // "") end;
# Codex runs every command as [shell, "-lc", script]. The script is what the
# agent wrote, and the route and test-change patterns anchor on its start.
def command_of:
	if type == "array" and length == 3 and (.[1] == "-lc" or .[1] == "-c") then .[2]
	elif type == "array" then join(" ")
	else (. // "") end;
reduce .[] as $l ({ model: "?", out: [] };
	.model as $m
	| if $l.type == "turn_context" then .model = ($l.payload.model // $m)
	elif $l.type == "token_usage_record" and (($l.payload.usage.output_tokens | type) == "number") then
		.out += [ { type: "assistant", timestamp: $l.timestamp,
			message: { id: ($l.payload.response_id // "usage-\($l.ordinal)"), model: $m, content: [],
				usage: { output_tokens: $l.payload.usage.output_tokens } } } ]
	elif $l.type == "event_msg" and $l.payload.type == "item_completed" then
		$l.payload.item as $i
		| if $i.type == "UserMessage" then
			.out += [ { type: "user", timestamp: $l.timestamp, message: { content: ($i.content | text_of) } } ]
		elif $i.type == "AgentMessage" and (($i.content | text_of) != "") then
			.out += [ assistant($l.timestamp; $i.id; $m; { type: "text", text: ($i.content | text_of) }) ]
		elif $i.type == "CommandExecution" then
			.out += [ assistant($l.timestamp; $i.id; $m;
				{ type: "tool_use", id: $i.id, name: "Bash", input: { command: ($i.command | command_of) } }) ]
		elif $i.type == "FileChange" then
			.out += [ $i.changes | to_entries[]
				| if .value.type == "add" then
					assistant($l.timestamp; $i.id; $m;
						{ type: "tool_use", id: $i.id, name: "Write", input: { file_path: .key, content: .value.content } })
				else
					assistant($l.timestamp; $i.id; $m;
						{ type: "tool_use", id: $i.id, name: "Edit", input: { file_path: .key, unified_diff: .value.unified_diff } })
				end ]
		elif $i.type == "SubAgentActivity" and $i.kind == "started" then
			.out += [ assistant($l.timestamp; $i.id; $m;
				{ type: "tool_use", id: $i.id, name: "Agent",
					input: { description: $i.agent_path, model: $i.model } })
				+ { toolUseResult: { agentId: $i.agent_thread_id } } ]
		else . end
	else . end)
| .out[]'

AGY_JQ='
def args_of: if (.args | type) == "string" then (.args | fromjson) else (.args // {}) end;
'"$AGY_SUBAGENTS"' as $subs
| reduce .[] as $l ({ n: 0, out: [] };
	if $l.type == "USER_INPUT" then
		.out += [ { type: "user", timestamp: $l.created_at, message: { content: ($l.content // "") } } ]
	elif $l.type == "PLANNER_RESPONSE" then
		({ id: "step-\($l.step_index)", model: ($l.model // "?") }
			+ (if ($l.output_tokens | type) == "number" then { usage: { output_tokens: $l.output_tokens } } else {} end)) as $msg
		| def line($c): { type: "assistant", timestamp: $l.created_at, message: ($msg + { content: [ $c ] }) };
		(if ($l.content // "") != "" then .out += [ line({ type: "text", text: $l.content }) ] else . end)
		| reduce (($l.tool_calls // []) | to_entries[]) as $e (.;
			$e.value as $c
			| ($c | args_of) as $a
			| "step-\($l.step_index)-\($e.key)" as $tid
			| if $c.name == "run_command" then
				.out += [ line({ type: "tool_use", id: $tid, name: "Bash", input: { command: $a.CommandLine } }) ]
			elif $c.name == "write_file" then
				.out += [ line({ type: "tool_use", id: $tid, name: "Write", input: { file_path: $a.Path, content: $a.Content } }) ]
			elif $c.name == "edit_file" then
				.out += [ line({ type: "tool_use", id: $tid, name: "Edit",
					input: { file_path: $a.Path, old_string: $a.Target, new_string: $a.Replacement } }) ]
			elif $c.name == "invoke_subagent" then
				.n as $n
				| .out += [ line({ type: "tool_use", id: $tid, name: "Agent",
						input: { description: $a.Role, prompt: $a.Prompt, subagent_type: $a.TypeName } })
					+ (if $subs[$n] then { toolUseResult: { agentId: $subs[$n] } } else {} end) ]
				| .n += 1
			else . end)
	else . end)
| .out[]'

if [ "$MODE" = "locate" ]; then
	locate "$ARG"
	exit $?
fi

if [ ! -r "$ARG" ] || [ -d "$ARG" ]; then
	err "transcript not found: $ARG"
	exit 1
fi

# A host may still be appending its last line when a hook reads the file, so
# that line alone may be cut short, and is dropped. An invalid line anywhere
# else is a file this mapping does not know, and fails rather than leaving
# counts quietly short.
parsed() {
	jq -cRs '[ split("\n")[] | select(test("\\S")) ] | (length - 1) as $last
		| to_entries[] | .key as $i
		| .value | try fromjson catch (if $i == $last then empty else error("not JSON") end)' "$ARG" 2>/dev/null
}

LINES="$(parsed)" || {
	err "transcript format not recognised for $HOST: a line before the last is not JSON in $ARG"
	exit 1
}

if [ "$MODE" = "agents" ]; then
	case "$HOST" in
		codex)
			ids="$(jq -r 'select(.type == "event_msg" and .payload.item.type == "SubAgentActivity"
				and .payload.item.kind == "started") | .payload.item.agent_thread_id' <<<"$LINES" 2>/dev/null)" ;;
		antigravity)
			ids="$(jq -rs "$AGY_SUBAGENTS"' | .[]' <<<"$LINES" 2>/dev/null)" ;;
	esac
	# An agent whose transcript is gone is reported on stderr and skipped: the
	# ones still on disk are worth listing, and the caller sees which one was missed.
	while IFS= read -r id; do
		[ -n "$id" ] || continue
		path="$(locate "$id")" || continue
		printf '%s\t%s\n' "$id" "$path"
	done < <(printf '%s\n' "$ids" | awk 'NF && !seen[$0]++')
	exit 0
fi

case "$HOST" in
	codex) program="$CODEX_JQ" ;;
	antigravity) program="$AGY_JQ" ;;
esac

out="$(jq -cs "$program" <<<"$LINES" 2>/dev/null)"

# Codex calls its rollout format unstable, so a file that yields nothing is a
# format the mapping no longer knows, and a ledger of zeros would read as a run
# that did nothing.
said="$(jq -s '[ .[] | select(.type == "assistant" and (.message.content | length) > 0) ] | length' <<<"$out" 2>/dev/null)"
if [ -z "$out" ] || [ "${said:-0}" -eq 0 ]; then
	err "transcript format not recognised for $HOST"
	exit 1
fi

priced="$(jq -s '[ .[] | select(.message.usage) ] | length' <<<"$out")"
if [ "$priced" -eq 0 ]; then
	err "transcript format not recognised for $HOST: no output tokens in $ARG"
	exit 1
fi

printf '%s\n' "$out"
