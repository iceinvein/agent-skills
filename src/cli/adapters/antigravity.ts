import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeInstalledFiles, runScript, writeBundle } from "./bundle";
import type { Adapter } from "./claude";

type HookEntry = { type: "command"; command: string; timeout: number };
type HooksFile = Record<string, Record<string, HookEntry[]>>;
type Settings = Record<string, unknown>;

// Quotes a string for a POSIX shell single-quoted literal, as the claude
// adapter does: the directive and the install path both come from outside the
// command line, and an apostrophe in either would end the literal early.
function shq(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

// agy reads hooks.json as named groups of events, so the skill owns a whole
// group and never has to tell its entries apart from another tool's. Callers
// name the group for the skill, which is the name remove has in hand when no
// manifest can be fetched.
export async function wireAntigravityHooks(
  hooksPath: string,
  groupName: string,
  bundleDir: string,
  directive: string | undefined,
  hooks: { sessionStart?: string; stop?: string }
): Promise<void> {
  let file: HooksFile = {};
  if (existsSync(hooksPath)) {
    file = await Bun.file(hooksPath).json();
  }

  // agy does not inject a hook's plain stdout, so the directive travels as an
  // argument for the script to put into the message it does inject.
  const group: Record<string, HookEntry[]> = {};
  // Both hooks are guarded as the claude adapter's are: a bundle that moved
  // makes them no-ops rather than a 127 on every turn.
  if (hooks.sessionStart) {
    const script = shq(join(bundleDir, hooks.sessionStart));
    let args = "--host antigravity";
    if (directive !== undefined) args += ` --directive ${shq(directive)}`;
    const command = `if [ -f ${script} ]; then bash ${script} ${args}; fi`;
    group.SessionStart = [{ type: "command", command, timeout: 10 }];
  }
  if (hooks.stop) {
    const script = shq(join(bundleDir, hooks.stop));
    const command = `if [ -f ${script} ]; then bash ${script} --host antigravity; fi`;
    group.Stop = [{ type: "command", command, timeout: 10 }];
  }
  // A manifest that no longer lists either script must not leave the group an
  // earlier install wrote still running them.
  if (Object.keys(group).length === 0) {
    if (!(groupName in file)) return;
    delete file[groupName];
  } else {
    file[groupName] = group;
  }
  mkdirSync(dirname(hooksPath), { recursive: true });
  await Bun.write(hooksPath, JSON.stringify(file, null, 2) + "\n");
}

export async function unwireAntigravityHooks(hooksPath: string, groupName: string): Promise<void> {
  if (!existsSync(hooksPath)) return;
  const file: HooksFile = await Bun.file(hooksPath).json();
  if (!(groupName in file)) return;
  delete file[groupName];
  await Bun.write(hooksPath, JSON.stringify(file, null, 2) + "\n");
}

// The status line is a single slot, so it is taken only while empty (`null` is
// the key present and the feature off) and a command someone else set is never
// replaced.
export async function wireAntigravityStatusLine(settingsPath: string, command: string): Promise<boolean> {
  let settings: Settings = {};
  if (existsSync(settingsPath)) {
    settings = await Bun.file(settingsPath).json();
  }
  if (settings.statusLine !== undefined && settings.statusLine !== null) return false;

  settings.statusLine = { type: "command", command };
  mkdirSync(dirname(settingsPath), { recursive: true });
  await Bun.write(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  return true;
}

// Whether the status line runs a script from this bundle, which is how an
// install from before the opt-in existed is recognised as having one.
export async function holdsAntigravityStatusLine(settingsPath: string, bundleDir: string): Promise<boolean> {
  if (!existsSync(settingsPath)) return false;
  const settings: Settings = await Bun.file(settingsPath).json();
  const statusLine = settings.statusLine;
  const command =
    typeof statusLine === "object" && statusLine !== null && "command" in statusLine ? statusLine.command : undefined;
  return typeof command === "string" && command.includes(`${bundleDir}/`);
}

export async function unwireAntigravityStatusLine(settingsPath: string, bundleDir: string): Promise<void> {
  if (!(await holdsAntigravityStatusLine(settingsPath, bundleDir))) return;
  const settings: Settings = await Bun.file(settingsPath).json();
  delete settings.statusLine;
  await Bun.write(settingsPath, JSON.stringify(settings, null, 2) + "\n");
}

// installSkill hands over the block with the `global` override already applied,
// and only that override puts the bundle under .gemini/, so the prefix is what
// tells a global install from a project one here.
function isGlobalInstall(bundleRoot: string): boolean {
  return bundleRoot.startsWith(".gemini/");
}

function hooksPathFor(cwd: string, bundleRoot: string): string {
  return isGlobalInstall(bundleRoot) ? join(cwd, ".gemini/config/hooks.json") : join(cwd, ".agents/hooks.json");
}

const SETTINGS_PATH = ".gemini/antigravity-cli/settings.json";

export const antigravityAdapter: Adapter = {
  name: "antigravity",

  async install(cwd, manifest, files, activation, _isGlobal, options) {
    const installed: string[] = [];
    const config = manifest.install.antigravity;
    if (!config) return installed;

    // Antigravity reads skills only as SKILL.md directories; a block written for
    // another shape would install nothing, so it is rejected rather than skipped.
    if (config.mcpServers) {
      throw new Error(`Antigravity install of '${manifest.name}' does not support mcpServers`);
    }
    if (config.append) {
      throw new Error(`Antigravity install of '${manifest.name}' does not support append`);
    }

    if (config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const targetPath = join(cwd, config.prompt);
      mkdirSync(dirname(targetPath), { recursive: true });
      await Bun.write(targetPath, files.get(manifest.files!.prompt!)!);
      installed.push(config.prompt);
    }

    if (config.bundleRoot && manifest.bundle) {
      const skip = new Set([manifest.files?.prompt ?? ""]);
      installed.push(...(await writeBundle(cwd, config.bundleRoot, files, skip)));
    }

    if (config.postinstall && config.bundleRoot) {
      const scriptPath = join(cwd, config.bundleRoot, config.postinstall);
      const result = runScript(scriptPath, join(cwd, config.bundleRoot));
      if (!result.ok) {
        console.error(`postinstall script '${config.postinstall}' exited with code ${result.code}`);
      }
    }

    const hooks = manifest.activation?.hooks;
    if (activation === "global" && hooks && config.bundleRoot) {
      const bundleDir = join(cwd, config.bundleRoot);
      await wireAntigravityHooks(
        hooksPathFor(cwd, config.bundleRoot),
        manifest.name,
        bundleDir,
        manifest.activation?.claudeHookDirective,
        hooks
      );
      // agy documents no project-scope status line, so only a global install
      // claims one.
      if (options?.statusline && hooks.statusline && isGlobalInstall(config.bundleRoot)) {
        // Guarded as the hooks are, and as claude.ts guards its status line:
        // this one runs on every redraw.
        const script = shq(join(bundleDir, hooks.statusline));
        const command = `if [ -f ${script} ]; then bash ${script}; fi`;
        await wireAntigravityStatusLine(join(cwd, SETTINGS_PATH), command);
      }
    }
    if (options?.statusline === false && config.bundleRoot && isGlobalInstall(config.bundleRoot)) {
      await unwireAntigravityStatusLine(join(cwd, SETTINGS_PATH), join(cwd, config.bundleRoot));
    }

    return installed;
  },

  async remove(cwd, manifest, installedFiles) {
    const config = manifest.install.antigravity;
    if (!config) return;

    // Run postremove before deleting files (so the script is still on disk)
    if (config.postremove && config.bundleRoot) {
      const scriptPath = join(cwd, config.bundleRoot, config.postremove);
      const result = runScript(scriptPath, join(cwd, config.bundleRoot));
      if (!result.ok) {
        console.error(`postremove script '${config.postremove}' exited with code ${result.code}`);
      }
    }

    if (config.bundleRoot) {
      const bundleDir = join(cwd, config.bundleRoot);
      await unwireAntigravityHooks(hooksPathFor(cwd, config.bundleRoot), manifest.name);
      if (isGlobalInstall(config.bundleRoot)) {
        await unwireAntigravityStatusLine(join(cwd, SETTINGS_PATH), bundleDir);
      }
    }

    // The skills directory above the skill's own is shared with Codex, so
    // pruning empty directories stops below it.
    const stops = [cwd];
    if (config.bundleRoot) stops.push(join(cwd, config.bundleRoot, ".."));
    else if (config.prompt) stops.push(join(cwd, dirname(config.prompt), ".."));
    removeInstalledFiles(cwd, installedFiles, stops, new Set());
  },
};
