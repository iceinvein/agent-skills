import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexHookArgs, gradeCase, installLocal, prepareCase, readRun, removeLocal, skipReason } from "../scripts/eval-host";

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
		const run = await readRun("codex", join(FIXTURES, "codex-rollout.jsonl"), "/work/demo");
		expect(run.toolCalls).toEqual([
			{ name: "Skill", input: { skill: "fixture-router" } },
			{ name: "Bash", input: { command: "cat /work/demo/.agents/skills/fixture-router/SKILL.md" } },
			{ name: "Write", input: { file_path: "/work/demo/notes.md", content: "lane: fast\n" } },
		]);
	});

	test("a codex run that reads another skill's SKILL.md gains a Skill call naming that skill", async () => {
		const run = await readRun("codex", join(FIXTURES, "codex-reads-another-skill.jsonl"), "/work/demo");
		expect(run.toolCalls[0]).toEqual({ name: "Skill", input: { skill: "fixture-router-notes" } });
	});

	test("a codex Bash call that reads no SKILL.md gains no Skill call", async () => {
		const path = join(import.meta.dir, "fixtures", "sluice-transcript", "codex-rollout.jsonl");
		const run = await readRun("codex", path, "/work/demo");
		expect(run.toolCalls.some((c) => c.name === "Skill")).toBe(false);
	});

	test("an antigravity run whose read_file opens the skill's SKILL.md gains a Skill call in the read's place", async () => {
		const run = await readRun("antigravity", join(FIXTURES, "agy-transcript.jsonl"), "/work/demo");
		expect(run.toolCalls).toEqual([
			{ name: "Bash", input: { command: "ls" } },
			{ name: "Skill", input: { skill: "fixture-router" } },
			{ name: "Write", input: { file_path: "/work/demo/notes.md", content: "lane: fast\n" } },
		]);
	});

	test("an antigravity run that never reads SKILL.md gains no Skill call", async () => {
		const path = join(import.meta.dir, "fixtures", "sluice-transcript", "agy-transcript.jsonl");
		const run = await readRun("antigravity", path, "/work/demo");
		expect(run.toolCalls.map((c) => c.name)).toEqual(["Bash", "Write", "Edit", "Agent"]);
	});

	test("the last message is the run's last assistant text", async () => {
		const run = await readRun("codex", join(FIXTURES, "codex-rollout.jsonl"), "/work/demo");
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

describe("case preparation", () => {
	const evals = join(SKILL, "evals");

	test("a case with no case.yaml runs in a git repository the runner made", async () => {
		const workdir = temp("eval-host-prepare-");
		await prepareCase(SKILL, join(evals, "answers-without-a-scaffold"), workdir, "codex");
		const head = Bun.spawnSync({ cmd: ["git", "-C", workdir, "rev-parse", "--show-toplevel"] });
		expect(head.exitCode).toBe(0);
		expect(existsSync(join(workdir, ".agents/skills/fixture-router/SKILL.md"))).toBe(true);
	});

	test("a plugin the case lists is installed beside the skill when it declares the host", async () => {
		const workdir = temp("eval-host-prepare-");
		await prepareCase(SKILL, join(evals, "uses-a-helper"), workdir, "codex");
		expect(readFileSync(join(workdir, ".agents/skills/helper/SKILL.md"), "utf8")).toBe(
			readFileSync(join(evals, "uses-a-helper/plugins/helper/SKILL.md"), "utf8")
		);
	});

	test("a case listing a plugin that does not declare the host is skipped with the reason", () => {
		expect(skipReason(join(evals, "needs-a-claude-plugin"), "codex", "fixture-router")).toBe(
			"needs claude-only, which does not declare codex"
		);
		expect(skipReason(join(evals, "uses-a-helper"), "codex", "fixture-router")).toBeUndefined();
	});

	test("the skip reason passes over the case's copy of the skill under test", () => {
		const caseDir = join(ROOT, "skills", "sluice", "evals", "main-hunts-a-checkable-claim");
		expect(skipReason(caseDir, "codex", "sluice")).toBe("needs bug-hunter, which does not declare codex");
	});
});

describe("the runner", () => {
	function dryRun(
		env: Record<string, string> = {},
		prepare: { skill?: (dir: string) => void; home?: (dir: string) => void } = {},
		args: string[] = [],
		host = "codex"
	) {
		const skill = join(temp("eval-host-skill-"), "fixture-router");
		cpSync(SKILL, skill, { recursive: true });
		prepare.skill?.(skill);
		const home = temp("eval-host-home-");
		prepare.home?.(home);
		const proc = Bun.spawnSync({
			cmd: ["bun", "run", RUNNER, "--host", host, "--skill", skill, ...args],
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
			home,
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

	test("a stub agy run is graded from its transcript, its hooks run by sluice's own SessionStart script", () => {
		const scripts = join(ROOT, "skills", "sluice", "scripts");
		const run = dryRun(
			{},
			{
				skill: (dir) => {
					for (const script of ["session-start.sh", "host.sh", "tree-snapshot.sh"]) {
						cpSync(join(scripts, script), join(dir, "scripts", script));
					}
				},
			},
			[],
			"antigravity"
		);
		expect(run.code).toBe(0);
		expect(existsSync(join(run.home, ".gemini/sluice/stamps/7c1e0000-0000-4000-8000-00000000e7a1"))).toBe(true);
		expect(run.files[0]).toStartWith("host-antigravity-gemini-test-");
		expect(run.result.hostVersion).toBe("agy 0.0.0-stub");
		expect(run.result.cases["writes-the-notes"].runs[0].graders).toEqual([
			{ grader: "notes-name-the-lane", pass: true, weight: 2 },
			{ grader: "router-fired", pass: true, weight: 1 },
			{ grader: "says-deep", pass: false, weight: 1 },
			{ grader: "scaffold-kept", pass: true, weight: 1 },
		]);
	});

	const otherHosts = {"CLAUDE_CODE_SESSION_ID":"claude-session","CLAUDE_CONFIG_DIR":"/nowhere/.claude","CODEX_THREAD_ID":"codex-thread","CODEX_SESSION_ID":"codex-session","ANTIGRAVITY_CONVERSATION_ID":"agy-conversation","SLUICE_HOST":"claude"};

	for (const host of ["codex", "antigravity"]) {
		test(`the ${host} run sees no host's session variable from the runner's environment`, () => {
			const envFile = join(temp("eval-host-env-"), "env.json");
			dryRun({ ...otherHosts, STUB_ENV_FILE: envFile }, {}, [], host);
			const seen: string[] = JSON.parse(readFileSync(envFile, "utf8"));
			for (const name of Object.keys(otherHosts)) expect(seen).not.toContain(name);
			expect(seen).toContain("HOME");
			expect(seen).toContain("CODEX_HOME");
		});
	}

	function withoutRunNoise(result: { date?: string; cases: Record<string, { runs: { session?: string }[] }> }) {
		const { date: _date, ...rest } = result;
		for (const c of Object.values(rest.cases)) for (const r of c.runs) delete r.session;
		return rest;
	}
	const progress = (out: string) => out.split("\n").filter((l) => / run \d+\/\d+: |: skipped, /.test(l));

	test("--jobs 3 writes the same results file as --jobs 1", () => {
		const env = { STUB_SESSION_PER_RUN: "1" };
		const serial = dryRun(env, {}, ["--runs", "2", "--jobs", "1"]);
		const parallel = dryRun(env, {}, ["--runs", "2", "--jobs", "3"]);
		expect(parallel.code).toBe(0);
		expect(Object.keys(parallel.result.cases)).toEqual([
			"answers-without-a-scaffold",
			"uses-a-helper",
			"writes-the-notes",
		]);
		expect(withoutRunNoise(parallel.result)).toEqual(withoutRunNoise(serial.result));
	});

	test("--jobs 3 prints the same progress lines in the same order as --jobs 1", () => {
		const env = { STUB_SESSION_PER_RUN: "1" };
		const serial = dryRun(env, {}, ["--runs", "2", "--jobs", "1"]);
		const parallel = dryRun(env, {}, ["--runs", "2", "--jobs", "3"]);
		expect(progress(parallel.out)).toEqual(progress(serial.out));
		expect(progress(serial.out)).toHaveLength(7);
	});

	test("a case with no case.yaml is run and graded", () => {
		const run = dryRun();
		const only = run.result.cases["answers-without-a-scaffold"].runs[0];
		expect(only.error).toBeUndefined();
		expect(only.graders).toEqual([
			{ grader: "notes-written", pass: true, weight: 1 },
			{ grader: "router-fired", pass: true, weight: 1 },
		]);
	});

	test("a case needing a plugin the host cannot install is listed as skipped, outside the pass rates", () => {
		const run = dryRun();
		expect(run.result.skipped).toEqual({
			"needs-a-claude-plugin": "needs claude-only, which does not declare codex",
		});
		expect(Object.keys(run.result.cases)).not.toContain("needs-a-claude-plugin");
	});

	test("sluice's own SessionStart hook stamps the session the runner then grades", () => {
		const scripts = join(ROOT, "skills", "sluice", "scripts");
		const run = dryRun({}, {
			skill: (dir) => {
				for (const script of ["session-start.sh", "host.sh", "tree-snapshot.sh"]) {
					cpSync(join(scripts, script), join(dir, "scripts", script));
				}
			},
		});
		expect(existsSync(join(run.home, ".codex/sluice/stamps/01b0c0de-0000-7000-8000-00000000e7a1"))).toBe(true);
		expect(run.result.cases["writes-the-notes"].runs[0].error).toBeUndefined();
		expect(run.result.cases["answers-without-a-scaffold"].runs[0].error).toBeUndefined();
	});

	test("a skill already installed in the user's codex skills refuses to start", () => {
		const run = dryRun({}, { home: (home) => mkdirSync(join(home, ".agents/skills/fixture-router"), { recursive: true }) });
		expect(run.code).toBe(1);
		expect(run.out).toContain("fixture-router is installed globally for codex");
		expect(run.files).toHaveLength(0);
	});

	test("a skill's hook in the user's codex hooks file refuses to start", () => {
		const run = dryRun({}, {
			home: (home) => {
				mkdirSync(join(home, ".codex"), { recursive: true });
				const command = `bash '${home}/.agents/skills/fixture-router/scripts/session-start.sh' --host codex`;
				writeFileSync(
					join(home, ".codex/hooks.json"),
					JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command }] }] } })
				);
			},
		});
		expect(run.code).toBe(1);
		expect(run.out).toContain("fixture-router is installed globally for codex");
	});

	test("a run whose SessionStart hook left no stamp fails as hooks did not fire", () => {
		const run = dryRun({ STUB_CODEX_NO_HOOKS: "1" });
		expect(run.out).toContain("writes-the-notes run 1/1: failed, hooks did not fire\n");
	});

	test("a codex that rejects the hook trust flag fails the run as hooks did not fire", () => {
		const run = dryRun({ STUB_CODEX_REJECT_TRUST_FLAG: "1" });
		expect(run.out).toContain("writes-the-notes run 1/1: failed, hooks did not fire: codex rejected --dangerously-bypass-hook-trust");
	});

	test("runs that never name their model are written under the --model given", () => {
		const run = dryRun({ STUB_CODEX_REJECT_TRUST_FLAG: "1" }, {}, ["--model", "gpt-given"]);
		expect(run.code).toBe(0);
		expect(run.files[0]).toStartWith("host-codex-gpt-given-");
		expect(run.result.model).toBe("gpt-given");
		expect(run.result.cases["writes-the-notes"].runs[0].error).toStartWith("hooks did not fire");
	});

	test("runs that never name their model, with no --model, write no result file and exit 1", () => {
		const run = dryRun({ STUB_CODEX_REJECT_TRUST_FLAG: "1" });
		expect(run.code).toBe(1);
		expect(run.out).toContain("no run named its model");
		expect(run.files).toHaveLength(0);
	});

	test("--help prints the usage", () => {
		const proc = Bun.spawnSync({ cmd: ["bun", "run", "eval:host", "--help"], cwd: ROOT });
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout.toString()).toContain("--host <codex|antigravity>");
	});
});
