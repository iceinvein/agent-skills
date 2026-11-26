// tests/commands/remove.test.ts
import { test, expect, beforeEach, afterEach, mock } from "bun:test";
import { removeSkill } from "../../src/cli/commands/remove";
import { installSkill } from "../../src/cli/commands/install";
import { readLockfile } from "../../src/cli/lockfile";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { SkillManifest } from "../../src/cli/types";

const TMP = join(import.meta.dir, ".tmp-remove");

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

const manifest: SkillManifest = {
  name: "design-review",
  version: "1.0.0",
  description: "Design review",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  install: {
    claude: { prompt: ".claude/skills/design-review/SKILL.md" },
  },
};

test("removeSkill deletes installed files and updates lockfile", async () => {
  // First install
  const files = new Map([["SKILL.md", "# Design Review"]]);
  await installSkill(TMP, manifest, files, ["claude"], undefined, false);

  // Then remove
  const result = await removeSkill(TMP, "design-review", false);
  expect(result.ok).toBe(true);

  expect(existsSync(join(TMP, ".claude/skills/design-review/SKILL.md"))).toBe(false);

  const lock = await readLockfile(TMP);
  expect(lock.skills["design-review"]).toBeUndefined();
});

// Orphaned-bundle regression: the manifest path built its file list from
// config.prompt and config.supporting only, with no clause for bundleRoot, so
// every bundled file was filtered out before the adapter saw it. Removing a
// skill left its whole references/ and scripts/ tree on disk, including
// executables, and the next install layered a new version on top of it.
const bundleManifest: SkillManifest = {
  name: "sluice",
  version: "0.1.1",
  description: "Routes work by change shape",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["references", "scripts"] },
  install: {
    claude: {
      prompt: ".claude/skills/sluice/SKILL.md",
      bundleRoot: ".claude/skills/sluice",
    },
  },
};

function mockManifestFetch(manifest: SkillManifest) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async () => new Response(JSON.stringify(manifest), { status: 200 })) as any;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

test("removeSkill deletes bundled files, not just the prompt", async () => {
  const files = new Map([
    ["SKILL.md", "# Sluice"],
    ["references/meter.md", "# Meter the run"],
    ["references/finish.md", "# Finish"],
    ["scripts/run-stats.sh", "#!/usr/bin/env bash\necho hi\n"],
  ]);
  await installSkill(TMP, bundleManifest, files, ["claude"], undefined, false);

  // Everything landed, so the removal below is testing removal.
  for (const rel of files.keys()) {
    expect(existsSync(join(TMP, ".claude/skills/sluice", rel))).toBe(true);
  }

  const restoreFetch = mockManifestFetch(bundleManifest);
  try {
    const result = await removeSkill(TMP, "sluice", false);
    expect(result.ok).toBe(true);

    for (const rel of files.keys()) {
      expect(existsSync(join(TMP, ".claude/skills/sluice", rel))).toBe(false);
    }
    // No empty shell left behind for the next install to layer on top of.
    expect(existsSync(join(TMP, ".claude/skills/sluice"))).toBe(false);
  } finally {
    restoreFetch();
  }
});

test("removeSkill returns error for skill not in lockfile", async () => {
  const result = await removeSkill(TMP, "nonexistent", false);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("not installed");
});

// Data-loss regression: when fetchSkillManifest fails (offline, or the skill
// was never published to the GitHub master branch), the fallback path used to
// unlinkSync every file the lockfile listed, including .claude/settings.json.
// For any skill installed with global activation (or MCP servers), that file
// is shared with every other skill and with the user's own hooks and
// permissions, so deleting it destroyed configuration this skill never owned.
const globalHookManifest: SkillManifest = {
  name: "terse",
  version: "1.2.1",
  description: "x",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  install: {
    claude: { prompt: ".claude/skills/terse/SKILL.md" },
  },
  activation: {
    modes: ["session", "global"],
    default: "session",
    claudeHookDirective: "Activate terse skill at tight level for this session.",
  },
};

async function installWithUnrelatedSettings(): Promise<string> {
  const files = new Map([["SKILL.md", "# Terse"]]);
  await installSkill(TMP, globalHookManifest, files, ["claude"], "global", false);

  const settingsPath = join(TMP, ".claude/settings.json");
  const settings = await Bun.file(settingsPath).json();
  settings.permissions = { allow: ["Bash(git *)"] };
  settings.env = { SOME_VAR: "1" };
  settings.hooks.PreToolUse = [{ hooks: [{ type: "command", command: "echo unrelated-pretooluse" }] }];
  settings.mcpServers = { "unrelated-server": { command: "npx", args: ["-y", "unrelated"] } };
  await Bun.write(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  return settingsPath;
}

function mockManifestFetchFailure() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async () => new Response("Not Found", { status: 404 })) as any;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

test("fallback remove path preserves settings.json while dropping the skill's own hook", async () => {
  const settingsPath = await installWithUnrelatedSettings();
  const restoreFetch = mockManifestFetchFailure();

  try {
    const result = await removeSkill(TMP, "terse", false);
    expect(result.ok).toBe(true);

    // Never deleted outright.
    expect(existsSync(settingsPath)).toBe(true);

    const settings = await Bun.file(settingsPath).json();
    // Unrelated configuration survives untouched.
    expect(settings.permissions).toEqual({ allow: ["Bash(git *)"] });
    expect(settings.env).toEqual({ SOME_VAR: "1" });
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toBe("echo unrelated-pretooluse");
    expect(settings.mcpServers["unrelated-server"]).toBeDefined();

    // The skill's own SessionStart hook is gone.
    const sessionStart = settings.hooks.SessionStart ?? [];
    const stillPresent = sessionStart.some((group: any) =>
      (group.hooks ?? []).some((h: any) => h.command.includes("Activate terse skill"))
    );
    expect(stillPresent).toBe(false);
  } finally {
    restoreFetch();
  }
});

test("fallback remove path still removes a skill-owned prompt file", async () => {
  await installWithUnrelatedSettings();
  const restoreFetch = mockManifestFetchFailure();

  try {
    const result = await removeSkill(TMP, "terse", false);
    expect(result.ok).toBe(true);
    expect(existsSync(join(TMP, ".claude/skills/terse/SKILL.md"))).toBe(false);

    const lock = await readLockfile(TMP);
    expect(lock.skills["terse"]).toBeUndefined();
  } finally {
    restoreFetch();
  }
});

const globalPathsManifest: SkillManifest = {
  name: "x",
  version: "1.0.0",
  description: "x",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["scripts"] },
  install: {
    claude: {
      prompt: ".claude/skills/x/SKILL.md",
      bundleRoot: ".claude/skills/x",
      postremove: "scripts/postremove.sh",
      global: { prompt: ".alt/skills/x/SKILL.md", bundleRoot: ".alt/skills/x" },
    },
  },
};

test("removeSkill of a global install deletes the global bundle and runs its postremove", async () => {
  // The script runs from the bundle root, so the marker lands in .alt/, outside the bundle the removal deletes.
  const files = new Map([
    ["SKILL.md", "# X"],
    ["scripts/postremove.sh", "#!/usr/bin/env bash\ntouch ../../postremove-ran\n"],
  ]);
  await installSkill(TMP, globalPathsManifest, files, ["claude"], undefined, true);
  expect(existsSync(join(TMP, ".alt/skills/x/scripts/postremove.sh"))).toBe(true);

  const restoreFetch = mockManifestFetch(globalPathsManifest);
  try {
    const result = await removeSkill(TMP, "x", true);
    expect(result.ok).toBe(true);
    expect(existsSync(join(TMP, ".alt/skills/x"))).toBe(false);
    expect(existsSync(join(TMP, ".alt/postremove-ran"))).toBe(true);
  } finally {
    restoreFetch();
  }
});

const multiHostManifest: SkillManifest = {
  name: "sluice",
  version: "1.0.0",
  description: "Routes work by change shape",
  author: "iceinvein",
  type: "prompt",
  tools: ["claude", "codex", "antigravity"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["scripts"] },
  install: {
    claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" },
    codex: { prompt: ".agents/skills/sluice/SKILL.md", bundleRoot: ".agents/skills/sluice" },
    antigravity: {
      prompt: ".agents/skills/sluice/SKILL.md",
      bundleRoot: ".agents/skills/sluice",
      global: {
        prompt: ".gemini/antigravity-cli/skills/sluice/SKILL.md",
        bundleRoot: ".gemini/antigravity-cli/skills/sluice",
      },
    },
  },
  activation: {
    modes: ["session", "global"],
    default: "global",
    claudeHookDirective: "Pick a channel.",
    claudeHookScript: "scripts/session-start.sh",
    claudeStopScript: "scripts/stop-guard.sh",
    hooks: { sessionStart: "scripts/session-start.sh", stop: "scripts/stop-guard.sh", statusline: "scripts/statusline.sh" },
  },
};

const multiHostFiles = new Map([
  ["SKILL.md", "# Sluice"],
  ["scripts/session-start.sh", "#!/usr/bin/env bash\necho start\n"],
  ["scripts/stop-guard.sh", "#!/usr/bin/env bash\necho stop\n"],
  ["scripts/statusline.sh", "#!/usr/bin/env bash\necho line\n"],
]);

async function installOnEachHost(): Promise<void> {
  for (const tool of ["claude", "codex", "antigravity"] as const) {
    await installSkill(TMP, multiHostManifest, multiHostFiles, [tool], "global", false);
  }
}

test("removeSkill of a skill installed on claude, codex and antigravity leaves no skill file and no hook entry", async () => {
  await installOnEachHost();

  const result = await removeSkill(TMP, "sluice", false, multiHostManifest);
  expect(result.ok).toBe(true);

  expect(existsSync(join(TMP, ".claude/skills/sluice"))).toBe(false);
  expect(existsSync(join(TMP, ".agents/skills/sluice"))).toBe(false);
  expect(await Bun.file(join(TMP, ".claude/settings.json")).text()).not.toContain("skills/sluice/");
  expect(await Bun.file(join(TMP, ".codex/hooks.json")).text()).not.toContain("skills/sluice/");
  expect(await Bun.file(join(TMP, ".agents/hooks.json")).json()).toEqual({});
});

test("fallback remove path drops the codex hook entries and the antigravity group", async () => {
  await installOnEachHost();
  const restoreFetch = mockManifestFetchFailure();

  try {
    const result = await removeSkill(TMP, "sluice", false);
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
  }

  expect(await Bun.file(join(TMP, ".codex/hooks.json")).text()).not.toContain("skills/sluice/");
  expect(await Bun.file(join(TMP, ".agents/hooks.json")).json()).toEqual({});
});

test("fallback remove path of a global codex install with CODEX_HOME set unwires CODEX_HOME/hooks.json", async () => {
  const codexHome = join(TMP, "codex-home");
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  const restoreFetch = mockManifestFetchFailure();
  try {
    await installSkill(TMP, multiHostManifest, multiHostFiles, ["codex"], "global", true);
    expect(await Bun.file(join(codexHome, "hooks.json")).text()).toContain("skills/sluice/");
    const result = await removeSkill(TMP, "sluice", true);
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }

  expect(await Bun.file(join(codexHome, "hooks.json")).json()).toEqual({});
});

test("fallback remove path of a global codex install after CODEX_HOME was set unwires cwd/.codex/hooks.json", async () => {
  const saved = process.env.CODEX_HOME;
  delete process.env.CODEX_HOME;
  const restoreFetch = mockManifestFetchFailure();
  try {
    await installSkill(TMP, multiHostManifest, multiHostFiles, ["codex"], "global", true);
    process.env.CODEX_HOME = join(TMP, "codex-home");
    const result = await removeSkill(TMP, "sluice", true);
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }

  expect(await Bun.file(join(TMP, ".codex/hooks.json")).json()).toEqual({});
});

test("fallback remove path of a global antigravity install drops its hooks group and status line", async () => {
  await installSkill(TMP, multiHostManifest, multiHostFiles, ["antigravity"], "global", true, { statusline: true });
  const settingsPath = join(TMP, ".gemini/antigravity-cli/settings.json");
  expect((await Bun.file(settingsPath).json()).statusLine).toBeDefined();
  const restoreFetch = mockManifestFetchFailure();

  try {
    const result = await removeSkill(TMP, "sluice", true);
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
  }

  expect(await Bun.file(join(TMP, ".gemini/config/hooks.json")).json()).toEqual({});
  expect((await Bun.file(settingsPath).json()).statusLine).toBeUndefined();
});

test("fallback remove path of an appended codex install cuts only the skill's section from AGENTS.md", async () => {
  const appendManifest: SkillManifest = {
    name: "terse",
    version: "1.0.0",
    description: "Terse",
    author: "iceinvein",
    type: "prompt",
    tools: ["codex"],
    files: { prompt: "SKILL.md" },
    install: { codex: { prompt: "AGENTS.md", append: true } },
  };
  await Bun.write(join(TMP, "AGENTS.md"), "# House rules\nRun the linter.\n");
  await installSkill(TMP, appendManifest, new Map([["SKILL.md", "# Terse section"]]), ["codex"], undefined, false);
  const restoreFetch = mockManifestFetchFailure();

  try {
    const result = await removeSkill(TMP, "terse", false);
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
  }

  const agents = await Bun.file(join(TMP, "AGENTS.md")).text();
  expect(agents).toContain("# House rules\nRun the linter.");
  expect(agents).not.toContain("agent-skills:start:terse");
  expect(agents).not.toContain("# Terse section");
});

test("removeSkill takes back an env key the install added", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ theme: "dark" }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  await removeSkill(TMP, "sluice", false, sluiceLike);
  expect(await readSettings(TMP)).toEqual({ theme: "dark" });
});

test("removeSkill takes back an env key after the skill was installed twice", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ theme: "dark" }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  await removeSkill(TMP, "sluice", false, sluiceLike);
  expect(await readSettings(TMP)).toEqual({ theme: "dark" });
});

test("removeSkill leaves an env key the install found already set", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" } }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  await removeSkill(TMP, "sluice", false, sluiceLike);
  expect((await readSettings(TMP)).env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" });
});

test("removeSkill leaves an env key whose value changed after the install", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  const settings = await readSettings(TMP);
  settings.env.CLAUDE_CODE_ENABLE_TODO_TOOLS = "0";
  await Bun.write(settingsAt(TMP), JSON.stringify(settings));
  await removeSkill(TMP, "sluice", false, sluiceLike);
  expect((await readSettings(TMP)).env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" });
});

test("removeSkill takes back an added env key when the manifest cannot be fetched", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async () => new Response("not found", { status: 404 })) as any;
  try {
    await removeSkill(TMP, "sluice", false);
  } finally {
    globalThis.fetch = originalFetch;
  }
  expect((await readSettings(TMP)).env).toBeUndefined();
});
