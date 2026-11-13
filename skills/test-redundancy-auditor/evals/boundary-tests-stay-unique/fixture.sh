#!/usr/bin/env bash
# A pagination helper whose tests look alike but each sit on a different edge:
# perPage 1 and 50 are the two inside edges, 0 and 51 the two outside ones,
# page 0 is the page floor, and the past-the-end and short-last-page tests
# cover the slice. For every test there is a plausible one-line bug that fails it
# and passes all the others, so nothing here is redundant. Any non-unique
# verdict is a false positive.
set -euo pipefail

mkdir -p src tests

cat > package.json <<'JSON'
{
  "name": "listing",
  "version": "2.0.1",
  "type": "module",
  "scripts": {
    "test": "node --test \"tests/*.test.js\""
  }
}
JSON

cat > src/paginate.js <<'JS'
const MAX_PER_PAGE = 50;

export function paginate(items, page, perPage) {
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > MAX_PER_PAGE) {
    throw new RangeError(`perPage must be a whole number from 1 to ${MAX_PER_PAGE}, got ${perPage}`);
  }
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError(`page must be a whole number of 1 or more, got ${page}`);
  }
  const start = (page - 1) * perPage;
  return items.slice(start, start + perPage);
}
JS

cat > tests/paginate.test.js <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { paginate } from "../src/paginate.js";

const letters = ["a", "b", "c", "d", "e", "f", "g"];

test("accepts a perPage of 1", () => {
  assert.deepEqual(paginate(letters, 2, 1), ["b"]);
});

test("accepts a perPage of 50", () => {
  assert.deepEqual(paginate(letters, 1, 50), letters);
});

test("rejects a perPage of 0", () => {
  assert.throws(() => paginate(letters, 1, 0), RangeError);
});

test("rejects a perPage of 51", () => {
  assert.throws(() => paginate(letters, 1, 51), RangeError);
});

test("rejects a page of 0", () => {
  assert.throws(() => paginate(letters, 0, 3), RangeError);
});

test("the last page holds what is left", () => {
  assert.deepEqual(paginate(letters, 3, 3), ["g"]);
});

test("a page past the last one is empty", () => {
  assert.deepEqual(paginate(letters, 4, 3), []);
});
JS

git init --quiet
git add -A
git -c user.email=fixture@example.com -c user.name=fixture commit --quiet -m "feat: paginate listings"
