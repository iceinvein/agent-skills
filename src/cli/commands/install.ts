// src/cli/commands/install.ts
import { resolveInstallConfig, type SkillManifest, type ToolName, type ActivationMode } from "../types";
import { getAdapter } from "../adapters";
import { addSkillToLockfile } from "../lockfile";

export type InstallResult =
  | { ok: true; installed: Record<string, string[]>; skipped: string[] }
  | { ok: false; error: string };

export async function installSkill(
  cwd: string,
  manifest: SkillManifest,
  files: Map<string, string>,
  targetTools: ToolName[],
  activation: ActivationMode | undefined,
  isGlobal: boolean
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

  for (const tool of compatibleTools) {
    const adapter = getAdapter(tool);
    const config = manifest.install[tool];
    const resolved = config
      ? { ...manifest, install: { ...manifest.install, [tool]: resolveInstallConfig(config, isGlobal) } }
      : manifest;
    const toolFiles = await adapter.install(cwd, resolved, files, activation, isGlobal);
    installed[tool] = toolFiles;
    await addSkillToLockfile(cwd, manifest.name, tool, {
      version: manifest.version,
      files: toolFiles,
      ...(activation !== undefined ? { activation } : {}),
    });
  }

  return { ok: true, installed, skipped };
}
