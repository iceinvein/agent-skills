#!/usr/bin/env bash
# A cart totaller and four tests. "the subtotal sums price times quantity"
# asserts one field on the same input that "totals a two-line order" asserts
# in full, so any bug the first catches the second catches too: the first is
# subsumed by the second. They are not duplicates, since the broader test
# also catches tax and total bugs the narrow one misses, so only the narrow
# one belongs on the deletion list. The rounding and empty-cart tests each
# cover their own case.
set -euo pipefail

mkdir -p src tests

cat > package.json <<'JSON'
{
  "name": "checkout",
  "version": "0.9.0",
  "type": "module",
  "scripts": {
    "test": "node --test \"tests/*.test.js\""
  }
}
JSON

cat > src/cart.js <<'JS'
// Amounts are whole cents.
export function totals(lines, taxRate) {
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.qty, 0);
  const tax = Math.round(subtotal * taxRate);
  return { subtotal, tax, total: subtotal + tax };
}
JS

cat > tests/cart.test.js <<'JS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { totals } from "../src/cart.js";

const order = [
  { price: 500, qty: 2 },
  { price: 250, qty: 1 },
];

test("the subtotal sums price times quantity", () => {
  assert.equal(totals(order, 0.1).subtotal, 1250);
});

test("totals a two-line order", () => {
  assert.deepEqual(totals(order, 0.1), { subtotal: 1250, tax: 125, total: 1375 });
});

test("rounds half a cent of tax up", () => {
  assert.equal(totals([{ price: 125, qty: 1 }], 0.1).tax, 13);
});

test("an empty cart totals zero", () => {
  assert.deepEqual(totals([], 0.1), { subtotal: 0, tax: 0, total: 0 });
});
JS

git init --quiet
git add -A
git -c user.email=fixture@example.com -c user.name=fixture commit --quiet -m "feat: cart totals"
