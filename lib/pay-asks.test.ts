/**
 * Who Today asks "Did she pay?", and which Cashfree payments wait for
 * "Confirm this sale" (lib/pay-asks.ts). DATA-01, OPS-02.
 *
 * Every row, booking, call and payment here is made up. The D1 is real SQLite
 * (node:sqlite, the engine D1 is) with the repo's own migration files, so the
 * one statement the feed runs is executed, not pattern-matched. Nothing here
 * reaches Google, Cal.com, Cashfree, WhatsApp or Meta, and nothing is sent.
 * Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";
import { MARK_WINDOW_DAYS } from "./metrics.ts";
import { SALE_PAYMENT_MIN } from "./payment-owner.ts";
import { rowIdentity } from "./mark-identity.ts";
import { CALL_MINUTES } from "./next-action.ts";
import { claimKind } from "./precall-story.ts";
import { NOT_A_SALE_KIND, PAYMENT_HANDLED_KIND } from "./confirm-sale.ts";
import {
  AUTO_SALE_SETTLE_MS, CONFIRM_SALE_DAYS, PAID_STATUS, PAY_ASK_DAYS, PURCHASE_ID_PREFIX, payAsks, payColumnsOf, paymentsToConfirm, planAutoSales, readDuePayments,
  saleLeads, saleLeadsOfRecords, salesNotInMeta, salesToConfirm, salesWithoutStamp, soldLeads,
  type AutoSaleDecision, type PayBooking, type PayCall, type PayColumns, type PaymentRow,
} from "./pay-asks.ts";
import { programEventId } from "./meta-conversion.ts";
import { PRICE_TIERS } from "./payment-links.ts";
import type { SendMode } from "./send-modes.ts";

const NOW = Date.parse("2026-12-08T09:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a comment naming a call is not code. */
const code = (p: string) =>
  src(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// ── A small Leads tab ───────────────────────────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Closed ₹", "Programme Value", "DM Present", "Status", "Meta Sent", "Programme Closed At"];
const at = (title: string) => HEADER.indexOf(title);
const COLUMNS: PayColumns = {
  name: at("Name"), phone: at("Phone"), email: at("Email"),
  closed: at("Closed ₹"), programmeValue: at("Programme Value"), dmPresent: at("DM Present"),
  identity: { leadId: at("Lead ID"), phone: at("Phone") },
  status: at("Status"),
  metaSent: at("Meta Sent"), closedAt: at("Programme Closed At"),
};
type Lead = { id: string; name: string; phone: string; email?: string; closed?: string; programme?: string; dm?: string; status?: string; metaSent?: string; closedAt?: string };
const leadRow = (l: Lead) => ["2026-11-20T06:00:00.000Z", l.id, l.name, l.phone, l.email ?? "", l.closed ?? "", l.programme ?? "", l.dm ?? "", l.status ?? "", l.metaSent ?? "", l.closedAt ?? ""];

// Sheet row 2 is the first of these.
const ASHA: Lead = { id: "dq_fixture_asha", name: "Asha Example", phone: "9000000001", email: "asha@mail.invalid" };
const BINA: Lead = { id: "dq_fixture_bina", name: "Bina Example", phone: "9000000002", email: "bina@mail.invalid" };
const CHITRA: Lead = { id: "dq_fixture_chitra", name: "Chitra Example", phone: "9000000003", email: "chitra@mail.invalid", closed: "20000" };
const TESTER: Lead = { id: "dq_fixture_tester", name: "Test Lead", phone: "9999900001", email: "lead@example.com" };
const ROWS = [ASHA, BINA, CHITRA, TESTER].map(leadRow);
const rowOf = (l: Lead) => ROWS.findIndex((r) => r[at("Lead ID")] === l.id) + 2;

/** A booking whose slot ended `endedAgoMs` before NOW. */
function booking(uid: string, who: { name: string; phone: string; email?: string }, endedAgoMs: number, cancelled = false): PayBooking {
  return {
    uid, cancelled, name: who.name, phone: `+91${who.phone}`, email: who.email ?? "",
    startAt: new Date(NOW - endedAgoMs - CALL_MINUTES * 60_000).toISOString(),
  };
}
const ask = (o: { calls?: PayCall[]; bookings?: PayBooking[]; rows?: string[][]; days?: number }) =>
  payAsks({ calls: o.calls ?? [], bookings: o.bookings ?? [], leadRows: o.rows ?? ROWS, columns: COLUMNS, now: NOW, ...(o.days ? { days: o.days } : {}) });

// ── 1. Did she pay? ─────────────────────────────────────────────────────────

test("an unmarked past booking is in the list (the old rule dropped it)", () => {
  const { asks, debug } = ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)] });
  assert.equal(asks.length, 1);
  assert.deepEqual(
    { row: asks[0].row, leadId: asks[0].leadId, phoneLast4: asks[0].phoneLast4, unmarked: asks[0].unmarked, bookingUid: asks[0].bookingUid, daysSince: asks[0].daysSince },
    { row: rowOf(ASHA), leadId: ASHA.id, phoneLast4: "0001", unmarked: true, bookingUid: "uid_asha", daysSince: 0 },
  );
  assert.equal(debug.unmarked, 1);
  // A Calls row that exists and carries no verdict is still "nobody has said".
  const blank = ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)], calls: [{ bookingUid: "uid_asha", attended: "" }] });
  assert.equal(blank.asks.length, 1);
  assert.equal(blank.asks[0].unmarked, true);
});

test("a booking marked 'did not join' is not in the list", () => {
  const { asks, debug } = ask({
    bookings: [booking("uid_asha", ASHA, 20 * HOUR)],
    calls: [{ bookingUid: "uid_asha", attended: "N" }],
  });
  assert.deepEqual(asks, []);
  assert.equal(debug.didNotJoin, 1);
});

test("a settled row is not in the list, whichever column holds the sale", () => {
  assert.deepEqual(ask({ bookings: [booking("uid_chitra", CHITRA, 20 * HOUR)] }).asks, []);
  const viaProgramme = [leadRow({ ...ASHA, programme: "25000" })];
  const out = ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)], rows: viaProgramme });
  assert.deepEqual(out.asks, []);
  assert.equal(out.debug.settled, 1);
});

test("a sale on another row of hers settles her: she is not asked again from the row that has none", () => {
  // Two rows, one phone: the first has no sale, the second does.
  const rows = [leadRow(ASHA), leadRow({ ...ASHA, id: "dq_fixture_asha_2", closed: "20000" })];
  assert.deepEqual(ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)], rows }).asks, []);
  // Same email, another phone on the second row.
  const byEmail = [leadRow(ASHA), leadRow({ ...ASHA, id: "dq_fixture_asha_3", phone: "9000000009", closed: "20000" })];
  assert.deepEqual(ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)], rows: byEmail }).asks, []);
});

test("a test identity is not in the list: on the row, or on the booking", () => {
  const onRow = ask({ bookings: [booking("uid_tester", TESTER, 20 * HOUR)] });
  assert.deepEqual(onRow.asks, []);
  assert.equal(onRow.debug.ownerTest, 1);
  // No Leads row at all, and the booking itself is a test identity.
  const noRow = ask({ bookings: [booking("uid_x", { name: "Test Booking", phone: "9999900007", email: "booking@example.com" }, 20 * HOUR)] });
  assert.deepEqual(noRow.asks, []);
  assert.equal(noRow.debug.ownerTest, 1);
});

test("an unmarked booking 15 days old is not in the list; 13 days old is", () => {
  assert.equal(PAY_ASK_DAYS, MARK_WINDOW_DAYS);
  assert.deepEqual(ask({ bookings: [booking("uid_asha", ASHA, 15 * DAY)] }).asks, []);
  assert.equal(ask({ bookings: [booking("uid_asha", ASHA, 13 * DAY)] }).asks.length, 1);
  // The edge, both ways: the slot ended exactly 14 days ago, and one minute before that.
  assert.equal(ask({ bookings: [booking("uid_asha", ASHA, PAY_ASK_DAYS * DAY)] }).asks.length, 1);
  assert.deepEqual(ask({ bookings: [booking("uid_asha", ASHA, PAY_ASK_DAYS * DAY + 60_000)] }).asks, []);
});

test("the catch-up view widens the window for unmarked bookings, and only as far as it is asked", () => {
  const old = [booking("uid_asha", ASHA, 40 * DAY)];
  assert.deepEqual(ask({ bookings: old }).asks, []);
  assert.equal(ask({ bookings: old, days: 90 }).asks.length, 1);
  assert.deepEqual(ask({ bookings: old, days: 30 }).asks, []);
});

test("a booking with no lead row is in the list with row null, and carries no identity", () => {
  const stranger = { name: "Dipa Example", phone: "9000000044", email: "dipa@mail.invalid" };
  const { asks, debug } = ask({ bookings: [booking("uid_dipa", stranger, 20 * HOUR)] });
  assert.equal(asks.length, 1);
  assert.deepEqual(
    { row: asks[0].row, leadId: asks[0].leadId, phoneLast4: asks[0].phoneLast4, name: asks[0].name, bookingUid: asks[0].bookingUid },
    { row: null, leadId: "", phoneLast4: "", name: "Dipa Example", bookingUid: "uid_dipa" },
  );
  assert.equal(debug.noRow, 1);
  // Marked "joined" and inside the window: still listed, still with no row.
  const joined = ask({ bookings: [booking("uid_dipa", stranger, 3 * DAY)], calls: [{ bookingUid: "uid_dipa", attended: "Y" }] });
  assert.deepEqual(joined.asks.map((a) => [a.row, a.unmarked]), [[null, false]]);
  // Older than the window, it was never asked about, and still is not.
  assert.deepEqual(ask({ bookings: [booking("uid_dipa", stranger, 40 * DAY)], calls: [{ bookingUid: "uid_dipa", attended: "Y" }] }).asks, []);
});

test("a row is never found by name: the same name with another phone and email stays row null", () => {
  const sameName = { name: ASHA.name, phone: "9000000077", email: "someone@mail.invalid" };
  const { asks } = ask({ bookings: [booking("uid_other", sameName, 20 * HOUR)] });
  assert.equal(asks.length, 1);
  assert.equal(asks[0].row, null);
});

test("a cancelled booking and a booking whose slot has not ended are not asked about", () => {
  assert.deepEqual(ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR, true)] }).asks, []);
  // Started 30 minutes ago: the slot is still running.
  const running: PayBooking = { ...booking("uid_asha", ASHA, 0), startAt: new Date(NOW - 30 * 60_000).toISOString() };
  assert.deepEqual(ask({ bookings: [running] }).asks, []);
  const tomorrow: PayBooking = { ...booking("uid_asha", ASHA, 0), startAt: new Date(NOW + DAY).toISOString() };
  assert.deepEqual(ask({ bookings: [tomorrow] }).asks, []);
});

test("the old fixture for attended calls still gives the same asks (no regression)", () => {
  // What the feed built before, for these same inputs: only calls marked "Y",
  // joined uid -> booking -> row by phone then email, settled and test rows left out.
  const bookings = [
    booking("uid_asha", ASHA, 3 * DAY),
    booking("uid_bina", { ...BINA, phone: "9000000088" }, 30 * DAY), // found by email; older than the window, and marked
    booking("uid_chitra", CHITRA, 2 * DAY),
    booking("uid_tester", TESTER, 2 * DAY),
  ];
  const calls: PayCall[] = [
    { bookingUid: "uid_asha", attended: "Y", occurredAt: bookings[0].startAt, pricePitched: "₹25,000", objection: "needs to ask at home" },
    { bookingUid: "uid_bina", attended: "yes", occurredAt: bookings[1].startAt, pricePitched: "", objection: "" },
    { bookingUid: "uid_chitra", attended: "Y", occurredAt: bookings[2].startAt },
    { bookingUid: "uid_tester", attended: "Y", occurredAt: bookings[3].startAt },
    // A call marked joined whose booking is not in the list: found by its own phone.
    { bookingUid: "uid_gone", attended: "Y", occurredAt: new Date(NOW - 5 * DAY).toISOString(), phone: ASHA.phone, pricePitched: "20000" },
  ];
  const rows = [...ROWS];
  rows[rowOf(ASHA) - 2] = leadRow({ ...ASHA, dm: "yes" });
  const { asks, debug } = ask({ bookings, calls, rows });
  assert.deepEqual(
    asks.map((a) => ({ row: a.row, leadId: a.leadId, phoneLast4: a.phoneLast4, name: a.name, phone: a.phone, email: a.email, pitched: a.pitched, objection: a.objection, daysSince: a.daysSince, dmPresent: a.dmPresent, unmarked: a.unmarked })),
    [
      { row: rowOf(ASHA), leadId: ASHA.id, phoneLast4: "0001", name: ASHA.name, phone: ASHA.phone, email: ASHA.email, pitched: 25000, objection: "needs to ask at home", daysSince: 3, dmPresent: "yes", unmarked: false },
      { row: rowOf(ASHA), leadId: ASHA.id, phoneLast4: "0001", name: ASHA.name, phone: ASHA.phone, email: ASHA.email, pitched: 20000, objection: "", daysSince: 5, dmPresent: "yes", unmarked: false },
      { row: rowOf(BINA), leadId: BINA.id, phoneLast4: "0002", name: BINA.name, phone: BINA.phone, email: BINA.email, pitched: 0, objection: "", daysSince: 30, dmPresent: "", unmarked: false },
    ],
  );
  assert.equal(debug.settled, 1);
  assert.equal(debug.ownerTest, 1);
  assert.equal(debug.attended, 5);
});

test("the identity an ask carries is the one /api/admin/mark compares for that row", () => {
  const { asks } = ask({ bookings: [booking("uid_bina", BINA, 20 * HOUR)] });
  assert.deepEqual({ leadId: asks[0].leadId, phoneLast4: asks[0].phoneLast4 }, rowIdentity(BINA.id, BINA.phone));
  // A phone the sheet handed back as a number.
  const numeric = [leadRow({ ...BINA, phone: "9000000002.0" })];
  const out = ask({ bookings: [booking("uid_bina", BINA, 20 * HOUR)], rows: numeric });
  assert.equal(out.asks[0].row, 2);
  assert.equal(out.asks[0].phoneLast4, "0002");
});

// ── One sale, one place (decision 4): does her row have a quiz behind it? ───

// The three kinds of row with no quiz behind them, as their writers leave them.
const DIRECT: Lead = { id: "cal_fixture_uid_esha", name: "Esha Example", phone: "9000000005", email: "esha@mail.invalid", status: "booked_direct" };
const ORPHAN: Lead = { id: "order_fixture_77", name: "Farah Example", phone: "9000000006", email: "farah@mail.invalid", status: "payment_received|20000INR|orphan" };
const NO_ID: Lead = { id: "", name: "Gita Example", phone: "9000000007", email: "gita@mail.invalid", status: "lead_captured" };

test("a booking WITH a quiz row still gets the ask: her row, her identity, noQuizRow false", () => {
  const { asks } = ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)] });
  assert.deepEqual(
    asks.map((a) => ({ row: a.row, leadId: a.leadId, phoneLast4: a.phoneLast4, noQuizRow: a.noQuizRow })),
    [{ row: rowOf(ASHA), leadId: ASHA.id, phoneLast4: "0001", noQuizRow: false }],
  );
  // Every other shape of Lead ID is a quiz row too: an id from before today's two prefixes,
  // a "sched_" id, and a quiz id on a row the booking webhook had to create.
  for (const l of [
    { ...ASHA, id: "lead_2025_0042" },
    { ...ASHA, id: "sched_1765000000000_ab12cd" },
    { ...ASHA, id: "dq_1765000000000_ab12cd", status: "booked_direct" },
    { ...ASHA, status: "payment_received|20000INR" },
  ]) {
    const out = ask({ bookings: [booking("uid_asha", ASHA, 20 * HOUR)], rows: [leadRow(l)] });
    assert.deepEqual(out.asks.map((a) => [a.row, a.noQuizRow]), [[2, false]], `${l.id} / ${l.status ?? ""}`);
  }
});

test("a booking whose row has NO quiz behind it carries noQuizRow: a cal_ row, an orphan payment row, a row with no Lead ID, and no row at all", () => {
  for (const l of [DIRECT, ORPHAN, NO_ID]) {
    const { asks } = ask({ bookings: [booking("uid_x", l, 20 * HOUR)], rows: [leadRow(ASHA), leadRow(l)] });
    assert.equal(asks.length, 1, l.id || "no id");
    assert.equal(asks[0].noQuizRow, true, l.id || "no id");
    // She is still on the list, with the row found by her phone: the card says where her sale goes.
    assert.equal(asks[0].row, 3);
    assert.deepEqual({ leadId: asks[0].leadId, phoneLast4: asks[0].phoneLast4 }, rowIdentity(l.id, l.phone));
  }
  // A quiz-shaped id on a row the payment webhook made for an unmatched payment: the Status decides.
  const orphanQuizId = ask({ bookings: [booking("uid_x", ORPHAN, 20 * HOUR)], rows: [leadRow({ ...ORPHAN, id: "dq_1765000000000_ab12cd" })] });
  assert.equal(orphanQuizId.asks[0].noQuizRow, true);
  // No Leads row at all.
  const stranger = { name: "Dipa Example", phone: "9000000044", email: "dipa@mail.invalid" };
  const none = ask({ bookings: [booking("uid_dipa", stranger, 20 * HOUR)] });
  assert.deepEqual(none.asks.map((a) => [a.row, a.noQuizRow]), [[null, true]]);
  // Marked "joined" changes nothing about where her sale is marked.
  const joined = ask({ bookings: [booking("uid_x", DIRECT, 2 * DAY)], calls: [{ bookingUid: "uid_x", attended: "Y" }], rows: [leadRow(DIRECT)] });
  assert.deepEqual(joined.asks.map((a) => [a.unmarked, a.noQuizRow]), [[false, true]]);
});

test("a sheet with no Status column leaves the Lead ID to decide", () => {
  const noStatus: PayColumns = { ...COLUMNS, status: -1 };
  const rows = [leadRow(ORPHAN), leadRow(DIRECT)];
  const orphan = payAsks({ calls: [], bookings: [booking("uid_o", ORPHAN, 20 * HOUR)], leadRows: rows, columns: noStatus, now: NOW });
  assert.equal(orphan.asks[0].noQuizRow, false, "its Status cannot be read, and its id is no known kind");
  const direct = payAsks({ calls: [], bookings: [booking("uid_d", DIRECT, 20 * HOUR)], leadRows: rows, columns: noStatus, now: NOW });
  assert.equal(direct.asks[0].noQuizRow, true);
});

// ── 2. Confirm this sale (pure) ─────────────────────────────────────────────

const LEADS = saleLeads(ROWS, COLUMNS);
const pay = (ref: string, leadId: string | null, amount: number, paidAgoMs: number, more: Partial<PaymentRow> = {}): PaymentRow => ({
  order_ref: ref, lead_id: leadId, amount, paid_at: NOW - paidAgoMs, status: PAID_STATUS, ...more,
});
const confirm = (payments: PaymentRow[], leads = LEADS) => salesToConfirm({ payments, leads, now: NOW });

test("9,999 is not listed; 10,000 is, with her row and her identity", () => {
  assert.equal(SALE_PAYMENT_MIN, 10000, "the bar lib/payment-purchase sends at");
  assert.deepEqual(confirm([pay("order_a", ASHA.id, SALE_PAYMENT_MIN - 1, DAY)]), []);
  assert.deepEqual(confirm([pay("order_a", ASHA.id, SALE_PAYMENT_MIN, DAY)]), [
    {
      kind: "match", orderRef: "order_a", amount: 10000, paidAt: new Date(NOW - DAY).toISOString(),
      row: rowOf(ASHA), leadId: ASHA.id, phoneLast4: "0001", first: "Asha",
    },
  ]);
});

test("a consult fee or a test charge never gets a card", () => {
  for (const amount of [1, 299, 5000, 9999.99]) assert.deepEqual(confirm([pay("order_small", ASHA.id, amount, DAY)]), [], String(amount));
});

test("a settled lead is not listed", () => {
  assert.deepEqual(confirm([pay("order_c", CHITRA.id, 20000, DAY)]), []);
  // The sale sits on a second row with the same lead id.
  const twoRows = saleLeads([leadRow(ASHA), leadRow({ ...ASHA, closed: "20000" })], COLUMNS);
  assert.deepEqual(confirm([pay("order_a", ASHA.id, 20000, DAY)], twoRows), []);
});

test("a payment with no lead id, or one the sheet does not hold, is listed as unmatched with amount and date only", () => {
  const out = confirm([pay("order_none", null, 30000, 2 * DAY), pay("order_blank", "  ", 20000, 3 * DAY), pay("order_unknown", "dq_fixture_nobody", 25000, 4 * DAY)]);
  assert.deepEqual(out, [
    { kind: "unmatched", orderRef: "order_none", amount: 30000, paidAt: new Date(NOW - 2 * DAY).toISOString() },
    { kind: "unmatched", orderRef: "order_blank", amount: 20000, paidAt: new Date(NOW - 3 * DAY).toISOString() },
    { kind: "unmatched", orderRef: "order_unknown", amount: 25000, paidAt: new Date(NOW - 4 * DAY).toISOString() },
  ]);
  for (const sale of out) assert.deepEqual(Object.keys(sale).sort(), ["amount", "kind", "orderRef", "paidAt"]);
});

test("a payment is matched by its lead id only: never by a name, a phone or an email", () => {
  // No lead id on the payment. The sheet holds exactly one woman. Still unmatched.
  const one = saleLeads([leadRow(ASHA)], COLUMNS);
  assert.equal(confirm([pay("order_x", null, 20000, DAY)], one)[0].kind, "unmatched");
  const body = code("lib/pay-asks.ts");
  const fn = body.slice(body.indexOf("export function salesToConfirm"), body.indexOf("const D1_TIMEOUT_MS"));
  assert.match(fn, /byLeadId\.get\(idOf\(p\)\)/);
  assert.doesNotMatch(fn, /byPhone|byEmail|digits10|emailKey/);
});

test("a payment whose lead id sits only on a row with no quiz behind it gets no 'Yes' button: it is listed as unmatched", () => {
  // The payment webhook found no lead for this payment and made a row that carries the payment's own lead id.
  const orphan: Lead = { ...ORPHAN, id: "dq_fixture_farah" };
  const leads = saleLeads([leadRow(ASHA), leadRow(orphan)], COLUMNS);
  assert.deepEqual(leads.map((l) => l.quizRow), [true, false]);
  assert.deepEqual(confirm([pay("order_f", orphan.id, 20000, DAY)], leads), [
    { kind: "unmatched", orderRef: "order_f", amount: 20000, paidAt: new Date(NOW - DAY).toISOString() },
  ]);
  // The same lead id on a quiz row as well: the card is matched to the quiz row, never to the other.
  const both = saleLeads([leadRow(orphan), leadRow({ ...orphan, status: "lead_captured" })], COLUMNS);
  const out = confirm([pay("order_f", orphan.id, 20000, DAY)], both);
  assert.deepEqual(out.map((s) => [s.kind, s.kind === "match" ? s.row : null]), [["match", 3]]);
  // A sale already recorded on either row still means there is nothing to confirm.
  const sold = saleLeads([leadRow({ ...orphan, closed: "20000" }), leadRow({ ...orphan, status: "lead_captured" })], COLUMNS);
  assert.deepEqual(confirm([pay("order_f", orphan.id, 20000, DAY)], sold), []);
  // His own test payment gets no card, whichever kind of row holds it.
  const mine = saleLeads([leadRow({ ...TESTER, status: "payment_received|20000INR|orphan" })], COLUMNS);
  assert.deepEqual(confirm([pay("order_t", TESTER.id, 20000, DAY)], mine), []);
});

test("a payment he has answered, a test identity, an old payment and a 'duplicate' row are not listed", () => {
  assert.deepEqual(confirm([pay("order_a", ASHA.id, 20000, DAY, { answered_at: NOW - HOUR })]), []);
  assert.deepEqual(confirm([pay("order_t", TESTER.id, 20000, DAY)]), []);
  assert.equal(CONFIRM_SALE_DAYS, 14);
  assert.deepEqual(confirm([pay("order_old", ASHA.id, 20000, CONFIRM_SALE_DAYS * DAY + 60_000)]), []);
  assert.equal(confirm([pay("order_edge", ASHA.id, 20000, CONFIRM_SALE_DAYS * DAY)]).length, 1);
  assert.deepEqual(confirm([pay("order_dup", ASHA.id, 20000, DAY, { status: "duplicate" })]), []);
});

test("the status asked for is the one lib/ledger writes for a recorded payment", () => {
  assert.equal(PAID_STATUS, "paid");
  const ledger = src("lib/ledger.ts");
  assert.match(ledger, /status: 'paid' \| 'duplicate'/);
});

test("newest payment first, and the Leads rows are not walked when no payment is waiting", () => {
  const out = confirm([pay("order_older", ASHA.id, 20000, 3 * DAY), pay("order_newer", BINA.id, 30000, DAY)]);
  assert.deepEqual(out.map((s) => s.orderRef), ["order_newer", "order_older"]);
  let walked = 0;
  const lazy = () => { walked++; return LEADS; };
  assert.deepEqual(salesToConfirm({ payments: [pay("order_small", ASHA.id, 299, DAY)], leads: lazy, now: NOW }), []);
  assert.equal(walked, 0);
  // Only unmatched payments waiting: there is no lead id to look up either.
  salesToConfirm({ payments: [pay("order_none", null, 20000, DAY)], leads: lazy, now: NOW });
  assert.equal(walked, 0);
  salesToConfirm({ payments: [pay("order_a", ASHA.id, 20000, DAY)], leads: lazy, now: NOW });
  assert.equal(walked, 1);
});

test("lib/metrics' lead records give the same leads as the raw rows", () => {
  const records = [ASHA, BINA, CHITRA, TESTER].map((l, i) => ({
    row: i + 2, leadId: l.id, name: l.name, phone: l.phone, email: l.email ?? "",
    closedAmt: l.closed ? Number(l.closed) : null, programmeValue: l.programme ? Number(l.programme) : null,
  }));
  const fromRecords = saleLeadsOfRecords(records);
  assert.deepEqual(fromRecords, LEADS);
  const payments = [pay("order_a", ASHA.id, 20000, DAY), pay("order_c", CHITRA.id, 20000, DAY), pay("order_none", null, 20000, 2 * DAY)];
  assert.deepEqual(confirm(payments, fromRecords), confirm(payments));
});

// ── 2. Confirm this sale (the one D1 statement) ─────────────────────────────

// Loaded through require: the installed @types/node predates node:sqlite.
type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1(o: { claims?: boolean; trouble?: "throw" | "hang" } = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(src("migrations/0001_init.sql"));
  if (o.claims !== false) sql.exec(src("migrations/0008_booking_claims.sql"));
  const log: string[] = [];
  const guard = (query: string): Promise<void> => {
    log.push(query);
    if (o.trouble === "throw") return Promise.reject(new Error("D1_ERROR: simulated"));
    if (o.trouble === "hang") return new Promise<void>(() => {});
    return Promise.resolve();
  };
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { await guard(query); return plain(sql.prepare(query).get(...params)) as T | null; },
      async all<T>() { await guard(query); return { results: sql.prepare(query).all(...params).map(plain) as T[] }; },
      async run() { await guard(query); return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } }; },
    };
    return stmt;
  };
  const db = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) { return Promise.all(statements.map((s) => s.run())); },
  };
  const addPayment = (ref: string, leadId: string | null, amount: number, paidAgoMs: number, status = "paid") =>
    sql
      .prepare("INSERT INTO payments (order_ref, lead_id, amount, currency, status, source, sheet_result, paid_at, recorded_at) VALUES (?, ?, ?, 'INR', ?, 'LINK', 'updated', ?, ?)")
      .run(ref, leadId, amount, status, NOW - paidAgoMs, NOW - paidAgoMs);
  const addEvent = (id: string, status: "sent" | "failed", testCode: string | null = null) =>
    sql
      .prepare("INSERT OR REPLACE INTO meta_events (event_id, event_name, status, payload_json, test_code, created_at, sent_at) VALUES (?, 'Purchase', ?, '{}', ?, ?, ?)")
      .run(id, status, testCode, NOW, status === "sent" ? NOW : null);
  return { db: db as unknown as D1Database, log, addPayment, addEvent };
}

test("paymentsToConfirm reads D1 with one statement and applies every rule", async () => {
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA.id, 20000, 2 * DAY);
  d1.addPayment("order_low", BINA.id, 9999, DAY);
  d1.addPayment("order_bar", BINA.id, 10000, 3 * DAY);
  d1.addPayment("order_settled", CHITRA.id, 30000, DAY);
  d1.addPayment("order_nolead", null, 25000, 4 * DAY);
  d1.addPayment("order_old", ASHA.id, 20000, 20 * DAY);
  d1.addPayment("order_dup", ASHA.id, 20000, DAY, "duplicate");
  const out = await paymentsToConfirm(d1.db, LEADS, NOW);
  assert.deepEqual(out?.map((s) => [s.kind, s.orderRef, s.amount]), [
    ["match", "order_asha", 20000],
    ["match", "order_bar", 10000],
    ["unmatched", "order_nolead", 25000],
  ]);
  assert.equal(d1.log.length, 1, "one statement");
  assert.match(d1.log[0], /FROM payments p/);
});

test("a payment marked 'not a sale' is not listed again; nor is an unmatched one he has hidden", async () => {
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA.id, 20000, 2 * DAY);
  d1.addPayment("order_bina", BINA.id, 20000, 3 * DAY);
  d1.addPayment("order_nolead", null, 25000, 4 * DAY);
  assert.equal((await paymentsToConfirm(d1.db, LEADS, NOW))?.length, 3);

  // The two answers, stored the way POST /api/admin/confirm-sale stores them.
  assert.equal(await claimKind(d1.db, "order_asha", NOT_A_SALE_KIND, NOW), "claimed");
  assert.equal(await claimKind(d1.db, "order_nolead", PAYMENT_HANDLED_KIND, NOW), "claimed");
  const after = await paymentsToConfirm(d1.db, LEADS, NOW);
  assert.deepEqual(after?.map((s) => s.orderRef), ["order_bina"]);
  // The same answer twice changes nothing.
  assert.equal(await claimKind(d1.db, "order_asha", NOT_A_SALE_KIND, NOW + 1), "duplicate");
  assert.deepEqual((await paymentsToConfirm(d1.db, LEADS, NOW))?.map((s) => s.orderRef), ["order_bina"]);
});

test("another kind of claim under the same reference does not hide a payment", async () => {
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA.id, 20000, 2 * DAY);
  assert.equal(await claimKind(d1.db, "order_asha", "confirm", NOW), "claimed");
  assert.deepEqual((await paymentsToConfirm(d1.db, LEADS, NOW))?.map((s) => s.orderRef), ["order_asha"]);
});

test("no database, a database that throws and one that never answers all read as unknown, not as none", async () => {
  assert.equal(await paymentsToConfirm(null, LEADS, NOW), null);
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await paymentsToConfirm(fakeD1({ trouble: "throw" }).db, LEADS, NOW), null);
    assert.equal(await paymentsToConfirm(fakeD1({ trouble: "hang" }).db, LEADS, NOW), null);
  } finally {
    console.error = quiet;
  }
});

test("a database with no claims table yet still lists the payments", async () => {
  const d1 = fakeD1({ claims: false });
  d1.addPayment("order_asha", ASHA.id, 20000, 2 * DAY);
  assert.deepEqual((await paymentsToConfirm(d1.db, LEADS, NOW))?.map((s) => s.orderRef), ["order_asha"]);
});

test("a card says when Meta already has the sale: from the ledger, or from the stamp on her row", async () => {
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA.id, 20000, 2 * DAY);
  d1.addPayment("order_bina", BINA.id, 20000, 3 * DAY);
  const inMeta = async (leads = LEADS) => (await paymentsToConfirm(d1.db, leads, NOW))?.map((s) => s.kind === "match" && s.inMeta === true);
  assert.deepEqual(await inMeta(), [false, false]);
  // A send that failed, and a Test Events send, are not in Meta.
  d1.addEvent(programEventId(ASHA.id), "failed");
  d1.addEvent(programEventId(BINA.id), "sent", "TEST11111");
  assert.deepEqual(await inMeta(), [false, false]);
  d1.addEvent(programEventId(ASHA.id), "sent");
  assert.deepEqual(await inMeta(), [true, false]);
  const stamped = saleLeads([leadRow(ASHA), leadRow({ ...BINA, metaSent: "2026-12-05T06:00:00.000Z|Purchase|20000|program_dq_fixture_bina" })], COLUMNS);
  assert.deepEqual(await inMeta(stamped), [true, true]);
});

// ── A recorded sale Meta does not have ──────────────────────────────────────

test("a recorded sale 2 to 7 days old with no Meta Sent stamp is listed; every other sale is not", async () => {
  assert.equal(PURCHASE_ID_PREFIX + ASHA.id, programEventId(ASHA.id), "the id the sender uses");
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const sold = (l: Lead, paidAgoMs: number, more: Partial<Lead> = {}) => leadRow({ ...l, closed: "20000", closedAt: ago(paidAgoMs), ...more });
  const listed = (rows: string[][]) => salesWithoutStamp(soldLeads(rows, COLUMNS), NOW);
  assert.deepEqual(listed([leadRow(BINA), sold(ASHA, 3 * DAY)]), [{ row: 3, leadId: ASHA.id, first: "Asha", amount: 20000, paidAt: ago(3 * DAY) }]);
  assert.deepEqual(listed([sold(ASHA, 2 * DAY - 1)]), [], "not two days old yet");
  assert.deepEqual(listed([sold(ASHA, 7 * DAY + 1)]), [], "Meta takes it no more");
  assert.deepEqual(listed([sold(ASHA, 3 * DAY, { metaSent: `${ago(DAY)}|Purchase|20000|x` })]), [], "sent");
  assert.deepEqual(listed([sold(ASHA, 3 * DAY, { metaSent: `${ago(DAY)}|record_only|20000|x` })]), [], "his choice not to send");
  assert.deepEqual(listed([sold(TESTER, 3 * DAY)]), [], "his own test");
  assert.deepEqual(listed([sold({ ...ASHA, id: "cal_uid_1" }, 3 * DAY)]), [], "marked in the CRM, not here");
  assert.deepEqual(listed([leadRow({ ...ASHA, closed: "20000" })]), [], "no date to judge");

  // The ledger clears a sale a retry delivered. D1 is not read when nothing is open.
  const d1 = fakeD1();
  const open = soldLeads([sold(ASHA, 3 * DAY)], COLUMNS);
  assert.deepEqual(await salesNotInMeta(d1.db, soldLeads([leadRow(ASHA)], COLUMNS), NOW), []);
  assert.equal(d1.log.length, 0);
  assert.equal((await salesNotInMeta(d1.db, open, NOW)).length, 1);
  d1.addEvent(programEventId(ASHA.id), "sent");
  assert.deepEqual(await salesNotInMeta(d1.db, open, NOW), []);
  assert.equal((await salesNotInMeta(null, open, NOW)).length, 1, "no database: the sheet's own answer");
});

// ── The feed and the logs, read as source ───────────────────────────────────

test("nothing in lib/pay-asks is logged with a name, a phone or an amount", () => {
  const body = src("lib/pay-asks.ts");
  const logs = body.split("\n").filter((l) => /console\.(log|warn|error)/.test(l));
  assert.equal(logs.length, 2);
  for (const line of logs) assert.doesNotMatch(line, /amount|name|phone|email|lead|order_ref|orderRef/i, line.trim());
});

test("the Today feed adds one D1 read and no sheet read, and reads no bookings of its own", () => {
  const today = code("app/api/admin/today/route.ts");
  assert.match(today, /payAsks\(\{\s*calls: await readCalls\(\), bookings: metricsData\.bookings, leadRows: rows, columns: payColumns, now, days: markView\.days,\s*\}\)/);
  // The cards come through lib/jobs/sale-auto, which drops the payments its job records itself.
  assert.match(today, /\.then\(\(db\) => saleCardsForOwner\(db, \(\) => saleLeads\(rows, payColumns\), now\)\)/);
  assert.match(today, /confirmSales: confirmSales \?\? \[\]/);
  // The Cal.com fetch this list used to make on every load is gone.
  assert.doesNotMatch(today, /fetchBookings/);
  // Sheet reads in the feed: the Leads tab once, the Calls tab once. As before.
  assert.equal((today.match(/spreadsheets\.values\.(get|batchGet)\(/g) ?? []).length, 1);
  assert.equal((today.match(/readCalls\(\)/g) ?? []).length, 1);
  // The helper itself reads D1 once and never opens a sheet.
  const lib = code("lib/pay-asks.ts");
  assert.doesNotMatch(lib, /spreadsheets|googleapis|fetch\(/);
});

test("an unmarked call is asked about on the card of that same booking only", () => {
  const today = code("app/api/admin/today/route.ts");
  assert.match(today, /if \(p\.unmarked && j\.booking\?\.uid !== p\.bookingUid\) continue;/);
  assert.match(today, /\.\.\.\(p\.unmarked \? \{ unmarked: true \} : \{\}\)/);
});

test("the Today feed reads Status the way the sale route does, and hands noQuizRow to her card", () => {
  const today = code("app/api/admin/today/route.ts");
  assert.match(today, /status: saleStatusColumn\(header\),/);
  assert.match(today, /\.\.\.\(p\.noQuizRow \? \{ noQuizRow: true \} : \{\}\)/);
  // The feed's own "decide" list is the asks themselves, so each entry carries noQuizRow.
  assert.match(today, /decide: decide\.slice\(0, 20\)\.map\(\(p\) => \(\{ \.\.\.p, cardKey: decideKey\.get\(p\) \?\? "" \}\)\)/);
});

// ── 3. Recorded without his tap (pure) ──────────────────────────────────────

const OWNER_EMAILS = ["owner@example.com"];
const OWNER: Lead = { id: "dq_fixture_owner", name: "Test Owner", phone: "9999900009", email: "owner@example.com" };
const AUTO_ROWS = [...ROWS, leadRow(OWNER)];
const AUTO_LEADS = saleLeads(AUTO_ROWS, COLUMNS);
const HOURS_2 = 2 * HOUR;
const plan = (payments: PaymentRow[], o: { mode?: SendMode; leads?: typeof LEADS; claimed?: string[] } = {}) =>
  planAutoSales({
    payments, leads: o.leads ?? AUTO_LEADS, now: NOW, mode: o.mode ?? "on", ownerEmails: OWNER_EMAILS,
    ...(o.claimed ? { claimed: new Set(o.claimed) } : {}),
  });
/** Each decision as [action, order ref, reason or her row]. */
const brief = (ds: AutoSaleDecision[]) =>
  ds.map((d) => (d.action === "record" || d.action === "wait" ? [d.action, d.orderRef, d.lead.row] : [d.action, d.orderRef, d.reason]));

test("auto: a payment of exactly a programme price, her lead id on one quiz row, is recorded on that row", () => {
  for (const tier of PRICE_TIERS) {
    const [d] = plan([pay(`order_${tier}`, ASHA.id, tier, HOURS_2)]);
    assert.equal(d.action, "record", String(tier));
    if (d.action !== "record") continue;
    assert.equal(d.lead.row, rowOf(ASHA));
    assert.equal(d.lead.leadId, ASHA.id);
    assert.equal(d.lead.phoneLast4, "0001");
    assert.equal(d.payment.amount, tier);
  }
});

test("auto: an amount that is not exactly a price stays a card", () => {
  for (const amount of [15000.5, 17500, 19999, 20001, 35000, 45000]) {
    assert.deepEqual(brief(plan([pay("order_x", ASHA.id, amount, HOURS_2)])), [["hold", "order_x", "not_a_tier"]], String(amount));
  }
  // Below the sale bar: neither a card nor a sale, as before.
  assert.deepEqual(plan([pay("order_small", ASHA.id, 9999, HOURS_2)]), []);
});

test("auto: no lead id, an unknown one, two rows with it, or a row with no quiz behind it stays a card", () => {
  assert.deepEqual(brief(plan([pay("order_none", null, 20000, HOURS_2), pay("order_unknown", "dq_fixture_nobody", 20000, 3 * HOUR)])), [
    ["hold", "order_none", "no_lead"],
    ["hold", "order_unknown", "no_lead"],
  ]);
  const twice = saleLeads([leadRow(ASHA), leadRow({ ...ASHA, name: "Asha Example Again" })], COLUMNS);
  assert.deepEqual(brief(plan([pay("order_a", ASHA.id, 20000, HOURS_2)], { leads: twice })), [["hold", "order_a", "several_rows"]]);
  const orphan = saleLeads([leadRow(ORPHAN)], COLUMNS);
  assert.deepEqual(brief(plan([pay("order_o", ORPHAN.id, 20000, HOURS_2)], { leads: orphan })), [["hold", "order_o", "no_quiz_row"]]);
});

test("auto: a second payment with her lead id in the window, of any amount, holds both", () => {
  // A fee paid in two parts: the 5,000 is below the card bar and still counts.
  assert.deepEqual(brief(plan([pay("order_part1", ASHA.id, 15000, 3 * HOUR), pay("order_part2", ASHA.id, 5000, HOURS_2)])), [
    ["hold", "order_part1", "several_payments"],
  ]);
  assert.deepEqual(brief(plan([pay("order_1", ASHA.id, 20000, 3 * HOUR), pay("order_2", ASHA.id, 20000, HOURS_2)])), [
    ["hold", "order_2", "several_payments"],
    ["hold", "order_1", "several_payments"],
  ]);
  // One he answered still counts; another woman's payment does not.
  assert.equal(plan([pay("order_1", ASHA.id, 20000, 3 * HOUR), pay("order_old", ASHA.id, 20000, DAY, { answered_at: NOW })])[0].action, "hold");
  assert.equal(plan([pay("order_1", ASHA.id, 20000, 3 * HOUR), pay("order_b", BINA.id, 20000, 3 * HOUR)])[0].action, "record");
});

test("auto: older than Meta's 7 days stays a card; under 30 minutes waits for the next poll", () => {
  assert.deepEqual(brief(plan([pay("order_old", ASHA.id, 20000, 8 * DAY)])), [["hold", "order_old", "too_old"]]);
  assert.equal(plan([pay("order_6d", ASHA.id, 20000, 6 * DAY)])[0].action, "record");
  assert.deepEqual(brief(plan([pay("order_new", ASHA.id, 20000, AUTO_SALE_SETTLE_MS - 1)])), [["wait", "order_new", rowOf(ASHA)]]);
  assert.equal(plan([pay("order_new", ASHA.id, 20000, AUTO_SALE_SETTLE_MS)])[0].action, "record");
});

test("auto: the switch. off holds every payment; owner records his own test payment and holds a real woman's", () => {
  const payments = [pay("order_asha", ASHA.id, 20000, HOURS_2), pay("order_owner", OWNER.id, 20000, 3 * HOUR)];
  assert.deepEqual(brief(plan(payments, { mode: "off" })), [["hold", "order_asha", "mode"], ["hold", "order_owner", "mode"]]);
  assert.deepEqual(brief(plan(payments, { mode: "owner" })), [["hold", "order_asha", "mode"], ["record", "order_owner", AUTO_ROWS.length + 1]]);
  assert.deepEqual(brief(plan(payments, { mode: "on" })), [["record", "order_asha", rowOf(ASHA)], ["record", "order_owner", AUTO_ROWS.length + 1]]);
});

test("auto: a settled lead and test data (not his) get neither a card nor a sale; a payment the job holds is not decided again", () => {
  assert.deepEqual(brief(plan([pay("order_c", CHITRA.id, 20000, HOURS_2)])), [["skip", "order_c", "settled"]]);
  assert.deepEqual(brief(plan([pay("order_t", TESTER.id, 20000, HOURS_2)])), [["skip", "order_t", "test_data"]]);
  assert.deepEqual(brief(plan([pay("order_a", ASHA.id, 20000, HOURS_2)], { claimed: ["order_a"] })), [["hold", "order_a", "claimed"]]);
});

test("auto: every payment that gets a card is decided, and nothing is recorded that would not have had a card or is not his own", () => {
  const payments = [
    pay("order_asha", ASHA.id, 20000, HOURS_2), pay("order_bina", BINA.id, 17500, 3 * HOUR), pay("order_c", CHITRA.id, 30000, DAY),
    pay("order_none", null, 25000, 2 * DAY), pay("order_t", TESTER.id, 20000, DAY), pay("order_owner", OWNER.id, 25000, DAY),
    pay("order_old", BINA.id, 20000, 9 * DAY),
  ];
  const cards = salesToConfirm({ payments, leads: AUTO_LEADS, now: NOW }).map((c) => c.orderRef);
  const decided = plan(payments);
  assert.deepEqual(decided.map((d) => d.orderRef).filter((r) => cards.includes(r)), cards, "each card is decided");
  for (const d of decided) {
    if (d.action === "record") assert.ok(cards.includes(d.orderRef) || d.orderRef === "order_owner", d.orderRef);
    if (d.action === "skip") assert.ok(!cards.includes(d.orderRef), d.orderRef);
  }
});

test("payColumnsOf finds the columns by title, as the Today feed hands them in", () => {
  assert.deepEqual(payColumnsOf(HEADER), COLUMNS);
  const shifted = ["Extra", ...HEADER];
  assert.equal(payColumnsOf(shifted).identity.leadId, 2);
  assert.equal(payColumnsOf(["Timestamp"]).closed, -1);
});

test("readDuePayments hands back payments of any amount when asked, and paymentsToConfirm still lists programme amounts only", async () => {
  const d1 = fakeD1();
  d1.addPayment("order_part", ASHA.id, 5000, DAY);
  d1.addPayment("order_full", ASHA.id, 15000, 2 * DAY);
  assert.deepEqual((await readDuePayments(d1.db, NOW, 1))?.map((p) => p.order_ref), ["order_part", "order_full"]);
  assert.deepEqual((await readDuePayments(d1.db, NOW))?.map((p) => p.order_ref), ["order_full"]);
  assert.deepEqual((await paymentsToConfirm(d1.db, LEADS, NOW))?.map((s) => s.orderRef), ["order_full"]);
  assert.equal(await readDuePayments(null, NOW), null);
});
