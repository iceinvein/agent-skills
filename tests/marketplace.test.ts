import { test, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildMarketplace, type ModManifest, type SkillManifest } from "../scripts/marketplace";

function skill(overrides: Partial<SkillManifest> = {}): SkillManifest {
  return {
    name: "magpie",
    description: "Collects things.",
    version: "1.2.3",
    author: "iceinvein",
    tools: ["claude"],
    ...overrides,
  };
}

function mod(overrides: Partial<ModManifest & { dir: string }> = {}): ModManifest & { dir: string } {
  return {
    name: "magpie-panel",
    description: "Review panel for magpie runs.",
    version: "0.1.0",
    author: { name: "iceinvein" },
    dir: "magpie-panel",
    ...overrides,
  };
}

test("buildMarketplace turns a Claude skill into a plugin entry under the iceinvein-skills marketplace", () => {
  expect(buildMarketplace([skill()], [])).toEqual({
    name: "iceinvein-skills",
    owner: { name: "iceinvein" },
    description: "Thinking frameworks from foundational software engineering texts, installed as skills for AI coding agents.",
    plugins: [
      {
        name: "magpie",
        source: "./skills/magpie",
        description: "Collects things.",
        version: "1.2.3",
        author: { name: "iceinvein" },
      },
    ],
  });
});

test("buildMarketplace omits a skill whose tools do not include claude", () => {
  expect(buildMarketplace([skill({ tools: ["codex", "cursor"] })], []).plugins).toEqual([]);
});

test("buildMarketplace gives a session-activated skill no hooks", () => {
  const [entry] = buildMarketplace([
    skill({ activation: { default: "session", claudeHookDirective: "Pick a channel." } }),
  ], []).plugins;
  expect("hooks" in entry!).toBe(false);
});

test("buildMarketplace wires directive, hook script and stop script of a global skill into SessionStart and Stop", () => {
  const [entry] = buildMarketplace([
    skill({
      activation: {
        default: "global",
        claudeHookDirective: "Pick a channel.",
        claudeHookScript: "scripts/session-start.sh",
        claudeStopScript: "scripts/stop-guard.sh",
      },
    }),
  ], []).plugins;
  expect(entry!.hooks).toEqual({
    SessionStart: [
      {
        hooks: [
          {
            type: "command",
            command: "echo 'Pick a channel.'; bash \"${CLAUDE_PLUGIN_ROOT}/scripts/session-start.sh\"",
          },
        ],
      },
    ],
    Stop: [
      {
        hooks: [{ type: "command", command: "bash \"${CLAUDE_PLUGIN_ROOT}/scripts/stop-guard.sh\"" }],
      },
    ],
  });
});

test("buildMarketplace gives a global skill with only a directive an echo SessionStart hook and no Stop hook", () => {
  const [entry] = buildMarketplace([
    skill({ activation: { default: "global", claudeHookDirective: "Pick a channel." } }),
  ], []).plugins;
  expect(entry!.hooks).toEqual({
    SessionStart: [{ hooks: [{ type: "command", command: "echo 'Pick a channel.'" }] }],
  });
});

test("buildMarketplace shell-escapes a single quote in the directive", () => {
  const [entry] = buildMarketplace([
    skill({ activation: { default: "global", claudeHookDirective: "It's on." } }),
  ], []).plugins;
  expect(entry!.hooks?.SessionStart?.[0]?.hooks[0]?.command).toBe("echo 'It'\\''s on.'");
});

test("buildMarketplace roots a bundleSiblings skill at the skills dir, loads only its own skill and pins no version", () => {
  const [entry] = buildMarketplace([
    skill({ name: "improve-my-codebase", plugin: { bundleSiblings: true } }),
  ], []).plugins;
  expect(entry).toEqual({
    name: "improve-my-codebase",
    source: "./skills",
    skills: ["./improve-my-codebase"],
    description: "Collects things.",
    author: { name: "iceinvein" },
  });
  expect("version" in entry!).toBe(false);
});

test("buildMarketplace resolves a bundleSiblings skill's hook scripts inside its own dir under the skills root", () => {
  const [entry] = buildMarketplace([
    skill({
      name: "sluice",
      plugin: { bundleSiblings: true },
      activation: {
        default: "global",
        claudeHookDirective: "Pick a channel.",
        claudeHookScript: "scripts/session-start.sh",
        claudeStopScript: "scripts/stop-guard.sh",
      },
    }),
  ], []).plugins;
  expect(entry!.hooks).toEqual({
    SessionStart: [
      {
        hooks: [
          {
            type: "command",
            command: "echo 'Pick a channel.'; bash \"${CLAUDE_PLUGIN_ROOT}/sluice/scripts/session-start.sh\"",
          },
        ],
      },
    ],
    Stop: [
      {
        hooks: [{ type: "command", command: "bash \"${CLAUDE_PLUGIN_ROOT}/sluice/scripts/stop-guard.sh\"" }],
      },
    ],
  });
});

test("buildMarketplace sorts plugins by name", () => {
  const names = buildMarketplace([skill({ name: "sluice" }), skill({ name: "bug-hunter" }), skill({ name: "magpie" })], [])
    .plugins.map((p) => p.name);
  expect(names).toEqual(["bug-hunter", "magpie", "sluice"]);
});

test("buildMarketplace lists a mod as a plugin entry sourced from its mods dir", () => {
  expect(buildMarketplace([], [mod({ dir: "panel-dir" })]).plugins).toEqual([
    {
      name: "magpie-panel",
      source: "./mods/panel-dir",
      description: "Review panel for magpie runs.",
      version: "0.1.0",
      author: { name: "iceinvein" },
    },
  ]);
});

test("buildMarketplace sorts mods in with the skills by name", () => {
  const names = buildMarketplace(
    [skill({ name: "sluice" }), skill({ name: "bug-hunter" })],
    [mod({ name: "magpie-panel" }), mod({ name: "auto-theme" })],
  ).plugins.map((p) => p.name);
  expect(names).toEqual(["auto-theme", "bug-hunter", "magpie-panel", "sluice"]);
});

test("buildMarketplace refuses a mod named like a skill, since plugin names are the install key", () => {
  expect(() => buildMarketplace([skill({ name: "magpie" })], [mod({ name: "magpie" })])).toThrow(
    "mods/magpie-panel: plugin name 'magpie' is already a skill",
  );
});

// Plugin users install from the default branch, so a bump commit that leaves the
// marketplace on the old version hides the update until the next release.
test("the committed marketplace matches the skill and mod manifests (run `bun run build:index` to refresh)", () => {
  const repoRoot = join(import.meta.dir, "..");
  const skillsDir = join(repoRoot, "skills");
  const manifests: SkillManifest[] = readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, "skill.json")))
    .map((entry) => JSON.parse(readFileSync(join(skillsDir, entry.name, "skill.json"), "utf8")));
  const modsDir = join(repoRoot, "mods");
  const mods: Array<ModManifest & { dir: string }> = readdirSync(modsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const data = JSON.parse(readFileSync(join(modsDir, entry.name, ".claude-plugin", "plugin.json"), "utf8"));
      return { name: data.name, description: data.description, version: data.version, author: { name: data.author.name }, dir: entry.name };
    });
  const committed = JSON.parse(readFileSync(join(repoRoot, ".claude-plugin", "marketplace.json"), "utf8"));
  expect(committed).toEqual(buildMarketplace(manifests, mods));
});
