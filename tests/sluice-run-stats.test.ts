import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "skills", "sluice", "scripts", "run-stats.sh");

type Line = Record<string, unknown>;

/** An assistant turn carrying prose, and optionally tool calls. */
function assistant(
	ts: string,
	text: string | null,
	tools: Line[] = [],
	usage?: Line,
	id = `msg_${ts}`,
): Line {
	const content: Line[] = [];
	if (text !== null) content.push({ type: "text", text });
	for (const t of tools) content.push(t);
	return {
		type: "assistant",
		timestamp: ts,
		isSidechain: false,
		message: {
			id,
			role: "assistant",
			content,
			usage: usage ?? { output_tokens: 100, cache_read_input_tokens: 1000 },
		},
	};
}

function toolUse(id: string, name: string, input: Line = {}): Line {
	return { type: "tool_use", id, name, input };
}

/** A user turn that is a real prompt, not a tool result. */
function userPrompt(ts: string, text: string): Line {
	return {
		type: "user",
		timestamp: ts,
		isSidechain: false,
		message: { role: "user", content: text },
	};
}

/** A user turn carrying an Agent tool's structured result. */
function agentResult(
	ts: string,
	toolUseId: string,
	res: { agentType: string; model: string; tokens: number; ms: number; tools: number },
): Line {
	return {
		type: "user",
		timestamp: ts,
		isSidechain: false,
		message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId }] },
		toolUseResult: {
			agentId: `agent_${toolUseId}`,
			agentType: res.agentType,
			resolvedModel: res.model,
			status: "completed",
			totalTokens: res.tokens,
			totalDurationMs: res.ms,
			totalToolUseCount: res.tools,
		},
	};
}

/**
 * A backgrounded agent, which is what a skill dispatch looks like. The harness
 * returns it before it has run, so it carries an id and a name and no cost.
 */
function forkedResult(ts: string, toolUseId: string, commandName: string): Line {
	return {
		type: "user",
		timestamp: ts,
		isSidechain: false,
		message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId }] },
		toolUseResult: {
			agentId: `agent_${toolUseId}`,
			background: true,
			commandName,
			result: "dispatched",
			status: "forked",
			success: true,
		},
	};
}

function writeTranscript(lines: Line[]): string {
	const dir = mkdtempSync(join(tmpdir(), "sluice-stats-"));
	const path = join(dir, "session.jsonl");
	writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
	return path;
}

/**
 * An agent's own transcript, which the harness keeps beside the session at
 * <session>/subagents/agent-<id>.jsonl. For a backgrounded agent it is the
 * only place its cost is ever written down.
 */
function writeSubagentLog(transcript: string, agentId: string, lines: Line[]): void {
	const dir = join(dirname(transcript), basename(transcript, ".jsonl"), "subagents");
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, `agent-${agentId}.jsonl`),
		lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
	);
}

/**
 * One line of an agent's own transcript. A single assistant message is written
 * as several lines (thinking, text, tool_use), each carrying the same
 * cumulative usage, so `id` is what separates a message from its own echoes.
 */
function subagentTurn(
	ts: string,
	model: string,
	outTokens: number,
	tools: Line[] = [],
	id = `msg_${ts}`,
): Line {
	return {
		type: "assistant",
		timestamp: ts,
		message: {
			id,
			role: "assistant",
			model,
			content: tools.length > 0 ? tools : [{ type: "text", text: "working" }],
			usage: { output_tokens: outTokens, cache_read_input_tokens: 1000 },
		},
	};
}

async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
	const proc = Bun.spawn(["bash", SCRIPT, ...args], { stdout: "pipe", stderr: "pipe" });
	const [out, err] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code: await proc.exited, out, err };
}

/** A minimal main-channel run: announce, work, finish. */
function mainChannelRun(): Line[] {
	return [
		userPrompt("2026-08-08T09:00:00.000Z", "add a --json flag"),
		assistant("2026-08-08T09:00:10.000Z", "Main channel, new interface. Agreeing the shape first.", [
			toolUse("t1", "Bash", { command: "ls" }),
		]),
		assistant("2026-08-08T09:02:00.000Z", "Done.", [toolUse("t2", "Edit", {})], {
			output_tokens: 250,
			cache_read_input_tokens: 50_000,
		}),
	];
}

describe("run-stats: the script itself", () => {
	test("parses", () => {
		// The jq program is one single-quoted string, so an apostrophe in a
		// comment inside it ends that string and breaks the script.
		const proc = Bun.spawnSync(["bash", "-n", SCRIPT]);
		expect(new TextDecoder().decode(proc.stderr)).toBe("");
		expect(proc.exitCode).toBe(0);
	});
});

describe("run-stats: run boundaries", () => {
	test("prints nothing and exits 2 when no channel was announced", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "what does this function do?"),
			assistant("2026-08-08T09:00:05.000Z", "It normalises the path."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(2);
		expect(out.trim()).toBe("");
	});

	test("exits 1 when the transcript cannot be found", async () => {
		const { code, err } = await run(["--transcript", "/nonexistent/nope.jsonl"]);
		expect(code).toBe(1);
		expect(err).toContain("transcript");
	});

	test("starts the clock at the channel announcement, not the session", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T08:00:00.000Z", "unrelated earlier question"),
			assistant("2026-08-08T08:00:30.000Z", "Answered."),
			...mainChannelRun(),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		// 09:00:10 -> 09:02:00 is 1m50s. Session start would have given over an hour.
		expect(out).toContain("1m50s");
		expect(out).not.toContain("2h");
	});

	test("a previous run-stats call ends the previous run", async () => {
		const path = writeTranscript([
			// An earlier, completed deep run that already printed its ledger.
			assistant("2026-08-08T07:00:00.000Z", "Deep channel, several subsystems."),
			assistant("2026-08-08T07:30:00.000Z", "Handing back.", [
				toolUse("old", "Bash", { command: "bash ~/.claude/skills/sluice/scripts/run-stats.sh" }),
			]),
			...mainChannelRun(),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("main");
		expect(out).not.toContain("deep");
		expect(out).toContain("1m50s");
	});

	test("the skill invocation still anchors a later run after an earlier ledger", async () => {
		// Run 1 announced and ledgered. Run 2's announcement is a shape the
		// matcher misses, so only its invocation marks it. The run reported must
		// be run 2, not both runs joined together.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces.", [
				toolUse("t1", "Edit", {}),
			]),
			assistant("2026-08-08T09:05:00.000Z", "Handing back.", [
				toolUse("old", "Bash", { command: "bash ~/.claude/skills/sluice/scripts/run-stats.sh" }),
			]),
			userPrompt("2026-08-08T11:00:00.000Z", "now the other thing"),
			assistant("2026-08-08T11:00:10.000Z", "Reading the router.", [
				toolUse("s1", "Skill", { skill: "sluice", args: "the other thing" }),
			]),
			assistant("2026-08-08T11:02:00.000Z", "Routing this as fast work: existing interfaces only.", [
				toolUse("t2", "Edit", {}),
			]),
			assistant("2026-08-08T11:05:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/elapsed\s+4m50s/);
		expect(out).not.toContain("2h");
	});

	test("only a sluice invocation anchors a run, not any skill", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "what does this do?"),
			assistant("2026-08-08T09:00:10.000Z", "Looking.", [
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic" }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "It normalises the path."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(2);
		expect(out).toBe("");
	});

	test("metering this session with --transcript still ends the run", async () => {
		// --transcript is a documented flag and pointing it at your own session
		// is legitimate, so such a call is this run's ledger like any other.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems.", [
				toolUse("t1", "Edit", {}),
			]),
			assistant("2026-08-08T09:30:00.000Z", "Handing back.", [
				toolUse("old", "Bash", { command: "bash run-stats.sh --transcript SESSION_PATH" }),
			]),
			userPrompt("2026-08-08T11:00:00.000Z", "next"),
			assistant("2026-08-08T11:00:10.000Z", "Fast channel, existing interfaces.", [
				toolUse("t2", "Edit", {}),
			]),
			assistant("2026-08-08T11:02:00.000Z", "Done."),
		]);
		// The fixture names its own transcript, which is what makes it this run's.
		const withSelf = readFileSync(path, "utf8").replaceAll("SESSION_PATH", path);
		writeFileSync(path, withSelf);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+fast$/m);
		expect(out).toMatch(/elapsed\s+1m50s/);
	});

	test("a ledger read against another transcript does not end this run", async () => {
		// A session working on the ledger runs it against other sessions to check
		// it. Those calls report somebody else's run and must not clip this one.
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "fix the ledger"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces.", [
				toolUse("t1", "Bash", { command: "ls" }),
			]),
			assistant("2026-08-08T09:01:00.000Z", "Checking it against a real session.", [
				toolUse("t2", "Bash", {
					command: "bash skills/sluice/scripts/run-stats.sh --transcript ~/other.jsonl",
				}),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Fast channel still. Now the fix.", [
				toolUse("t3", "Edit", {}),
			]),
			assistant("2026-08-08T09:03:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		// From the first announcement, not from the second one after that call.
		expect(out).toMatch(/elapsed\s+2m50s/);
	});
});

describe("run-stats: the ledger", () => {
	test("reports channel, elapsed, tools, tokens", async () => {
		const path = writeTranscript(mainChannelRun());
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		expect(out).toMatch(/channel\s+main/);
		expect(out).toMatch(/elapsed\s+1m50s/);
		expect(out).toMatch(/tools\s+2\b/);
		expect(out).toContain("1 bash");
		expect(out).toContain("1 edit");
		// 100 + 250 output tokens; 1000 + 50000 cache read.
		expect(out).toMatch(/tokens\s+350 out/);
		expect(out).toContain("51.0k cache read");
	});

	test("ignores a channel named in the body of ordinary prose", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T08:00:00.000Z", "analyse this transcript"),
			// A channel named early, but not as the announcement. A session about
			// sluice itself is the case that breaks a looser matcher.
			assistant(
				"2026-08-08T08:00:30.000Z",
				'The quirk came from prose: "deep channel" appeared in my analysis, ' +
					"not in a routing line, so the clock started in the wrong place.",
			),
			assistant(
				"2026-08-08T08:01:00.000Z",
				"Under a no-subagents directive the deep channel ships with no review tier.",
			),
			...mainChannelRun(),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+main$/m);
		expect(out).toContain("1m50s");
	});

	test("finds an announcement that opens with a lead-in", async () => {
		// Both shapes are taken from real runs: the router asks for the channel
		// and its signal, not for the channel to be the first word on the line.
		for (const text of [
			"Sluice: **deep channel**, several subsystems inside `packages/web`.",
			"Tier 2 (new contract surface) = **deep channel, several subsystems. Design before code.**",
		]) {
			const path = writeTranscript([
				userPrompt("2026-08-08T09:00:00.000Z", "next milestone"),
				assistant("2026-08-08T09:00:10.000Z", text, [toolUse("t1", "Bash", { command: "ls" })]),
				assistant("2026-08-08T09:02:00.000Z", "Done."),
			]);
			const { code, out } = await run(["--transcript", path]);
			expect(code).toBe(0);
			expect(out).toMatch(/channel\s+deep/);
		}
	});

	test("ignores prose that merely bolds something near a channel name", async () => {
		// The old matcher only looked for `**` before the channel word, so a
		// closing delimiter did just as well as an opening one.
		for (const text of [
			"Not a **big** deep channel job, just a rename, so I will do it inline.",
			"Two findings on the routing table: the **deep channel** row is ambiguous at two subsystems.",
			"The **fast channel** rule is the one I keep wanting to skip.",
		]) {
			const path = writeTranscript([
				userPrompt("2026-08-08T08:00:00.000Z", "review the router"),
				assistant("2026-08-08T08:00:30.000Z", text),
				...mainChannelRun(),
			]);
			const { out } = await run(["--transcript", path]);
			expect(out).toMatch(/channel\s+main$/m);
			expect(out).toContain("1m50s");
		}
	});

	test("takes the announced channel, not the first one named", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "next one"),
			assistant(
				"2026-08-08T09:00:10.000Z",
				"Tier 1 (**fast channel**) is already done; this one is Tier 2 = **deep channel**, several subsystems.",
				[toolUse("t1", "Bash", { command: "ls" })],
			),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+deep$/m);
	});

	test("ignores an emphasised channel that is not the opening line", async () => {
		// The lead-in allowance is bounded to the first line, so a session
		// discussing sluice does not start a run every time it quotes one.
		const path = writeTranscript([
			userPrompt("2026-08-08T08:00:00.000Z", "review the router"),
			assistant(
				"2026-08-08T08:00:30.000Z",
				"Two findings on the routing table.\n\nThe **deep channel** row is ambiguous at two subsystems.",
			),
			...mainChannelRun(),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+main$/m);
		expect(out).toContain("1m50s");
	});

	test("falls back to the skill invocation when nothing was announced", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "add a --json flag"),
			assistant("2026-08-08T09:00:10.000Z", "Reading the router.", [
				toolUse("s1", "Skill", { skill: "sluice", args: "add a --json flag" }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done.", [toolUse("t2", "Edit", {})]),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		expect(out).toMatch(/channel\s+not announced/);
		expect(out).toMatch(/elapsed\s+1m50s/);
	});

	test("names the escalation trail when the channel changed", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces."),
			assistant("2026-08-08T09:01:00.000Z", "**Main channel** now: this turns out to need a new interface."),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+fast → main/);
	});

	test("takes the channel from a route call when the only announcement was thought", async () => {
		// A model that routes in its thinking writes no announcing text, so the
		// route call is the one place the channel reaches the transcript.
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", null, [
				toolUse("s1", "Skill", { skill: "sluice", args: "tweak the parser" }),
			]),
			assistant("2026-08-08T09:00:20.000Z", null, [
				{ type: "thinking", thinking: "Routing this as a small change." },
				toolUse("t1", "Bash", { command: "bash scripts/status.sh route fast" }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done.", [toolUse("t2", "Edit", {})]),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		expect(out).toMatch(/channel\s+fast$/m);
	});

	test("puts a later route call into the trail after a text announcement", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing flag."),
			assistant("2026-08-08T09:01:00.000Z", null, [
				toolUse("t1", "Bash", { command: "bash skills/sluice/scripts/status.sh route main" }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+fast → main$/m);
	});

	// A skill directory under a path with a space has to be quoted to run at all,
	// and a route call is often chained ahead of the next command.
	test("reads a route call through a quoted script path", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", null, [
				toolUse("t1", "Bash", { command: 'bash "/Users/a b/.claude/skills/sluice/scripts/status.sh" route deep' }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		expect(out).toMatch(/channel\s+deep$/m);
	});

	test("reads a route call chained ahead of the next command", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", null, [
				toolUse("t1", "Bash", { command: "bash $S/status.sh route main&&bash $S/status.sh show" }),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(0);
		expect(out).toMatch(/channel\s+main$/m);
	});

	// The documented call carries its path, so a search for it usually does too,
	// and the closing quote of that search must not read as the end of a call.
	test("a search for the route call by its path does not announce", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "where is routing documented?"),
			assistant("2026-08-08T09:00:05.000Z", null, [
				toolUse("t1", "Bash", { command: 'grep -rn "scripts/status.sh route deep" skills' }),
			]),
			assistant("2026-08-08T09:00:10.000Z", "In the channel table."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(2);
		expect(out.trim()).toBe("");
	});

	test("a command that only quotes the route call does not announce", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "where is routing documented?"),
			assistant("2026-08-08T09:00:05.000Z", null, [
				toolUse("t1", "Bash", { command: "grep 'status.sh route deep' SKILL.md" }),
			]),
			assistant("2026-08-08T09:00:10.000Z", "In the channel table."),
		]);
		const { code, out } = await run(["--transcript", path]);
		expect(code).toBe(2);
		expect(out.trim()).toBe("");
	});

	// A commit message or a heredoc that describes the call carries it as prose
	// inside an argument, where it is a word in a sentence and not a command.
	test("a route call named inside a command's argument does not move the trail", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "tweak the parser"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces."),
			assistant("2026-08-08T09:01:00.000Z", null, [
				toolUse("t1", "Bash", {
					command: 'git commit -qm "fix: the grader now requires status.sh route main before any write"',
				}),
			]),
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/channel\s+fast$/m);
	});

	test("counts time spent waiting on the partner", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "build it"),
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems."),
			assistant("2026-08-08T09:01:00.000Z", "Design written. Stopping for sign-off."),
			// Partner takes three minutes to reply.
			userPrompt("2026-08-08T09:04:00.000Z", "approved"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/elapsed\s+4m50s/);
		expect(out).toContain("3m0s of that waiting on you");
	});

	test("counts an answered question as waiting too", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Main channel, new interface.", [
				toolUse("q1", "AskUserQuestion", {}),
			]),
			{
				type: "user",
				timestamp: "2026-08-08T09:01:30.000Z",
				isSidechain: false,
				message: { role: "user", content: [{ type: "tool_result", tool_use_id: "q1" }] },
				toolUseResult: { questions: [], answers: { "Block shape": "Ledger" } },
			},
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("1m30s of that waiting on you");
	});

	test("counts the run's own streamed message once, not once per line", async () => {
		// The session transcript writes one assistant message as several lines,
		// each carrying the same cumulative usage. This is the ledger's most-read
		// number, and summing the lines roughly doubles it.
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "do it"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces.", [], {
				output_tokens: 5,
				cache_read_input_tokens: 1000,
			}, "msg_a"),
			assistant("2026-08-08T09:00:11.000Z", null, [toolUse("t1", "Edit", {})], {
				output_tokens: 4000,
				cache_read_input_tokens: 1000,
			}, "msg_a"),
			assistant("2026-08-08T09:00:12.000Z", "Done.", [], {
				output_tokens: 4000,
				cache_read_input_tokens: 1000,
			}, "msg_a"),
		]);
		const { out } = await run(["--transcript", path]);
		// 4000 for the one message, not 5 + 4000 + 4000.
		expect(out).toMatch(/tokens\s+4\.0k out · 1\.0k cache read/);
	});

	test("passes the test result through verbatim, and says so when absent", async () => {
		const path = writeTranscript(mainChannelRun());
		const withTests = await run(["--transcript", path, "--tests", "Rust 3248/3248 · TS 2267/2267"]);
		expect(withTests.out).toMatch(/tests\s+Rust 3248\/3248 · TS 2267\/2267/);

		const without = await run(["--transcript", path]);
		expect(without.out).toMatch(/tests\s+not reported/);
	});

	function runWithCommands(commands: string[]): Line[] {
		return [
			...mainChannelRun(),
			assistant(
				"2026-08-08T09:03:00.000Z",
				"Proving the test changes.",
				commands.map((command, i) => toolUse(`tc${i}`, "Bash", { command })),
			),
		];
	}

	test("meters test changes as proved and unproven after the tests line", async () => {
		const path = writeTranscript(
			runWithCommands([
				'bash skills/sluice/scripts/status.sh tests-changed --because "new flag" -- bun test tests/a.test.ts',
				'bash "$S/status.sh" tests-changed --because "rename" --base main --with tests/b.test.ts -- bun test',
				'bash skills/sluice/scripts/status.sh tests-changed --because "fixture" --none "no behaviour to prove"',
			]),
		);
		const { out } = await run(["--transcript", path, "--tests", "3/3"]);
		expect(out).toContain("tests     3/3\ntests changed  2 proved · 1 unproven\n");
	});

	test("prints no test-change line when the run made no tests-changed call", async () => {
		const path = writeTranscript(mainChannelRun());
		const { out } = await run(["--transcript", path]);
		expect(out).not.toContain("tests changed");
	});

	test("a search that quotes the tests-changed call is not counted", async () => {
		const path = writeTranscript(
			runWithCommands([
				"grep -rn 'status.sh tests-changed --because' skills",
				'bash skills/sluice/scripts/status.sh tests-changed --because "x" --none "docs only"',
			]),
		);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("tests changed  0 proved · 1 unproven\n");
	});
});

describe("run-stats: the diff", () => {
	test("reports insertions, deletions and file count against the base", async () => {
		const repo = mkdtempSync(join(tmpdir(), "sluice-repo-"));
		const sh = (cmd: string) =>
			Bun.spawnSync(["bash", "-c", cmd], { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
		sh("git init -q -b master && echo one > a.txt && git add -A && git commit -qm base");
		const base = new TextDecoder().decode(sh("git rev-parse HEAD").stdout).trim();
		// Two added lines in a new file, one line replaced in the existing one.
		sh("printf 'x\\ny\\n' > b.txt && echo two > a.txt");

		const path = writeTranscript(mainChannelRun());
		const proc = Bun.spawn(["bash", SCRIPT, "--transcript", path, "--base", base], {
			cwd: repo,
			stdout: "pipe",
			stderr: "pipe",
		});
		const out = await new Response(proc.stdout).text();
		await proc.exited;
		expect(out).toMatch(/diff\s+\+3 −1 across 2 files/);
	});
});

describe("run-stats: agents", () => {
	test("says so plainly when nothing was dispatched", async () => {
		const path = writeTranscript(mainChannelRun());
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+none dispatched/);
	});

	test("totals dispatched agents and lists one row each", async () => {
		const path = writeTranscript([
			userPrompt("2026-08-08T09:00:00.000Z", "build it"),
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
			]),
			agentResult("2026-08-08T09:01:14.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 112_000,
				ms: 64_000,
				tools: 18,
			}),
			assistant("2026-08-08T09:01:20.000Z", "Now the review.", [
				toolUse("a2", "Agent", { description: "Task 1 reviewer" }),
			]),
			agentResult("2026-08-08T09:04:31.000Z", "a2", {
				agentType: "general-purpose",
				model: "claude-opus-5",
				tokens: 201_000,
				ms: 191_000,
				tools: 31,
			}),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+2 dispatched · 313k tok/);
		expect(out).toContain("Task 1 implementer");
		expect(out).toContain("sonnet-5");
		expect(out).toContain("18 tools");
		expect(out).toContain("Task 1 reviewer");
		expect(out).toContain("opus-5");
		expect(out).toContain("3m11s");
	});

	test("says cost not reported when nothing priced the agent", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			forkedResult("2026-08-08T09:00:04.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("code-review");
		// No number may be implied for a cost nothing recorded.
		expect(out).toMatch(/agents\s+1 dispatched · cost not reported$/m);
		expect(out).not.toMatch(/\d× concurrent/);
	});

	test("prices a backgrounded agent from its log, without inventing a duration", async () => {
		// The log has no duration in it: its span is first-to-last timestamp,
		// which covers idle time whenever the agent was resumed. Tokens and tool
		// calls are real; wall-clock is not, so no wall-clock is printed.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			forkedResult("2026-08-08T09:00:04.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_s1", [
			subagentTurn("2026-08-08T09:00:10.000Z", "claude-opus-5", 4000, [
				toolUse("x1", "Read", {}),
			]),
			subagentTurn("2026-08-08T09:01:10.000Z", "claude-opus-5", 1200),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+1 dispatched · 5\.2k out from 1 log$/m);
		expect(out).toContain("code-review");
		expect(out).toContain("opus-5");
		expect(out).toMatch(/\s1 tools\b/);
		// A log span must never be presented as a duration.
		expect(out).not.toContain("1m0s");
		expect(out).not.toMatch(/\d× concurrent/);
	});

	test("counts a streamed message once, not once per line", async () => {
		// One assistant message is written as several lines carrying the same
		// cumulative usage. Summing the lines counts the message twice over.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			forkedResult("2026-08-08T09:00:04.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_s1", [
			subagentTurn("2026-08-08T09:00:10.000Z", "claude-opus-5", 3, [], "msg_a"),
			subagentTurn("2026-08-08T09:00:11.000Z", "claude-opus-5", 2000, [], "msg_a"),
			subagentTurn("2026-08-08T09:00:12.000Z", "claude-opus-5", 2000, [], "msg_a"),
			subagentTurn("2026-08-08T09:00:20.000Z", "claude-opus-5", 1000, [], "msg_b"),
		]);
		const { out } = await run(["--transcript", path]);
		// 2000 + 1000, not 3 + 2000 + 2000 + 1000.
		expect(out).toMatch(/agents\s+1 dispatched · 3\.0k out from 1 log$/m);
	});

	test("prefers the harness total over the agent log", async () => {
		// The inline result is the harness's own accounting and covers input as
		// well as output; the log holds output tokens only and a span that is not
		// a duration. Where the harness priced an agent, that is the number.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
			]),
			agentResult("2026-08-08T09:01:04.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 112_000,
				ms: 64_000,
				tools: 18,
			}),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_a1", [
			subagentTurn("2026-08-08T09:00:04.000Z", "claude-opus-5", 9000, [
				toolUse("x1", "Read", {}),
			]),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+1 dispatched · 112k tok · 1m4s wall · 1\.0× concurrent$/m);
		expect(out).not.toContain("9.0k");
		// Model and tool count come from the same source as the cost.
		expect(out).toContain("sonnet-5");
		expect(out).toMatch(/\s18 tools\b/);
	});

	test("an empty log does not erase a real inline total", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
			]),
			agentResult("2026-08-08T09:01:04.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 112_000,
				ms: 64_000,
				tools: 18,
			}),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_a1", []);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+1 dispatched · 112k tok · 1m4s wall/);
		expect(out).not.toContain("0 tok");
	});

	test("an empty log leaves an unpriced agent unpriced", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			forkedResult("2026-08-08T09:00:04.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_s1", []);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(/agents\s+1 dispatched · cost not reported$/m);
	});

	test("keeps the two bases apart when the run has both", async () => {
		// Harness totals and log output tokens are different units. Adding them
		// would produce a number that means nothing, so the header reports each.
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			agentResult("2026-08-08T09:01:04.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 112_000,
				ms: 64_000,
				tools: 18,
			}),
			forkedResult("2026-08-08T09:01:06.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		writeSubagentLog(path, "agent_s1", [
			subagentTurn("2026-08-08T09:01:10.000Z", "claude-opus-5", 5000),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(
			/agents\s+2 dispatched · 112k tok · 1m4s wall · 1\.0× concurrent · 5\.0k out from 1 log$/m,
		);
		expect(out).not.toContain("117k");
	});

	test("names the unpriced agents alongside the priced ones", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
				toolUse("s1", "Skill", { skill: "code-review", args: "main..topic high" }),
			]),
			agentResult("2026-08-08T09:01:04.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 112_000,
				ms: 64_000,
				tools: 18,
			}),
			forkedResult("2026-08-08T09:01:06.000Z", "s1", "code-review"),
			assistant("2026-08-08T09:05:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toMatch(
			/agents\s+2 dispatched · 112k tok · 1m4s wall · 1\.0× concurrent · 1 unpriced$/m,
		);
		expect(out).toContain("Task 1 implementer");
		expect(out).toContain("code-review");
	});

	test("caps a long table at the dearest ten and says what it cut", async () => {
		const lines: Line[] = [
			assistant("2026-08-08T09:00:00.000Z", "Deep channel, several subsystems."),
		];
		// 20 agents, each costing 1000 tokens more than the last.
		for (let i = 0; i < 20; i++) {
			const id = `a${i}`;
			lines.push(
				assistant(`2026-08-08T09:${String(i).padStart(2, "0")}:00.000Z`, null, [
					toolUse(id, "Agent", { description: `worker ${i}` }),
				]),
			);
			lines.push(
				agentResult(`2026-08-08T09:${String(i).padStart(2, "0")}:30.000Z`, id, {
					agentType: "general-purpose",
					model: "claude-haiku-4-5-20251001",
					tokens: 1000 * (i + 1),
					ms: 1000,
					tools: 1,
				}),
			);
		}
		const { out } = await run(["--transcript", writeTranscript(lines)]);
		expect(out).toContain("20 dispatched");
		// Dearest ten are workers 10..19; the cheapest ten are summarised.
		expect(out).toContain("worker 19");
		expect(out).toContain("worker 10");
		expect(out).not.toContain("worker 9");
		expect(out).toContain("+10 more · 55.0k tok (dearest 10 shown)");
	});

	test("flags an agent that did not complete", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "Task 1 implementer" }),
			]),
			{
				type: "user",
				timestamp: "2026-08-08T09:01:00.000Z",
				isSidechain: false,
				message: { role: "user", content: [{ type: "tool_result", tool_use_id: "a1" }] },
				toolUseResult: {
					agentId: "agent_a1",
					agentType: "general-purpose",
					resolvedModel: "claude-sonnet-5",
					status: "error",
					totalTokens: 900,
					totalDurationMs: 5000,
					totalToolUseCount: 1,
				},
			},
			assistant("2026-08-08T09:02:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("error");
	});
});

describe("run-stats: agent concurrency", () => {
	/** Two agents, each two minutes long, ending `gapSec` apart. */
	function twoAgents(gapSec: number): Line[] {
		const base = Date.parse("2026-08-08T09:05:00.000Z");
		const second = new Date(base + gapSec * 1000).toISOString();
		return [
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "worker one" }),
				toolUse("a2", "Agent", { description: "worker two" }),
			]),
			agentResult("2026-08-08T09:05:00.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 1000,
				ms: 120_000,
				tools: 3,
			}),
			agentResult(second, "a2", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 1000,
				ms: 120_000,
				tools: 3,
			}),
			assistant("2026-08-08T09:12:00.000Z", "Done."),
		];
	}

	test("reports 1.0x when agents ran back to back", async () => {
		// Second agent starts exactly as the first ends: 240s of work over a 240s span.
		const { out } = await run(["--transcript", writeTranscript(twoAgents(120))]);
		expect(out).toContain("1.0× concurrent");
	});

	test("reports the overlap factor when agents ran at the same time", async () => {
		// Ends 30s apart, so the union is 150s against 240s of agent work.
		const { out } = await run(["--transcript", writeTranscript(twoAgents(30))]);
		expect(out).toContain("1.6× concurrent");
	});

	test("a lone agent is 1.0x, not a division by zero", async () => {
		const path = writeTranscript([
			assistant("2026-08-08T09:00:10.000Z", "Deep channel, several subsystems.", [
				toolUse("a1", "Agent", { description: "worker one" }),
			]),
			agentResult("2026-08-08T09:05:00.000Z", "a1", {
				agentType: "general-purpose",
				model: "claude-sonnet-5",
				tokens: 1000,
				ms: 120_000,
				tools: 3,
			}),
			assistant("2026-08-08T09:12:00.000Z", "Done."),
		]);
		const { out } = await run(["--transcript", path]);
		expect(out).toContain("1.0× concurrent");
	});
});

describe("run-stats: resolving the transcript from the session id", () => {
	/**
	 * The harness writes a session transcript under
	 * <config dir>/projects/<slug>/<session id>.jsonl. Plant one there.
	 */
	function plantTranscript(configDir: string, sid: string, lines: Line[]): string {
		const dir = join(configDir, "projects", "-Users-someone-Documents-projects-thing");
		mkdirSync(dir, { recursive: true });
		const path = join(dir, `${sid}.jsonl`);
		writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
		return path;
	}

	/**
	 * Run with no --transcript, so the script has to resolve one. HOME is faked
	 * so the real profile is never read, and CLAUDE_CONFIG_DIR is cleared unless
	 * the case sets it: the suite itself runs under a harness that may set both.
	 */
	async function runResolving(
		sid: string,
		env: Record<string, string | undefined>,
	): Promise<{ code: number; out: string; err: string }> {
		const vars: Record<string, string> = {};
		for (const [k, v] of Object.entries(process.env)) if (v !== undefined) vars[k] = v;
		delete vars.CLAUDE_CONFIG_DIR;
		vars.CLAUDE_CODE_SESSION_ID = sid;
		for (const [k, v] of Object.entries(env)) {
			if (v === undefined) delete vars[k];
			else vars[k] = v;
		}
		const proc = Bun.spawn(["bash", SCRIPT], { stdout: "pipe", stderr: "pipe", env: vars });
		const [out, err] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
		]);
		return { code: await proc.exited, out, err };
	}

	const SID = "7b70cd73-009c-47ec-8f0a-cd07a9cd33b0";

	test("reads the default config dir when CLAUDE_CONFIG_DIR is unset", async () => {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		plantTranscript(join(home, ".claude"), SID, mainChannelRun());
		const { code, out } = await runResolving(SID, { HOME: home, CLAUDE_CONFIG_DIR: undefined });
		expect(code).toBe(0);
		expect(out).toContain("1m50s");
	});

	test("reads the configured dir when CLAUDE_CONFIG_DIR points elsewhere", async () => {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		const configured = join(home, ".claude-quartex");
		plantTranscript(configured, SID, mainChannelRun());
		const { code, out } = await runResolving(SID, { HOME: home, CLAUDE_CONFIG_DIR: configured });
		expect(code).toBe(0);
		expect(out).toContain("1m50s");
	});

	test("falls back to the default dir when the configured one has no transcript", async () => {
		// A machine that has run under both profiles keeps transcripts in both,
		// so a miss under the configured dir is not the end of the search.
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		const configured = join(home, ".claude-quartex");
		mkdirSync(join(configured, "projects"), { recursive: true });
		plantTranscript(join(home, ".claude"), SID, mainChannelRun());
		const { code, out } = await runResolving(SID, { HOME: home, CLAUDE_CONFIG_DIR: configured });
		expect(code).toBe(0);
		expect(out).toContain("1m50s");
	});

	test("prefers the configured dir over the default when both hold the id", async () => {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		const configured = join(home, ".claude-quartex");
		plantTranscript(configured, SID, mainChannelRun());
		plantTranscript(join(home, ".claude"), SID, [
			userPrompt("2026-08-08T09:00:00.000Z", "the wrong profile"),
			assistant("2026-08-08T09:00:10.000Z", "Fast channel, existing interfaces."),
			assistant("2026-08-08T09:40:00.000Z", "Done."),
		]);
		const { code, out } = await runResolving(SID, { HOME: home, CLAUDE_CONFIG_DIR: configured });
		expect(code).toBe(0);
		expect(out).toContain("1m50s");
		expect(out).not.toContain("39m");
	});

	test("exits 1 with the reason when no config dir holds the id", async () => {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		const { code, err } = await runResolving(SID, {
			HOME: home,
			CLAUDE_CONFIG_DIR: join(home, ".claude-quartex"),
		});
		expect(code).toBe(1);
		expect(err).toContain("transcript not found");
	});
});

describe("run-stats: the session on another host", () => {
	const FIXTURES = join(import.meta.dir, "fixtures", "sluice-transcript");
	const CODEX_SESSION = "01b0c0de-0000-7000-8000-000000000001";
	const CODEX_AGENT = "01b0c0de-0000-7000-8000-00000000a9e1";
	const AGY_SESSION = "7c1e0000-0000-4000-8000-00000000a9e1";
	const AGY_AGENT = "7c1e0000-0000-4000-8000-00000000a9e2";

	/** Run with no --transcript under a fake HOME, every host variable cleared but the ones given. */
	async function runAs(vars: Record<string, string>): Promise<{ code: number; out: string; err: string }> {
		const env: Record<string, string> = {};
		for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
		for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_CONFIG_DIR", "CODEX_THREAD_ID", "CODEX_HOME", "ANTIGRAVITY_CONVERSATION_ID", "SLUICE_HOST"]) delete env[k];
		const cwd = mkdtempSync(join(tmpdir(), "sluice-stats-cwd-"));
		const proc = Bun.spawn(["bash", SCRIPT], { cwd, stdout: "pipe", stderr: "pipe", env: { ...env, ...vars } });
		const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
		return { code: await proc.exited, out, err };
	}

	function codexHome(rollout: string): string {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		const dir = join(home, ".codex", "sessions", "2026", "11", "25");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, `rollout-2026-11-25T10-00-00-${CODEX_SESSION}.jsonl`), rollout);
		writeFileSync(
			join(dir, `rollout-2026-11-25T10-00-07-${CODEX_AGENT}.jsonl`),
			readFileSync(join(FIXTURES, "codex-agent.jsonl"), "utf8"),
		);
		return home;
	}

	function agyHome(): string {
		const home = mkdtempSync(join(tmpdir(), "sluice-home-"));
		for (const [id, fixture] of [[AGY_SESSION, "agy-transcript.jsonl"], [AGY_AGENT, "agy-agent.jsonl"]]) {
			const dir = join(home, ".gemini", "antigravity-cli", "brain", id, ".system_generated", "logs");
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, "transcript_full.jsonl"), readFileSync(join(FIXTURES, fixture), "utf8"));
		}
		return home;
	}

	test("codex: reports the fast route from the session's rollout", async () => {
		const home = codexHome(readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8"));
		const { code, out, err } = await runAs({ HOME: home, CODEX_THREAD_ID: CODEX_SESSION });
		expect(err).toBe("");
		expect(code).toBe(0);
		expect(out).toContain("channel   fast\n");
	});

	// 321 + 45, the two responses after the route call.
	test("codex: the token total is the session's output tokens", async () => {
		const home = codexHome(readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8"));
		const { out } = await runAs({ HOME: home, CODEX_THREAD_ID: CODEX_SESSION });
		expect(out).toContain("tokens    366 out");
	});

	test("codex: the dispatched agent's output tokens are on its own row", async () => {
		const home = codexHome(readFileSync(join(FIXTURES, "codex-rollout.jsonl"), "utf8"));
		const { out } = await runAs({ HOME: home, CODEX_THREAD_ID: CODEX_SESSION });
		expect(out).toMatch(/\n  agent +gpt-test-mini +~30 +- +1 tools/);
	});

	test("antigravity: reports the fast route from the conversation's transcript", async () => {
		const { code, out, err } = await runAs({ HOME: agyHome(), ANTIGRAVITY_CONVERSATION_ID: AGY_SESSION });
		expect(err).toBe("");
		expect(code).toBe(0);
		expect(out).toContain("channel   fast\n");
	});

	// 40 + 120 + 60 + 12, every planner response from the route call on.
	test("antigravity: the token total is the conversation's output tokens", async () => {
		const { out } = await runAs({ HOME: agyHome(), ANTIGRAVITY_CONVERSATION_ID: AGY_SESSION });
		expect(out).toContain("tokens    232 out");
	});

	test("antigravity: the dispatched agent's output tokens are on its own row", async () => {
		const { out } = await runAs({ HOME: agyHome(), ANTIGRAVITY_CONVERSATION_ID: AGY_SESSION });
		expect(out).toMatch(/\n  agent +gemini-test +~25 +- +0 tools/);
	});

	test("an unrecognised transcript exits 1 with the translator's message", async () => {
		const home = codexHome('{"type":"something_else","payload":{}}\n');
		const { code, out, err } = await runAs({ HOME: home, CODEX_THREAD_ID: CODEX_SESSION });
		expect(code).toBe(1);
		expect(out).toBe("");
		expect(err).toContain("transcript format not recognised for codex");
	});

	test("a session id that would climb out of the temp directory is refused", async () => {
		const { code, out, err } = await runAs({ HOME: mkdtempSync(join(tmpdir(), "sluice-home-")), CODEX_THREAD_ID: "../escape" });
		expect(code).toBe(1);
		expect(out).toBe("");
		expect(err).toContain("session id ../escape is not a file name");
	});
});
