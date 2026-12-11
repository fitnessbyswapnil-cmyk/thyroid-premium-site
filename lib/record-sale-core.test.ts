/**
 * lib/record-sale-core.ts, on its own: what it answers before the sheet is
 * opened, what it answers when the sheet cannot be reached, and the two reply
 * builders the mark route shares with it. The whole sale path, through the
 * route, with the Purchase request held to the byte, is
 * lib/mark-purchase-payload.test.ts; the card's sale through it is
 * lib/confirm-sale.test.ts.
 *
 * Nothing here opens a sheet or reaches Meta: `fetch` refuses every call.
 * Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { columnRefusal, identityRefusal, recordProgrammeSale, type ProgrammeSale, type SaleSheet } from "./record-sale-core.ts";

globalThis.fetch = (async () => {
  throw new Error("no network in this test");
}) as unknown as typeof fetch;

const NOW = Date.parse("2026-12-12T06:30:00.000Z");
const DAY = 86_400_000;

const sale = (over: Partial<ProgrammeSale> = {}): ProgrammeSale => ({
  row: 5,
  sent: { leadId: "dq_testlead01", phoneLast4: "0001" },
  amount: 20000,
  value: "20000",
  paidAtMs: NOW - DAY,
  recordOnly: false,
  collected: Number.NaN,
  rail: "cashfree",
  nowMs: NOW,
  ...over,
});

function sheet(open: SaleSheet["open"]) {
  let opened = 0;
  const s: SaleSheet = {
    sheetName: "Leads",
    open: () => {
      opened++;
      return open();
    },
  };
  return { s, opened: () => opened };
}
const never = () => Promise.reject(new Error("the sheet must not be opened"));

test("no date, or older than 7 days and not record-only: refused before the sheet is opened", async () => {
  const a = sheet(never);
  assert.deepEqual(await recordProgrammeSale(sale({ paidAtMs: null }), a.s), { status: 400, body: { error: "paid_at_required" } });
  assert.deepEqual(await recordProgrammeSale(sale({ paidAtMs: NOW - 8 * DAY }), a.s), {
    status: 409,
    body: { error: "sale_too_old_for_meta", hint: "record_only" },
  });
  assert.equal(a.opened(), 0);
});

test("a sheet that cannot be opened answers 500 sheet_write_failed, and never throws", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const b = sheet(() => Promise.reject(new Error("Missing Google Sheets env vars")));
    assert.deepEqual(await recordProgrammeSale(sale(), b.s), { status: 500, body: { error: "sheet_write_failed" } });
    assert.equal(b.opened(), 1);
  } finally {
    console.error = quiet;
  }
});

test("the reply builders give the route's own statuses and words", () => {
  assert.deepEqual(columnRefusal({ ok: false, reason: "reserved" }), { status: 400, body: { error: "reserved_column" } });
  assert.deepEqual(columnRefusal({ ok: false, reason: "header_short" }), { status: 503, body: { error: "header_read_short" } });
  assert.deepEqual(columnRefusal({ ok: false, reason: "unwritable" }), { status: 500, body: { error: "sheet_write_failed" } });
  assert.deepEqual(identityRefusal({ ok: false, reason: "identity_columns" }), { status: 503, body: { error: "identity_columns_missing" } });
  assert.deepEqual(identityRefusal({ ok: false, reason: "row_changed" }), { status: 409, body: { error: "row_changed" } });
});
