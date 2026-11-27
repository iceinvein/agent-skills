import { test, expect, beforeEach, afterEach } from "bun:test";
import { detectTools } from "../src/cli/detect";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TMP = join(import.meta.dir, ".tmp-detect");

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

test("detects Claude Code when .claude/ exists", async () => {
  mkdirSync(join(TMP, ".claude"), { recursive: true });
  const tools = await detectTools(TMP);
  expect(tools).toContain("claude");
});

test("detects Cursor when .cursor/ exists", async () => {
  mkdirSync(join(TMP, ".cursor"), { recursive: true });
  const tools = await detectTools(TMP);
  expect(tools).toContain("cursor");
});

test("detects Codex when AGENTS.md exists", async () => {
  writeFileSync(join(TMP, "AGENTS.md"), "# Agents");
  const tools = await detectTools(TMP);
  expect(tools).toContain("codex");
});

test("detects Gemini CLI when .gemini/ exists", async () => {
  mkdirSync(join(TMP, ".gemini"), { recursive: true });
  const tools = await detectTools(TMP);
  expect(tools).toContain("gemini");
});

test("detects multiple tools", async () => {
  mkdirSync(join(TMP, ".claude"), { recursive: true });
  mkdirSync(join(TMP, ".cursor"), { recursive: true });
  const tools = await detectTools(TMP);
  expect(tools).toContain("claude");
  expect(tools).toContain("cursor");
  expect(tools.length).toBe(2);
});

// .agents/ is shared by Codex and Antigravity, so it names neither harness.
test("detects no tools from an .agents/ directory alone", async () => {
  mkdirSync(join(TMP, ".agents"), { recursive: true });
  const tools = await detectTools(TMP);
  expect(tools).toEqual([]);
});

test("returns empty array when no tools detected", async () => {
  const tools = await detectTools(TMP);
  expect(tools).toEqual([]);
});

// A global install looks in the home directory, where each harness keeps its
// own config dir and Antigravity shares ~/.gemini with Gemini CLI.
test("global: detects Codex from a home .codex/ directory", async () => {
  mkdirSync(join(TMP, ".codex"), { recursive: true });
  const tools = await detectTools(TMP, true);
  expect(tools).toEqual(["codex"]);
});

test("global: detects Codex from CODEX_HOME when no home .codex/ exists", async () => {
  const codexHome = join(TMP, "elsewhere-codex");
  mkdirSync(codexHome, { recursive: true });
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  try {
    const tools = await detectTools(TMP, true);
    expect(tools).toEqual(["codex"]);
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
  }
});

test("global: detects Antigravity, not Gemini CLI, from ~/.gemini/antigravity-cli", async () => {
  mkdirSync(join(TMP, ".gemini/antigravity-cli"), { recursive: true });
  mkdirSync(join(TMP, ".gemini/config"), { recursive: true });
  const tools = await detectTools(TMP, true);
  expect(tools).toEqual(["antigravity"]);
});

test("global: detects Antigravity from the IDE's ~/.gemini/antigravity", async () => {
  mkdirSync(join(TMP, ".gemini/antigravity"), { recursive: true });
  const tools = await detectTools(TMP, true);
  expect(tools).toEqual(["antigravity"]);
});

test("global: detects Gemini CLI from ~/.gemini/settings.json", async () => {
  mkdirSync(join(TMP, ".gemini"), { recursive: true });
  writeFileSync(join(TMP, ".gemini/settings.json"), "{}");
  const tools = await detectTools(TMP, true);
  expect(tools).toEqual(["gemini"]);
});

test("global: an AGENTS.md in the home directory does not name Codex", async () => {
  writeFileSync(join(TMP, "AGENTS.md"), "# Agents");
  const tools = await detectTools(TMP, true);
  expect(tools).toEqual([]);
});

test("global: detects Claude Code, Codex and Antigravity together", async () => {
  mkdirSync(join(TMP, ".claude"), { recursive: true });
  mkdirSync(join(TMP, ".codex"), { recursive: true });
  mkdirSync(join(TMP, ".gemini/antigravity-cli"), { recursive: true });
  const tools = await detectTools(TMP, true);
  expect(tools.sort()).toEqual(["antigravity", "claude", "codex"]);
});
