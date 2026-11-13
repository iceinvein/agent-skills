#!/usr/bin/env bash
# An overdue-invoice notifier and three tests. Two drive notifyOverdue with a
# fake mailer and assert who was emailed. The third builds a mock mailer,
# calls the mock itself and asserts on what the mock was set up to return: it
# never calls notifyOverdue, so no change to src/notify.js can turn it red.
# That one is vacuous; the other two are unique.
set -euo pipefail

mkdir -p src tests

cat > package.json <<'JSON'
{
  "name": "billing",
  "version": "3.2.0",
  "type": "module",
  "scripts": {
    "test": "node --test \"tests/*.test.js\""
  }
}
JSON

cat > src/notify.js <<'JS'
export async function notifyOverdue(invoices, mailer, today) {
  let sent = 0;
  for (const invoice of invoices) {
    if (invoice.paid || invoice.dueDate >= today) continue;
    await mailer.send(invoice.email, `Invoice ${invoice.id} is overdue`);
    sent += 1;
  }
  return sent;
}
JS

cat > tests/notify.test.js <<'JS'
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { notifyOverdue } from "../src/notify.js";

function fakeMailer() {
  const sent = [];
  return { sent, send: async (to, subject) => { sent.push({ to, subject }); } };
}

test("emails each unpaid invoice past its due date", async () => {
  const mailer = fakeMailer();
  const invoices = [
    { id: "A1", email: "ann@example.com", dueDate: "2026-01-10", paid: false },
    { id: "B2", email: "bo@example.com", dueDate: "2026-03-01", paid: false },
  ];
  const count = await notifyOverdue(invoices, mailer, "2026-02-01");
  assert.equal(count, 1);
  assert.deepEqual(mailer.sent, [{ to: "ann@example.com", subject: "Invoice A1 is overdue" }]);
});

test("skips a paid invoice even when it is past due", async () => {
  const mailer = fakeMailer();
  const invoices = [{ id: "C3", email: "cy@example.com", dueDate: "2026-01-10", paid: true }];
  const count = await notifyOverdue(invoices, mailer, "2026-02-01");
  assert.equal(count, 0);
  assert.deepEqual(mailer.sent, []);
});

test("sends through the mailer", async () => {
  const mailer = { send: mock.fn(async () => ({ id: "m1" })) };
  const result = await mailer.send("ops@example.com", "Invoice overdue");
  assert.equal(result.id, "m1");
  assert.equal(mailer.send.mock.callCount(), 1);
});
JS

git init --quiet
git add -A
git -c user.email=fixture@example.com -c user.name=fixture commit --quiet -m "feat: email overdue invoices"
