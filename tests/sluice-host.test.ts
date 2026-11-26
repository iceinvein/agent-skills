import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const HOST = join(import.meta.dir, "..", "skills", "sluice", "scripts", "host.sh");

/** Sources host.sh in a bash with only the given variables set, then runs `body`. */
function run(body: string, env: Record<string, string> = {}) {
	const proc = Bun.spawnSync({
		cmd: ["bash", "-c", `source "$0"; ${body}`, HOST],
		env: { PATH: "/usr/bin:/bin", HOME: "/home/tester", ...env },
		timeout: 5000,
	});
	return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

describe("host.sh", () => {
	test("parses under bash -n", () => {
		const proc = Bun.spawnSync(["bash", "-n", HOST]);
		expect(proc.stderr.toString()).toBe("");
		expect(proc.exitCode).toBe(0);
	});

	test("CLAUDE_CODE_SESSION_ID names claude and its session", () => {
		const r = run("sluice_host; sluice_session", { CLAUDE_CODE_SESSION_ID: "c-111" });
		expect(r.out).toBe("claude\nc-111\n");
	});

	test("CODEX_THREAD_ID names codex and its session", () => {
		const r = run("sluice_host; sluice_session", { CODEX_THREAD_ID: "x-222" });
		expect(r.out).toBe("codex\nx-222\n");
	});

	test("ANTIGRAVITY_CONVERSATION_ID names antigravity and its session", () => {
		const r = run("sluice_host; sluice_session", { ANTIGRAVITY_CONVERSATION_ID: "a-333" });
		expect(r.out).toBe("antigravity\na-333\n");
	});

	test("no session variable gives unknown and an empty session", () => {
		const r = run("sluice_host; sluice_session");
		expect(r.out).toBe("unknown\n\n");
	});

	test("an empty variable does not name its host", () => {
		const r = run("sluice_host; sluice_session", { CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "x-222" });
		expect(r.out).toBe("codex\nx-222\n");
	});

	test("claude's variable is checked before codex's", () => {
		const r = run("sluice_host", { CODEX_THREAD_ID: "x-222", CLAUDE_CODE_SESSION_ID: "c-111" });
		expect(r.out).toBe("claude\n");
	});

	test("codex's variable is checked before antigravity's", () => {
		const r = run("sluice_host", { ANTIGRAVITY_CONVERSATION_ID: "a-333", CODEX_THREAD_ID: "x-222" });
		expect(r.out).toBe("codex\n");
	});

	test("SLUICE_HOST wins over the session variables", () => {
		const r = run("sluice_host; sluice_session", { SLUICE_HOST: "antigravity", CLAUDE_CODE_SESSION_ID: "c-111", ANTIGRAVITY_CONVERSATION_ID: "a-333" });
		expect(r.out).toBe("antigravity\na-333\n");
	});

	test("claude's state root defaults under HOME", () => {
		expect(run("sluice_state_root claude").out).toBe("/home/tester/.claude/sluice\n");
	});

	test("claude's state root follows CLAUDE_CONFIG_DIR", () => {
		expect(run("sluice_state_root claude", { CLAUDE_CONFIG_DIR: "/cfg/claude" }).out).toBe("/cfg/claude/sluice\n");
	});

	test("codex's state root defaults under HOME", () => {
		expect(run("sluice_state_root codex").out).toBe("/home/tester/.codex/sluice\n");
	});

	test("codex's state root follows CODEX_HOME", () => {
		expect(run("sluice_state_root codex", { CODEX_HOME: "/cfg/codex" }).out).toBe("/cfg/codex/sluice\n");
	});

	test("antigravity's state root is under HOME/.gemini", () => {
		expect(run("sluice_state_root antigravity").out).toBe("/home/tester/.gemini/sluice\n");
	});

	test("an unknown host exits 4 and names it", () => {
		const r = run("sluice_state_root vim");
		expect(r.code).toBe(4);
		expect(r.out).toBe("");
		expect(r.err).toBe("host.sh: unknown host 'vim'\n");
	});

	test("board roots are the three hosts' boards without SLUICE_BOARD_DIR", () => {
		const r = run("sluice_board_roots", { CLAUDE_CONFIG_DIR: "/cfg/claude", CODEX_HOME: "/cfg/codex" });
		expect(r.out).toBe("/cfg/claude/sluice/board\n/cfg/codex/sluice/board\n/home/tester/.gemini/sluice/board\n");
	});

	// The sourcing scripts run under set -u, and a hook can start with no HOME.
	test("sourced under set -u with HOME unset, every function runs without an error", () => {
		const proc = Bun.spawnSync({
			cmd: ["bash", "-uc", 'source "$0"; sluice_state_root claude; sluice_state_root codex; sluice_state_root antigravity; sluice_board_roots', HOST],
			env: { PATH: "/usr/bin:/bin" },
			timeout: 5000,
		});
		expect(proc.stderr.toString()).toBe("");
		expect(proc.exitCode).toBe(0);
	});

	test("SLUICE_BOARD_DIR alone is the board root when set", () => {
		const r = run("sluice_board_roots", { SLUICE_BOARD_DIR: "/tmp/board" });
		expect(r.out).toBe("/tmp/board\n");
	});
});
