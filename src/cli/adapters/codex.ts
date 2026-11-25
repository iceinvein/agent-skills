import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeInstalledFiles, runScript, writeBundle } from "./bundle";
import type { Adapter } from "./claude";

type CodexHook = { type: string; command?: string; timeout?: number };
type CodexHookGroup = { hooks?: CodexHook[] };
type CodexHooksFile = { hooks?: Record<string, CodexHookGroup[]>; [key: string]: unknown };

// Quotes a string for a POSIX shell single-quoted literal: the directive and
// the install path both come from outside the command, and an apostrophe in
// either would otherwise end the literal early.
function shq(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

// Our hooks are recognised by the bundle path they run, so a reinstall finds
// them without a marker field Codex might reject. Every command we write quotes
// that path, so the leading quote keeps a foreign command holding it as a
// suffix from matching, and the trailing / keeps a prefix bundle dir from it.
function isOurs(hook: CodexHook, bundleDir: string): boolean {
  return (hook.command ?? "").includes(shq(`${bundleDir}/`).slice(0, -1));
}

// Codex reads its global hooks from CODEX_HOME when that is set. The caller
// says whether the install is global: cwd being the home directory is not
// proof of it.
export function codexHooksPath(cwd: string, isGlobal: boolean | undefined): string {
  const codexHome = process.env.CODEX_HOME;
  return isGlobal && codexHome ? join(codexHome, "hooks.json") : join(cwd, ".codex/hooks.json");
}

// CODEX_HOME may have changed since the install, so a global remove also tries
// the path an install without it would have used; a file holding none of ours
// is left as it is.
export function codexHooksPathsToUnwire(cwd: string, isGlobal: boolean | undefined): string[] {
  const projectPath = join(cwd, ".codex/hooks.json");
  const path = codexHooksPath(cwd, isGlobal);
  return path === projectPath ? [path] : [path, projectPath];
}

export async function wireCodexHooks(
  hooksPath: string,
  bundleDir: string,
  directive: string | undefined,
  hooks: { sessionStart?: string; stop?: string }
): Promise<void> {
  const file: CodexHooksFile = existsSync(hooksPath) ? await Bun.file(hooksPath).json() : {};
  if (!file.hooks) file.hooks = {};

  const commands: Record<string, string> = {};
  if (hooks.sessionStart) {
    const script = shq(join(bundleDir, hooks.sessionStart));
    // The directive comes first so the session reads it before anything the
    // script prints, and the existence guard keeps a moved bundle from failing
    // every session start.
    const run = `if [ -f ${script} ]; then bash ${script} --host codex; fi`;
    commands.SessionStart = directive === undefined ? run : `echo ${shq(directive)}; ${run}`;
  }
  // No echo here: Codex reads the Stop hook's stdout as its JSON decision. The
  // guard makes a moved bundle a no-op rather than an exit 127 on every turn.
  if (hooks.stop) {
    const script = shq(join(bundleDir, hooks.stop));
    commands.Stop = `if [ -f ${script} ]; then bash ${script} --host codex; fi`;
  }

  // Events the manifest has dropped are walked too, so a hook an earlier
  // install wrote does not outlive the script it runs.
  const events = new Set([...Object.keys(file.hooks), ...Object.keys(commands)]);
  for (const event of events) {
    const command = commands[event];
    const ourHook: CodexHook = { type: "command", command, timeout: 10 };
    let placed = false;
    const kept: CodexHookGroup[] = [];
    for (const group of file.hooks[event] ?? []) {
      const groupHooks = group.hooks ?? [];
      if (!groupHooks.some((h) => isOurs(h, bundleDir))) {
        kept.push(group);
        continue;
      }
      const next: CodexHook[] = [];
      for (const hook of groupHooks) {
        if (!isOurs(hook, bundleDir)) next.push(hook);
        else if (command !== undefined && !placed) {
          next.push(ourHook);
          placed = true;
        }
      }
      if (next.length > 0) kept.push({ ...group, hooks: next });
    }
    if (command !== undefined && !placed) kept.push({ hooks: [ourHook] });
    if (kept.length > 0) file.hooks[event] = kept;
    else if ((file.hooks[event] ?? []).length > 0) delete file.hooks[event];
  }

  mkdirSync(dirname(hooksPath), { recursive: true });
  await Bun.write(hooksPath, JSON.stringify(file, null, 2) + "\n");
}

export async function unwireCodexHooks(hooksPath: string, bundleDir: string): Promise<void> {
  if (!existsSync(hooksPath)) return;
  const file: CodexHooksFile = await Bun.file(hooksPath).json();
  if (!file.hooks) return;

  let changed = false;
  for (const [event, groups] of Object.entries(file.hooks)) {
    const kept: CodexHookGroup[] = [];
    for (const group of groups) {
      const hooks = (group.hooks ?? []).filter((h) => !isOurs(h, bundleDir));
      if (hooks.length === (group.hooks ?? []).length) {
        kept.push(group);
        continue;
      }
      changed = true;
      if (hooks.length > 0) kept.push({ ...group, hooks });
    }
    if (kept.length === 0) delete file.hooks[event];
    else file.hooks[event] = kept;
  }
  if (!changed) return;
  if (Object.keys(file.hooks).length === 0) delete file.hooks;
  await Bun.write(hooksPath, JSON.stringify(file, null, 2) + "\n");
}

export const codexAdapter: Adapter = {
  name: "codex",

  async install(cwd, manifest, files, activation, isGlobal) {
    const installed: string[] = [];
    const config = manifest.install.codex;
    if (!config) return installed;

    // Codex does not support MCP
    if (config.mcpServers) {
      console.warn(`⚠ Codex does not support MCP servers — skipping MCP install for '${manifest.name}'`);
      return installed;
    }

    // Append prompt to AGENTS.md
    if (config.append && config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const agentsPath = join(cwd, config.prompt);
      let existing = "";
      if (existsSync(agentsPath)) {
        existing = await Bun.file(agentsPath).text();
      }

      const content = files.get(manifest.files!.prompt!)!;
      const section = [
        `\n<!-- agent-skills:start:${manifest.name} -->`,
        content,
        `<!-- agent-skills:end:${manifest.name} -->\n`,
      ].join("\n");

      await Bun.write(agentsPath, existing + section);
      installed.push("AGENTS.md");
    }

    // Without append, the prompt is a skill file of its own (SKILL.md in a
    // skill directory) rather than a section of a shared AGENTS.md.
    if (!config.append && config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const targetPath = join(cwd, config.prompt);
      mkdirSync(dirname(targetPath), { recursive: true });
      await Bun.write(targetPath, files.get(manifest.files!.prompt!)!);
      installed.push(config.prompt);

      if (config.bundleRoot && manifest.bundle) {
        const skip = new Set([manifest.files!.prompt!]);
        installed.push(...(await writeBundle(cwd, config.bundleRoot, files, skip)));
      }

      if (config.postinstall && config.bundleRoot) {
        const scriptPath = join(cwd, config.bundleRoot, config.postinstall);
        const result = runScript(scriptPath, join(cwd, config.bundleRoot));
        if (!result.ok) {
          console.error(`postinstall script '${config.postinstall}' exited with code ${result.code}`);
        }
      }

      // The hooks file is shared with other tools, so it is never returned as
      // an installed path: the lockfile must not hand it to a file removal.
      if (activation === "global" && manifest.activation?.hooks && config.bundleRoot) {
        await wireCodexHooks(
          codexHooksPath(cwd, isGlobal),
          join(cwd, config.bundleRoot),
          manifest.activation.claudeHookDirective,
          manifest.activation.hooks
        );
        console.log("Codex runs these hooks only after you trust them: open /hooks in Codex.");
      }
    }

    return installed;
  },

  async remove(cwd, manifest, installedFiles, isGlobal) {
    const config = manifest.install.codex;
    if (!config) return;

    if (config.append && config.prompt) {
      const agentsPath = join(cwd, config.prompt);
      if (existsSync(agentsPath)) {
        const content = await Bun.file(agentsPath).text();
        const startMarker = `<!-- agent-skills:start:${manifest.name} -->`;
        const endMarker = `<!-- agent-skills:end:${manifest.name} -->`;
        const startIdx = content.indexOf(startMarker);
        const endIdx = content.indexOf(endMarker);

        if (startIdx !== -1 && endIdx !== -1) {
          const before = content.slice(0, startIdx).replace(/\n$/, "");
          const after = content.slice(endIdx + endMarker.length).replace(/^\n/, "");
          await Bun.write(agentsPath, before + after);
        }
      }
    }

    if (!config.append && config.prompt) {
      // The install's activation is not known here, so a session install with
      // no hooks file is a no-op rather than a reason to skip this.
      if (config.bundleRoot) {
        for (const hooksPath of codexHooksPathsToUnwire(cwd, isGlobal)) {
          await unwireCodexHooks(hooksPath, join(cwd, config.bundleRoot));
        }
      }

      // Run postremove before deleting files (so the script is still on disk)
      if (config.postremove && config.bundleRoot) {
        const scriptPath = join(cwd, config.bundleRoot, config.postremove);
        const result = runScript(scriptPath, join(cwd, config.bundleRoot));
        if (!result.ok) {
          console.error(`postremove script '${config.postremove}' exited with code ${result.code}`);
        }
      }

      const stops = [cwd];
      // The skills directory is shared with other skills and other tools, so
      // pruning stops at the skill's own parent whether or not it has a bundle.
      if (config.bundleRoot) stops.push(join(cwd, config.bundleRoot, ".."));
      else stops.push(join(cwd, dirname(config.prompt), ".."));
      removeInstalledFiles(cwd, installedFiles, stops, new Set());
    }
  },
};
