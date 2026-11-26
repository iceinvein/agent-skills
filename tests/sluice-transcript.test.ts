import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPTS = join(import.meta.dir, "..", "skills", "sluice", "scripts");
const TRANSCRIPT = join(SCRIPTS, "transcript.sh");
const RUN_STATS = join(SCRIPTS, "run-stats.sh");
const FIXTURES = join(import.meta.dir, "fixtures", "sluice-transcript");
const CODEX = join(FIXTURES, "codex-rollout.jsonl");
const AGY = join(FIXTURES, "agy-transcript.jsonl");

const CODEX_SESSION = "01b0c0de-0000-7000-8000-000000000001";
const CODEX_AGENT = "01b0c0de-0000-7000-8000-00000000a9e1";
const AGY_SESSION = "7c1e0000-0000-4000-8000-00000000a9e1";
const AGY_AGENT = "7c1e0000-0000-4000-8000-00000000a9e2";

type Line = {
	type: string;
	timestamp: string;
	message: { id?: string; model?: string; content: unknown; usage?: { output_tokens: number } };
	toolUseResult?: { agentId: string };
};

/** HOME points at an empty temp dir unless a test gives one, so no real session is ever read. */
function run(args: string[], home = mkdtempSync(join(tmpdir(), "sluice-transcript-home-"))) {
	const proc = Bun.spawnSync({
		cmd: ["bash", TRANSCRIPT, ...args],
		env: { PATH: process.env.PATH ?? "", HOME: home },
		timeout: 5000,
	});
	return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

function translate(host: string, path: string): Line[] {
	const r = run(["--host", host, path]);
	expect(r.err).toBe("");
	expect(r.code).toBe(0);
	return r.out.trim().split("\n").map((l) => JSON.parse(l) as Line);
}

function toolUses(lines: Line[], name: string) {
	return lines.flatMap((l) =>
		Array.isArray(l.message.content)
			? (l.message.content as { type: string; name?: string; input?: Record<string, unknown> }[]).filter(
					(c) => c.type === "tool_use" && c.name === name,
				)
			: [],
	);
}

function fileOf(lines: string[]): string {
	const dir = mkdtempSync(join(tmpdir(), "sluice-transcript-"));
	const f = join(dir, "t.jsonl");
	writeFileSync(f, lines.join("\n") + "\n");
	return f;
}

describe("transcript.sh", () => {
	test("parses under bash -n", () => {
		const proc = Bun.spawnSync(["bash", "-n", TRANSCRIPT]);
		expect(proc.stderr.toString()).toBe("");
		expect(proc.exitCode).toBe(0);
	});

	describe("codex", () => {
		test("a shell command becomes a Bash tool_use holding the command the shell ran", () => {
			const bash = toolUses(translate("codex", CODEX), "Bash");
			expect(bash.map((b) => b.input?.command)).toEqual([
				"bash /work/demo/.agents/skills/sluice/scripts/status.sh route fast",
			]);
		});

		// The host may still be writing its last line when a hook reads the file.
		test("a truncated last line is skipped and the rest translates as without it", () => {
			const whole = readFileSync(CODEX, "utf8");
			const f = fileOf([whole.trimEnd(), '{"timestamp":"2026-11-25T10:00:11.000Z","type":"event_m']);
			expect(translate("codex", f)).toEqual(translate("codex", CODEX));
		});

		test("an invalid line before the last exits 1 as a format not recognised", () => {
			const lines = readFileSync(CODEX, "utf8").trimEnd().split("\n");
			const f = fileOf([...lines.slice(0, 5), '{"timestamp":"2026-11-25T10:00:04.500Z","type":"event_m', ...lines.slice(5)]);
			const r = run(["--host", "codex", f]);
			expect(r.code).toBe(1);
			expect(r.out).toBe("");
			expect(r.err).toContain("transcript format not recognised for codex");
		});

		test("--agents fails on an invalid line before the last", () => {
			const lines = readFileSync(CODEX, "utf8").trimEnd().split("\n");
			const f = fileOf([...lines.slice(0, 5), "not json", ...lines.slice(5)]);
			const r = run(["--host", "codex", "--agents", f]);
			expect(r.code).toBe(1);
			expect(r.out).toBe("");
			expect(r.err).toContain("transcript format not recognised for codex");
		});

		test("a command not wrapped in a shell is its argv joined with spaces", () => {
			const f = fileOf([
				JSON.stringify({ timestamp: "2026-11-25T10:00:00.000Z", type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", id: "exec-1", command: ["git", "status", "--short"] } } }),
				JSON.stringify({ timestamp: "2026-11-25T10:00:01.000Z", type: "token_usage_record", payload: { response_id: "resp-1", usage: { output_tokens: 5 } } }),
			]);
			expect(toolUses(translate("codex", f), "Bash").map((b) => b.input?.command)).toEqual(["git status --short"]);
		});

		test("an added file is a Write", () => {
			const write = toolUses(translate("codex", CODEX), "Write");
			expect(write.map((w) => w.input?.file_path)).toEqual(["/work/demo/src/greet.ts"]);
		});

		test("an updated file is an Edit", () => {
			const edit = toolUses(translate("codex", CODEX), "Edit");
			expect(edit.map((e) => e.input?.file_path)).toEqual(["/work/demo/src/index.ts"]);
		});

		test("a started subagent is an Agent tool_use carrying the agent's thread id", () => {
			const lines = translate("codex", CODEX).filter((l) => toolUses([l], "Agent").length > 0);
			expect(lines.length).toBe(1);
			expect(lines[0]?.toolUseResult).toEqual({ agentId: CODEX_AGENT });
		});

		test("each token record's output tokens land in message.usage.output_tokens", () => {
			const usage = translate("codex", CODEX)
				.filter((l) => l.message.usage)
				.map((l) => [l.message.id, l.message.usage?.output_tokens]);
			expect(usage).toEqual([
				["resp-1", 321],
				["resp-2", 45],
			]);
		});

		test("the model comes from the turn context", () => {
			const models = new Set(translate("codex", CODEX).filter((l) => l.type === "assistant").map((l) => l.message.model));
			expect([...models]).toEqual(["gpt-test"]);
		});

		test("the user's message becomes a user line with string content", () => {
			const users = translate("codex", CODEX).filter((l) => l.type === "user");
			expect(users).toEqual([
				{ type: "user", timestamp: "2026-11-25T10:00:00.300Z", message: { content: "Add a greeting module." } },
			]);
		});

		test("reasoning, session meta and a finished subagent produce nothing", () => {
			const r = run(["--host", "codex", CODEX]);
			expect(r.out).not.toContain("Weighing where the greeting belongs.");
			// user, two messages, Bash, Write, Edit, Agent, two token records
			expect(r.out.trim().split("\n").length).toBe(9);
		});
	});

	describe("antigravity", () => {
		test("run_command becomes a Bash tool_use holding its CommandLine", () => {
			const bash = toolUses(translate("antigravity", AGY), "Bash");
			expect(bash.map((b) => b.input?.command)).toEqual([
				"bash /work/demo/.agents/skills/sluice/scripts/status.sh route fast",
			]);
		});

		test("write_file is a Write", () => {
			const write = toolUses(translate("antigravity", AGY), "Write");
			expect(write.map((w) => w.input?.file_path)).toEqual(["/work/demo/src/greet.ts"]);
		});

		test("edit_file is an Edit", () => {
			const edit = toolUses(translate("antigravity", AGY), "Edit");
			expect(edit.map((e) => e.input?.file_path)).toEqual(["/work/demo/src/index.ts"]);
		});

		test("invoke_subagent is an Agent tool_use carrying the created conversation's id", () => {
			const lines = translate("antigravity", AGY).filter((l) => toolUses([l], "Agent").length > 0);
			expect(lines.length).toBe(1);
			expect(lines[0]?.toolUseResult).toEqual({ agentId: AGY_AGENT });
		});

		test("each planner response's output tokens land in message.usage.output_tokens", () => {
			const byMessage: Record<string, number | undefined> = {};
			for (const l of translate("antigravity", AGY)) {
				if (l.message.id) byMessage[l.message.id] = l.message.usage?.output_tokens;
			}
			expect(byMessage).toEqual({ "step-2": 40, "step-3": 120, "step-4": 60, "step-6": 12 });
		});

		test("each tool call is identified by its step and its place within that step", () => {
			const ids = translate("antigravity", AGY).flatMap((l) =>
				Array.isArray(l.message.content)
					? (l.message.content as { type: string; id?: string }[]).filter((c) => c.type === "tool_use").map((c) => c.id)
					: [],
			);
			expect(ids).toEqual(["step-2-0", "step-3-0", "step-3-1", "step-4-0"]);
		});

		test("a GENERIC step produces nothing", () => {
			const r = run(["--host", "antigravity", AGY]);
			expect(r.out).not.toContain("Indexed the workspace.");
			// user, step 2 text and Bash, step 3 Write and Edit, step 4 Agent, step 6 text
			expect(r.out.trim().split("\n").length).toBe(7);
		});
	});

	// One argument left makes `shift 2` fail without shifting, which spun the
	// argument loop forever; the timeout turns a regression into a failure.
	describe("an option given as the last argument", () => {
		for (const [option, args] of [
			["--host", ["--host"]],
			["--locate", ["--host", "codex", "--locate"]],
			["--agents", ["--host", "codex", "--agents"]],
		] as const) {
			test(`${option} with no value exits 4 saying it needs a value`, () => {
				const proc = Bun.spawnSync({
					cmd: ["bash", TRANSCRIPT, ...args],
					env: { PATH: process.env.PATH ?? "", HOME: mkdtempSync(join(tmpdir(), "sluice-transcript-home-")) },
					timeout: 3000,
				});
				expect(proc.exitCode).toBe(4);
				expect(proc.stderr.toString()).toContain(`${option} needs a value`);
			});
		}
	});

	describe("failures", () => {
		test("a file of only unrecognised lines exits 1 naming the host", () => {
			const f = fileOf([JSON.stringify({ type: "something_else", payload: {} })]);
			const r = run(["--host", "codex", f]);
			expect(r.code).toBe(1);
			expect(r.out).toBe("");
			expect(r.err).toContain("transcript format not recognised for codex");
		});

		test("an antigravity file of only GENERIC steps exits 1 naming the host", () => {
			const f = fileOf([JSON.stringify({ step_index: 0, type: "GENERIC", created_at: "2026-11-25T10:00:00Z", content: "x" })]);
			const r = run(["--host", "antigravity", f]);
			expect(r.code).toBe(1);
			expect(r.err).toContain("transcript format not recognised for antigravity");
		});

		test("a codex transcript with no token record exits 1", () => {
			const f = fileOf([
				JSON.stringify({ timestamp: "2026-11-25T10:00:00.000Z", type: "event_msg", payload: { type: "item_completed", item: { type: "AgentMessage", id: "m", content: [{ type: "Text", text: "hello" }] } } }),
			]);
			const r = run(["--host", "codex", f]);
			expect(r.code).toBe(1);
			expect(r.out).toBe("");
			expect(r.err).toContain("no output tokens");
		});

		test("an unknown host exits 4", () => {
			const r = run(["--host", "gemini", CODEX]);
			expect(r.code).toBe(4);
			expect(r.err).toContain("gemini");
		});
	});

	describe("--locate", () => {
		test("codex finds the rollout ending in the session id under HOME", () => {
			const home = mkdtempSync(join(tmpdir(), "sluice-transcript-home-"));
			const dir = join(home, ".codex", "sessions", "2026", "11", "25");
			mkdirSync(dir, { recursive: true });
			const path = join(dir, `rollout-2026-11-25T10-00-00-${CODEX_SESSION}.jsonl`);
			copyFileSync(CODEX, path);
			const r = run(["--host", "codex", "--locate", CODEX_SESSION], home);
			expect(r.code).toBe(0);
			expect(r.out).toBe(`${path}\n`);
		});

		test("antigravity finds the conversation's transcript under HOME", () => {
			const home = mkdtempSync(join(tmpdir(), "sluice-transcript-home-"));
			const dir = join(home, ".gemini", "antigravity-cli", "brain", AGY_SESSION, ".system_generated", "logs");
			mkdirSync(dir, { recursive: true });
			copyFileSync(AGY, join(dir, "transcript_full.jsonl"));
			const r = run(["--host", "antigravity", "--locate", AGY_SESSION], home);
			expect(r.code).toBe(0);
			expect(r.out).toBe(`${dir}/transcript_full.jsonl\n`);
		});

		test("a session with no transcript exits 1", () => {
			const r = run(["--host", "codex", "--locate", CODEX_SESSION]);
			expect(r.code).toBe(1);
			expect(r.out).toBe("");
			expect(r.err).toContain(CODEX_SESSION);
		});
	});

	describe("--agents", () => {
		test("codex lists the subagent with its own rollout", () => {
			const home = mkdtempSync(join(tmpdir(), "sluice-transcript-home-"));
			const dir = join(home, ".codex", "sessions", "2026", "11", "25");
			mkdirSync(dir, { recursive: true });
			const path = join(dir, `rollout-2026-11-25T10-00-07-${CODEX_AGENT}.jsonl`);
			copyFileSync(join(FIXTURES, "codex-agent.jsonl"), path);
			const r = run(["--host", "codex", "--agents", CODEX], home);
			expect(r.err).toBe("");
			expect(r.code).toBe(0);
			expect(r.out).toBe(`${CODEX_AGENT}\t${path}\n`);
		});

		test("antigravity lists the subagent with its conversation's transcript", () => {
			const home = mkdtempSync(join(tmpdir(), "sluice-transcript-home-"));
			const dir = join(home, ".gemini", "antigravity-cli", "brain", AGY_AGENT, ".system_generated", "logs");
			mkdirSync(dir, { recursive: true });
			copyFileSync(join(FIXTURES, "agy-agent.jsonl"), join(dir, "transcript_full.jsonl"));
			const r = run(["--host", "antigravity", "--agents", AGY], home);
			expect(r.err).toBe("");
			expect(r.code).toBe(0);
			expect(r.out).toBe(`${AGY_AGENT}\t${dir}/transcript_full.jsonl\n`);
		});
	});

	// A file rather than /dev/stdin: run-stats.sh refuses a transcript that is
	// not a regular file, and a pipe is not one.
	test("run-stats reads the translated codex rollout as one fast route", () => {
		const cwd = mkdtempSync(join(tmpdir(), "sluice-transcript-stats-"));
		const translated = join(cwd, "translated.jsonl");
		writeFileSync(translated, run(["--host", "codex", CODEX]).out);
		const proc = Bun.spawnSync({
			cmd: ["bash", RUN_STATS, "--transcript", translated],
			cwd,
			timeout: 10000,
		});
		const out = proc.stdout.toString();
		expect(proc.exitCode).toBe(0);
		expect(out).toContain("channel   fast\n");
	});
});
