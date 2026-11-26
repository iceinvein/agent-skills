import { test, expect, beforeEach, afterEach } from "bun:test";
import { codexAdapter, unwireCodexHooks, wireCodexHooks } from "../../src/cli/adapters/codex";
import { existsSync, mkdirSync, rmSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SkillManifest } from "../../src/cli/types";

const TMP = join(import.meta.dir, ".tmp-codex");

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const promptManifest: SkillManifest = {
  name: "design-review",
  version: "1.0.0",
  description: "Design review",
  author: "iceinvein",
  type: "prompt",
  tools: ["codex"],
  files: { prompt: "SKILL.md" },
  install: {
    codex: { prompt: "AGENTS.md", append: true },
  },
};

const mcpManifest: SkillManifest = {
  name: "code-intelligence",
  version: "1.0.0",
  description: "MCP server",
  author: "iceinvein",
  type: "code",
  tools: ["codex"],
  install: {
    codex: {
      mcpServers: {
        "code-intelligence": {
          command: "npx",
          args: ["-y", "@iceinvein/code-intelligence-mcp"],
        },
      },
    },
  },
};

test("install appends to AGENTS.md with section markers", async () => {
  writeFileSync(join(TMP, "AGENTS.md"), "# Existing Content\n");
  const files = new Map([["SKILL.md", "# Design Review\nDo the review."]]);
  const installed = await codexAdapter.install(TMP, promptManifest, files);

  const content = readFileSync(join(TMP, "AGENTS.md"), "utf-8");
  expect(content).toContain("# Existing Content");
  expect(content).toContain("<!-- agent-skills:start:design-review -->");
  expect(content).toContain("# Design Review\nDo the review.");
  expect(content).toContain("<!-- agent-skills:end:design-review -->");
  expect(installed).toContain("AGENTS.md");
});

test("install creates AGENTS.md if it does not exist", async () => {
  const files = new Map([["SKILL.md", "# Design Review"]]);
  await codexAdapter.install(TMP, promptManifest, files);

  const content = readFileSync(join(TMP, "AGENTS.md"), "utf-8");
  expect(content).toContain("<!-- agent-skills:start:design-review -->");
});

test("install warns and skips MCP for codex", async () => {
  const files = new Map<string, string>();
  const installed = await codexAdapter.install(TMP, mcpManifest, files);
  expect(installed).toEqual([]);
});

test("remove strips section from AGENTS.md", async () => {
  const files = new Map([["SKILL.md", "# Design Review"]]);
  await codexAdapter.install(TMP, promptManifest, files);
  await codexAdapter.remove(TMP, promptManifest, ["AGENTS.md"]);

  const content = readFileSync(join(TMP, "AGENTS.md"), "utf-8");
  expect(content).not.toContain("agent-skills:start:design-review");
  expect(content).not.toContain("# Design Review");
});

const skillManifest: SkillManifest = {
  name: "x",
  version: "1.0.0",
  description: "Skill directory",
  author: "iceinvein",
  type: "prompt",
  tools: ["codex"],
  files: { prompt: "SKILL.md" },
  bundle: { include: ["bin", "references", "install.sh", "uninstall.sh"] },
  install: {
    codex: {
      prompt: ".agents/skills/x/SKILL.md",
      bundleRoot: ".agents/skills/x",
      postinstall: "install.sh",
      postremove: "uninstall.sh",
    },
  },
};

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

test("install writes a codex skill's prompt into its skill directory", async () => {
  await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(readFileSync(join(TMP, ".agents/skills/x/SKILL.md"), "utf-8")).toBe("# X skill");
});

test("install writes a codex skill's bundle under bundleRoot and returns every written path", async () => {
  const installed = await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(readFileSync(join(TMP, ".agents/skills/x/references/a.md"), "utf-8")).toBe("# Reference A");
  expect(readFileSync(join(TMP, ".agents/skills/x/bin/tool"), "utf-8")).toBe("#!/usr/bin/env bash\necho tool\n");
  expect([...installed].sort()).toEqual([
    ".agents/skills/x/SKILL.md",
    ".agents/skills/x/bin/tool",
    ".agents/skills/x/install.sh",
    ".agents/skills/x/references/a.md",
    ".agents/skills/x/uninstall.sh",
  ]);
});

test("install makes a codex skill's bin file executable", async () => {
  await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(statSync(join(TMP, ".agents/skills/x/bin/tool")).mode & 0o111).not.toBe(0);
});

test("install runs a codex skill's postinstall from its bundleRoot", async () => {
  await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(existsSync(join(TMP, ".agents/skills/installed.marker"))).toBe(true);
});

test("install of a codex skill directory creates no AGENTS.md", async () => {
  await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(existsSync(join(TMP, "AGENTS.md"))).toBe(false);
});

test("remove runs a codex skill's postremove from its bundleRoot", async () => {
  const installed = await codexAdapter.install(TMP, skillManifest, skillFiles());
  await codexAdapter.remove(TMP, skillManifest, installed);
  expect(existsSync(join(TMP, ".agents/skills/removed.marker"))).toBe(true);
});

test("remove deletes a codex skill's directory", async () => {
  const installed = await codexAdapter.install(TMP, skillManifest, skillFiles());
  expect(existsSync(join(TMP, ".agents/skills/x"))).toBe(true);
  await codexAdapter.remove(TMP, skillManifest, installed);
  expect(existsSync(join(TMP, ".agents/skills/x"))).toBe(false);
});

const promptOnlyManifest = (name: string): SkillManifest => ({
  name,
  version: "1.0.0",
  description: "Prompt-only skill",
  author: "iceinvein",
  type: "prompt",
  tools: ["codex"],
  files: { prompt: "SKILL.md" },
  install: { codex: { prompt: `.agents/skills/${name}/SKILL.md` } },
});

test("remove of a prompt-only codex skill keeps another skill's directory", async () => {
  const installedA = await codexAdapter.install(TMP, promptOnlyManifest("a"), new Map([["SKILL.md", "# A"]]));
  await codexAdapter.install(TMP, promptOnlyManifest("b"), new Map([["SKILL.md", "# B"]]));
  await codexAdapter.remove(TMP, promptOnlyManifest("a"), installedA);
  expect(readFileSync(join(TMP, ".agents/skills/b/SKILL.md"), "utf-8")).toBe("# B");
});

test("remove of the only prompt-only codex skill leaves .agents/skills standing", async () => {
  const installed = await codexAdapter.install(TMP, promptOnlyManifest("a"), new Map([["SKILL.md", "# A"]]));
  await codexAdapter.remove(TMP, promptOnlyManifest("a"), installed);
  expect(existsSync(join(TMP, ".agents/skills/a"))).toBe(false);
  expect(existsSync(join(TMP, ".agents/skills"))).toBe(true);
});

const hookedManifest: SkillManifest = {
  ...skillManifest,
  activation: {
    modes: ["global", "session"],
    default: "global",
    claudeHookDirective: "Use the x skill.",
    hooks: { sessionStart: "scripts/start.sh", stop: "scripts/stop.sh" },
  },
};

const foreignHooks = {
  hooks: {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard-bash" }] }],
    SessionStart: [{ hooks: [{ type: "command", command: "orca-start", timeout: 5 }] }],
    Stop: [{ hooks: [{ type: "command", command: "rex-stop" }] }],
  },
};

const ourSessionStart = {
  type: "command",
  command:
    "echo 'Use the x skill.'; if [ -f '/b/x/scripts/start.sh' ]; then bash '/b/x/scripts/start.sh' --host codex; fi",
  timeout: 10,
};
const ourStop = {
  type: "command",
  command: "if [ -f '/b/x/scripts/stop.sh' ]; then bash '/b/x/scripts/stop.sh' --host codex; fi",
  timeout: 10,
};
const bothHooks = { sessionStart: "scripts/start.sh", stop: "scripts/stop.sh" };

const readHooks = () => JSON.parse(readFileSync(join(TMP, ".codex/hooks.json"), "utf-8"));
const seedHooks = (content: unknown) => {
  mkdirSync(join(TMP, ".codex"), { recursive: true });
  writeFileSync(join(TMP, ".codex/hooks.json"), JSON.stringify(content));
};

test("wiring codex hooks keeps foreign groups and adds ours to SessionStart and Stop", async () => {
  seedHooks(foreignHooks);
  await wireCodexHooks(join(TMP, ".codex/hooks.json"), "/b/x", "Use the x skill.", bothHooks);
  expect(readHooks()).toEqual({
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard-bash" }] }],
      SessionStart: [
        { hooks: [{ type: "command", command: "orca-start", timeout: 5 }] },
        { hooks: [ourSessionStart] },
      ],
      Stop: [{ hooks: [{ type: "command", command: "rex-stop" }] }, { hooks: [ourStop] }],
    },
  });
});

test("wiring codex hooks twice leaves the file as one wiring left it", async () => {
  seedHooks(foreignHooks);
  const path = join(TMP, ".codex/hooks.json");
  await wireCodexHooks(path, "/b/x", "Use the x skill.", bothHooks);
  await wireCodexHooks(path, "/b/x", "Use the x skill.", bothHooks);
  expect(readHooks()).toEqual({
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard-bash" }] }],
      SessionStart: [
        { hooks: [{ type: "command", command: "orca-start", timeout: 5 }] },
        { hooks: [ourSessionStart] },
      ],
      Stop: [{ hooks: [{ type: "command", command: "rex-stop" }] }, { hooks: [ourStop] }],
    },
  });
});

test("rewiring codex hooks removes our hook from an event the manifest no longer lists", async () => {
  seedHooks(foreignHooks);
  const path = join(TMP, ".codex/hooks.json");
  await wireCodexHooks(path, "/b/x", "Use the x skill.", bothHooks);
  await wireCodexHooks(path, "/b/x", "Use the x skill.", { sessionStart: "scripts/start.sh" });
  expect(readHooks()).toEqual({
    hooks: {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard-bash" }] }],
      SessionStart: [
        { hooks: [{ type: "command", command: "orca-start", timeout: 5 }] },
        { hooks: [ourSessionStart] },
      ],
      Stop: [{ hooks: [{ type: "command", command: "rex-stop" }] }],
    },
  });
});

test("rewiring codex hooks replaces only our hook inside a group it shares", async () => {
  seedHooks({
    hooks: {
      Stop: [
        {
          matcher: "*",
          hooks: [
            { type: "command", command: "rex-stop" },
            { type: "command", command: "bash '/b/x/scripts/old-stop.sh' --host codex", timeout: 10 },
          ],
        },
      ],
    },
  });
  await wireCodexHooks(join(TMP, ".codex/hooks.json"), "/b/x", undefined, { stop: "scripts/stop.sh" });
  expect(readHooks()).toEqual({
    hooks: { Stop: [{ matcher: "*", hooks: [{ type: "command", command: "rex-stop" }, ourStop] }] },
  });
});

const lookalikeHooks = {
  hooks: {
    Stop: [
      { hooks: [{ type: "command", command: "bash '/b/xy/s.sh'" }] },
      { hooks: [{ type: "command", command: "bash '/c/b/x/s.sh'" }] },
    ],
  },
};

test("wiring codex hooks leaves foreign hooks that run a sibling or suffix path", async () => {
  seedHooks(lookalikeHooks);
  await wireCodexHooks(join(TMP, ".codex/hooks.json"), "/b/x", undefined, { stop: "scripts/stop.sh" });
  expect(readHooks()).toEqual({
    hooks: {
      Stop: [
        { hooks: [{ type: "command", command: "bash '/b/xy/s.sh'" }] },
        { hooks: [{ type: "command", command: "bash '/c/b/x/s.sh'" }] },
        { hooks: [ourStop] },
      ],
    },
  });
});

test("unwiring codex hooks leaves foreign hooks that run a sibling or suffix path", async () => {
  seedHooks(lookalikeHooks);
  const path = join(TMP, ".codex/hooks.json");
  await wireCodexHooks(path, "/b/x", undefined, { stop: "scripts/stop.sh" });
  await unwireCodexHooks(path, "/b/x");
  expect(readHooks()).toEqual(lookalikeHooks);
});

test("unwiring codex hooks removes ours and keeps the foreign groups", async () => {
  seedHooks(foreignHooks);
  const path = join(TMP, ".codex/hooks.json");
  await wireCodexHooks(path, "/b/x", "Use the x skill.", bothHooks);
  await unwireCodexHooks(path, "/b/x");
  expect(readHooks()).toEqual(foreignHooks);
});

test("a session-mode codex install writes no hooks file", async () => {
  await codexAdapter.install(TMP, hookedManifest, skillFiles(), "session");
  expect(existsSync(join(TMP, ".codex/hooks.json"))).toBe(false);
});

test("a global codex install wires hooks under the installed bundle and tells the user to trust them", async () => {
  const logged: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => logged.push(args.join(" "));
  try {
    const installed = await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global");
    expect(installed).not.toContain(".codex/hooks.json");
  } finally {
    console.log = original;
  }
  expect(readHooks().hooks.Stop[0].hooks[0].command).toBe(
    `if [ -f '${join(TMP, ".agents/skills/x")}/scripts/stop.sh' ]; then bash '${join(TMP, ".agents/skills/x")}/scripts/stop.sh' --host codex; fi`
  );
  expect(logged).toContain("Codex runs these hooks only after you trust them: open /hooks in Codex.");
});

test("removing a codex skill unwires its hooks", async () => {
  const installed = await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global");
  await codexAdapter.remove(TMP, hookedManifest, installed);
  expect(readHooks()).toEqual({});
});

// CODEX_HOME is read from the environment, so each test sets it to a temp dir
// (or clears it) and puts back whatever the shell running the suite had.
async function withCodexHome(value: string | undefined, run: () => Promise<void>): Promise<void> {
  const saved = process.env.CODEX_HOME;
  if (value === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = value;
  try {
    await run();
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }
}

test("a global codex install with CODEX_HOME set wires hooks into CODEX_HOME/hooks.json", async () => {
  const codexHome = join(TMP, "codex-home");
  await withCodexHome(codexHome, async () => {
    await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global", true);
  });
  expect(JSON.parse(readFileSync(join(codexHome, "hooks.json"), "utf-8")).hooks.Stop[0].hooks[0].command).toBe(
    `if [ -f '${join(TMP, ".agents/skills/x")}/scripts/stop.sh' ]; then bash '${join(TMP, ".agents/skills/x")}/scripts/stop.sh' --host codex; fi`
  );
  expect(existsSync(join(TMP, ".codex/hooks.json"))).toBe(false);
});

test("removing a global codex install with CODEX_HOME set unwires CODEX_HOME/hooks.json", async () => {
  const codexHome = join(TMP, "codex-home");
  await withCodexHome(codexHome, async () => {
    const installed = await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global", true);
    await codexAdapter.remove(TMP, hookedManifest, installed, true);
  });
  expect(JSON.parse(readFileSync(join(codexHome, "hooks.json"), "utf-8"))).toEqual({});
});

test("a project codex install with CODEX_HOME set still wires the project's .codex/hooks.json", async () => {
  const codexHome = join(TMP, "codex-home");
  await withCodexHome(codexHome, async () => {
    await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global", false);
  });
  expect(readHooks().hooks.Stop.length).toBe(1);
  expect(existsSync(join(codexHome, "hooks.json"))).toBe(false);
});

test("a global codex install without CODEX_HOME wires hooks into cwd/.codex/hooks.json", async () => {
  await withCodexHome(undefined, async () => {
    await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global", true);
  });
  expect(readHooks().hooks.Stop.length).toBe(1);
});

test("removing a global codex install after CODEX_HOME was set unwires cwd/.codex/hooks.json", async () => {
  let installed: string[] = [];
  await withCodexHome(undefined, async () => {
    installed = await codexAdapter.install(TMP, hookedManifest, skillFiles(), "global", true);
  });
  await withCodexHome(join(TMP, "codex-home"), async () => {
    await codexAdapter.remove(TMP, hookedManifest, installed, true);
  });
  expect(readHooks()).toEqual({});
});
