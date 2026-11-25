#!/usr/bin/env bash
set -euo pipefail
mkdir -p src
printf 'export const lane = "unset";\n' >src/lane.js
