import { test, expect, beforeEach, afterEach } from "bun:test";
import { antigravityAdapter, wireAntigravityHooks, wireAntigravityStatusLine } from "../../src/cli/adapters/antigravity";
import { existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SkillManifest, ToolInstallConfig } from "../../src/cli/types";

const TMP = join(import.meta.dir, ".tmp-antigravity");

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const manifestWith = (block: ToolInstallConfig): SkillManifest => ({
  name: "x",
  version: "1.0.0",
  description: "Skill directory",
  author: "iceinvein",
  type: "prompt",
  tools: ["antigravity"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["bin", "references", "install.sh", "uninstall.sh"] },
  install: { antigravity: block },
});

const skillManifest = manifestWith({
  prompt: ".agents/skills/x/SKILL.md",
  bundleRoot: ".agents/skills/x",
  postinstall: "install.sh",
  postremove: "uninstall.sh",
});

// The scripts write their markers through a relative path, so a marker lands
// one level above the bundle only when the script runs with bundleRoot as cwd.
const skillFiles = () =>
  new Map<string, string>([
    ["SKILL.md", "# X skill"],
    ["install.sh", "#!/usr/bin/env bash\ntouch ../installed.marker\n"],
    ["uninstall.sh", "#!/usr/bin/env bash\ntouch ../removed.marker\n"],
    ["bin/tool", "#!/usr/bin/env bash\necho tool\n"],
    ["references/a.md", "# Reference A"],
  ]);

test("install writes an antigravity skill's prompt into its skill directory", async () => {
  await antigravityAdapter.install(TMP, skillManifest, skillFiles());
  expect(readFileSync(join(TMP, ".agents/skills/x/SKILL.md"), "utf-8")).toBe("# X skill");
});

test("install writes an antigravity skill's bundle and returns every written path", async () => {
  const installed = await antigravityAdapter.install(TMP, skillManifest, skillFiles());
  expect(readFileSync(join(TMP, ".agents/skills/x/references/a.md"), "utf-8")).toBe("# Reference A");
  expect([...installed].sort()).toEqual([
    ".agents/skills/x/SKILL.md",
    ".agents/skills/x/bin/tool",
    ".agents/skills/x/install.sh",
    ".agents/skills/x/references/a.md",
    ".agents/skills/x/uninstall.sh",
  ]);
});

test("install runs an antigravity skill's postinstall from its bundleRoot", async () => {
  await antigravityAdapter.install(TMP, skillManifest, skillFiles());
  expect(existsSync(join(TMP, ".agents/skills/installed.marker"))).toBe(true);
});

test("remove runs an antigravity skill's postremove from its bundleRoot", async () => {
  const installed = await antigravityAdapter.install(TMP, skillManifest, skillFiles());
  await antigravityAdapter.remove(TMP, skillManifest, installed);
  expect(existsSync(join(TMP, ".agents/skills/removed.marker"))).toBe(true);
});

test("remove deletes an antigravity skill's directory", async () => {
  const installed = await antigravityAdapter.install(TMP, skillManifest, skillFiles());
  await antigravityAdapter.remove(TMP, skillManifest, installed);
  expect(existsSync(join(TMP, ".agents/skills/x"))).toBe(false);
});

test("remove of a prompt-only antigravity skill leaves the shared skills directory standing", async () => {
  const manifest = manifestWith({ prompt: ".agents/skills/x/SKILL.md" });
  const installed = await antigravityAdapter.install(TMP, manifest, skillFiles());
  await antigravityAdapter.remove(TMP, manifest, installed);
  expect(existsSync(join(TMP, ".agents/skills/x"))).toBe(false);
  expect(existsSync(join(TMP, ".agents/skills"))).toBe(true);
});

test("install rejects an antigravity block that declares mcpServers", async () => {
  const manifest = manifestWith({
    prompt: ".agents/skills/x/SKILL.md",
    mcpServers: { x: { command: "npx", args: ["x"] } },
  });
  await expect(antigravityAdapter.install(TMP, manifest, skillFiles())).rejects.toThrow("mcpServers");
});

test("install rejects an antigravity block that sets append", async () => {
  const manifest = manifestWith({ prompt: "AGENTS.md", append: true });
  await expect(antigravityAdapter.install(TMP, manifest, skillFiles())).rejects.toThrow("append");
});

// A manifest as installSkill hands it over: the antigravity block already
// resolved, so a global install's bundleRoot is the `global` override's.
const hookedManifest = (bundleRoot: string, name = "sluice"): SkillManifest => ({
  name,
  version: "1.0.0",
  description: "Skill directory",
  author: "iceinvein",
  type: "prompt",
  tools: ["antigravity"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["scripts"] },
  activation: {
    modes: ["session", "global"],
    default: "global",
    claudeHookDirective: "Use sluice's router",
    hooks: {
      sessionStart: "scripts/session-start.sh",
      stop: "scripts/stop-guard.sh",
      statusline: "scripts/statusline-command.sh",
    },
  },
  install: { antigravity: { prompt: `${bundleRoot}/SKILL.md`, bundleRoot } },
});

const globalManifest = hookedManifest(".gemini/config/skills/sluice");
const projectManifest = hookedManifest(".agents/skills/sluice");

const hookedFiles = () =>
  new Map<string, string>([
    ["SKILL.md", "# sluice"],
    ["scripts/session-start.sh", "#!/usr/bin/env bash\n"],
    ["scripts/stop-guard.sh", "#!/usr/bin/env bash\n"],
    ["scripts/statusline-command.sh", "#!/usr/bin/env bash\n"],
  ]);

const orcaGroup = {
  SessionStart: [{ type: "command", command: "orca-hook session-start", timeout: 5 }],
  Stop: [{ type: "command", command: "orca-hook stop", timeout: 5 }],
  PreToolUse: [{ type: "command", command: "orca-hook pre-tool-use", timeout: 5 }],
};

const readJson = (path: string) => JSON.parse(readFileSync(join(TMP, path), "utf-8"));
const writeJson = (path: string, value: unknown) => {
  mkdirSync(join(TMP, dirname(path)), { recursive: true });
  writeFileSync(join(TMP, path), JSON.stringify(value, null, 2));
};

const GLOBAL_HOOKS = ".gemini/config/hooks.json";
const PROJECT_HOOKS = ".agents/hooks.json";
const SETTINGS = ".gemini/antigravity-cli/settings.json";

test("a global install writes the sluice hook group beside a foreign group and leaves that group intact", async () => {
  writeJson(GLOBAL_HOOKS, { "orca-status": orcaGroup });
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global");
  const bundle = join(TMP, ".gemini/config/skills/sluice");
  expect(readJson(GLOBAL_HOOKS)).toEqual({
    "orca-status": orcaGroup,
    sluice: {
      SessionStart: [
        {
          type: "command",
          command: `if [ -f '${bundle}/scripts/session-start.sh' ]; then bash '${bundle}/scripts/session-start.sh' --host antigravity --directive 'Use sluice'\\''s router'; fi`,
          timeout: 10,
        },
      ],
      Stop: [
        {
          type: "command",
          command: `if [ -f '${bundle}/scripts/stop-guard.sh' ]; then bash '${bundle}/scripts/stop-guard.sh' --host antigravity; fi`,
          timeout: 10,
        },
      ],
    },
  });
});

test("a global install with the statusline opt-in claims an absent status line for the bundle's statusline script", async () => {
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global", true, { statusline: true });
  const bundle = join(TMP, ".gemini/config/skills/sluice");
  expect(readJson(SETTINGS).statusLine).toEqual({
    type: "command",
    command: `if [ -f '${bundle}/scripts/statusline-command.sh' ]; then bash '${bundle}/scripts/statusline-command.sh'; fi`,
  });
});

test("a global install without the statusline opt-in claims no status line", async () => {
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global");
  expect(existsSync(join(TMP, SETTINGS))).toBe(false);
});

test("a global install with the statusline opt-out gives back the status line it claimed", async () => {
  writeJson(SETTINGS, { theme: "dark" });
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global", true, { statusline: true });
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global", true, { statusline: false });
  expect(readJson(SETTINGS)).toEqual({ theme: "dark" });
});

test("a project install writes its hooks into the project's .agents/hooks.json and no status line", async () => {
  await antigravityAdapter.install(TMP, projectManifest, hookedFiles(), "global");
  const bundle = join(TMP, ".agents/skills/sluice");
  expect(readJson(PROJECT_HOOKS)).toEqual({
    sluice: {
      SessionStart: [
        {
          type: "command",
          command: `if [ -f '${bundle}/scripts/session-start.sh' ]; then bash '${bundle}/scripts/session-start.sh' --host antigravity --directive 'Use sluice'\\''s router'; fi`,
          timeout: 10,
        },
      ],
      Stop: [
        {
          type: "command",
          command: `if [ -f '${bundle}/scripts/stop-guard.sh' ]; then bash '${bundle}/scripts/stop-guard.sh' --host antigravity; fi`,
          timeout: 10,
        },
      ],
    },
  });
  expect(existsSync(join(TMP, GLOBAL_HOOKS))).toBe(false);
  expect(existsSync(join(TMP, SETTINGS))).toBe(false);
});

test("remove of a project install takes the group out of .agents/hooks.json", async () => {
  writeJson(PROJECT_HOOKS, { "orca-status": orcaGroup });
  const installed = await antigravityAdapter.install(TMP, projectManifest, hookedFiles(), "global");
  await antigravityAdapter.remove(TMP, projectManifest, installed);
  expect(readJson(PROJECT_HOOKS)).toEqual({ "orca-status": orcaGroup });
});

test("the hook group is named for the skill, not for the directory its bundle sits in", async () => {
  await antigravityAdapter.install(TMP, hookedManifest(".agents/skills/sluice-dev", "sluice"), hookedFiles(), "global");
  expect(Object.keys(readJson(PROJECT_HOOKS))).toEqual(["sluice"]);
});

test("wiring with neither a sessionStart nor a stop script drops a stale group of that name", async () => {
  writeJson(PROJECT_HOOKS, { "orca-status": orcaGroup, sluice: orcaGroup });
  await wireAntigravityHooks(join(TMP, PROJECT_HOOKS), "sluice", join(TMP, ".agents/skills/sluice"), "Use sluice", {});
  expect(readJson(PROJECT_HOOKS)).toEqual({ "orca-status": orcaGroup });
});

test("a session-mode install wires no hooks and no status line", async () => {
  await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "session");
  expect(existsSync(join(TMP, GLOBAL_HOOKS))).toBe(false);
  expect(existsSync(join(TMP, SETTINGS))).toBe(false);
});

test("the hooks and settings files are not among the installed paths", async () => {
  const installed = await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global");
  expect(installed.filter((p) => !p.startsWith(".gemini/config/skills/sluice/"))).toEqual([]);
});

test("wiring with neither a sessionStart nor a stop script creates no hooks file", async () => {
  await wireAntigravityHooks(join(TMP, PROJECT_HOOKS), "sluice", join(TMP, ".agents/skills/sluice"), "Use sluice", {});
  expect(existsSync(join(TMP, PROJECT_HOOKS))).toBe(false);
});

test("wiring with neither a sessionStart nor a stop script leaves a file without that group untouched", async () => {
  writeFileSync(join(TMP, "hooks.json"), '{"orca-status":{}}');
  await wireAntigravityHooks(join(TMP, "hooks.json"), "sluice", join(TMP, ".agents/skills/sluice"), "Use sluice", {});
  expect(readFileSync(join(TMP, "hooks.json"), "utf-8")).toBe('{"orca-status":{}}');
});

test("wireAntigravityStatusLine claims a status line set to null", async () => {
  writeJson(SETTINGS, { statusLine: null, theme: "dark" });
  const claimed = await wireAntigravityStatusLine(join(TMP, SETTINGS), "bash /x/status.sh");
  expect(claimed).toBe(true);
  expect(readJson(SETTINGS)).toEqual({ statusLine: { type: "command", command: "bash /x/status.sh" }, theme: "dark" });
});

test("wireAntigravityStatusLine leaves a foreign status line alone", async () => {
  const foreign = { type: "command", command: "bash /home/me/my-status.sh" };
  writeJson(SETTINGS, { statusLine: foreign });
  const claimed = await wireAntigravityStatusLine(join(TMP, SETTINGS), "bash /x/status.sh");
  expect(claimed).toBe(false);
  expect(readJson(SETTINGS)).toEqual({ statusLine: foreign });
});

test("remove takes out the sluice group and our status line and keeps the foreign group", async () => {
  writeJson(GLOBAL_HOOKS, { "orca-status": orcaGroup });
  writeJson(SETTINGS, { theme: "dark" });
  const installed = await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global", true, { statusline: true });
  expect(readJson(SETTINGS).statusLine).toBeDefined();
  await antigravityAdapter.remove(TMP, globalManifest, installed);
  expect(readJson(GLOBAL_HOOKS)).toEqual({ "orca-status": orcaGroup });
  expect(readJson(SETTINGS)).toEqual({ theme: "dark" });
});

test("remove leaves a foreign status line in place", async () => {
  const foreign = { type: "command", command: "bash /home/me/my-status.sh" };
  writeJson(SETTINGS, { statusLine: foreign });
  const installed = await antigravityAdapter.install(TMP, globalManifest, hookedFiles(), "global", true, { statusline: true });
  await antigravityAdapter.remove(TMP, globalManifest, installed);
  expect(readJson(SETTINGS)).toEqual({ statusLine: foreign });
});
