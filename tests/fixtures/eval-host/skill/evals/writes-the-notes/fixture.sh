#!/usr/bin/env bash
set -euo pipefail
mkdir -p src
printf 'export const lane = "unset";\n' >src/lane.js
git init -q
git add -A
git -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m "fixture"
