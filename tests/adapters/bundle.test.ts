import { test, expect, beforeEach, afterEach } from "bun:test";
import { removeInstalledFiles, writeBundle } from "../../src/cli/adapters/bundle";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TMP = join(import.meta.dir, ".tmp-bundle");

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});

afterEach(() => {
  rmSync(TMP, { recursive: true, force: true });
});

function isExecutable(path: string): boolean {
  return (statSync(path).mode & 0o111) !== 0;
}

test("writeBundle writes nested files under the bundle root and returns their cwd-relative paths", async () => {
  const files = new Map([
    ["README.md", "# Readme"],
    ["scripts/lib/util.ts", "export const x = 1;"],
  ]);
  const written = await writeBundle(TMP, ".agents/skills/demo", files, new Set());

  expect(written).toEqual([".agents/skills/demo/README.md", ".agents/skills/demo/scripts/lib/util.ts"]);
  expect(readFileSync(join(TMP, ".agents/skills/demo/scripts/lib/util.ts"), "utf-8")).toBe("export const x = 1;");
});

test("writeBundle leaves out the paths in skip", async () => {
  const files = new Map([
    ["SKILL.md", "# Skill"],
    ["notes.md", "notes"],
  ]);
  const written = await writeBundle(TMP, "bundle", files, new Set(["SKILL.md"]));

  expect(written).toEqual(["bundle/notes.md"]);
  expect(existsSync(join(TMP, "bundle/SKILL.md"))).toBe(false);
});

test("writeBundle marks bin files, shell scripts and shebang files executable", async () => {
  const files = new Map([
    ["bin/x", "plain"],
    ["a.sh", "echo hi"],
    ["run.ts", "#!/usr/bin/env bun\nconsole.log(1);"],
  ]);
  await writeBundle(TMP, "bundle", files, new Set());

  expect(isExecutable(join(TMP, "bundle/bin/x"))).toBe(true);
  expect(isExecutable(join(TMP, "bundle/a.sh"))).toBe(true);
  expect(isExecutable(join(TMP, "bundle/run.ts"))).toBe(true);
});

test("writeBundle leaves a plain markdown file non-executable", async () => {
  await writeBundle(TMP, "bundle", new Map([["doc.md", "# Doc"]]), new Set());

  expect(isExecutable(join(TMP, "bundle/doc.md"))).toBe(false);
});

function seedSkill(): void {
  mkdirSync(join(TMP, ".claude/skills/demo/scripts"), { recursive: true });
  writeFileSync(join(TMP, ".claude/skills/demo/SKILL.md"), "# Skill");
  writeFileSync(join(TMP, ".claude/skills/demo/scripts/run.sh"), "echo hi");
}

test("removeInstalledFiles deletes the files and prunes the emptied skill directory", () => {
  seedSkill();
  removeInstalledFiles(
    TMP,
    [".claude/skills/demo/SKILL.md", ".claude/skills/demo/scripts/run.sh"],
    [join(TMP, ".claude"), TMP],
    new Set()
  );

  expect(existsSync(join(TMP, ".claude/skills/demo"))).toBe(false);
});

test("removeInstalledFiles stops pruning at a path in stops", () => {
  seedSkill();
  removeInstalledFiles(
    TMP,
    [".claude/skills/demo/SKILL.md", ".claude/skills/demo/scripts/run.sh"],
    [join(TMP, ".claude/skills"), TMP],
    new Set()
  );

  expect(existsSync(join(TMP, ".claude/skills"))).toBe(true);
});

test("removeInstalledFiles leaves a file listed in keep", () => {
  mkdirSync(join(TMP, ".claude"), { recursive: true });
  writeFileSync(join(TMP, ".claude/settings.json"), "{}");
  removeInstalledFiles(TMP, [".claude/settings.json"], [TMP], new Set([".claude/settings.json"]));

  expect(readFileSync(join(TMP, ".claude/settings.json"), "utf-8")).toBe("{}");
});

test("removeInstalledFiles removes a listed directory with its contents", () => {
  seedSkill();
  removeInstalledFiles(TMP, [".claude/skills/demo"], [join(TMP, ".claude"), TMP], new Set());

  expect(existsSync(join(TMP, ".claude/skills/demo"))).toBe(false);
});

test("removeInstalledFiles tolerates a file that is already gone", () => {
  seedSkill();
  removeInstalledFiles(
    TMP,
    [".claude/skills/demo/missing.md", ".claude/skills/demo/SKILL.md"],
    [join(TMP, ".claude"), TMP],
    new Set()
  );

  expect(existsSync(join(TMP, ".claude/skills/demo/SKILL.md"))).toBe(false);
  expect(existsSync(join(TMP, ".claude/skills/demo/scripts/run.sh"))).toBe(true);
});
