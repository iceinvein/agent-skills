import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeInstalledFiles, runScript, writeBundle } from "./bundle";
import type { Adapter } from "./claude";

export const codexAdapter: Adapter = {
  name: "codex",

  async install(cwd, manifest, files, _activation) {
    const installed: string[] = [];
    const config = manifest.install.codex;
    if (!config) return installed;

    // Codex does not support MCP
    if (config.mcpServers) {
      console.warn(`⚠ Codex does not support MCP servers — skipping MCP install for '${manifest.name}'`);
      return installed;
    }

    // Append prompt to AGENTS.md
    if (config.append && config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const agentsPath = join(cwd, config.prompt);
      let existing = "";
      if (existsSync(agentsPath)) {
        existing = await Bun.file(agentsPath).text();
      }

      const content = files.get(manifest.files!.prompt!)!;
      const section = [
        `\n<!-- agent-skills:start:${manifest.name} -->`,
        content,
        `<!-- agent-skills:end:${manifest.name} -->\n`,
      ].join("\n");

      await Bun.write(agentsPath, existing + section);
      installed.push("AGENTS.md");
    }

    // Without append, the prompt is a skill file of its own (SKILL.md in a
    // skill directory) rather than a section of a shared AGENTS.md.
    if (!config.append && config.prompt && files.has(manifest.files?.prompt ?? "")) {
      const targetPath = join(cwd, config.prompt);
      mkdirSync(dirname(targetPath), { recursive: true });
      await Bun.write(targetPath, files.get(manifest.files!.prompt!)!);
      installed.push(config.prompt);

      if (config.bundleRoot && manifest.bundle) {
        const skip = new Set([manifest.files!.prompt!]);
        installed.push(...(await writeBundle(cwd, config.bundleRoot, files, skip)));
      }

      if (config.postinstall && config.bundleRoot) {
        const scriptPath = join(cwd, config.bundleRoot, config.postinstall);
        const result = runScript(scriptPath, join(cwd, config.bundleRoot));
        if (!result.ok) {
          console.error(`postinstall script '${config.postinstall}' exited with code ${result.code}`);
        }
      }
    }

    return installed;
  },

  async remove(cwd, manifest, installedFiles) {
    const config = manifest.install.codex;
    if (!config) return;

    if (config.append && config.prompt) {
      const agentsPath = join(cwd, config.prompt);
      if (existsSync(agentsPath)) {
        const content = await Bun.file(agentsPath).text();
        const startMarker = `<!-- agent-skills:start:${manifest.name} -->`;
        const endMarker = `<!-- agent-skills:end:${manifest.name} -->`;
        const startIdx = content.indexOf(startMarker);
        const endIdx = content.indexOf(endMarker);

        if (startIdx !== -1 && endIdx !== -1) {
          const before = content.slice(0, startIdx).replace(/\n$/, "");
          const after = content.slice(endIdx + endMarker.length).replace(/^\n/, "");
          await Bun.write(agentsPath, before + after);
        }
      }
    }

    if (!config.append && config.prompt) {
      // Run postremove before deleting files (so the script is still on disk)
      if (config.postremove && config.bundleRoot) {
        const scriptPath = join(cwd, config.bundleRoot, config.postremove);
        const result = runScript(scriptPath, join(cwd, config.bundleRoot));
        if (!result.ok) {
          console.error(`postremove script '${config.postremove}' exited with code ${result.code}`);
        }
      }

      const stops = [cwd];
      // The skills directory is shared with other skills and other tools, so
      // pruning stops at the skill's own parent whether or not it has a bundle.
      if (config.bundleRoot) stops.push(join(cwd, config.bundleRoot, ".."));
      else stops.push(join(cwd, dirname(config.prompt), ".."));
      removeInstalledFiles(cwd, installedFiles, stops, new Set());
    }
  },
};
