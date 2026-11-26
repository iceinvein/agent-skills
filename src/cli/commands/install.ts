// src/cli/commands/install.ts
import { join } from "node:path";
import { resolveInstallConfig, type SkillManifest, type ToolName, type ActivationMode, type InstallOptions } from "../types";
import { getAdapter } from "../adapters";
import { heldEnv, wireEnv } from "../adapters/claude";
import { addSkillToLockfile, readLockfile } from "../lockfile";

export type InstallResult =
  | { ok: true; installed: Record<string, string[]>; skipped: string[] }
  | { ok: false; error: string };

export async function installSkill(
  cwd: string,
  manifest: SkillManifest,
  files: Map<string, string>,
  targetTools: ToolName[],
  activation: ActivationMode | undefined,
  isGlobal: boolean,
  options: InstallOptions = {}
): Promise<InstallResult> {
  const compatibleTools = targetTools.filter((t) => manifest.tools.includes(t));
  const skipped = targetTools.filter((t) => !manifest.tools.includes(t));

  if (compatibleTools.length === 0) {
    return {
      ok: false,
      error: `Skill '${manifest.name}' does not support any of: ${targetTools.join(", ")}. Supported: ${manifest.tools.join(", ")}`,
    };
  }

  const installed: Record<string, string[]> = {};

  // A reinstall over an existing install replaces its record, so what that
  // record owned (the opt-in, the env keys it added) is carried forward.
  const previous = (await readLockfile(cwd)).skills[manifest.name]?.tools ?? {};

  for (const tool of compatibleTools) {
    const adapter = getAdapter(tool);
    const statusline = options.statusline === true || previous[tool]?.statusline === true;
    const config = manifest.install[tool];
    const resolved = config
      ? { ...manifest, install: { ...manifest.install, [tool]: resolveInstallConfig(config, isGlobal) } }
      : manifest;
    const toolFiles = await adapter.install(cwd, resolved, files, activation, isGlobal, { ...options, statusline });
    installed[tool] = toolFiles;
    // Set here rather than in the adapter because what was added has to reach
    // the lockfile, which is the only place removal can learn it from.
    const claudeEnv = manifest.activation?.claudeEnv;
    const settingsPath = join(cwd, ".claude/settings.json");
    const previousEnv = previous[tool]?.env;
    const envAdded = {
      ...(previousEnv ? await heldEnv(settingsPath, previousEnv) : {}),
      ...(tool === "claude" && activation === "global" && claudeEnv ? await wireEnv(settingsPath, claudeEnv) : {}),
    };
    await addSkillToLockfile(cwd, manifest.name, tool, {
      version: manifest.version,
      files: toolFiles,
      ...(activation !== undefined ? { activation } : {}),
      ...(statusline ? { statusline: true as const } : {}),
      ...(Object.keys(envAdded).length > 0 ? { env: envAdded } : {}),
    });
  }

  return { ok: true, installed, skipped };
}
