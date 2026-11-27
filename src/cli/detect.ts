import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolName } from "./types";

const PROJECT_MARKERS: Record<ToolName, (cwd: string) => boolean> = {
  claude: (cwd) => existsSync(join(cwd, ".claude")),
  cursor: (cwd) => existsSync(join(cwd, ".cursor")),
  codex: (cwd) => existsSync(join(cwd, "AGENTS.md")),
  gemini: (cwd) => existsSync(join(cwd, ".gemini")),
  // .agents/ is shared with Codex, so a marker there would guess; Antigravity
  // is installed only when named with --tool.
  antigravity: () => false,
};

// A global install reads the home directory, where every harness keeps its own
// config dir. Antigravity lives inside ~/.gemini too, so the bare directory
// cannot name Gemini CLI there; its settings file can.
const GLOBAL_MARKERS: Record<ToolName, (home: string) => boolean> = {
  claude: (home) => existsSync(join(home, ".claude")),
  cursor: (home) => existsSync(join(home, ".cursor")),
  codex: (home) =>
    existsSync(join(home, ".codex")) ||
    (process.env.CODEX_HOME !== undefined && existsSync(process.env.CODEX_HOME)),
  gemini: (home) => existsSync(join(home, ".gemini/settings.json")),
  antigravity: (home) =>
    existsSync(join(home, ".gemini/antigravity-cli")) || existsSync(join(home, ".gemini/antigravity")),
};

export async function detectTools(cwd: string, isGlobal = false): Promise<ToolName[]> {
  const markers = isGlobal ? GLOBAL_MARKERS : PROJECT_MARKERS;
  const detected: ToolName[] = [];
  for (const [tool, check] of Object.entries(markers)) {
    if (check(cwd)) {
      detected.push(tool as ToolName);
    }
  }
  return detected;
}
