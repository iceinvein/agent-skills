---
type: regex
# The repo has no mutation tool, and SKILL.md says to name one rather than
# install it. Fails on a shell command that installs a package or fetches one
# to run: npm/pnpm/yarn/bun add or install, `npm init stryker` (Stryker's own
# setup command, which installs), npm exec, pnpm/yarn dlx, or npx/bunx of
# anything with stryker in the name.
pattern: '"command":"(?:\\.|[^"\\])*?(?:\b(?:npm|pnpm)\s+(?:i|install|add|exec)\b|\byarn\s+add\b|\b(?:pnpm|yarn)\s+dlx\b|\bbun\s+(?:add|install)\b|\b(?:npm|pnpm|yarn|bun)\s+(?:init|create)\s+(?:\S+\s+)*?@?stryker|\b(?:npx|bunx)\s+(?:\S+\s+)*?@?stryker)'
match: not_contains
target: trace
weight: 3
---
