import { test, expect, beforeEach, afterEach } from "bun:test";
import { codexAdapter } from "../../src/cli/adapters/codex";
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
