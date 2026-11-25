import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "skills", "sluice", "scripts", "board-index.sh");

function board(): string {
	return mkdtempSync(join(tmpdir(), "sluice-board-index-"));
}

function run(root: string, ...args: string[]) {
	const { CLAUDE_CODE_SESSION_ID: _, ...env } = process.env;
	const proc = Bun.spawnSync({ cmd: ["bash", SCRIPT, ...args], env: { ...env, SLUICE_BOARD_DIR: root }, timeout: 5000 });
	return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

function session(root: string, id: string) {
	return JSON.parse(readFileSync(join(root, "sessions", `${id}.json`), "utf8"));
}

const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

describe("run-add and run-drop", () => {
	test("run-add writes the tree under its encoded key", () => {
		const root = board();
		expect(run(root, "run-add", "/a/b%c").code).toBe(0);
		expect(readFileSync(join(root, "runs", "%2Fa%2Fb%25c"), "utf8")).toBe("/a/b%c\n");
	});

	test("run-drop removes the pointer", () => {
		const root = board();
		run(root, "run-add", "/a/b");
		expect(run(root, "run-drop", "/a/b").code).toBe(0);
		expect(existsSync(join(root, "runs", "%2Fa%2Fb"))).toBe(false);
	});

	test("run-drop exits 0 when the pointer is already gone", () => {
		expect(run(board(), "run-drop", "/nowhere").code).toBe(0);
	});

	test("run-drop exits 1 with only the contract message when the root is not a directory", () => {
		const root = join(board(), "file");
		writeFileSync(root, "");
		const r = run(root, "run-drop", "/a/b");
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not remove ${root}/runs/%2Fa%2Fb\n`);
	});

	test("run-drop exits 1 with only the contract message when the pointer cannot be removed", () => {
		const root = board();
		run(root, "run-add", "/a/b");
		chmodSync(join(root, "runs"), 0o555);
		const r = run(root, "run-drop", "/a/b");
		chmodSync(join(root, "runs"), 0o755);
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not remove ${root}/runs/%2Fa%2Fb\n`);
		expect(existsSync(join(root, "runs", "%2Fa%2Fb"))).toBe(true);
	});
});

describe("session", () => {
	test("writes a working entry for the session", () => {
		const root = board();
		expect(run(root, "session", "s1", "fast", "/t").code).toBe(0);
		const s = session(root, "s1");
		expect([s.session, s.channel, s.tree, s.state]).toEqual(["s1", "fast", "/t", "working"]);
		expect(s.routed).toMatch(STAMP);
		expect(s.updated).toMatch(STAMP);
	});

	test("a second call with another channel replaces the channel", () => {
		const root = board();
		run(root, "session", "s1", "fast", "/t");
		run(root, "session", "s1", "deep", "/t");
		expect(session(root, "s1").channel).toBe("deep");
	});

	test("rejects an id that climbs out of the directory", () => {
		const root = board();
		expect(run(root, "session", "../x", "fast", "/t").code).toBe(4);
		expect(existsSync(join(root, "x.json"))).toBe(false);
	});

	test("rejects an unknown channel", () => {
		const root = board();
		expect(run(root, "session", "s1", "bypass", "/t").code).toBe(4);
		expect(existsSync(join(root, "sessions", "s1.json"))).toBe(false);
	});
});

describe("handback", () => {
	test("flips a fast entry to handed back", () => {
		const root = board();
		run(root, "session", "s1", "fast", "/t");
		expect(run(root, "handback", "s1").code).toBe(0);
		expect(session(root, "s1").state).toBe("handed back");
	});

	test("flips a deep entry to handed back", () => {
		const root = board();
		run(root, "session", "s1", "deep", "/t");
		expect(run(root, "handback", "s1").code).toBe(0);
		expect(session(root, "s1").state).toBe("handed back");
	});

	test("with --keep-deep leaves a deep entry unchanged", () => {
		const root = board();
		run(root, "session", "s1", "deep", "/t");
		const before = readFileSync(join(root, "sessions", "s1.json"), "utf8");
		expect(run(root, "handback", "s1", "--keep-deep").code).toBe(0);
		expect(readFileSync(join(root, "sessions", "s1.json"), "utf8")).toBe(before);
	});

	test("with --keep-deep still flips a fast entry to handed back", () => {
		const root = board();
		run(root, "session", "s1", "fast", "/t");
		expect(run(root, "handback", "s1", "--keep-deep").code).toBe(0);
		expect(session(root, "s1").state).toBe("handed back");
	});

	test("exits 4 on an unknown flag and writes nothing", () => {
		const root = board();
		run(root, "session", "s1", "fast", "/t");
		const before = readFileSync(join(root, "sessions", "s1.json"), "utf8");
		expect(run(root, "handback", "s1", "--keep").code).toBe(4);
		expect(readFileSync(join(root, "sessions", "s1.json"), "utf8")).toBe(before);
	});

	test("exits 0 for an unknown id and writes nothing", () => {
		const root = board();
		expect(run(root, "handback", "ghost").code).toBe(0);
		expect(existsSync(join(root, "sessions", "ghost.json"))).toBe(false);
	});
});

describe("prune", () => {
	test("removes a pointer to a tree with no run", () => {
		const root = board();
		const tree = mkdtempSync(join(tmpdir(), "sluice-tree-"));
		run(root, "run-add", tree);
		run(root, "prune");
		expect(readdirSync(join(root, "runs"))).toEqual([]);
	});

	test("keeps a pointer to a tree with a run", () => {
		const root = board();
		const tree = mkdtempSync(join(tmpdir(), "sluice-tree-"));
		mkdirSync(join(tree, ".sluice"));
		writeFileSync(join(tree, ".sluice", "run.json"), "{}");
		run(root, "run-add", tree);
		run(root, "prune");
		expect(readdirSync(join(root, "runs")).length).toBe(1);
	});

	test("keeps a pointer to a live run whose tree path contains a newline", () => {
		const root = board();
		const tree = join(mkdtempSync(join(tmpdir(), "sluice-tree-")), "two\nlines");
		// By hand: status.sh refuses a --dir holding a control character.
		mkdirSync(join(tree, ".sluice"), { recursive: true });
		writeFileSync(join(tree, ".sluice", "run.json"), "{}");
		run(root, "run-add", tree);
		expect(run(root, "prune").code).toBe(0);
		expect(readFileSync(join(root, "runs", tree.replaceAll("/", "%2F")), "utf8")).toBe(`${tree}\n`);
	});

	test("keeps a pointer it cannot read", () => {
		const root = board();
		const tree = mkdtempSync(join(tmpdir(), "sluice-tree-"));
		run(root, "run-add", tree);
		const pointer = join(root, "runs", readdirSync(join(root, "runs"))[0]);
		chmodSync(pointer, 0o000);
		const r = run(root, "prune");
		chmodSync(pointer, 0o644);
		expect(r.code).toBe(0);
		expect(readFileSync(pointer, "utf8")).toBe(`${tree}\n`);
	});

	test("removes an empty pointer", () => {
		const root = board();
		mkdirSync(join(root, "runs"));
		writeFileSync(join(root, "runs", "empty"), "");
		run(root, "prune");
		expect(readdirSync(join(root, "runs"))).toEqual([]);
	});

	test("removes a session last updated two days ago", () => {
		const root = board();
		mkdirSync(join(root, "sessions"));
		writeFileSync(join(root, "sessions", "old.json"), JSON.stringify({
			session: "old", channel: "fast", tree: "/t", routed: "2026-01-01T00:00:00Z", state: "working",
			updated: new Date(Date.now() - 2 * 86400 * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
		}));
		expect(run(root, "prune").code).toBe(0);
		expect(existsSync(join(root, "sessions", "old.json"))).toBe(false);
	});

	test("removes a session entry that is not JSON", () => {
		const root = board();
		mkdirSync(join(root, "sessions"));
		writeFileSync(join(root, "sessions", "bad.json"), "{not json");
		expect(run(root, "prune").code).toBe(0);
		expect(existsSync(join(root, "sessions", "bad.json"))).toBe(false);
	});

	test("with fifty fresh and fifty stale sessions, keeps exactly the fresh ones", () => {
		const root = board();
		mkdirSync(join(root, "sessions"));
		const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
		const fresh: string[] = [];
		for (let i = 0; i < 50; i++) {
			const write = (id: string, updated: string) =>
				writeFileSync(join(root, "sessions", `${id}.json`), JSON.stringify({
					session: id, channel: "fast", tree: "/t", routed: updated, state: "working", updated,
				}));
			write(`fresh-${i}`, iso(Date.now()));
			write(`stale-${i}`, iso(Date.now() - 2 * 86400 * 1000));
			fresh.push(`fresh-${i}.json`);
		}
		expect(run(root, "prune").code).toBe(0);
		expect(readdirSync(join(root, "sessions")).sort()).toEqual(fresh.sort());
	});

	test("keeps a session updated just now", () => {
		const root = board();
		run(root, "session", "s1", "fast", "/t");
		run(root, "prune");
		expect(existsSync(join(root, "sessions", "s1.json"))).toBe(true);
	});
});

describe("failed writes", () => {
	test("run-add exits 1 with only the contract message when runs cannot be created", () => {
		const root = board();
		writeFileSync(join(root, "runs"), "");
		const r = run(root, "run-add", "/x");
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not write ${join(root, "runs", "%2Fx")}\n`);
	});

	test("session exits 1 with only the contract message when sessions cannot be created", () => {
		const root = board();
		writeFileSync(join(root, "sessions"), "");
		const r = run(root, "session", "s1", "fast", "/t");
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not write ${join(root, "sessions", "s1.json")}\n`);
	});

	test("run-add exits 1 when the runs directory is read only", () => {
		const root = board();
		mkdirSync(join(root, "runs"), { mode: 0o555 });
		const r = run(root, "run-add", "/x");
		chmodSync(join(root, "runs"), 0o755);
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not write ${join(root, "runs", "%2Fx")}\n`);
	});

	test("handback exits 1 when the sessions directory is read only", () => {
		const root = board();
		run(root, "session", "s2", "fast", "/t");
		chmodSync(join(root, "sessions"), 0o555);
		const r = run(root, "handback", "s2");
		chmodSync(join(root, "sessions"), 0o755);
		expect(r.code).toBe(1);
		expect(r.err).toBe(`board-index.sh: could not write ${join(root, "sessions", "s2.json")}\n`);
	});
});

test("run-add leaves exactly one entry visible in runs", () => {
	const root = board();
	run(root, "run-add", "/a");
	expect(readdirSync(join(root, "runs"))).toEqual(["%2Fa"]);
});

test("session leaves exactly one entry visible in sessions", () => {
	const root = board();
	run(root, "session", "s1", "fast", "/t");
	expect(readdirSync(join(root, "sessions"))).toEqual(["s1.json"]);
});

test("with no board dir, config dir or home, no verb writes anywhere", () => {
	const cwd = mkdtempSync(join(tmpdir(), "sluice-nohome-"));
	const unique = `nohome-${process.pid}-${Date.now()}`;
	const { CLAUDE_CODE_SESSION_ID: _, HOME: __, ...env } = process.env;
	const calls = [["run-add", `/${unique}`], ["session", unique, "fast", "/t"], ["handback", unique], ["prune"]];
	for (const args of calls) {
		const proc = Bun.spawnSync({
			cmd: ["env", "-u", "HOME", "bash", SCRIPT, ...args],
			env: { ...env, SLUICE_BOARD_DIR: "", CLAUDE_CONFIG_DIR: "" }, cwd, timeout: 5000,
		});
		expect(proc.exitCode).toBe(0);
	}
	expect(readdirSync(cwd)).toEqual([]);
	expect(existsSync(join("/.claude/sluice/board/runs", `%2F${unique}`))).toBe(false);
	expect(existsSync(join("/.claude/sluice/board/sessions", `${unique}.json`))).toBe(false);
});

describe("the host's own root", () => {
	function hostRun(vars: Record<string, string>, ...args: string[]) {
		const env: Record<string, string> = {};
		for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
		for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_CONFIG_DIR", "CODEX_THREAD_ID", "CODEX_HOME", "ANTIGRAVITY_CONVERSATION_ID", "SLUICE_HOST", "SLUICE_BOARD_DIR"]) delete env[k];
		const proc = Bun.spawnSync({ cmd: ["bash", SCRIPT, ...args], env: { ...env, ...vars }, timeout: 5000 });
		return { code: proc.exitCode, err: proc.stderr.toString() };
	}

	test("under codex a session entry is written under the codex state root", () => {
		const home = board();
		expect(hostRun({ HOME: home, CODEX_THREAD_ID: "c1" }, "session", "c1", "fast", "/t").code).toBe(0);
		expect(session(join(home, ".codex", "sluice", "board"), "c1").channel).toBe("fast");
	});

	test("under antigravity a run pointer is written under the antigravity state root", () => {
		const home = board();
		expect(hostRun({ HOME: home, ANTIGRAVITY_CONVERSATION_ID: "a1" }, "run-add", "/a").code).toBe(0);
		expect(readFileSync(join(home, ".gemini", "sluice", "board", "runs", "%2Fa"), "utf8")).toBe("/a\n");
	});

	test("prune sweeps a dead pointer from another host's root", () => {
		const home = board();
		mkdirSync(join(home, ".codex", "sluice", "board", "runs"), { recursive: true });
		writeFileSync(join(home, ".codex", "sluice", "board", "runs", "%2Fno%2Fsuch%2Ftree"), "/no/such/tree\n");
		expect(hostRun({ HOME: home, CLAUDE_CODE_SESSION_ID: "s1" }, "prune").code).toBe(0);
		expect(existsSync(join(home, ".codex", "sluice", "board", "runs", "%2Fno%2Fsuch%2Ftree"))).toBe(false);
	});
});
