// src/cli/commands/update.ts
import { homedir } from "node:os";
import { readLockfile } from "../lockfile";
import { fetchSkillManifest, fetchAllSkillFiles } from "../github";
import { removeSkill } from "./remove";
import { installSkill } from "./install";
import type { ToolName } from "../types";

type UpdateResult =
  | { ok: true; from: string; to: string }
  | { ok: false; error: string };

export async function updateSkill(cwd: string, skillName: string): Promise<UpdateResult> {
  const lockfile = await readLockfile(cwd);
  const entry = lockfile.skills[skillName];

  if (!entry) {
    return { ok: false, error: `Skill '${skillName}' is not installed` };
  }

  const oldVersion = entry.version;
  const tools = entry.tools;
  const activation = entry.activation;
  const isGlobal = cwd === homedir();

  // Fetch latest manifest
  const manifestResult = await fetchSkillManifest(skillName);
  if (!manifestResult.ok) {
    return { ok: false, error: manifestResult.error };
  }

  // Fetch latest files
  const filesResult = await fetchAllSkillFiles(skillName, manifestResult.manifest);
  if ("error" in filesResult) {
    return { ok: false, error: filesResult.error };
  }

  // Remove old installation
  await removeSkill(cwd, skillName, isGlobal);

  // Re-install with latest
  const installResult = await installSkill(cwd, manifestResult.manifest, filesResult, tools as ToolName[], activation, isGlobal);
  if (!installResult.ok) {
    return { ok: false, error: installResult.error };
  }

  return { ok: true, from: oldVersion, to: manifestResult.manifest.version };
}

type UpdateAllResult = Array<
  | { name: string; ok: true; from: string; to: string }
  | { name: string; ok: false; error: string }
>;

export async function updateAllSkills(cwd: string): Promise<UpdateAllResult> {
  const lockfile = await readLockfile(cwd);
  const skillNames = Object.keys(lockfile.skills);

  if (skillNames.length === 0) return [];

  const results: UpdateAllResult = [];

  for (const name of skillNames) {
    const result = await updateSkill(cwd, name);
    results.push({ name, ...result });
  }

  return results;
}
