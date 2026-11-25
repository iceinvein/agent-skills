import { test, expect, beforeEach, afterEach } from "bun:test";
import { antigravityAdapter } from "../../src/cli/adapters/antigravity";
import { existsSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
