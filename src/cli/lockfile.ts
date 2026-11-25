import { join } from "node:path";
import type { ActivationMode, Lockfile, LockfileEntry, ToolInstallRecord, ToolName } from "./types";

const LOCKFILE_NAME = ".agent-skills.lock";

type PreChangeEntry = {
  version: string;
  tools: ToolName[];
  installedAt: string;
  files: string[];
  activation?: ActivationMode;
};

// An entry written before per-tool records kept one flat file list for every
// tool it named, so each tool gets that whole list; removal filters it down to
// the tool's own paths.
function fromPreChangeEntry(entry: PreChangeEntry): LockfileEntry {
  const record: ToolInstallRecord = {
    version: entry.version,
    files: entry.files,
    ...(entry.activation !== undefined ? { activation: entry.activation } : {}),
  };
  const tools: LockfileEntry["tools"] = {};
  for (const tool of entry.tools) tools[tool] = record;
  return { installedAt: entry.installedAt, tools };
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// Tools installed at different times can sit at different versions; the
// lowest is the one furthest behind, so it is the one reported.
export function lowestInstalledVersion(entry: LockfileEntry): string {
  const versions = (Object.values(entry.tools) as ToolInstallRecord[]).map((record) => record.version);
  return versions.reduce((lowest, version) => (compareVersions(version, lowest) < 0 ? version : lowest));
}

export async function readLockfile(cwd: string): Promise<Lockfile> {
  const path = join(cwd, LOCKFILE_NAME);
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return { skills: {} };
  }
  const lockfile = await file.json();
  for (const [name, entry] of Object.entries(lockfile.skills)) {
    if (Array.isArray((entry as LockfileEntry | PreChangeEntry).tools)) {
      lockfile.skills[name] = fromPreChangeEntry(entry as PreChangeEntry);
    }
  }
  return lockfile;
}

export async function writeLockfile(cwd: string, lockfile: Lockfile): Promise<void> {
  const path = join(cwd, LOCKFILE_NAME);
  await Bun.write(path, JSON.stringify(lockfile, null, 2) + "\n");
}

export async function addSkillToLockfile(
  cwd: string,
  skillName: string,
  tool: ToolName,
  record: ToolInstallRecord
): Promise<void> {
  const lockfile = await readLockfile(cwd);
  const tools = lockfile.skills[skillName]?.tools ?? {};
  tools[tool] = record;
  lockfile.skills[skillName] = { installedAt: new Date().toISOString(), tools };
  await writeLockfile(cwd, lockfile);
}

export async function removeSkillFromLockfile(
  cwd: string,
  skillName: string
): Promise<void> {
  const lockfile = await readLockfile(cwd);
  delete lockfile.skills[skillName];
  await writeLockfile(cwd, lockfile);
}
