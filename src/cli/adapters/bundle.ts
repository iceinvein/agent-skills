import { chmodSync, existsSync, mkdirSync, rmSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

export function shouldBeExecutable(relPath: string, content: string): boolean {
  if (relPath.endsWith(".sh")) return true;
  if (relPath.startsWith("bin/") || relPath.includes("/bin/")) return true;
  if (content.startsWith("#!")) return true;
  return false;
}

export function runScript(scriptPath: string, cwd: string): { ok: boolean; code: number } {
  if (!existsSync(scriptPath)) return { ok: true, code: 0 };
  const result = Bun.spawnSync(["bash", scriptPath], {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  return { ok: result.exitCode === 0, code: result.exitCode ?? 1 };
}

export async function writeBundle(
  cwd: string,
  bundleRoot: string,
  files: Map<string, string>,
  skip: Set<string>
): Promise<string[]> {
  const written: string[] = [];
  for (const [relPath, content] of files) {
    if (skip.has(relPath)) continue;
    const targetRel = join(bundleRoot, relPath);
    const targetPath = join(cwd, targetRel);
    mkdirSync(dirname(targetPath), { recursive: true });
    await Bun.write(targetPath, content);
    if (shouldBeExecutable(relPath, content)) {
      chmodSync(targetPath, 0o755);
    }
    written.push(targetRel);
  }
  return written;
}

// The walk removes every empty parent it reaches, so callers must list in
// `stops` each directory it must never delete, such as the tool's config root
// and cwd.
export function removeInstalledFiles(
  cwd: string,
  files: string[],
  stops: string[],
  keep: Set<string>
): void {
  for (const file of files) {
    if (keep.has(file)) continue;
    const fullPath = join(cwd, file);
    if (!existsSync(fullPath)) continue;
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        rmSync(fullPath, { recursive: true, force: true });
      } else {
        unlinkSync(fullPath);
      }
    } catch {}
    let dir = dirname(fullPath);
    while (!stops.includes(dir) && dir.startsWith(`${cwd}/`)) {
      // rmdirSync, not rmSync: it deletes only an empty directory and throws
      // on a populated one, which is the guard this loop needs.
      try { rmdirSync(dir); } catch { break; }
      dir = dirname(dir);
    }
  }
}
