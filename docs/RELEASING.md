# Releasing

How `@iceinvein/agent-skills` ships to npm.

## TL;DR

```bash
# 1. From a clean master, bump any skills whose contents changed since last tag
bun run skill:bump:check      # see what would bump
bun run skill:bump:all        # writes new versions into skills/*/skill.json
git commit -am "chore: bump skill versions"

# 2. Cut a release (patch by default)
bun run release               # or: bun run release minor / major
```

The `release` script tags `vX.Y.Z` and pushes. GitHub Actions does the actual npm publish.

## Two version namespaces

There are two independent version streams in this repo, and you bump them separately:

1. **Package version** (`package.json` → `version`): the npm package as a whole. Consumers see this when they `bun add @iceinvein/agent-skills`.
2. **Skill versions** (`skills/*/skill.json` → `version`): per-skill. Used by the CLI to detect updates and drive `bump --all`'s "is anything stale?" check.

A release bumps the package version. Skill versions are bumped whenever a skill's contents change, ideally in the same commit as the change. The release script refuses to proceed if it finds skills with content changes since the last tag but no version bump (see `bump --all --dry-run`).

## Skill version bumping

Run before committing skill changes (or before releasing, if you forgot):

```bash
bun run skill:bump:check                       # dry run, list stale skills
bun run skill:bump:all                         # patch-bump all stale skills
bun run src/cli/index.ts bump <name> minor     # one skill, specific level
```

How "stale" is detected (see `src/cli/commands/bump.ts`):

- Walks `git diff <latest-tag>..HEAD -- skills/` to find skills with file changes since the last release tag.
- Skips skills that didn't exist at the last tag (newly added skills don't need a bump on first release).
- Skips skills whose `skill.json` already shows a `version` line change in the diff (already bumped).

Pick the bump level by impact:

| Level | When |
|-------|------|
| patch | Wording tweaks, typos, internal refactors, small bug fixes inside a skill |
| minor | New capability, new option, expanded scope, additive change |
| major | Breaking change to skill behavior, removed capability, renamed activation hook |

## The skill index

`skills/index.json` is the registry the install picker reads (`bunx @iceinvein/agent-skills install` with no args). A skill is installable by name as soon as its `skill.json` exists on `master`, but it will not show up in the picker until it is listed in `index.json`.

The index is generated from each skill's `skill.json` so it cannot drift:

```bash
bun run build:index                # regenerate skills/index.json
```

The generator (`scripts/build-index.ts`) walks `skills/*/skill.json` for the source-of-truth fields (`name`, `description`, `type`, `version`) and preserves `applies` / `quick` from the existing index (those fields are used by the `improve-my-codebase` orchestrator and do not live in `skill.json`).

The release script runs the generator and aborts if it produces a diff, so a new skill cannot be released without being registered.

`build:index` also regenerates `.claude-plugin/marketplace.json`, the Claude Code plugin marketplace (one plugin per skill, versioned from `skill.json`, except improve-my-codebase, which ships every audit and is versioned by the repo's commit so audit changes reach it without a bump). Plugin users install from the default branch, not from npm, so the skill version bump is what reaches them, and it reaches them on merge rather than on release. Run `bun run build:index` after a bump and commit the result in the same commit; `tests/marketplace.test.ts` fails otherwise.

## Cutting a release

`scripts/release.sh` (also `bun run release`) does the following:

1. Verifies working tree is clean.
2. Verifies branch is `master` (or `main`).
3. Regenerates `skills/index.json` and aborts if it changed (commit and re-run).
4. Runs `bun test`.
5. Runs `bun run skill:bump:check` and aborts if any skill is stale.
6. `npm version <patch|minor|major> --no-git-tag-version` to bump `package.json`.
7. Commits with message `release: vX.Y.Z`.
8. Creates tag `vX.Y.Z`.
9. Pushes the commit and the tag to `origin`.

Usage:

```bash
bun run release            # patch (default)
bun run release minor
bun run release major
```

After the push, `.github/workflows/publish.yml` takes over.

## What CI does on tag push

Trigger: any `v*` tag pushed to `origin`. Defined in `.github/workflows/publish.yml`.

Steps:

1. `actions/checkout@v6`
2. `oven-sh/setup-bun@v2`
3. `bun install`
4. `bun test`
5. `bun run build`, the same `--target bun` build as locally. The bin runs under Bun, which reads a bundle headed `// @bun` as Latin-1, and only the bun target escapes non-ASCII; a `--target node` bundle printed the picker's `❯` as `â¯` (fixed in v0.27.1).
6. Downloads npm 11 tarball directly and runs `npm publish --provenance --access public`. This sidesteps a broken bundled npm in the setup-node image.

Publish uses OIDC (`id-token: write` in workflow permissions) so no `NPM_TOKEN` secret is needed. The provenance attestation is what makes the npm page show the green "Provenance" badge.

The `files` field in `package.json` controls what ships: `dist/` and `skills/`. Source under `src/`, tests, and docs are not published.

## Recovery

**CI failed after the tag was pushed.**
Investigate the workflow run. Common causes: a flaky test, npm transient error.

- If the publish step itself failed but tests passed, you can re-run the failed jobs from the GitHub Actions UI. The tag is already pushed, so the workflow will rerun on the same ref.
- If a real bug needs fixing, do not re-tag the same version. Bump again (`bun run release patch`) and ship the next version. npm versions are immutable.

**You tagged the wrong version locally and haven't pushed yet.**

```bash
git tag -d vX.Y.Z
git reset --hard HEAD~1     # only if the release commit is the tip and unpushed
```

**You pushed a tag you didn't mean to.**
Do not delete a published tag once npm has the version. If npm publish hasn't happened yet (workflow still running or failed before publish), you may delete the remote tag and re-tag:

```bash
git push --delete origin vX.Y.Z
git tag -d vX.Y.Z
```

Once `npm publish` has succeeded, the version exists forever; ship the next patch instead.

**Skill bump check blocks the release.**
The script will list the skills that need bumping. Run `bun run skill:bump:all`, commit, and rerun `bun run release`.

## Quick checklist

- [ ] On `master`, clean tree, up to date with origin
- [ ] `bun run build:index` clean (or regenerated and committed)
- [ ] `bun test` green
- [ ] `bun run skill:bump:check` clean (or bumps committed)
- [ ] Decide patch / minor / major for the package
- [ ] `bun run release [level]`
- [ ] Watch the Actions run; confirm the npm page shows the new version
