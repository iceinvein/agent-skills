import { existsSync, statSync, unlinkSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readLockfile, removeSkillFromLockfile } from "../lockfile";
import { fetchSkillManifest } from "../github";
import { getAdapter } from "../adapters";
import { unwireEnv, unwireSessionStartHook, unwireStatusLine } from "../adapters/claude";
import { codexHooksPathsToUnwire, unwireCodexHooks } from "../adapters/codex";
import { unwireAntigravityHooks, unwireAntigravityStatusLine } from "../adapters/antigravity";
import { resolveInstallConfig, type LockfileEntry, type SkillManifest, type ToolInstallRecord, type ToolName } from "../types";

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
  ".codex/hooks.json",
  ".agents/hooks.json",
  ".gemini/config/hooks.json",
  "AGENTS.md",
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

async function cutAgentsSection(agentsPath: string, skillName: string): Promise<void> {
  if (!existsSync(agentsPath)) return;
  const content = await Bun.file(agentsPath).text();
  const startMarker = `<!-- agent-skills:start:${skillName} -->`;
  const endMarker = `<!-- agent-skills:end:${skillName} -->`;
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1) return;
  const before = content.slice(0, startIdx).replace(/\n$/, "");
  const after = content.slice(endIdx + endMarker.length).replace(/^\n/, "");
  await Bun.write(agentsPath, before + after);
}

// Removes what the given records installed without a manifest block to say
// how: used when the manifest cannot be fetched, and for a tool the manifest
// no longer lists. Without the block we cannot tell which mcpServers keys
// inside a shared config file belong to this skill, so those files are never
// deleted and their mcpServers entries are left alone. The skill's own
// SessionStart hook carries a `skill` marker on any install since the marker
// existed (see matchesSkillDirective in ../adapters/claude), so it can be
// stripped out without the manifest; an entry wired before the marker is only
// recognised by its directive, which this path does not have, so such an entry
// survives here. Everything else genuinely owned by the skill (its prompt
// file, its bundle directory) is still removed.
async function removeWithoutManifest(
  cwd: string,
  skillName: string,
  tools: LockfileEntry["tools"],
  reason: string,
  isGlobal: boolean
): Promise<{ removed: string[]; warnings: string[] }> {
  const removed: string[] = [];
  const warnings: string[] = [];

  // Codex and agy hooks live in files no record lists, so they are found by
  // what they carry: codex's by the bundle path in their command, agy's by the
  // group named for the skill. The bundle is the directory of a SKILL.md in the
  // record; a record read from a pre-change lockfile holds every tool's, and a
  // directory that is not the bundle matches no hook, so each is tried. A codex
  // install appended to AGENTS.md has no SKILL.md and wires no hooks.
  const skillDirs = (record: ToolInstallRecord) =>
    record.files.filter((f) => f.endsWith("SKILL.md")).map((f) => join(cwd, dirname(f)));
  if (tools.codex) {
    for (const bundleDir of skillDirs(tools.codex)) {
      for (const hooksPath of codexHooksPathsToUnwire(cwd, isGlobal)) {
        await unwireCodexHooks(hooksPath, bundleDir);
      }
    }
  }
  if (tools.antigravity) {
    await unwireAntigravityHooks(join(cwd, ".gemini/config/hooks.json"), skillName);
    await unwireAntigravityHooks(join(cwd, ".agents/hooks.json"), skillName);
    for (const bundleDir of skillDirs(tools.antigravity)) {
      await unwireAntigravityStatusLine(join(cwd, ".gemini/antigravity-cli/settings.json"), bundleDir);
    }
  }

  const files = [...new Set((Object.values(tools) as ToolInstallRecord[]).flatMap((record) => record.files))];
  for (const file of files) {
    // An appended codex install owns only its marked section of AGENTS.md, and
    // the markers carry the skill name, so the section is cut out exactly.
    if (file === "AGENTS.md") {
      await cutAgentsSection(join(cwd, file), skillName);
      continue;
    }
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
        `${reason}. Left '${file}' in place, removing '${skillName}'s SessionStart hook and status line from it; any MCP server entries it owns were not touched.`
      );
      continue;
    }

    const fullPath = join(cwd, file);
    if (!existsSync(fullPath)) continue;
    removeFileOrDir(fullPath);
    removed.push(file);
  }

  return { removed, warnings };
}

export async function removeSkill(
  cwd: string,
  skillName: string,
  isGlobal: boolean,
  manifest?: SkillManifest
): Promise<RemoveResult> {
  const lockfile = await readLockfile(cwd);
  const entry = lockfile.skills[skillName];

  if (!entry) {
    return { ok: false, error: `Skill '${skillName}' is not installed` };
  }

  const records = Object.entries(entry.tools) as [ToolName, ToolInstallRecord][];
  const allFiles = [...new Set(records.flatMap(([, record]) => record.files))];

  // The record says which env keys the install added, so they come back out
  // whether or not the manifest can be fetched.
  const envAdded = entry.tools.claude?.env;
  if (envAdded) await unwireEnv(join(cwd, ".claude/settings.json"), envAdded);

  // Fetch manifest to know how to clean up (MCP entries, etc.)
  const manifestResult = manifest ? { ok: true as const, manifest } : await fetchSkillManifest(skillName);

  if (manifestResult.ok) {
    // A tool the manifest no longer lists has no block for its adapter to
    // remove by, so it goes the way an unreachable manifest's would.
    const dropped: LockfileEntry["tools"] = {};
    // Use adapters for clean removal
    for (const [tool, record] of records) {
      const adapter = getAdapter(tool);
      const manifest = manifestResult.manifest;
      const rawConfig = manifest.install[tool];
      if (!rawConfig) {
        dropped[tool] = record;
        continue;
      }
      const config = resolveInstallConfig(rawConfig, isGlobal);
      // A record read from a pre-change lockfile lists every tool's files, so
      // the filter still matters: it keeps one adapter off another's paths.
      const toolFiles = record.files.filter((f) => {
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
      const resolved = { ...manifest, install: { ...manifest.install, [tool]: config } };
      await adapter.remove(cwd, resolved, toolFiles, isGlobal);
    }

    let warnings: string[] = [];
    if (Object.keys(dropped).length > 0) {
      ({ warnings } = await removeWithoutManifest(
        cwd,
        skillName,
        dropped,
        `The manifest no longer lists ${Object.keys(dropped).join(", ")}`,
        isGlobal
      ));
    }

    await removeSkillFromLockfile(cwd, skillName);
    return { ok: true, removed: allFiles, ...(warnings.length > 0 ? { warnings } : {}) };
  }

  const { removed, warnings } = await removeWithoutManifest(
    cwd,
    skillName,
    entry.tools,
    `Manifest unavailable (${manifestResult.error})`,
    isGlobal
  );
  await removeSkillFromLockfile(cwd, skillName);
  return { ok: true, removed, ...(warnings.length > 0 ? { warnings } : {}) };
}

