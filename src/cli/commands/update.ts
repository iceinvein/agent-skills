// src/cli/commands/update.ts
import { homedir } from "node:os";
import { join } from "node:path";
import { lowestInstalledVersion, readLockfile } from "../lockfile";
import { fetchSkillManifest, fetchAllSkillFiles } from "../github";
import { removeSkill } from "./remove";
import { installSkill } from "./install";
import { holdsStatusLine } from "../adapters/claude";
import { holdsAntigravityStatusLine } from "../adapters/antigravity";
import { resolveInstallConfig, type SkillManifest, type ToolInstallRecord, type ToolName } from "../types";

// A record from before the statusline opt-in existed carries no choice, so the
// slot itself is read: one that already runs this skill's script was claimed by
// the install and counts as opted in, so an update does not take it away.
async function holdsOwnStatusLine(
  cwd: string,
  tool: ToolName,
  manifest: SkillManifest,
  isGlobal: boolean
): Promise<boolean> {
  if (tool === "claude") return holdsStatusLine(join(cwd, ".claude/settings.json"), manifest.name);
  if (tool === "antigravity") {
    const config = manifest.install.antigravity;
    const bundleRoot = config ? resolveInstallConfig(config, isGlobal).bundleRoot : undefined;
    if (bundleRoot === undefined) return false;
    return holdsAntigravityStatusLine(join(cwd, ".gemini/antigravity-cli/settings.json"), join(cwd, bundleRoot));
  }
  return false;
}

type UpdateResult =
  | { ok: true; from: string; to: string; skipped: ToolName[]; warnings: string[] }
  | { ok: false; error: string };

export async function updateSkill(cwd: string, skillName: string): Promise<UpdateResult> {
  const lockfile = await readLockfile(cwd);
  const entry = lockfile.skills[skillName];

  if (!entry) {
    return { ok: false, error: `Skill '${skillName}' is not installed` };
  }

  const records = Object.entries(entry.tools) as [ToolName, ToolInstallRecord][];
  const oldVersion = lowestInstalledVersion(entry);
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

  // A tool the new manifest dropped is removed with the rest and not
  // reinstalled; one failed reinstall must not cost the tools after it theirs.
  const manifest = manifestResult.manifest;
  const kept = records.filter(([tool]) => manifest.tools.includes(tool));
  const skipped = records.filter(([tool]) => !manifest.tools.includes(tool)).map(([tool]) => tool);

  // Read before removal, which gives the slot back.
  const statusline = new Map<ToolName, boolean>();
  for (const [tool, record] of kept) {
    statusline.set(tool, record.statusline === true || (await holdsOwnStatusLine(cwd, tool, manifest, isGlobal)));
  }

  const removeResult = await removeSkill(cwd, skillName, isGlobal, manifest);
  if (!removeResult.ok) {
    return { ok: false, error: removeResult.error };
  }

  // Re-install with latest, each tool at the activation it was installed with
  const failures: string[] = [];
  for (const [tool, record] of kept) {
    const installResult = await installSkill(cwd, manifest, filesResult, [tool], record.activation, isGlobal, {
      statusline: statusline.get(tool),
    });
    if (!installResult.ok) failures.push(installResult.error);
  }
  if (failures.length > 0) {
    return { ok: false, error: failures.join("; ") };
  }

  return { ok: true, from: oldVersion, to: manifest.version, skipped, warnings: removeResult.warnings ?? [] };
}

type UpdateAllResult = Array<
  | { name: string; ok: true; from: string; to: string; skipped: ToolName[]; warnings: string[] }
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
