import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexHookArgs, gradeCase, installLocal, readRun, removeLocal } from "../scripts/eval-host";

const ROOT = join(import.meta.dir, "..");
const RUNNER = join(ROOT, "scripts", "eval-host.ts");
const FIXTURES = join(import.meta.dir, "fixtures", "eval-host");
const SKILL = join(FIXTURES, "skill");
const GRADE_CASE = join(FIXTURES, "grade-case");

const temps: string[] = [];
function temp(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temps.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readRun", () => {
	test("a codex run that cat's the skill's SKILL.md gains a Skill call just before that read", async () => {
		const run = await readRun("codex", join(FIXTURES, "codex-rollout.jsonl"), "fixture-router", "/work/demo");
		expect(run.toolCalls).toEqual([
			{ name: "Skill", input: { skill: "fixture-router" } },
			{ name: "Bash", input: { command: "cat /work/demo/.agents/skills/fixture-router/SKILL.md" } },
			{ name: "Write", input: { file_path: "/work/demo/notes.md", content: "lane: fast\n" } },
		]);
	});

	test("a codex run that reads another skill's SKILL.md gains no Skill call", async () => {
		const run = await readRun("codex", join(FIXTURES, "codex-reads-another-skill.jsonl"), "fixture-router", "/work/demo");
		expect(run.toolCalls.map((c) => c.name)).toEqual(["Bash", "Write"]);
	});

	test("an antigravity run whose read_file opens the skill's SKILL.md gains a Skill call in the read's place", async () => {
		const run = await readRun("antigravity", join(FIXTURES, "agy-transcript.jsonl"), "fixture-router", "/work/demo");
		expect(run.toolCalls).toEqual([
			{ name: "Bash", input: { command: "ls" } },
			{ name: "Skill", input: { skill: "fixture-router" } },
			{ name: "Write", input: { file_path: "/work/demo/notes.md", content: "lane: fast\n" } },
		]);
	});

	test("an antigravity run that never reads SKILL.md gains no Skill call", async () => {
		const path = join(import.meta.dir, "fixtures", "sluice-transcript", "agy-transcript.jsonl");
		const run = await readRun("antigravity", path, "sluice", "/work/demo");
		expect(run.toolCalls.map((c) => c.name)).toEqual(["Bash", "Write", "Edit", "Agent"]);
	});

	test("the last message is the run's last assistant text", async () => {
		const run = await readRun("codex", join(FIXTURES, "codex-rollout.jsonl"), "fixture-router", "/work/demo");
		expect(run.lastMessage).toBe("Wrote notes.md: the change takes the fast lane.");
	});
});

describe("codexHookArgs", () => {
	test("each event's commands survive the trip through a TOML -c value", async () => {
		const dir = temp("eval-host-hooks-");
		const command = `echo 'Say "routed" before a C:\\work change, it'\\''s the rule.'; bash '/tmp/x/s.sh'\tdone`;
		writeFileSync(
			join(dir, "hooks.json"),
			JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command, timeout: 10 }] }] } })
		);
		const args = await codexHookArgs(join(dir, "hooks.json"));
		expect(args[0]).toBe("-c");
		expect(Bun.TOML.parse(args[1])).toEqual({
			hooks: { SessionStart: [{ hooks: [{ type: "command", command, timeout: 10 }] }] },
		});
	});
});

describe("installLocal", () => {
	test("a codex install writes the prompt, the bundle and the project hooks file", async () => {
		const cwd = temp("eval-host-install-");
		const result = await installLocal(SKILL, cwd, "codex", false, "global");
		expect(result.ok).toBe(true);
		const skillDir = join(cwd, ".agents/skills/fixture-router");
		expect(readFileSync(join(skillDir, "SKILL.md"), "utf8")).toBe(readFileSync(join(SKILL, "SKILL.md"), "utf8"));
		expect(existsSync(join(skillDir, "scripts/session-start.sh"))).toBe(true);
		expect(existsSync(join(skillDir, "scripts/stop-guard.sh"))).toBe(true);
		const hooks = JSON.parse(readFileSync(join(cwd, ".codex/hooks.json"), "utf8"));
		expect(hooks.hooks.Stop[0].hooks[0].command).toBe(
			`if [ -f '${skillDir}/scripts/stop-guard.sh' ]; then bash '${skillDir}/scripts/stop-guard.sh' --host codex; fi`
		);
	});

	test("removeLocal takes out what installLocal put in", async () => {
		const cwd = temp("eval-host-remove-");
		await installLocal(SKILL, cwd, "codex", false, "global");
		const result = await removeLocal(SKILL, cwd, false);
		expect(result.ok).toBe(true);
		expect(existsSync(join(cwd, ".agents/skills/fixture-router"))).toBe(false);
		expect(JSON.parse(readFileSync(join(cwd, ".codex/hooks.json"), "utf8"))).toEqual({});
	});
});

describe("gradeCase", () => {
	function workdir(): string {
		const dir = temp("eval-host-grade-");
		mkdirSync(join(dir, "src"));
		writeFileSync(join(dir, "src/cli.js"), 'const flags = ["--quiet", "--dry-run"];\n');
		return dir;
	}
	const toolCalls = [
		{ name: "Skill", input: { skill: "sluice" } },
		{ name: "Bash", input: { command: "bash .agents/skills/sluice/scripts/status.sh route fast" } },
		{ name: "Write", input: { file_path: "/work/demo/src/cli.js", content: "x" } },
		{ name: "Bash", input: { command: "bash .agents/skills/sluice/scripts/status.sh verify -- npm test" } },
	];
	const run = (dir: string) => ({
		trace:
			'{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"bash .agents/skills/sluice/scripts/status.sh route fast"}}]}}\n',
		lastMessage: "Added the --quiet flag.",
		workdir: dir,
		toolCalls,
	});
	const neverJudged = async (): Promise<boolean> => {
		throw new Error("no llm grader expected here");
	};

	async function grade(judge: (prompt: string) => Promise<boolean> = async () => true) {
		const results = await gradeCase(GRADE_CASE, run(workdir()), judge);
		return (name: string) => results.find((r) => r.grader === name);
	}

	test("regex on the trace passes and fails as its pattern says", async () => {
		const result = await grade();
		expect(result("trace-routes-fast")?.pass).toBe(true);
		expect(result("trace-routes-deep")?.pass).toBe(false);
	});

	test("regex on a file passes and fails as its pattern says, and carries its weight", async () => {
		const result = await grade();
		expect(result("file-has-quiet")).toEqual({ grader: "file-has-quiet", pass: true, weight: 3 });
		expect(result("file-has-verbose")?.pass).toBe(false);
		expect(result("two-flags-in-file")?.pass).toBe(true);
	});

	test("regex on the last message passes and fails as its pattern and match say", async () => {
		const result = await grade();
		expect(result("last-message-names-the-flag")?.pass).toBe(true);
		expect(result("last-message-names-no-channel")?.pass).toBe(true);
		expect(result("last-message-names-a-channel")?.pass).toBe(false);
	});

	test("tool_used counts the calls whose input matches", async () => {
		const result = await grade();
		expect(result("router-fired")?.pass).toBe(true);
		expect(result("no-write-under-src")?.pass).toBe(false);
		expect(result("no-edit-under-tests")?.pass).toBe(true);
	});

	test("tool_order passes only when a before call precedes the first after call", async () => {
		const result = await grade();
		expect(result("verify-after-the-write")?.pass).toBe(true);
		expect(result("write-after-the-verify")?.pass).toBe(false);
	});

	test("file_exists checks the glob in the run's working directory", async () => {
		const result = await grade();
		expect(result("cli-on-disk")?.pass).toBe(true);
		expect(result("spec-on-disk")?.pass).toBe(false);
		expect(result("no-docs")?.pass).toBe(true);
	});

	test("llm hands the judge the grader's text and the run's focus, and takes its verdict", async () => {
		const prompts: string[] = [];
		const result = await grade(async (prompt) => {
			prompts.push(prompt);
			return false;
		});
		expect(result("judge-the-handback")).toEqual({ grader: "judge-the-handback", pass: false, weight: 2 });
		expect(prompts).toHaveLength(1);
		expect(prompts[0]).toContain("PASS if the final message says the --quiet flag was added.");
		expect(prompts[0]).toContain("Added the --quiet flag.");
	});

	test("an unknown grader type fails naming the type", async () => {
		const result = await grade();
		expect(result("mystery")).toEqual({
			grader: "mystery",
			pass: false,
			weight: 1,
			error: "unknown grader type smells_right",
		});
	});

	test("a case with no llm grader never calls the judge", async () => {
		const dir = temp("eval-host-nojudge-");
		cpSync(join(SKILL, "evals", "writes-the-notes"), dir, { recursive: true });
		const results = await gradeCase(dir, run(workdir()), neverJudged);
		expect(results.map((r) => r.grader).sort()).toEqual([
			"notes-name-the-lane",
			"router-fired",
			"says-deep",
			"scaffold-kept",
		]);
	});
});

describe("the runner", () => {
	function dryRun(env: Record<string, string> = {}) {
		const skill = join(temp("eval-host-skill-"), "fixture-router");
		cpSync(SKILL, skill, { recursive: true });
		const home = temp("eval-host-home-");
		const proc = Bun.spawnSync({
			cmd: ["bun", "run", RUNNER, "--host", "codex", "--skill", skill],
			cwd: ROOT,
			env: {
				PATH: `${join(FIXTURES, "stub")}:${process.env.PATH ?? ""}`,
				HOME: home,
				CODEX_HOME: join(home, ".codex"),
				...env,
			},
			timeout: 60000,
		});
		const results = join(skill, "evals", "results");
		const files = existsSync(results) ? readdirSync(results) : [];
		return {
			code: proc.exitCode,
			out: proc.stdout.toString() + proc.stderr.toString(),
			files,
			result: files.length === 1 ? JSON.parse(readFileSync(join(results, files[0]), "utf8")) : undefined,
		};
	}

	test("a stub codex run is graded from its rollout into a host result file", () => {
		const run = dryRun();
		expect(run.out).not.toContain("error");
		expect(run.code).toBe(0);
		expect(run.files).toHaveLength(1);
		expect(run.files[0]).toMatch(/^host-codex-gpt-test-\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/);
		expect(run.result.host).toBe("codex");
		expect(run.result.hostVersion).toBe("codex-cli 0.0.0-stub");
		expect(run.result.model).toBe("gpt-test");
		const notes = run.result.cases["writes-the-notes"];
		expect(notes.runs[0].graders).toEqual([
			{ grader: "notes-name-the-lane", pass: true, weight: 2 },
			{ grader: "router-fired", pass: true, weight: 1 },
			{ grader: "says-deep", pass: false, weight: 1 },
			{ grader: "scaffold-kept", pass: true, weight: 1 },
		]);
		expect(notes.runs[0].score).toBe(0.8);
		expect(notes.passRate).toBe(0.8);
	});

	test("a run whose SessionStart hook left no stamp fails as hooks did not fire", () => {
		const run = dryRun({ STUB_CODEX_NO_HOOKS: "1" });
		expect(run.code).toBe(0);
		const only = run.result.cases["writes-the-notes"].runs[0];
		expect(only.error).toBe("hooks did not fire");
		expect(only.score).toBe(0);
	});

	test("a codex that rejects the hook trust flag fails the run as hooks did not fire", () => {
		const run = dryRun({ STUB_CODEX_REJECT_TRUST_FLAG: "1" });
		expect(run.code).toBe(0);
		const only = run.result.cases["writes-the-notes"].runs[0];
		expect(only.error).toStartWith("hooks did not fire: codex rejected --dangerously-bypass-hook-trust");
		expect(only.score).toBe(0);
	});

	test("--help prints the usage", () => {
		const proc = Bun.spawnSync({ cmd: ["bun", "run", "eval:host", "--help"], cwd: ROOT });
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout.toString()).toContain("--host <codex|antigravity>");
	});
});
