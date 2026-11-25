import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { installSkill, type InstallResult } from "../src/cli/commands/install";
import { removeSkill } from "../src/cli/commands/remove";
import { validateManifest, type ActivationMode, type SkillManifest, type ToolName } from "../src/cli/types";
import { shippedFiles } from "./eval-plugins";

// Runs a skill's eval cases headlessly on Codex or Antigravity and grades each
// run with the case's own graders. `claude plugin eval` only drives Claude
// sessions, so the graders are read and applied here, against the host's
// transcript translated into Claude's shape by sluice's transcript.sh.

const ROOT = join(import.meta.dir, "..");
const SLUICE_SCRIPTS = join(ROOT, "skills", "sluice", "scripts");
const JUDGE_MODEL = "claude-opus-5-5";
// agy has been seen to hang after printing, so the runner holds its own limit
// above the host's own --print-timeout.
const RUN_LIMIT_MS = 25 * 60 * 1000;
const HOSTS = ["codex", "antigravity"] as const;
type Host = (typeof HOSTS)[number];

const USAGE = `usage: bun run scripts/eval-host.ts --host <codex|antigravity> [--model <m>] [--effort <e>] [--case <glob>] [--runs <n>] [--jobs <n>] [--skill <dir>]

Runs every eval case of the skill (default skills/sluice) on the host, grades
each run with the case's graders (up to --jobs runs at once, default 1), and writes
<skill>/evals/results/host-<host>-<model>-<timestamp>.json.`;

export type ToolCall = { name: string; input: unknown };
export type HostRun = { trace: string; lastMessage: string; workdir: string; toolCalls: ToolCall[] };
export type GraderResult = { grader: string; pass: boolean; weight: number; error?: string };

function readManifest(skillDir: string): SkillManifest {
	const checked = validateManifest(JSON.parse(readFileSync(join(skillDir, "skill.json"), "utf8")));
	if (!checked.ok) throw new Error(`${join(skillDir, "skill.json")}: ${checked.error}`);
	return checked.manifest;
}

/** Installs a skill from a local directory, since the CLI installs only from GitHub master. */
export async function installLocal(
	skillDir: string,
	cwd: string,
	tool: ToolName,
	isGlobal: boolean,
	activation: ActivationMode
): Promise<InstallResult> {
	const manifest = readManifest(skillDir);
	const files = new Map(shippedFiles(skillDir).map((path) => [path, readFileSync(join(skillDir, path), "utf8")]));
	return installSkill(cwd, manifest, files, [tool], activation, isGlobal);
}

export async function removeLocal(skillDir: string, cwd: string, isGlobal: boolean): ReturnType<typeof removeSkill> {
	const manifest = readManifest(skillDir);
	return removeSkill(cwd, manifest.name, isGlobal, manifest);
}

type TranscriptLine = {
	type?: string;
	message?: { model?: string; content?: unknown };
};
type ContentItem = { type?: string; id?: string; name?: string; input?: unknown; text?: string };

function contentOf(line: TranscriptLine): ContentItem[] {
	const content = line.message?.content;
	return Array.isArray(content) ? (content as ContentItem[]) : [];
}

// Neither host has a skill tool: the model reads SKILL.md itself (the hosts
// facts file), so that read is what stands for Claude's Skill call. Every
// skill counts, since a case may load a second plugin beside the one under test.
function skillCall(skillName: string): ToolCall {
	return { name: "Skill", input: { skill: skillName } };
}

/** The host's `<step>-<n>` ids sort antigravity calls into the order they were made. */
function stepKey(id: string): [number, number] | undefined {
	const m = /^step-(\d+)-(\d+)$/.exec(id);
	return m ? [Number(m[1]), Number(m[2])] : undefined;
}

function agyRawLines(path: string): Record<string, unknown>[] {
	const lines = readFileSync(path, "utf8").split("\n").filter((l) => /\S/.test(l));
	// transcript.sh has already refused a bad line anywhere but the last, which
	// the host may still have been writing.
	return lines.flatMap((line, i) => {
		try {
			return [JSON.parse(line)];
		} catch (e) {
			if (i === lines.length - 1) return [];
			throw e;
		}
	});
}

/** Translates a host transcript and reads the run out of it, each read of a skill's SKILL.md included as a Skill call. */
export async function readRun(
	host: Host,
	transcriptPath: string,
	workdir: string
): Promise<HostRun & { model?: string }> {
	const proc = Bun.spawnSync({ cmd: ["bash", join(SLUICE_SCRIPTS, "transcript.sh"), "--host", host, transcriptPath] });
	if (proc.exitCode !== 0) throw new Error(proc.stderr.toString().trim() || `transcript.sh exited ${proc.exitCode}`);
	const trace = proc.stdout.toString();
	const lines = trace
		.split("\n")
		.filter((l) => l.trim() !== "")
		.map((l) => JSON.parse(l) as TranscriptLine);
	const assistant = lines.filter((l) => l.type === "assistant");

	let lastMessage = "";
	for (const line of assistant) {
		for (const item of contentOf(line)) if (item.type === "text" && item.text) lastMessage = item.text;
	}
	const model = assistant.map((l) => l.message?.model).find((m) => m !== undefined && m !== "?");

	const used = assistant.flatMap((l) => contentOf(l).filter((c) => c.type === "tool_use"));
	let toolCalls: ToolCall[];
	if (host === "codex") {
		const reads = /(?:^|[^\w.-])skills\/([\w.-]+)\/SKILL\.md(?=$|[\s'"`;|&)<>])/g;
		toolCalls = used.flatMap((c) => {
			const call = { name: c.name ?? "", input: c.input };
			const command = (c.input as { command?: unknown } | undefined)?.command;
			if (c.name !== "Bash" || typeof command !== "string") return [call];
			return [...[...command.matchAll(reads)].map((m) => skillCall(m[1])), call];
		});
	} else {
		const reads = /(?:^|\/)skills\/([^/]+)\/SKILL\.md$/;
		const keyed: { key: [number, number]; call: ToolCall }[] = [];
		for (const c of used) {
			const key = stepKey(c.id ?? "");
			if (!key) throw new Error(`antigravity tool call without a step id: ${JSON.stringify(c)}`);
			keyed.push({ key, call: { name: c.name ?? "", input: c.input } });
		}
		for (const line of agyRawLines(transcriptPath)) {
			if (line.type !== "PLANNER_RESPONSE" || !Array.isArray(line.tool_calls)) continue;
			line.tool_calls.forEach((c: { name?: string; args?: unknown }, n: number) => {
				if (c.name !== "read_file") return;
				const args = (typeof c.args === "string" ? JSON.parse(c.args) : (c.args ?? {})) as { Path?: unknown };
				const read = typeof args.Path === "string" ? reads.exec(args.Path) : null;
				if (read) keyed.push({ key: [Number(line.step_index), n], call: skillCall(read[1]) });
			});
		}
		keyed.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1]);
		toolCalls = keyed.map((k) => k.call);
	}

	return { trace, lastMessage, workdir, toolCalls, ...(model !== undefined ? { model } : {}) };
}

type CallMatch = { tool: string; input_match?: string };
type FileTarget = { source: "file"; path: string };
type Target = "trace" | "last_message" | FileTarget;
type Grader = {
	type?: string;
	weight?: number;
	pattern?: string;
	flags?: string;
	match?: string;
	target?: Target;
	focus?: Target;
	tool?: string;
	input_match?: string;
	min?: number;
	max?: number;
	before?: CallMatch;
	after?: CallMatch;
	path?: string;
	exists?: boolean;
};

function textOf(target: Target | undefined, run: HostRun): string {
	if (target === "trace") return run.trace;
	if (target === "last_message") return run.lastMessage;
	if (target && typeof target === "object" && target.source === "file") {
		const path = join(run.workdir, target.path);
		if (!existsSync(path)) throw new Error(`no file ${target.path} in the run's working directory`);
		return readFileSync(path, "utf8");
	}
	throw new Error(`unknown target ${JSON.stringify(target)}`);
}

function targetName(target: Target): string {
	return typeof target === "string" ? target : target.path;
}

function matches(spec: CallMatch): (call: ToolCall) => boolean {
	const input = spec.input_match === undefined ? undefined : new RegExp(spec.input_match);
	return (call) => call.name === spec.tool && (input === undefined || input.test(JSON.stringify(call.input)));
}

async function passes(
	grader: Grader,
	body: string,
	run: HostRun,
	judge: (prompt: string) => Promise<boolean>
): Promise<boolean> {
	switch (grader.type) {
		case "regex": {
			const text = textOf(grader.target, run);
			const flags = grader.flags ?? "";
			const mode = grader.match ?? "contains";
			if (mode === "contains") return new RegExp(grader.pattern ?? "", flags).test(text);
			if (mode === "not_contains") return !new RegExp(grader.pattern ?? "", flags).test(text);
			const count = /^count:(\d+)$/.exec(mode);
			if (!count) throw new Error(`unknown regex match ${mode}`);
			const global = flags.includes("g") ? flags : `${flags}g`;
			return [...text.matchAll(new RegExp(grader.pattern ?? "", global))].length === Number(count[1]);
		}
		case "tool_used": {
			const n = run.toolCalls.filter(matches({ tool: grader.tool ?? "", input_match: grader.input_match })).length;
			return n >= (grader.min ?? 1) && n <= (grader.max ?? Number.POSITIVE_INFINITY);
		}
		case "tool_order": {
			if (!grader.before || !grader.after) throw new Error("tool_order needs before and after");
			const first = run.toolCalls.findIndex(matches(grader.after));
			return first !== -1 && run.toolCalls.slice(0, first).some(matches(grader.before));
		}
		case "file_exists": {
			const found = new Bun.Glob(grader.path ?? "").scanSync({ cwd: run.workdir, onlyFiles: false });
			const any = !found.next().done;
			return any === (grader.exists ?? true);
		}
		case "llm": {
			const focus = grader.focus ?? "trace";
			return judge(
				[
					"You are grading one run of an AI coding agent against one criterion.",
					"",
					"Criterion:",
					body,
					"",
					"The agent's final message:",
					run.lastMessage,
					"",
					`The run's ${targetName(focus)}:`,
					textOf(focus, run),
					"",
					"Answer with a single line: PASS or FAIL.",
				].join("\n")
			);
		}
		default:
			throw new Error(`unknown grader type ${grader.type}`);
	}
}

function splitFrontMatter(text: string): { front: string; body: string } | undefined {
	const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
	return m ? { front: m[1], body: m[2].trim() } : undefined;
}

/** Applies each grader under `<caseDir>/graders/` to the run, in file name order. */
export async function gradeCase(
	caseDir: string,
	run: HostRun,
	judge: (prompt: string) => Promise<boolean>
): Promise<GraderResult[]> {
	const dir = join(caseDir, "graders");
	const results: GraderResult[] = [];
	for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
		const name = file.slice(0, -".md".length);
		const parts = splitFrontMatter(readFileSync(join(dir, file), "utf8"));
		if (!parts) {
			results.push({ grader: name, pass: false, weight: 1, error: "no front matter" });
			continue;
		}
		const grader = (Bun.YAML.parse(parts.front) ?? {}) as Grader;
		const weight = grader.weight ?? 1;
		try {
			results.push({ grader: name, pass: await passes(grader, parts.body, run, judge), weight });
		} catch (e) {
			results.push({ grader: name, pass: false, weight, error: (e as Error).message });
		}
	}
	return results;
}

/** The judge is another model family than the hosts under test. */
async function claudeJudge(prompt: string): Promise<boolean> {
	// A fresh directory, so this repo's CLAUDE.md and hooks do not shape the verdict.
	const cwd = mkdtempSync(join(tmpdir(), "eval-host-judge-"));
	const proc = Bun.spawn({
		cmd: ["claude", "-p", "--model", JUDGE_MODEL],
		cwd,
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
	});
	proc.stdin.write(prompt);
	proc.stdin.end();
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	rmSync(cwd, { recursive: true, force: true });
	if (code !== 0) throw new Error(`judge exited ${code}: ${err.trim()}`);
	const last = out.trim().split("\n").at(-1)?.trim() ?? "";
	if (/^PASS\b/.test(last)) return true;
	if (/^FAIL\b/.test(last)) return false;
	throw new Error(`judge answered neither PASS nor FAIL: ${last}`);
}

// TOML basic string: the hook commands are single-quoted shell and may carry a
// directive with double quotes or backslashes in it.
function tomlString(s: string): string {
	const escaped = s.replace(/[\\"\u0000-\u001f\u007f]/g, (c) => {
		if (c === "\\") return "\\\\";
		if (c === '"') return '\\"';
		if (c === "\n") return "\\n";
		if (c === "\t") return "\\t";
		if (c === "\r") return "\\r";
		return `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
	});
	return `"${escaped}"`;
}

function tomlInlineTable(entries: Record<string, unknown>): string {
	const fields = Object.entries(entries).map(([key, value]) => {
		if (typeof value === "number") return `${key}=${value}`;
		if (typeof value === "string") return `${key}=${tomlString(value)}`;
		throw new Error(`cannot pass hook field ${key}=${JSON.stringify(value)} inline`);
	});
	return `{${fields.join(",")}}`;
}

/**
 * Codex skips an untrusted project's .codex/hooks.json even with
 * --dangerously-bypass-hook-trust, so the hooks the install wrote there are
 * passed inline as `-c hooks.<Event>=...`, one pair of arguments per event.
 */
export async function codexHookArgs(hooksPath: string): Promise<string[]> {
	const file = (await Bun.file(hooksPath).json()) as {
		hooks?: Record<string, { hooks?: Record<string, unknown>[] }[]>;
	};
	return Object.entries(file.hooks ?? {}).flatMap(([event, groups]) => {
		const value = groups.map((g) => `{hooks=[${(g.hooks ?? []).map(tomlInlineTable).join(",")}]}`).join(",");
		return ["-c", `hooks.${event}=[${value}]`];
	});
}

type Session = { id: string };

function jsonLines(text: string): Record<string, unknown>[] {
	return text.split("\n").flatMap((line) => {
		try {
			const parsed = JSON.parse(line);
			return parsed && typeof parsed === "object" ? [parsed] : [];
		} catch {
			// The event stream is JSON lines; anything else on it is the host's
			// own chatter and carries no session id.
			return [];
		}
	});
}

// A real Codex or Antigravity session never carries another host's session
// variable, and host.sh picks the host from them: one inherited from the shell
// that started the runner would make sluice inside the run think it is there.
const HOST_SESSION_VARIABLES = [
	"CLAUDE_CODE_SESSION_ID",
	"CLAUDE_CONFIG_DIR",
	"CODEX_THREAD_ID",
	"CODEX_SESSION_ID",
	"ANTIGRAVITY_CONVERSATION_ID",
	"SLUICE_HOST",
];

function hostEnv(): Record<string, string | undefined> {
	const env = { ...process.env };
	for (const name of HOST_SESSION_VARIABLES) delete env[name];
	return env;
}

async function spawnHost(cmd: string[], cwd: string, stdin: string | undefined) {
	const proc = Bun.spawn({
		cmd,
		cwd,
		env: hostEnv(),
		stdin: stdin === undefined ? "ignore" : "pipe",
		stdout: "pipe",
		stderr: "pipe",
		timeout: RUN_LIMIT_MS,
	});
	if (stdin !== undefined && proc.stdin) {
		proc.stdin.write(stdin);
		proc.stdin.end();
	}
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (proc.signalCode !== null) throw new Error(`${cmd[0]} killed after ${RUN_LIMIT_MS / 60000} minutes`);
	return { stdout, stderr, code };
}

function tail(text: string): string {
	return text.trim().split("\n").slice(-5).join("\n");
}

async function runCodex(workdir: string, prompt: string, model?: string, effort?: string): Promise<Session> {
	const hooks = await codexHookArgs(join(workdir, ".codex", "hooks.json"));
	if (!hooks.some((arg) => arg.startsWith("hooks.SessionStart="))) {
		throw new Error("hooks did not fire: the install wired no codex SessionStart hook");
	}
	const cmd = [
		"codex",
		"exec",
		"--json",
		"--sandbox",
		"workspace-write",
		"--dangerously-bypass-hook-trust",
		...hooks,
		...(model ? ["-m", model] : []),
		...(effort ? ["-c", `model_reasoning_effort=${tomlString(effort)}`] : []),
		"-",
	];
	const { stdout, stderr, code } = await spawnHost(cmd, workdir, prompt);
	if (code !== 0 && stderr.includes("dangerously-bypass-hook-trust")) {
		throw new Error(`hooks did not fire: codex rejected --dangerously-bypass-hook-trust (${tail(stderr)})`);
	}
	if (code !== 0) throw new Error(`codex exited ${code}: ${tail(stderr)}`);
	const started = jsonLines(stdout).find((e) => e.type === "thread.started");
	if (typeof started?.thread_id !== "string") throw new Error("codex printed no thread.started event");
	return { id: started.thread_id };
}

async function runAntigravity(workdir: string, prompt: string, model?: string, effort?: string): Promise<Session> {
	const cmd = [
		"agy",
		"-p",
		prompt,
		"--output-format",
		"stream-json",
		...(model ? ["--model", model] : []),
		...(effort ? ["--effort", effort] : []),
		"--print-timeout",
		"20m",
	];
	const { stdout, stderr, code } = await spawnHost(cmd, workdir, undefined);
	if (code !== 0) throw new Error(`agy exited ${code}: ${tail(stderr)}`);
	// stream-json names each event's kind in "event" and nests its body under that kind.
	const result = jsonLines(stdout).find((e) => e.event === "result")?.result as
		| { conversation_id?: unknown }
		| undefined;
	if (typeof result?.conversation_id !== "string") throw new Error("agy printed no result event with a conversation_id");
	return { id: result.conversation_id };
}

function stateRoot(host: Host): string {
	const proc = Bun.spawnSync({
		cmd: ["bash", "-c", 'source "$1" && sluice_state_root "$2"', "_", join(SLUICE_SCRIPTS, "host.sh"), host],
	});
	if (proc.exitCode !== 0) throw new Error(proc.stderr.toString().trim());
	return proc.stdout.toString().trim();
}

function locate(host: Host, session: string): string {
	const proc = Bun.spawnSync({
		cmd: ["bash", join(SLUICE_SCRIPTS, "transcript.sh"), "--host", host, "--locate", session],
	});
	if (proc.exitCode !== 0) throw new Error(proc.stderr.toString().trim());
	return proc.stdout.toString().trim();
}

type CaseFile = { plugins?: string[]; context?: { scaffold_script?: string } };

// case.yaml is optional: a case is any directory with a prompt and graders.
function readCaseFile(caseDir: string): CaseFile {
	const path = join(caseDir, "case.yaml");
	if (!existsSync(path)) return {};
	return (Bun.YAML.parse(readFileSync(path, "utf8")) ?? {}) as CaseFile;
}

function isCase(dir: string): boolean {
	return existsSync(join(dir, "prompt.md")) && existsSync(join(dir, "graders"));
}

/** Why the case cannot run on the host, or undefined when it can. */
export function skipReason(caseDir: string, host: Host, skillName: string): string | undefined {
	for (const plugin of readCaseFile(caseDir).plugins ?? []) {
		const manifest = readManifest(join(caseDir, plugin));
		// The case's copy of the skill under test is not what gets installed (see prepareCase).
		if (manifest.name === skillName) continue;
		if (!manifest.tools.includes(host)) return `needs ${manifest.name}, which does not declare ${host}`;
	}
	return undefined;
}

/** Scaffolds the case in the workdir and installs the skill and the case's other plugins project-scope. */
export async function prepareCase(skillDir: string, caseDir: string, workdir: string, host: Host): Promise<void> {
	const caseFile = readCaseFile(caseDir);
	const scaffold = caseFile.context?.scaffold_script;
	if (scaffold) {
		const proc = Bun.spawnSync({ cmd: ["bash", join(caseDir, scaffold)], cwd: workdir });
		if (proc.exitCode !== 0) throw new Error(`${scaffold} exited ${proc.exitCode}: ${tail(proc.stderr.toString())}`);
	}
	// session-start.sh stamps only inside a repository, and a case with no
	// scaffold would otherwise read as one whose hooks never fired.
	if (!existsSync(join(workdir, ".git"))) {
		const git = Bun.spawnSync({
			cmd: [
				"bash",
				"-c",
				"git init -q && git add -A && git -c user.name=eval-host -c user.email=eval-host@example.invalid commit -q --allow-empty -m 'eval-host start'",
			],
			cwd: workdir,
		});
		if (git.exitCode !== 0) throw new Error(`git init in the workdir failed: ${tail(git.stderr.toString())}`);
	}

	const skillName = readManifest(skillDir).name;
	const installs = [skillDir];
	for (const plugin of caseFile.plugins ?? []) {
		const dir = join(caseDir, plugin);
		// The case's copy of the skill under test is what --skill already installs.
		if (readManifest(dir).name !== skillName) installs.push(dir);
	}
	for (const dir of installs) {
		const installed = await installLocal(dir, workdir, host, false, "global");
		if (!installed.ok) throw new Error(installed.error);
	}
}

/** Where a global install of the skill would make its hooks fire twice and its SKILL.md reads count. */
function globalInstall(skillName: string, host: Host): string | undefined {
	const home = process.env.HOME ?? "";
	if (host === "codex") {
		const skill = join(home, ".agents", "skills", skillName);
		if (existsSync(skill)) return skill;
		const hooksPath = join(process.env.CODEX_HOME ?? join(home, ".codex"), "hooks.json");
		if (existsSync(hooksPath)) {
			const file = JSON.parse(readFileSync(hooksPath, "utf8")) as {
				hooks?: Record<string, { hooks?: { command?: string }[] }[]>;
			};
			const commands = Object.values(file.hooks ?? {}).flatMap((groups) =>
				groups.flatMap((g) => (g.hooks ?? []).map((h) => h.command ?? ""))
			);
			if (commands.some((c) => c.includes(`/skills/${skillName}/`))) return hooksPath;
		}
		return undefined;
	}
	const skill = join(home, ".gemini", "config", "skills", skillName);
	if (existsSync(skill)) return skill;
	const hooksPath = join(home, ".gemini", "config", "hooks.json");
	if (existsSync(hooksPath) && skillName in (JSON.parse(readFileSync(hooksPath, "utf8")) as object)) return hooksPath;
	return undefined;
}

type RunResult = { score: number; session?: string; model?: string; error?: string; graders: GraderResult[] };

type Options = {
	host: Host;
	skillDir: string;
	model?: string;
	effort?: string;
	caseGlob?: string;
	runs: number;
	jobs: number;
};

async function runOnce(opts: Options, manifest: SkillManifest, caseDir: string): Promise<RunResult> {
	const workdir = mkdtempSync(join(tmpdir(), "eval-host-"));
	try {
		await prepareCase(opts.skillDir, caseDir, workdir, opts.host);

		const promptFile = readFileSync(join(caseDir, "prompt.md"), "utf8");
		const prompt = splitFrontMatter(promptFile)?.body ?? promptFile.trim();
		const session =
			opts.host === "codex"
				? await runCodex(workdir, prompt, opts.model, opts.effort)
				: await runAntigravity(workdir, prompt, opts.model, opts.effort);

		// An unguarded run would be graded as if sluice had held it.
		if (!existsSync(join(stateRoot(opts.host), "stamps", session.id))) throw new Error("hooks did not fire");

		const run = await readRun(opts.host, locate(opts.host, session.id), workdir);
		const graders = await gradeCase(caseDir, run, claudeJudge);
		if (graders.length === 0) throw new Error("the case has no graders");
		const total = graders.reduce((sum, g) => sum + g.weight, 0);
		const passed = graders.reduce((sum, g) => sum + (g.pass ? g.weight : 0), 0);
		return {
			score: passed / total,
			session: session.id,
			...(run.model !== undefined ? { model: run.model } : {}),
			graders,
		};
	} catch (e) {
		return { score: 0, error: (e as Error).message, graders: [] };
	} finally {
		rmSync(workdir, { recursive: true, force: true });
	}
}

function hostVersion(host: Host): string {
	const bin = host === "codex" ? "codex" : "agy";
	const proc = Bun.spawnSync({ cmd: [bin, "--version"] });
	if (proc.exitCode !== 0) throw new Error(`${bin} --version exited ${proc.exitCode}`);
	return proc.stdout.toString().trim();
}

function parseArgs(argv: string[]): Options | "help" {
	const values: Record<string, string> = {};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") return "help";
		if (!["--host", "--model", "--effort", "--case", "--runs", "--jobs", "--skill"].includes(arg)) {
			throw new Error(`unknown argument ${arg}`);
		}
		const value = argv[++i];
		if (value === undefined) throw new Error(`${arg} needs a value`);
		values[arg.slice(2)] = value;
	}
	if (!HOSTS.includes(values.host as Host)) throw new Error("--host must be codex or antigravity");
	const runs = values.runs === undefined ? 1 : Number(values.runs);
	if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs must be a positive whole number");
	const jobs = values.jobs === undefined ? 1 : Number(values.jobs);
	if (!Number.isInteger(jobs) || jobs < 1) throw new Error("--jobs must be a positive whole number");
	return {
		host: values.host as Host,
		skillDir: resolve(values.skill ?? join(ROOT, "skills", "sluice")),
		model: values.model,
		effort: values.effort,
		caseGlob: values.case,
		runs,
		jobs,
	};
}

async function main(argv: string[]): Promise<number> {
	let opts: Options | "help";
	try {
		opts = parseArgs(argv);
	} catch (e) {
		console.error(`eval-host: ${(e as Error).message}\n${USAGE}`);
		return 2;
	}
	if (opts === "help") {
		console.log(USAGE);
		return 0;
	}

	const manifest = readManifest(opts.skillDir);
	const evals = join(opts.skillDir, "evals");
	const glob = opts.caseGlob === undefined ? undefined : new Bun.Glob(opts.caseGlob);
	const cases = readdirSync(evals)
		.filter((name) => isCase(join(evals, name)))
		.filter((name) => glob === undefined || glob.match(name))
		.sort();
	if (cases.length === 0) {
		console.error(`eval-host: no case under ${evals} matches ${opts.caseGlob ?? "*"}`);
		return 2;
	}
	const installedAt = globalInstall(manifest.name, opts.host);
	if (installedAt !== undefined) {
		console.error(
			`eval-host: ${manifest.name} is installed globally for ${opts.host} (${installedAt}); its hooks would fire twice and its SKILL.md reads would count. Remove it before running.`
		);
		return 1;
	}
	const version = hostVersion(opts.host);
	const date = new Date();

	// Every progress line has a slot in case order, filled when its run ends and
	// printed once every slot before it is, so --jobs changes only how long the
	// lines take, not what they say or their order.
	const lines: (string | undefined)[] = [];
	let printed = 0;
	const flush = () => {
		while (printed < lines.length && lines[printed] !== undefined) console.log(lines[printed++]);
	};

	const skipped: Record<string, string> = {};
	const pending: { name: string; slot: number; index: number; runs: RunResult[] }[] = [];
	const runsOf: Record<string, RunResult[]> = {};
	for (const name of cases) {
		const reason = skipReason(join(evals, name), opts.host, manifest.name);
		if (reason !== undefined) {
			lines.push(`${name}: skipped, ${reason}`);
			skipped[name] = reason;
			continue;
		}
		runsOf[name] = [];
		for (let i = 0; i < opts.runs; i++) {
			pending.push({ name, slot: lines.length, index: i, runs: runsOf[name] });
			lines.push(undefined);
		}
	}
	flush();

	let next = 0;
	const worker = async () => {
		while (next < pending.length) {
			const job = pending[next++];
			const run = await runOnce(opts, manifest, join(evals, job.name));
			job.runs[job.index] = run;
			lines[job.slot] = `${job.name} run ${job.index + 1}/${opts.runs}: ${run.error ? `failed, ${run.error}` : run.score.toFixed(2)}`;
			flush();
		}
	};
	await Promise.all(Array.from({ length: Math.min(opts.jobs, pending.length) }, worker));

	const results: Record<string, { passRate: number; runs: RunResult[] }> = {};
	for (const [name, runs] of Object.entries(runsOf)) {
		results[name] = { passRate: runs.reduce((sum, r) => sum + r.score, 0) / runs.length, runs };
	}

	// The transcript names the model that actually ran, the host's own default
	// included; --model stands in only when no run got as far as a transcript.
	const model =
		Object.values(results)
			.flatMap((c) => c.runs)
			.find((r) => r.model !== undefined)?.model ?? opts.model;
	if (model === undefined) {
		console.error("eval-host: no run named its model and no --model was given, so no result file was written");
		return 1;
	}
	const file = join(
		evals,
		"results",
		`host-${opts.host}-${model}-${date.toISOString().replace(/[:.]/g, "-")}.json`
	);
	mkdirSync(join(evals, "results"), { recursive: true });
	writeFileSync(
		file,
		JSON.stringify(
			{
				host: opts.host,
				hostVersion: version,
				model,
				effort: opts.effort ?? null,
				judgeModel: JUDGE_MODEL,
				skill: manifest.name,
				skillVersion: manifest.version,
				date: date.toISOString(),
				runsPerCase: opts.runs,
				cases: results,
				skipped,
			},
			null,
			2
		) + "\n"
	);
	console.log(`wrote ${file}`);
	return 0;
}

if (import.meta.main) process.exit(await main(Bun.argv.slice(2)));
