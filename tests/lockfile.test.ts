import { test, expect, beforeEach, afterEach } from "bun:test";
import { readLockfile, writeLockfile, addSkillToLockfile, removeSkillFromLockfile } from "../src/cli/lockfile";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const TMP = join(import.meta.dir, ".tmp-lockfile");

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

test("readLockfile returns empty lockfile when file does not exist", async () => {
  const lock = await readLockfile(TMP);
  expect(lock).toEqual({ skills: {} });
});

test("writeLockfile creates lockfile and readLockfile reads it back", async () => {
  const lock = {
    skills: {
      "design-review": {
        installedAt: "2026-03-30T10:00:00Z",
        tools: {
          claude: { version: "1.0.0", files: [".claude/skills/design-review/SKILL.md"] },
        },
      },
    },
  };
  await writeLockfile(TMP, lock);
  const result = await readLockfile(TMP);
  expect(result).toEqual(lock);
});

test("addSkillToLockfile adds entry to existing lockfile", async () => {
  await addSkillToLockfile(TMP, "design-review", "claude", {
    version: "1.0.0",
    files: [".claude/skills/design-review/SKILL.md"],
  });

  const lock = await readLockfile(TMP);
  expect(lock.skills["design-review"]).toBeDefined();
  expect(lock.skills["design-review"].tools.claude?.version).toBe("1.0.0");
});

test("addSkillToLockfile replaces only the named tool's record", async () => {
  await addSkillToLockfile(TMP, "sluice", "claude", {
    version: "1.0.0",
    files: [".claude/skills/sluice/SKILL.md"],
    activation: "global",
  });
  await addSkillToLockfile(TMP, "sluice", "codex", {
    version: "1.0.0",
    files: [".agents/skills/sluice/SKILL.md"],
  });
  await addSkillToLockfile(TMP, "sluice", "codex", {
    version: "2.0.0",
    files: [".agents/skills/sluice/SKILL.md", ".agents/skills/sluice/scripts/run.sh"],
    activation: "session",
  });

  const lock = await readLockfile(TMP);
  expect(lock.skills["sluice"].tools).toEqual({
    claude: { version: "1.0.0", files: [".claude/skills/sluice/SKILL.md"], activation: "global" },
    codex: {
      version: "2.0.0",
      files: [".agents/skills/sluice/SKILL.md", ".agents/skills/sluice/scripts/run.sh"],
      activation: "session",
    },
  });
});

test("readLockfile reads a pre-change entry as one shared record per listed tool", async () => {
  await Bun.write(
    join(TMP, ".agent-skills.lock"),
    JSON.stringify({
      skills: {
        terse: {
          version: "1.2.0",
          tools: ["claude", "codex"],
          installedAt: "2026-03-30T10:00:00Z",
          files: [".claude/skills/terse/SKILL.md", ".agents/skills/terse/SKILL.md"],
          activation: "global",
        },
      },
    })
  );

  const lock = await readLockfile(TMP);
  const shared = {
    version: "1.2.0",
    files: [".claude/skills/terse/SKILL.md", ".agents/skills/terse/SKILL.md"],
    activation: "global" as const,
  };
  expect(lock.skills["terse"]).toEqual({
    installedAt: "2026-03-30T10:00:00Z",
    tools: { claude: shared, codex: shared },
  });
});

test("removeSkillFromLockfile removes entry", async () => {
  await addSkillToLockfile(TMP, "design-review", "claude", {
    version: "1.0.0",
    files: [".claude/skills/design-review/SKILL.md"],
  });

  await removeSkillFromLockfile(TMP, "design-review");
  const lock = await readLockfile(TMP);
  expect(lock.skills["design-review"]).toBeUndefined();
});

test("writeLockfile persists lastUpdateCheck field", async () => {
  const lock = {
    lastUpdateCheck: "2026-04-12T10:00:00Z",
    skills: {
      "design-review": {
        installedAt: "2026-03-30T10:00:00Z",
        tools: {
          claude: { version: "1.0.0", files: [".claude/skills/design-review/SKILL.md"] },
        },
      },
    },
  };
  await writeLockfile(TMP, lock);
  const result = await readLockfile(TMP);
  expect(result.lastUpdateCheck).toBe("2026-04-12T10:00:00Z");
});

test("readLockfile returns undefined lastUpdateCheck when field absent", async () => {
  const lock = await readLockfile(TMP);
  expect(lock.lastUpdateCheck).toBeUndefined();
});
