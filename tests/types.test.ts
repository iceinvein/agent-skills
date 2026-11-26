import { test, expect, spyOn } from "bun:test";
import { validateManifest, resolveInstallConfig, ACTIVATION_MODES } from "../src/cli/types";

test("validateManifest accepts valid prompt skill", () => {
  const manifest = {
    name: "test-skill",
    version: "1.0.0",
    description: "A test skill",
    author: "iceinvein",
    type: "prompt" as const,
    tools: ["claude" as const],
    files: { prompt: "SKILL.md" },
    install: {
      claude: { prompt: ".claude/skills/test-skill/SKILL.md" },
    },
  };
  expect(validateManifest(manifest)).toEqual({ ok: true, manifest });
});

test("validateManifest accepts valid code skill", () => {
  const manifest = {
    name: "code-intel",
    version: "1.0.0",
    description: "MCP server",
    author: "iceinvein",
    type: "code" as const,
    tools: ["claude" as const, "cursor" as const],
    mcp: {
      package: "@iceinvein/code-intelligence-mcp",
      command: "npx",
      args: ["-y", "@iceinvein/code-intelligence-mcp"],
    },
    install: {
      claude: {
        mcpServers: {
          "code-intel": { command: "npx", args: ["-y", "@iceinvein/code-intelligence-mcp"] },
        },
      },
      cursor: {
        mcpServers: {
          "code-intel": { command: "npx", args: ["-y", "@iceinvein/code-intelligence-mcp"] },
        },
      },
    },
  };
  expect(validateManifest(manifest)).toEqual({ ok: true, manifest });
});

test("validateManifest rejects manifest missing name", () => {
  const manifest = { version: "1.0.0", description: "x", author: "x", type: "prompt", tools: ["claude"], install: {} };
  const result = validateManifest(manifest as any);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("name");
});

test("validateManifest rejects manifest with invalid type", () => {
  const manifest = { name: "x", version: "1.0.0", description: "x", author: "x", type: "invalid", tools: ["claude"], install: {} };
  const result = validateManifest(manifest as any);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("type");
});

test("validateManifest rejects manifest with invalid tool", () => {
  const manifest = { name: "x", version: "1.0.0", description: "x", author: "x", type: "prompt", tools: ["vscode"], install: {} };
  const result = validateManifest(manifest as any);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("tool");
});

test("ACTIVATION_MODES contains session and global", () => {
  expect(ACTIVATION_MODES).toEqual(["session", "global"]);
});

test("validateManifest accepts manifest with activation block", () => {
  const data = {
    name: "terse",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/terse/SKILL.md" } },
    activation: {
      modes: ["session", "global"],
      default: "session",
      claudeHookDirective: "Activate terse skill at tight level for this session.",
    },
  };
  const result = validateManifest(data);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.manifest.activation?.modes).toEqual(["session", "global"]);
    expect(result.manifest.activation?.default).toBe("session");
  }
});

test("validateManifest rejects activation with unknown mode", () => {
  const data = {
    name: "terse",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/terse/SKILL.md" } },
    activation: { modes: ["always"], default: "always" },
  };
  const result = validateManifest(data);
  expect(result.ok).toBe(false);
});

test("validateManifest rejects activation with default not in modes", () => {
  const data = {
    name: "terse",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/terse/SKILL.md" } },
    activation: { modes: ["session"], default: "global" },
  };
  const result = validateManifest(data);
  expect(result.ok).toBe(false);
});

test("validateManifest accepts manifest without activation block", () => {
  const data = {
    name: "foo",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/foo/SKILL.md" } },
  };
  const result = validateManifest(data);
  expect(result.ok).toBe(true);
});

test("validateManifest rejects a non-string activation.claudeHookScript", () => {
  const result = validateManifest({
    name: "sluice",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/sluice/SKILL.md" } },
    activation: { modes: ["global"], default: "global", claudeHookScript: 3 },
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("claudeHookScript");
});

test("validateManifest rejects a non-string activation.claudeStopScript", () => {
  const result = validateManifest({
    name: "sluice",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/sluice/SKILL.md" } },
    activation: { modes: ["global"], default: "global", claudeStopScript: 3 },
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("claudeStopScript");
});

test("validateManifest rejects a non-string activation.claudeStatuslineScript", () => {
  const result = validateManifest({
    name: "sluice",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" } },
    activation: { modes: ["global"], default: "global", claudeStatuslineScript: 3 },
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("claudeStatuslineScript");
});

test("validateManifest rejects an activation.claudeEnv value that is not a string", () => {
  const result = validateManifest({
    name: "sluice",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/sluice/SKILL.md" } },
    activation: { modes: ["global"], default: "global", claudeEnv: { CLAUDE_CODE_ENABLE_TODO_TOOLS: 1 } },
  });
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("activation.claudeEnv.CLAUDE_CODE_ENABLE_TODO_TOOLS");
});

// Every one of these three is a bundle-relative path, and the install resolves
// it against bundleRoot. Without one the manifest validates clean and then
// wires nothing at all, which is the silent no-op this rejects instead.
for (const field of ["claudeHookScript", "claudeStopScript", "claudeStatuslineScript"]) {
  test(`validateManifest rejects activation.${field} with no install.claude.bundleRoot`, () => {
    const result = validateManifest({
      name: "sluice",
      version: "1.0.0",
      description: "x",
      author: "a",
      type: "prompt",
      tools: ["claude"],
      install: { claude: { prompt: ".claude/skills/sluice/SKILL.md" } },
      activation: { modes: ["global"], default: "global", [field]: "scripts/x.sh" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain(field);
      expect(result.error).toContain("bundleRoot");
    }
  });

  test(`validateManifest accepts activation.${field} alongside a bundleRoot`, () => {
    const result = validateManifest({
      name: "sluice",
      version: "1.0.0",
      description: "x",
      author: "a",
      type: "prompt",
      tools: ["claude"],
      install: {
        claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" },
      },
      activation: { modes: ["global"], default: "global", [field]: "scripts/x.sh" },
    });
    expect(result.ok).toBe(true);
  });
}

// A directive on its own needs no bundle: the hook echoes it and runs nothing.
test("validateManifest accepts a bare claudeHookDirective with no bundleRoot", () => {
  const result = validateManifest({
    name: "terse",
    version: "1.0.0",
    description: "x",
    author: "a",
    type: "prompt",
    tools: ["claude"],
    install: { claude: { prompt: ".claude/skills/terse/SKILL.md" } },
    activation: { modes: ["global"], default: "global", claudeHookDirective: "Activate terse." },
  });
  expect(result.ok).toBe(true);
});

const crossHarness = (over: Record<string, unknown>) => ({
  name: "magpie",
  version: "1.0.0",
  description: "x",
  author: "a",
  type: "prompt",
  tools: ["claude"],
  install: { claude: { prompt: ".claude/skills/magpie/SKILL.md" } },
  ...over,
});

// A manifest written for a newer CLI may name a harness this one has never
// heard of; the tools it does know still install.
test("validateManifest drops unknown tools and keeps the known ones", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const result = validateManifest(crossHarness({ tools: ["claude", "hal9000"] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.tools).toEqual(["claude"]);
  } finally {
    warn.mockRestore();
  }
});

test("validateManifest warns naming each unknown tool it drops", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    validateManifest(crossHarness({ tools: ["claude", "hal9000"] }));
    const written = warn.mock.calls.map((args) => args.join(" "));
    expect(written.some((line) => line.includes("hal9000"))).toBe(true);
  } finally {
    warn.mockRestore();
  }
});

test("validateManifest rejects a tools list with no supported tool", () => {
  const result = validateManifest(crossHarness({ tools: ["hal9000"] }));
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("No supported tools in 'tools'");
});

test("validateManifest rejects an install global that is not an object", () => {
  const result = validateManifest(
    crossHarness({
      tools: ["codex"],
      install: { codex: { prompt: ".codex/skills/magpie/SKILL.md", global: "yes" } },
    }),
  );
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("global");
});

test("validateManifest rejects an install global with a non-string prompt", () => {
  const result = validateManifest(
    crossHarness({
      tools: ["codex"],
      install: { codex: { prompt: ".codex/skills/magpie/SKILL.md", global: { prompt: 3 } } },
    }),
  );
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("global");
});

test("validateManifest rejects an install global with a non-string bundleRoot", () => {
  const result = validateManifest(
    crossHarness({
      tools: ["codex"],
      install: { codex: { prompt: ".codex/skills/magpie/SKILL.md", global: { bundleRoot: 3 } } },
    }),
  );
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("global.bundleRoot");
});

const codexInstall = {
  prompt: ".agents/skills/magpie/SKILL.md",
  bundleRoot: ".agents/skills/magpie",
  postinstall: "scripts/setup.sh",
  global: { prompt: ".codex/skills/magpie/SKILL.md", bundleRoot: ".codex/skills/magpie" },
};

test("resolveInstallConfig uses the global paths for a global install", () => {
  expect(resolveInstallConfig(codexInstall, true)).toEqual({
    prompt: ".codex/skills/magpie/SKILL.md",
    bundleRoot: ".codex/skills/magpie",
    postinstall: "scripts/setup.sh",
  });
});

test("resolveInstallConfig keeps the project paths for a project install", () => {
  expect(resolveInstallConfig(codexInstall, false)).toEqual({
    prompt: ".agents/skills/magpie/SKILL.md",
    bundleRoot: ".agents/skills/magpie",
    postinstall: "scripts/setup.sh",
    global: { prompt: ".codex/skills/magpie/SKILL.md", bundleRoot: ".codex/skills/magpie" },
  });
});

// Host hooks are bundle-relative paths for hosts other than Claude, so they
// need a non-Claude tool to name a bundleRoot to resolve against.
const hostHooksManifest = (activation: Record<string, unknown>, install?: Record<string, unknown>) => ({
  name: "sluice",
  version: "1.0.0",
  description: "x",
  author: "a",
  type: "prompt",
  tools: ["claude", "codex"],
  install: install ?? {
    claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" },
    codex: { prompt: ".agents/skills/sluice/SKILL.md", bundleRoot: ".agents/skills/sluice" },
  },
  activation: { modes: ["global"], default: "global", ...activation },
});

test("validateManifest accepts activation.hooks naming sessionStart, stop and statusline scripts", () => {
  const result = validateManifest(
    hostHooksManifest({
      hooks: { sessionStart: "scripts/start.sh", stop: "scripts/stop.sh", statusline: "scripts/status.sh" },
    }),
  );
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.manifest.activation?.hooks).toEqual({
      sessionStart: "scripts/start.sh",
      stop: "scripts/stop.sh",
      statusline: "scripts/status.sh",
    });
  }
});

test("validateManifest rejects an activation.hooks that is not an object", () => {
  const result = validateManifest(hostHooksManifest({ hooks: "scripts/start.sh" }));
  expect(result).toEqual({ ok: false, error: "'activation.hooks' must be an object" });
});

test("validateManifest rejects a non-string activation.hooks entry", () => {
  const result = validateManifest(hostHooksManifest({ hooks: { stop: 3 } }));
  expect(result).toEqual({ ok: false, error: "'activation.hooks.stop' must be a string" });
});

// A later manifest may add a hook key this CLI does not know. Failing on it
// would stop the skill installing for every tool, Claude included.
test("validateManifest drops an unknown key in activation.hooks and keeps the known ones", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const result = validateManifest(
      hostHooksManifest({ hooks: { stop: "scripts/stop.sh", preToolUse: "scripts/x.sh" } }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.activation?.hooks).toEqual({ stop: "scripts/stop.sh" });
  } finally {
    warn.mockRestore();
  }
});

test("validateManifest warns naming the unknown activation.hooks key it drops", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    validateManifest(hostHooksManifest({ hooks: { stop: "scripts/stop.sh", preToolUse: "scripts/x.sh" } }));
    const written = warn.mock.calls.map((args) => args.join(" "));
    expect(written.some((line) => line.includes("activation.hooks.preToolUse"))).toBe(true);
  } finally {
    warn.mockRestore();
  }
});

test("validateManifest rejects activation.hooks when only claude has a bundleRoot", () => {
  const result = validateManifest(
    hostHooksManifest(
      { hooks: { stop: "scripts/stop.sh" } },
      {
        claude: { prompt: ".claude/skills/sluice/SKILL.md", bundleRoot: ".claude/skills/sluice" },
        codex: { prompt: ".agents/skills/sluice/SKILL.md" },
      },
    ),
  );
  expect(result).toEqual({
    ok: false,
    error: "'activation.hooks' is resolved against a tool's 'bundleRoot', and none is set",
  });
});
