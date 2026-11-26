export const TOOL_NAMES = ["claude", "cursor", "codex", "gemini", "antigravity"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const SKILL_TYPES = ["prompt", "code", "hybrid"] as const;
export type SkillType = (typeof SKILL_TYPES)[number];

export const ACTIVATION_MODES = ["session", "global"] as const;
export type ActivationMode = (typeof ACTIVATION_MODES)[number];

export type ActivationConfig = {
  modes: ActivationMode[];
  default: ActivationMode;
  claudeHookDirective?: string;
  // Bundle-relative path of a script the SessionStart hook runs after echoing
  // the directive. It receives the harness's session JSON on stdin.
  claudeHookScript?: string;
  // Bundle-relative path of a script wired as a Stop hook: run when the model
  // tries to end its turn, and able to refuse with a reason.
  claudeStopScript?: string;
  // Bundle-relative path of a complete statusline command. Unlike the hook
  // keys, statusLine is a single slot, so it is claimed only when empty and
  // given back on removal; one already configured is never touched.
  claudeStatuslineScript?: string;
  // Bundle-relative scripts for hosts other than Claude, each resolved against
  // that host's own bundleRoot.
  hooks?: { sessionStart?: string; stop?: string; statusline?: string };
  // Environment variables a global Claude install sets in settings.json. A key
  // already present is left as it is; only keys the install added are taken
  // back on removal, and only while they still hold the value it wrote.
  claudeEnv?: Record<string, string>;
};

const HOST_HOOK_KEYS = ["sessionStart", "stop", "statusline"] as const;

export type McpServerConfig = {
  command: string;
  args: string[];
};

export type ToolInstallConfig = {
  prompt?: string;
  append?: boolean;
  supporting?: Record<string, string>;
  mcpServers?: Record<string, McpServerConfig>;
  bundleRoot?: string;
  postinstall?: string;
  postremove?: string;
  // A harness can read skills from a different place under the home directory
  // than under a project, so a global install may need its own paths.
  global?: { prompt?: string; bundleRoot?: string };
};

export function resolveInstallConfig(config: ToolInstallConfig, isGlobal: boolean): ToolInstallConfig {
  if (!isGlobal || config.global === undefined) return config;
  const { global, ...resolved } = config;
  if (global.prompt !== undefined) resolved.prompt = global.prompt;
  if (global.bundleRoot !== undefined) resolved.bundleRoot = global.bundleRoot;
  return resolved;
}

export type SkillBundle = {
  include: string[];
  exclude?: string[];
};

export type SkillManifest = {
  name: string;
  version: string;
  description: string;
  author: string;
  type: SkillType;
  tools: ToolName[];
  files?: {
    prompt?: string;
    supporting?: string[];
  };
  bundle?: SkillBundle;
  mcp?: {
    package: string;
    command: string;
    args: string[];
  };
  install: Partial<Record<ToolName, ToolInstallConfig>>;
  activation?: ActivationConfig;
};

export type ToolInstallRecord = {
  files: string[];
  version: string;
  activation?: ActivationMode;
  // The person asked for the status line at install. Kept so an update
  // re-wires it without being asked again.
  statusline?: true;
  // Env keys this install added to settings.json, with the value written, so
  // removal takes back exactly those.
  env?: Record<string, string>;
};

// Choices made on the command line that an adapter acts on.
// statusline is three-way: true opts in, false opts out and gives back a slot
// the skill holds, and absent keeps whatever an earlier install chose.
export type InstallOptions = {
  statusline?: boolean;
};

// One record per tool, since each tool is installed by its own command and can
// sit at its own version and activation.
export type LockfileEntry = {
  installedAt: string;
  tools: Partial<Record<ToolName, ToolInstallRecord>>;
};

export type Lockfile = {
  lastUpdateCheck?: string;
  skills: Record<string, LockfileEntry>;
};

export type ValidationResult =
  | { ok: true; manifest: SkillManifest }
  | { ok: false; error: string };

export function validateManifest(data: unknown): ValidationResult {
  if (typeof data !== "object" || data === null) {
    return { ok: false, error: "Manifest must be an object" };
  }

  const d = data as Record<string, unknown>;

  if (typeof d.name !== "string" || d.name.length === 0) {
    return { ok: false, error: "Missing or invalid 'name'" };
  }
  if (typeof d.version !== "string") {
    return { ok: false, error: "Missing or invalid 'version'" };
  }
  if (typeof d.description !== "string") {
    return { ok: false, error: "Missing or invalid 'description'" };
  }
  if (typeof d.author !== "string") {
    return { ok: false, error: "Missing or invalid 'author'" };
  }
  if (!SKILL_TYPES.includes(d.type as SkillType)) {
    return { ok: false, error: `Invalid 'type': must be one of ${SKILL_TYPES.join(", ")}` };
  }
  if (!Array.isArray(d.tools) || d.tools.length === 0) {
    return { ok: false, error: "Missing or empty 'tools' array" };
  }
  // A manifest written for a newer CLI may list a harness this one does not
  // know; the known ones still install, and only a list with none left fails.
  const tools: ToolName[] = [];
  for (const tool of d.tools) {
    if (TOOL_NAMES.includes(tool as ToolName)) {
      tools.push(tool as ToolName);
    } else {
      console.warn(`Ignoring unsupported tool '${tool}' in 'tools'`);
    }
  }
  if (tools.length === 0) {
    return { ok: false, error: `No supported tools in 'tools': must include one of ${TOOL_NAMES.join(", ")}` };
  }
  if (typeof d.install !== "object" || d.install === null) {
    return { ok: false, error: "Missing 'install' configuration" };
  }
  for (const [tool, block] of Object.entries(d.install as Record<string, unknown>)) {
    if (typeof block !== "object" || block === null) continue;
    const global = (block as Record<string, unknown>).global;
    if (global === undefined) continue;
    if (typeof global !== "object" || global === null || Array.isArray(global)) {
      return { ok: false, error: `'install.${tool}.global' must be an object` };
    }
    for (const field of ["prompt", "bundleRoot"] as const) {
      const value = (global as Record<string, unknown>)[field];
      if (value !== undefined && typeof value !== "string") {
        return { ok: false, error: `'install.${tool}.global.${field}' must be a string` };
      }
    }
  }

  if (d.bundle !== undefined) {
    if (typeof d.bundle !== "object" || d.bundle === null) {
      return { ok: false, error: "'bundle' must be an object" };
    }
    const b = d.bundle as Record<string, unknown>;
    if (!Array.isArray(b.include) || b.include.length === 0) {
      return { ok: false, error: "'bundle.include' must be a non-empty array" };
    }
    for (const p of b.include) {
      if (typeof p !== "string") {
        return { ok: false, error: "'bundle.include' entries must be strings" };
      }
    }
    if (b.exclude !== undefined) {
      if (!Array.isArray(b.exclude)) {
        return { ok: false, error: "'bundle.exclude' must be an array" };
      }
      for (const p of b.exclude) {
        if (typeof p !== "string") {
          return { ok: false, error: "'bundle.exclude' entries must be strings" };
        }
      }
    }
  }

  let hostHooks: Record<string, string> | undefined;
  if (d.activation !== undefined) {
    if (typeof d.activation !== "object" || d.activation === null) {
      return { ok: false, error: "'activation' must be an object" };
    }
    const a = d.activation as Record<string, unknown>;
    if (!Array.isArray(a.modes) || a.modes.length === 0) {
      return { ok: false, error: "'activation.modes' must be a non-empty array" };
    }
    for (const m of a.modes) {
      if (!ACTIVATION_MODES.includes(m as ActivationMode)) {
        return { ok: false, error: `Invalid activation mode '${m}': must be one of ${ACTIVATION_MODES.join(", ")}` };
      }
    }
    if (!ACTIVATION_MODES.includes(a.default as ActivationMode)) {
      return { ok: false, error: `Invalid 'activation.default': must be one of ${ACTIVATION_MODES.join(", ")}` };
    }
    if (!(a.modes as ActivationMode[]).includes(a.default as ActivationMode)) {
      return { ok: false, error: "'activation.default' must be one of 'activation.modes'" };
    }
    if (a.claudeHookDirective !== undefined && typeof a.claudeHookDirective !== "string") {
      return { ok: false, error: "'activation.claudeHookDirective' must be a string" };
    }
    if (a.claudeHookScript !== undefined && typeof a.claudeHookScript !== "string") {
      return { ok: false, error: "'activation.claudeHookScript' must be a string" };
    }
    if (a.claudeStopScript !== undefined && typeof a.claudeStopScript !== "string") {
      return { ok: false, error: "'activation.claudeStopScript' must be a string" };
    }
    if (a.claudeStatuslineScript !== undefined && typeof a.claudeStatuslineScript !== "string") {
      return { ok: false, error: "'activation.claudeStatuslineScript' must be a string" };
    }
    if (a.claudeEnv !== undefined) {
      if (typeof a.claudeEnv !== "object" || a.claudeEnv === null || Array.isArray(a.claudeEnv)) {
        return { ok: false, error: "'activation.claudeEnv' must be an object" };
      }
      for (const [key, value] of Object.entries(a.claudeEnv as Record<string, unknown>)) {
        if (typeof value !== "string") {
          return { ok: false, error: `'activation.claudeEnv.${key}' must be a string` };
        }
      }
    }

    // All three are bundle-relative paths the install resolves against
    // bundleRoot. Declared without one, the manifest validated clean and then
    // wired nothing: the Stop hook and the statusline were skipped outright and
    // the SessionStart hook echoed its directive with no script behind it. A
    // skill that asks for a script and silently gets none is the boundary to
    // fail at, and the manifest is where it can be said plainly.
    const claudeBundleRoot = (d.install as Record<string, any>).claude?.bundleRoot;
    if (claudeBundleRoot === undefined) {
      for (const field of ["claudeHookScript", "claudeStopScript", "claudeStatuslineScript"] as const) {
        if (a[field] !== undefined) {
          return {
            ok: false,
            error: `'activation.${field}' is resolved against 'install.claude.bundleRoot', which is not set`,
          };
        }
      }
    }

    if (a.hooks !== undefined) {
      if (typeof a.hooks !== "object" || a.hooks === null || Array.isArray(a.hooks)) {
        return { ok: false, error: "'activation.hooks' must be an object" };
      }
      hostHooks = {};
      for (const [key, value] of Object.entries(a.hooks as Record<string, unknown>)) {
        // A key a later CLI added is dropped rather than rejected, so an older
        // CLI still installs the skill, as it does for an unknown tool name.
        if (!HOST_HOOK_KEYS.includes(key as (typeof HOST_HOOK_KEYS)[number])) {
          console.warn(`Ignoring unknown key 'activation.hooks.${key}'`);
          continue;
        }
        if (typeof value !== "string") {
          return { ok: false, error: `'activation.hooks.${key}' must be a string` };
        }
        hostHooks[key] = value;
      }
      // Same silent no-op as the claude scripts above: with no host bundle to
      // resolve against, the install would wire none of these hooks.
      const hostHasBundleRoot = Object.entries(d.install as Record<string, any>).some(
        ([tool, config]) => tool !== "claude" && config?.bundleRoot !== undefined,
      );
      if (!hostHasBundleRoot) {
        return { ok: false, error: "'activation.hooks' is resolved against a tool's 'bundleRoot', and none is set" };
      }
    }
  }

  const manifest = { ...d, tools } as unknown as SkillManifest;
  if (hostHooks !== undefined) manifest.activation = { ...manifest.activation!, hooks: hostHooks };
  return { ok: true, manifest };
}
