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

// `stops` exists because a file such as .claude/agents/x.md never passes the
// bundle root's parent, so without the caller's other stops the walk would
// climb on and delete .claude and the project directory itself whenever they
// happened to be empty.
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
      // rmdirSync, not rmSync: rmSync on a directory throws unless it is
      // recursive, so this walk used to break on its first step and leave
      // the skill's directory standing empty after every removal. rmdirSync
      // deletes only an empty directory and refuses a populated one, which
      // is exactly the guard this loop wants.
      try { rmdirSync(dir); } catch { break; }
      dir = dirname(dir);
    }
  }
}
