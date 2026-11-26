// tests/commands/update.test.ts
import { test, expect, beforeEach, afterEach, mock } from "bun:test";
import { updateSkill, updateAllSkills } from "../../src/cli/commands/update";
import { installSkill } from "../../src/cli/commands/install";
import { removeSkill } from "../../src/cli/commands/remove";
import { readLockfile } from "../../src/cli/lockfile";
import { mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { SkillManifest } from "../../src/cli/types";
import { wireStatusLine } from "../../src/cli/adapters/claude";

const TMP = join(import.meta.dir, ".tmp-update");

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

async function updateSluiceTo(version: string) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) => {
    if ((url as string).includes("skill.json")) {
      return new Response(JSON.stringify({ ...sluiceLike, version }), { status: 200 });
    }
    return new Response("# sluice", { status: 200 });
  }) as any;
  try {
    return await updateSkill(TMP, "sluice");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("updateSkill re-installs with latest content", async () => {
  // Install v1
  const manifest: SkillManifest = {
    name: "design-review",
    version: "1.0.0",
    description: "Design review",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude"],
    files: { prompt: "SKILL.md" },
    install: { claude: { prompt: ".claude/skills/design-review/SKILL.md" } },
  };
  await installSkill(TMP, manifest, new Map([["SKILL.md", "# V1"]]), ["claude"], undefined, false);

  // Mock fetch to return v2
  const v2Manifest = { ...manifest, version: "2.0.0" };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) => {
    if ((url as string).includes("skill.json")) {
      return new Response(JSON.stringify(v2Manifest), { status: 200 });
    }
    return new Response("# V2 Content", { status: 200 });
  }) as any;

  const result = await updateSkill(TMP, "design-review");
  expect(result.ok).toBe(true);

  const content = readFileSync(join(TMP, ".claude/skills/design-review/SKILL.md"), "utf-8");
  expect(content).toBe("# V2 Content");

  const lock = await readLockfile(TMP);
  expect(lock.skills["design-review"].tools.claude?.version).toBe("2.0.0");

  globalThis.fetch = originalFetch;
});

test("updateSkill returns error for skill not in lockfile", async () => {
  const result = await updateSkill(TMP, "nonexistent");
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("not installed");
});

test("updateAllSkills updates all installed skills", async () => {
  const manifest1: SkillManifest = {
    name: "skill-a",
    version: "1.0.0",
    description: "Skill A",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude"],
    files: { prompt: "SKILL.md" },
    install: { claude: { prompt: ".claude/skills/skill-a/SKILL.md" } },
  };
  const manifest2: SkillManifest = {
    name: "skill-b",
    version: "1.0.0",
    description: "Skill B",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude"],
    files: { prompt: "SKILL.md" },
    install: { claude: { prompt: ".claude/skills/skill-b/SKILL.md" } },
  };
  await installSkill(TMP, manifest1, new Map([["SKILL.md", "# A v1"]]), ["claude"], undefined, false);
  await installSkill(TMP, manifest2, new Map([["SKILL.md", "# B v1"]]), ["claude"], undefined, false);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) => {
    if ((url as string).includes("skill-a/skill.json")) {
      return new Response(JSON.stringify({ ...manifest1, version: "2.0.0" }), { status: 200 });
    }
    if ((url as string).includes("skill-b/skill.json")) {
      return new Response(JSON.stringify({ ...manifest2, version: "1.0.0" }), { status: 200 });
    }
    return new Response("# Updated", { status: 200 });
  }) as any;

  const results = await updateAllSkills(TMP);
  expect(results).toHaveLength(2);

  const a = results.find((r) => r.name === "skill-a")!;
  expect(a.ok).toBe(true);
  if (a.ok) {
    expect(a.from).toBe("1.0.0");
    expect(a.to).toBe("2.0.0");
  }

  const b = results.find((r) => r.name === "skill-b")!;
  expect(b.ok).toBe(true);
  if (b.ok) {
    expect(b.from).toBe("1.0.0");
    expect(b.to).toBe("1.0.0");
  }

  globalThis.fetch = originalFetch;
});

test("updateAllSkills returns empty array when no skills installed", async () => {
  const results = await updateAllSkills(TMP);
  expect(results).toEqual([]);
});

test("lockfile persists activation through install (baseline for update flow)", async () => {
  const manifest: SkillManifest = {
    name: "terse",
    version: "1.0.0",
    description: "Terse",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude"],
    files: { prompt: "SKILL.md" },
    install: { claude: { prompt: ".claude/skills/terse/SKILL.md" } },
    activation: {
      modes: ["session", "global"],
      default: "session",
      claudeHookDirective: "Activate terse skill at tight level for this session.",
    },
  };
  const files = new Map([["SKILL.md", "# Terse"]]);

  await installSkill(TMP, manifest, files, ["claude"], "global", false);
  const lock = await readLockfile(TMP);
  expect(lock.skills["terse"].tools.claude?.activation).toBe("global");
});

test("updateSkill of a global install rewrites the files under the global paths", async () => {
  const manifest: SkillManifest = {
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
  await installSkill(TMP, manifest, new Map([["SKILL.md", "# V1"]]), ["claude"], undefined, true);

  // updateSkill treats the home directory as the global scope, and Bun reads
  // HOME once at startup, so the update runs in a child whose HOME is TMP.
  const v2Manifest = { ...manifest, version: "2.0.0" };
  const script = `
    globalThis.fetch = async (url) =>
      String(url).includes("skill.json")
        ? new Response(${JSON.stringify(JSON.stringify(v2Manifest))}, { status: 200 })
        : new Response("# V2", { status: 200 });
    const { updateSkill } = await import(${JSON.stringify(join(import.meta.dir, "../../src/cli/commands/update"))});
    const result = await updateSkill(${JSON.stringify(TMP)}, "x");
    if (!result.ok) throw new Error(result.error);
  `;
  const child = Bun.spawnSync(["bun", "-e", script], { env: { ...process.env, HOME: TMP } });
  expect(child.exitCode, child.stderr.toString()).toBe(0);

  expect(readFileSync(join(TMP, ".alt/skills/x/SKILL.md"), "utf-8")).toBe("# V2");
  expect(existsSync(join(TMP, ".claude/skills/x"))).toBe(false);
});

test("updateSkill reinstalls each tool at its own recorded activation", async () => {
  const manifest: SkillManifest = {
    name: "z",
    version: "1.0.0",
    description: "z",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude", "codex"],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/z/SKILL.md" },
      codex: { prompt: ".agents/skills/z/SKILL.md", bundleRoot: ".agents/skills/z" },
    },
    activation: {
      modes: ["session", "global"],
      default: "global",
      claudeHookDirective: "Use z.",
      hooks: { sessionStart: "scripts/session-start.sh" },
    },
  };
  const files = new Map([["SKILL.md", "# V1"]]);
  await installSkill(TMP, manifest, files, ["claude"], "global", false);
  await installSkill(TMP, manifest, files, ["codex"], "session", false);

  const v2Manifest = { ...manifest, version: "2.0.0" };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) =>
    String(url).includes("skill.json")
      ? new Response(JSON.stringify(v2Manifest), { status: 200 })
      : new Response("# V2", { status: 200 })
  ) as any;
  try {
    const result = await updateSkill(TMP, "z");
    expect(result.ok).toBe(true);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const lock = await readLockfile(TMP);
  expect(lock.skills["z"].tools).toEqual({
    claude: { version: "2.0.0", files: [".claude/skills/z/SKILL.md", ".claude/settings.json"], activation: "global" },
    codex: { version: "2.0.0", files: [".agents/skills/z/SKILL.md"], activation: "session" },
  });
});

test("updateSkill whose new manifest drops claude updates codex and reports claude skipped", async () => {
  const manifest: SkillManifest = {
    name: "w",
    version: "1.0.0",
    description: "w",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude", "codex"],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/w/SKILL.md" },
      codex: { prompt: ".agents/skills/w/SKILL.md" },
    },
  };
  const files = new Map([["SKILL.md", "# V1"]]);
  await installSkill(TMP, manifest, files, ["claude"], undefined, false);
  await installSkill(TMP, manifest, files, ["codex"], undefined, false);

  const v2Manifest = {
    ...manifest,
    version: "2.0.0",
    tools: ["codex"],
    install: { codex: { prompt: ".agents/skills/w/SKILL.md" } },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) =>
    String(url).includes("skill.json")
      ? new Response(JSON.stringify(v2Manifest), { status: 200 })
      : new Response("# V2", { status: 200 })
  ) as any;
  let result;
  try {
    result = await updateSkill(TMP, "w");
  } finally {
    globalThis.fetch = originalFetch;
  }

  expect(result).toEqual({ ok: true, from: "1.0.0", to: "2.0.0", skipped: ["claude"], warnings: [] });
  expect(readFileSync(join(TMP, ".agents/skills/w/SKILL.md"), "utf-8")).toBe("# V2");
  expect(existsSync(join(TMP, ".claude/skills/w/SKILL.md"))).toBe(false);
  const lock = await readLockfile(TMP);
  expect(lock.skills["w"].tools).toEqual({
    codex: { version: "2.0.0", files: [".agents/skills/w/SKILL.md"] },
  });
});

function mockLatestManifest(latest: unknown): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock(async (url: string) =>
    String(url).includes("skill.json")
      ? new Response(JSON.stringify(latest), { status: 200 })
      : new Response("# V2", { status: 200 })
  ) as any;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

test("updateSkill whose new manifest drops an appended codex install keeps the rest of AGENTS.md", async () => {
  const manifest: SkillManifest = {
    name: "v",
    version: "1.0.0",
    description: "v",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude", "codex"],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/v/SKILL.md" },
      codex: { prompt: "AGENTS.md", append: true },
    },
  };
  await Bun.write(join(TMP, "AGENTS.md"), "# House rules\nRun the linter.\n");
  const files = new Map([["SKILL.md", "# V1 section"]]);
  await installSkill(TMP, manifest, files, ["claude"], undefined, false);
  await installSkill(TMP, manifest, files, ["codex"], undefined, false);

  const restoreFetch = mockLatestManifest({
    ...manifest,
    version: "2.0.0",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/v/SKILL.md" } },
  });
  try {
    const result = await updateSkill(TMP, "v");
    expect(result.ok).toBe(true);
  } finally {
    restoreFetch();
  }

  const agents = readFileSync(join(TMP, "AGENTS.md"), "utf-8");
  expect(agents).toContain("# House rules\nRun the linter.");
  expect(agents).not.toContain("agent-skills:start:v");
  expect(agents).not.toContain("# V1 section");
});

test("updateSkill carries the warnings from removing a dropped tool", async () => {
  const manifest: SkillManifest = {
    name: "u",
    version: "1.0.0",
    description: "u",
    author: "iceinvein",
    type: "prompt",
    tools: ["claude", "codex"],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/u/SKILL.md" },
      codex: { prompt: ".agents/skills/u/SKILL.md" },
    },
    activation: { modes: ["session", "global"], default: "global", claudeHookDirective: "Use u." },
  };
  const files = new Map([["SKILL.md", "# V1"]]);
  await installSkill(TMP, manifest, files, ["claude"], "global", false);
  await installSkill(TMP, manifest, files, ["codex"], "global", false);

  const restoreFetch = mockLatestManifest({
    ...manifest,
    version: "2.0.0",
    tools: ["codex"],
    install: { codex: { prompt: ".agents/skills/u/SKILL.md" } },
  });
  let result;
  try {
    result = await updateSkill(TMP, "u");
  } finally {
    restoreFetch();
  }

  expect(result).toEqual({
    ok: true,
    from: "1.0.0",
    to: "2.0.0",
    skipped: ["claude"],
    warnings: [
      "The manifest no longer lists claude. Left '.claude/settings.json' in place, removing 'u's SessionStart hook and status line from it; any MCP server entries it owns were not touched.",
    ],
  });
});

test("updateSkill keeps a statusline opted in at install", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: true });
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  expect((await readSettings(TMP)).statusLine.command).toContain(".claude/skills/sluice/scripts/statusline-command.sh");
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBe(true);
});

test("updateSkill keeps a slot claimed before the opt-in existed and records it as opted in", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  await wireStatusLine(settingsAt(TMP), "sluice", join(TMP, ".claude/skills/sluice/scripts/statusline-command.sh"));
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  expect((await readSettings(TMP)).statusLine.command).toContain(".claude/skills/sluice/scripts/statusline-command.sh");
  expect((await readLockfile(TMP)).skills.sluice.tools.claude?.statusline).toBe(true);
});

test("updateSkill keeps the env key recorded, so a later remove takes it back", async () => {
  await Bun.write(settingsAt(TMP), JSON.stringify({ theme: "dark" }));
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  await removeSkill(TMP, "sluice", false, sluiceLike);
  expect(await readSettings(TMP)).toEqual({ theme: "dark" });
});

test("updateSkill leaves an env value changed after the install", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  const settings = await readSettings(TMP);
  settings.env.CLAUDE_CODE_ENABLE_TODO_TOOLS = "0";
  await Bun.write(settingsAt(TMP), JSON.stringify(settings));
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  expect((await readSettings(TMP)).env).toEqual({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" });
});

test("updateSkill claims no slot after the opt-out", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: true });
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false, { statusline: false });
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  expect((await readSettings(TMP)).statusLine).toBeUndefined();
});

test("updateSkill claims no slot for an install that never opted in", async () => {
  await installSkill(TMP, sluiceLike, sluiceFiles(), ["claude"], "global", false);
  expect((await updateSluiceTo("1.1.0")).ok).toBe(true);
  expect((await readSettings(TMP)).statusLine).toBeUndefined();
});
