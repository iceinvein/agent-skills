import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeInstalledFiles, runScript, writeBundle } from "./bundle";
import type { Adapter } from "./claude";

export const antigravityAdapter: Adapter = {
  name: "antigravity",

  async install(cwd, manifest, files, _activation) {
    const installed: string[] = [];
    const config = manifest.install.antigravity;
    if (!config) return installed;

    // Antigravity reads skills only as SKILL.md directories; a block written for
    // another shape would install nothing, so it is rejected rather than skipped.
    if (config.mcpServers) {
      throw new Error(`Antigravity install of '${manifest.name}' does not support mcpServers`);
    }
    if (config.append) {
      throw new Error(`Antigravity install of '${manifest.name}' does not support append`);
    }

    if (config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const targetPath = join(cwd, config.prompt);
      mkdirSync(dirname(targetPath), { recursive: true });
      await Bun.write(targetPath, files.get(manifest.files!.prompt!)!);
      installed.push(config.prompt);
    }

    if (config.bundleRoot && manifest.bundle) {
      const skip = new Set([manifest.files?.prompt ?? ""]);
      installed.push(...(await writeBundle(cwd, config.bundleRoot, files, skip)));
    }

    if (config.postinstall && config.bundleRoot) {
      const scriptPath = join(cwd, config.bundleRoot, config.postinstall);
      const result = runScript(scriptPath, join(cwd, config.bundleRoot));
      if (!result.ok) {
        console.error(`postinstall script '${config.postinstall}' exited with code ${result.code}`);
      }
    }

    return installed;
  },

  async remove(cwd, manifest, installedFiles) {
    const config = manifest.install.antigravity;
    if (!config) return;

    // Run postremove before deleting files (so the script is still on disk)
    if (config.postremove && config.bundleRoot) {
      const scriptPath = join(cwd, config.bundleRoot, config.postremove);
      const result = runScript(scriptPath, join(cwd, config.bundleRoot));
      if (!result.ok) {
        console.error(`postremove script '${config.postremove}' exited with code ${result.code}`);
      }
    }

    // The skills directory above the skill's own is shared with Codex, so
    // pruning empty directories stops below it.
    const stops = [cwd];
    if (config.bundleRoot) stops.push(join(cwd, config.bundleRoot, ".."));
    else if (config.prompt) stops.push(join(cwd, dirname(config.prompt), ".."));
    removeInstalledFiles(cwd, installedFiles, stops, new Set());
  },
};
