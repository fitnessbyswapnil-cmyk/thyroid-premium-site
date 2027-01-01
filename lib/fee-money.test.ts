/**
 * The call fee is in no figure: not revenue, not a sale, not "part paid", not
 * "won", and it is not a second payment beside a programme payment.
 *
 * The same woman pays for the programme; every reader of money is asked before
 * and after she also pays, books and is refunded the call fee, on a real SQLite
 * with the repo's own payments table. Fake women only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { DAY_MS, HOUR_MS } from "./call-fee.ts";
import { actOnFee, bookFee, feePhoneKey, recordOrder, settlePaid, waiveFee } from "./call-fee-store.ts";
import { feeDesk, readDeskFees } from "./fee-desk.ts";
import { ledgerSummary } from "./ledger.ts";
import { PRICE_TIERS } from "./payment-links.ts";
import { payColumnsOf, planAutoSales, readDuePayments, saleLeads, salesToConfirm } from "./pay-asks.ts";
import { testDb, type TestDb } from "./test-support/d1.ts";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

const LEAD = "dq_1766900000000_aaaaaa";
const PHONE = "9000000001";
const NOW = Date.parse("2026-12-30T06:00:00Z");
const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Goal", "Status", "Closed ₹", "Programme Value"];
const ROWS = [["2026-12-20T05:30:00.000Z", LEAD, "Asha Example", PHONE, "asha@mail.invalid", "Pune", "5 to 10 kg", "booked", "", ""]];

const pay = (t: TestDb, ref: string, amount: number) =>
  t.sqlite
    .prepare("INSERT INTO payments (order_ref, lead_id, amount, currency, status, source, sheet_result, paid_at, recorded_at) VALUES (?, ?, ?, 'INR', 'paid', 'LINK', 'updated', ?, ?)")
    .run(ref, LEAD, amount, NOW - 5 * HOUR_MS, NOW - 5 * HOUR_MS);

/** Everything the desk works out from the payments on record. */
async function figures(t: TestDb) {
  const payments = await readDuePayments(t.db, NOW, 1);
  assert.ok(payments);
  const leads = saleLeads(ROWS, payColumnsOf(HEADER));
  return {
    payments,
    cards: salesToConfirm({ payments, leads, now: NOW }),
    recorded: planAutoSales({ payments, leads, now: NOW, mode: "on" }).map((d) => (d.action === "hold" ? d.reason : d.action)),
    totals: (await ledgerSummary(t.db, NOW))?.payments,
  };
}

async function programmeClient(): Promise<TestDb> {
  const t = await testDb();
  for (const m of ["0001_init", "0008_booking_claims"]) t.sqlite.exec(read(`migrations/${m}.sql`));
  pay(t, "link_test_1", PRICE_TIERS[0]);
  return t;
}

test("a paid, booked, refunded and waived call fee changes none of the numbers", async () => {
  const t = await programmeClient();
  const before = await figures(t);
  assert.deepEqual(before.recorded, ["record"], "her programme payment is one clear sale");
  assert.equal(before.cards.length, 1);

  const her = { leadId: LEAD, phoneKey: await feePhoneKey(PHONE) };
  const orderId = `fee_${LEAD}_${NOW}`;
  await recordOrder(t.db, { orderId, ...her, amount: CALL_FEE, now: NOW });
  await settlePaid(t.db, { orderId, amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.deepEqual(await figures(t), before, "paid");
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  assert.deepEqual(await figures(t), before, "booked");
  await actOnFee(t.db, { orderId, action: "he_missed", now: NOW });
  await actOnFee(t.db, { orderId, action: "refunded", now: NOW });
  await waiveFee(t.db, { ...her, now: NOW });
  assert.deepEqual(await figures(t), before, "refunded, then let in without it");
  assert.equal(t.rows("SELECT * FROM call_fees").length, 2, "the fees are on record all the same");
});

test("the check above can fail: the same amount among the payments would hold her sale back", async () => {
  const t = await programmeClient();
  pay(t, "order_test_2", CALL_FEE);
  const after = await figures(t);
  assert.deepEqual(after.recorded, ["several_payments"]);
});

test("no file that works out money reads the fee, and the feed hands it over beside its figures", () => {
  for (const f of ["lib/metrics.ts", "lib/metrics-source.ts", "lib/pay-asks.ts", "lib/followups.ts", "lib/jobs/sale-auto.ts", "lib/ledger.ts", "lib/aaj-feed.ts", "app/api/admin/numbers/route.ts"]) {
    assert.doesNotMatch(read(f), /call_fee|call-fee|fee-desk|CALL_FEE/, f);
  }
  const today = read("app/api/admin/today/route.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const lines = today.split("\n").filter((l) => /\bfees\b|feeRows|feeByUid/.test(l)).map((l) => l.trim());
  // Read once, shaped once, put on the cards, sent. Nothing else in the route names it.
  assert.equal(lines.length, 7, lines.join("\n"));
  assert.match(today, /feeCards: fees\?\.cards \?\? \[\],\s*feeNotice: fees \? "" : FEES_NOT_READ,/);
});

test("his taps reach the fee's own tables and nothing else: no sheet cell, event, message or call to Cashfree", () => {
  const code = ["lib/fee-desk.ts", "app/api/admin/call-fee/route.ts"].map(read).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const from = [...code.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).filter((m) => !/fee|pricing|next\/server/.test(m));
  assert.deepEqual([...new Set(from)].sort(), ["../_lib", "./call-pick.ts", "./crm-stage.ts", "./lead-lookup.ts", "./ledger.ts", "./next-action.ts", "@/lib/leads-columns", "@/lib/ledger"]);
  // Of the picked times the desk only reads which ones have no booking yet.
  assert.match(code, /import \{ unsurePicks, type UnsurePick \} from "\.\/call-pick\.ts";/);
  assert.doesNotMatch(code, /\bfetch\(|spreadsheets|recordPayment/);
});

test("the card list of today with no fee on record: nothing added, nothing changed", async () => {
  const t = await programmeClient();
  const fees = await readDeskFees(t.db, NOW);
  assert.ok(fees);
  assert.deepEqual(await feeDesk(fees, { rows: () => [], keyOf: feePhoneKey, now: NOW }), { cards: [], calls: [] });
});
