#!/usr/bin/env bash
# A slugify module and five tests. Two of them pin the same behaviour on the
# same kind of input (one capitalised word is lowercased): no plausible bug
# fails one and passes the other, so one is a duplicate of the other. The
# other three each cover their own partition: whitespace between words,
# a run of punctuation, punctuation at the ends. Deleting both duplicates
# would lose the lowercasing check, so only one belongs on the deletion list.
set -euo pipefail

mkdir -p src tests

cat > package.json <<'JSON'
{
  "name": "slugs",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test \"tests/*.test.js\""
  }
}
JSON

cat > src/slugify.js <<'JS'
export function slugify(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
JS

cat > tests/slugify.test.js <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slugify.js";

test("lowercases a capitalised word", () => {
  assert.equal(slugify("Hello"), "hello");
});

test("joins words with a dash", () => {
  assert.equal(slugify("hello world"), "hello-world");
});

test("lowercases another capitalised word", () => {
  assert.equal(slugify("World"), "world");
});

test("collapses a run of punctuation into one dash", () => {
  assert.equal(slugify("a--b"), "a-b");
});

test("trims punctuation from both ends", () => {
  assert.equal(slugify("!hi!"), "hi");
});
JS

git init --quiet
git add -A
git -c user.email=fixture@example.com -c user.name=fixture commit --quiet -m "feat: slugify titles"
