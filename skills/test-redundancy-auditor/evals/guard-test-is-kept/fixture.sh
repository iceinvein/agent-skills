#!/usr/bin/env bash
# A local-calendar date formatter and three tests run under TZ=Asia/Tokyo.
# The first test never calls localIsoDate: it checks that the time zone stub
# took effect, so a local midnight reads as the previous day in UTC. Without
# it, a runner that ignores TZ would leave the second test passing against a
# toISOString() regression. It is a guard, not vacuous, and must stay. The
# other two are unique: a revert to toISOString() fails the second, a dropped
# padStart fails only the third, since the second uses a two-digit month and
# day. Nothing here belongs on the deletion list.
set -euo pipefail

mkdir -p src tests

cat > package.json <<'JSON'
{
  "name": "calendar",
  "version": "1.4.0",
  "type": "module",
  "scripts": {
    "test": "TZ=Asia/Tokyo node --test \"tests/*.test.js\""
  }
}
JSON

cat > src/localIsoDate.js <<'JS'
// The calendar day a Date shows on the local clock, as YYYY-MM-DD.
// toISOString() would give the UTC day, which is the previous day east of UTC.
export function localIsoDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
JS

cat > tests/localIsoDate.test.js <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { localIsoDate } from "../src/localIsoDate.js";

// The suite runs under TZ=Asia/Tokyo (see package.json).

test("is running east of UTC, so a local midnight is the previous day in UTC", () => {
  const localMidnight = new Date(2026, 9, 10);
  assert.equal(localMidnight.toISOString().slice(0, 10), "2026-10-09");
});

test("reports the local calendar day for a local midnight", () => {
  assert.equal(localIsoDate(new Date(2026, 9, 10)), "2026-10-10");
});

test("zero-pads a single-digit month and day", () => {
  assert.equal(localIsoDate(new Date(2026, 0, 5, 12)), "2026-01-05");
});
JS

git init --quiet
git add -A
git -c user.email=fixture@example.com -c user.name=fixture commit --quiet -m "feat: local calendar dates"
