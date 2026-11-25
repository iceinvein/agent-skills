import { existsSync, statSync, unlinkSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { readLockfile, removeSkillFromLockfile } from "../lockfile";
import { fetchSkillManifest } from "../github";
import { getAdapter } from "../adapters";
import { unwireSessionStartHook, unwireStatusLine } from "../adapters/claude";
import { resolveInstallConfig, type ToolName } from "../types";

type RemoveResult =
  | { ok: true; removed: string[]; warnings?: string[] }
  | { ok: false; error: string };

// Config files that hold settings shared across every skill installed for a
// tool: hooks, permissions, environment variables, MCP servers. The fallback
// removal path (used when the manifest cannot be fetched) must never delete
// these outright, since it has no way to know which entries inside them
// belong to this skill and which belong to something else entirely.
const SHARED_CONFIG_FILES = new Set([
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".cursor/mcp.json",
  ".gemini/settings.json",
]);

function isSharedConfigFile(relPath: string): boolean {
  if (SHARED_CONFIG_FILES.has(relPath)) return true;
  // Generic guard for shapes not enumerated above: a settings/mcp config file
  // living directly under a tool's dotfolder (".claude/settings.json",
  // ".codex/mcp.json", and so on) is shared across skills, not skill-owned.
  const parts = relPath.split("/");
  const name = basename(relPath);
  const isConfigName = name === "settings.json" || name === "settings.local.json" || name === "mcp.json";
  return parts.length === 2 && parts[0].startsWith(".") && isConfigName;
}

function removeFileOrDir(fullPath: string): void {
  const stat = statSync(fullPath);
  if (stat.isDirectory()) {
    rmSync(fullPath, { recursive: true, force: true });
  } else {
    unlinkSync(fullPath);
  }
}

export async function removeSkill(cwd: string, skillName: string, isGlobal: boolean): Promise<RemoveResult> {
  const lockfile = await readLockfile(cwd);
  const entry = lockfile.skills[skillName];

  if (!entry) {
    return { ok: false, error: `Skill '${skillName}' is not installed` };
  }

  // Fetch manifest to know how to clean up (MCP entries, etc.)
  const manifestResult = await fetchSkillManifest(skillName);

  if (manifestResult.ok) {
    // Use adapters for clean removal
    for (const tool of entry.tools) {
      const adapter = getAdapter(tool as ToolName);
      const manifest = manifestResult.manifest;
      const rawConfig = manifest.install[tool as ToolName];
      const config = rawConfig ? resolveInstallConfig(rawConfig, isGlobal) : undefined;
      const toolFiles = entry.files.filter((f) => {
        if (!config) return false;
        if (config.prompt && f === config.prompt) return true;
        if (config.supporting && Object.values(config.supporting).includes(f)) return true;
        // Bundled trees (references/, scripts/) install under bundleRoot but
        // were never named here, so removal walked straight past them and left
        // the whole tree on disk, executables included. The shared-config guard
        // still applies: a bundleRoot high enough to contain settings.json must
        // not drag it out with the skill.
        if (config.bundleRoot && f.startsWith(`${config.bundleRoot}/`) && !isSharedConfigFile(f)) return true;
        if (config.mcpServers && (f.includes(".claude/settings") || f.includes(".cursor/mcp") || f.includes(".gemini/settings"))) return true;
        return false;
      });
      const resolved = config ? { ...manifest, install: { ...manifest.install, [tool]: config } } : manifest;
      await adapter.remove(cwd, resolved, toolFiles);
    }

    await removeSkillFromLockfile(cwd, skillName);
    return { ok: true, removed: entry.files };
  }

  // Fallback: the manifest could not be fetched (offline, or the skill was
  // never published to the GitHub master branch). Without it we cannot tell
  // which mcpServers keys inside a shared config file belong to this skill,
  // so those files are never deleted and their mcpServers entries are left
  // alone. The skill's own SessionStart hook carries a `skill` marker on any
  // install since the marker existed (see matchesSkillDirective in
  // ../adapters/claude), so it can be stripped out without the manifest; an
  // entry wired before the marker is only recognised by its directive, which
  // this path does not have, so such an entry survives here. Everything else
  // genuinely owned by the skill (its prompt file, its bundle directory) is
  // still removed.
  const removed: string[] = [];
  const warnings: string[] = [];

  for (const file of entry.files) {
    if (isSharedConfigFile(file)) {
      const fullPath = join(cwd, file);
      if (existsSync(fullPath)) {
        await unwireSessionStartHook(fullPath, skillName);
        // The statusLine slot names the skill in the path it points at, so it
        // can be given back without the manifest. Leaving it would point a
        // command that runs on every keystroke at a bundle this same loop is
        // about to delete.
        await unwireStatusLine(fullPath, skillName);
      }
      warnings.push(
        `Manifest unavailable (${manifestResult.error}). Left '${file}' in place, removing '${skillName}'s SessionStart hook and status line from it; any MCP server entries it owns were not touched.`
      );
      continue;
    }

    const fullPath = join(cwd, file);
    if (!existsSync(fullPath)) continue;
    removeFileOrDir(fullPath);
    removed.push(file);
  }

  await removeSkillFromLockfile(cwd, skillName);
  return { ok: true, removed, ...(warnings.length > 0 ? { warnings } : {}) };
}
