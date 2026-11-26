// tests/commands/install.test.ts
import { test, expect, beforeEach, afterEach } from "bun:test";
import { installSkill } from "../../src/cli/commands/install";
import { readLockfile } from "../../src/cli/lockfile";
import type { SkillManifest } from "../../src/cli/types";
import { mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const TMP = join(import.meta.dir, ".tmp-install");

beforeEach(() => {
  mkdirSync(join(TMP, ".claude"), { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const sluiceLike: SkillManifest = {
  name: "sluice",
  version: "1.0.0",
  description: "Routes work",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  install: { claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" } },
  activation: {
    modes: ["session", "global"],
    default: "global",
    claudeStatuslineScript: "scripts/statusline-command.sh",
    claudeEnv: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" },
  },
};
const sluiceFiles = () => new Map([["SKILL.md", "# sluice"]]);
const settingsAt = (root: string) => join(root, ".claude/settings.json");
const readSettings = async (root: string) => Bun.file(settingsAt(root)).json();

test("installSkill installs prompt skill to detected tool", async () => {
  const manifest = {
    name: "design-review",
    version: "1.0.0",
    description: "Design review",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["claude" as const],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/design-review/SKILL.md" },
    },
  };
  const files = new Map([["SKILL.md", "# Design Review"]]);

  const result = await installSkill(TMP, manifest, files, ["claude"], undefined, false);

  expect(result.ok).toBe(true);
  const content = readFileSync(join(TMP, ".claude/skills/design-review/SKILL.md"), "utf-8");
  expect(content).toBe("# Design Review");

  const lock = await readLockfile(TMP);
  expect(lock.skills["design-review"]).toBeDefined();
  expect(lock.skills["design-review"].tools.claude).toBeDefined();
});

test("installSkill skips tools not in manifest", async () => {
  const manifest = {
    name: "design-review",
    version: "1.0.0",
    description: "Design review",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["claude" as const],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/design-review/SKILL.md" },
    },
  };
  const files = new Map([["SKILL.md", "# Design Review"]]);

  const result = await installSkill(TMP, manifest, files, ["claude", "cursor"], undefined, false);

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.installed.claude).toBeDefined();
    expect(result.skipped).toContain("cursor");
  }
});

test("installSkill returns error when no compatible tools", async () => {
  const manifest = {
    name: "design-review",
    version: "1.0.0",
    description: "Design review",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["cursor" as const],
    files: { prompt: "SKILL.md" },
    install: {
      cursor: { prompt: ".cursor/rules/design-review.mdc" },
    },
  };
  const files = new Map([["SKILL.md", "# Design Review"]]);

  const result = await installSkill(TMP, manifest, files, ["claude"], undefined, false);

  expect(result.ok).toBe(false);
});

test("installSkill persists activation mode in lockfile and wires hook", async () => {
  const manifest = {
    name: "terse",
    version: "1.0.0",
    description: "Terse",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["claude" as const],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/terse/SKILL.md" },
    },
    activation: {
      modes: ["session" as const, "global" as const],
      default: "session" as const,
      claudeHookDirective: "Activate terse skill at tight level for this session.",
    },
  };
  const files = new Map([["SKILL.md", "# Terse"]]);

  const result = await installSkill(TMP, manifest, files, ["claude"], "global", false);
  expect(result.ok).toBe(true);

  const lock = await readLockfile(TMP);
  expect(lock.skills["terse"].tools.claude?.activation).toBe("global");

  const settings = await Bun.file(join(TMP, ".claude/settings.json")).json();
  expect(settings.hooks.SessionStart[0].hooks[0].command).toContain("Activate terse skill");
});

test("installSkill omits activation from lockfile when not specified", async () => {
  const manifest = {
    name: "terse",
    version: "1.0.0",
    description: "Terse",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["claude" as const],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/terse/SKILL.md" },
    },
    activation: {
      modes: ["session" as const, "global" as const],
      default: "session" as const,
      claudeHookDirective: "Activate terse skill at tight level for this session.",
    },
  };
  const files = new Map([["SKILL.md", "# Terse"]]);

  const result = await installSkill(TMP, manifest, files, ["claude"], undefined, false);
  expect(result.ok).toBe(true);

  const lock = await readLockfile(TMP);
  expect(lock.skills["terse"].tools.claude?.activation).toBeUndefined();
});

const globalPathsManifest: SkillManifest = {
  name: "x",
  version: "1.0.0",
  description: "x",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  install: {
    claude: {
      prompt: ".claude/skills/x/SKILL.md",
      bundleRoot: ".claude/skills/x",
      global: { prompt: ".alt/skills/x/SKILL.md", bundleRoot: ".alt/skills/x" },
    },
  },
};

test("installSkill writes under the global paths and records them in the lockfile for a global install", async () => {
  const result = await installSkill(TMP, globalPathsManifest, new Map([["SKILL.md", "# X"]]), ["claude"], undefined, true);

  expect(result.ok).toBe(true);
  expect(readFileSync(join(TMP, ".alt/skills/x/SKILL.md"), "utf-8")).toBe("# X");
  expect(existsSync(join(TMP, ".claude/skills/x"))).toBe(false);
  const lock = await readLockfile(TMP);
  expect(lock.skills["x"].tools.claude?.files).toEqual([".alt/skills/x/SKILL.md"]);
});

test("installSkill writes under the project paths for a project install", async () => {
  const result = await installSkill(TMP, globalPathsManifest, new Map([["SKILL.md", "# X"]]), ["claude"], undefined, false);

  expect(result.ok).toBe(true);
  expect(readFileSync(join(TMP, ".claude/skills/x/SKILL.md"), "utf-8")).toBe("# X");
  expect(existsSync(join(TMP, ".alt"))).toBe(false);
});

test("installSkill for claude then codex keeps each tool's record with its own files", async () => {
  const manifest: SkillManifest = {
    name: "y",
    version: "1.0.0",
    description: "y",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude", "codex"],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/y/SKILL.md" },
      codex: { prompt: ".agents/skills/y/SKILL.md" },
    },
  };
  const files = new Map([["SKILL.md", "# Y"]]);

  await installSkill(TMP, manifest, files, ["claude"], undefined, false);
  await installSkill(TMP, manifest, files, ["codex"], undefined, false);

  const lock = await readLockfile(TMP);
  expect(lock.skills["y"].tools).toEqual({
    claude: { version: "1.0.0", files: [".claude/skills/y/SKILL.md"] },
    codex: { version: "1.0.0", files: [".agents/skills/y/SKILL.md"] },
  });
});

test("installSkill records the statusline opt-in in the lockfile", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: true });
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBe(true);
});

test("installSkill without the statusline opt-in records none and claims no slot", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBeUndefined();
  expect((await readSettings(TMP)).statusLine).toBeUndefined();
});

test("installing again without --statusline keeps the recorded opt-in", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: true });
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBe(true);
});

test("installing again with the opt-out gives the slot back and drops the recorded opt-in", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ theme: "dark" }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: true });
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: false });
  expect((await readSettings(TMP)).statusLine).toBeUndefined();
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBeUndefined();
});

test("the opt-out leaves a statusline someone else configured alone", async () => {
  const theirs = { type: "command", command: "bash ~/my-status.sh" };
  await Bun.write(settingsAt(TMP), JSON.stringify({ statusLine: theirs }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: false });
  expect((await readSettings(TMP)).statusLine).toEqual(theirs);
});

test("a global install sets a manifest env key the settings lack and records that it added it", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await readSettings(TMP)).env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" });
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" });
});

test("a global install leaves an env key already set and does not record it", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0", OTHER: "x" } }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await readSettings(TMP)).env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "0", OTHER: "x" });
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.env).toBeUndefined();
});

test("a session install sets no env key", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "session", false);
  expect(existsSync(settingsAt(TMP))).toBe(false);
});
