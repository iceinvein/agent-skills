// Each Claude skill becomes one plugin whose root is its skill dir, so the
// skill-relative hook script paths in skill.json resolve under CLAUDE_PLUGIN_ROOT.

export type SkillManifest = {
  name: string;
  description: string;
  version: string;
  author: string;
  tools: string[];
  activation?: {
    default: "session" | "global";
    claudeHookDirective?: string;
    claudeHookScript?: string;
    claudeStopScript?: string;
  };
  plugin?: { bundleSiblings?: boolean };
};

// A mod carries its own plugin.json, so its marketplace entry mirrors that file.
export type ModManifest = {
  name: string;
  description: string;
  version: string;
  author: { name: string };
};

export type HookGroup = { hooks: { type: "command"; command: string }[] };

export type PluginEntry = {
  name: string;
  source: string;
  skills?: string[];
  description: string;
  version?: string;
  author: { name: string };
  hooks?: { SessionStart?: HookGroup[]; Stop?: HookGroup[] };
};

export type MarketplaceFile = {
  name: "iceinvein-skills";
  owner: { name: "iceinvein" };
  description: "Thinking frameworks from foundational software engineering texts, installed as skills for AI coding agents.";
  plugins: PluginEntry[];
};

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

// Left as a literal so Claude Code expands it at hook run time, not us at build time.
function pluginScript(relativePath: string): string {
  return `bash "\${CLAUDE_PLUGIN_ROOT}/${relativePath}"`;
}

function commandGroup(command: string): HookGroup[] {
  return [{ hooks: [{ type: "command", command }] }];
}

// scriptDir is where the skill dir sits relative to the plugin root: "" when the
// skill dir is the root, "<name>/" when the plugin root is the skills dir.
function buildHooks(activation: NonNullable<SkillManifest["activation"]>, scriptDir: string): PluginEntry["hooks"] {
  const hooks: NonNullable<PluginEntry["hooks"]> = {};

  const sessionStart: string[] = [];
  if (activation.claudeHookDirective) sessionStart.push(`echo ${shellQuote(activation.claudeHookDirective)}`);
  if (activation.claudeHookScript) sessionStart.push(pluginScript(scriptDir + activation.claudeHookScript));
  if (sessionStart.length > 0) hooks.SessionStart = commandGroup(sessionStart.join("; "));

  if (activation.claudeStopScript) hooks.Stop = commandGroup(pluginScript(scriptDir + activation.claudeStopScript));

  return Object.keys(hooks).length > 0 ? hooks : undefined;
}

export function buildMarketplace(skills: SkillManifest[], mods: Array<ModManifest & { dir: string }>): MarketplaceFile {
  const skillPlugins = skills
    .filter((skill) => skill.tools.includes("claude"))
    .map((skill): PluginEntry => {
      // A skill that reads its sibling skill dirs ships the whole skills dir,
      // loading only itself. It pins no version so Claude Code versions it by
      // commit, and a change to any sibling still reaches plugin users.
      const entry: PluginEntry = skill.plugin?.bundleSiblings
        ? {
            name: skill.name,
            source: "./skills",
            skills: [`./${skill.name}`],
            description: skill.description,
            author: { name: skill.author },
          }
        : {
            name: skill.name,
            source: `./skills/${skill.name}`,
            description: skill.description,
            version: skill.version,
            author: { name: skill.author },
          };
      // Session-activated skills are opted into per session by the CLI, so a
      // plugin install must not fire their hooks in every session.
      if (skill.activation?.default === "global") {
        const hooks = buildHooks(skill.activation, skill.plugin?.bundleSiblings ? `${skill.name}/` : "");
        if (hooks) entry.hooks = hooks;
      }
      return entry;
    });

  const modPlugins = mods.map((mod): PluginEntry => {
    // Plugin names are the install key, so a clash would make one unreachable.
    if (skillPlugins.some((entry) => entry.name === mod.name)) {
      throw new Error(`mods/${mod.dir}: plugin name '${mod.name}' is already a skill`);
    }
    return {
      name: mod.name,
      source: `./mods/${mod.dir}`,
      description: mod.description,
      version: mod.version,
      author: { name: mod.author.name },
    };
  });

  const plugins = [...skillPlugins, ...modPlugins].sort((a, b) => a.name.localeCompare(b.name));

  return {
    name: "iceinvein-skills",
    owner: { name: "iceinvein" },
    description: "Thinking frameworks from foundational software engineering texts, installed as skills for AI coding agents.",
    plugins,
  };
}
