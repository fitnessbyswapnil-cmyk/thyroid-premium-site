/**
 * The "Record only" tick (DATA-01): what POST /api/admin/mark does with a
 * programme sale. The planner is pure, so every rule is a plain call: no
 * sheet, no network, no Meta. Made-up values only.
 *
 * The other half of the guard is in lib/meta-conversion.test.ts ("a sale 8
 * days old is not sent" / "a sale 6 days old is sent once with its true time
 * and id program_<seed>") and lib/leads-header.test.ts ("sendWinOnce returns
 * already_sent for a row stamped record_only").
 */
import { GIVEN_UP_STATUS } from "./program-sent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RECORD_ONLY_MARK, RECORD_ONLY_STATUS, SALE_REFUSAL_REPLY,
  parsePaidAt, planSaleWrite, recordOnlyStamp, saleRefusal, saleTimeOf,
} from "./record-only-sale.ts";
import { CLOSED_HEADER, META_SENT_HEADER, TOO_OLD_STATUS, programmeCloseCells } from "./leads-mark.ts";
import { SALE_WORDS, saleRefusalText, saleSavedText } from "./sale-words.ts";
import { isStaleForMeta } from "./payment-date.ts";

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const DAY = 86_400_000;
const EVENT_ID = "program_lead_test_1";
const base = { amount: 20000, nowMs: NOW, metaSentCell: "", eventId: EVENT_ID };
const titles = (cells: ReadonlyArray<readonly [string, string]>) => cells.map(([t]) => t);
const valueOf = (cells: ReadonlyArray<readonly [string, string]>, title: string) => cells.find(([t]) => t === title)?.[1];

// ── The six rules ────────────────────────────────────────────────────────────

test("no date: refused as paid_at_required, nothing to write, nothing to send", () => {
  for (const paidAtMs of [null, undefined, NaN]) {
    for (const recordOnly of [false, true]) {
      assert.deepEqual(planSaleWrite({ ...base, paidAtMs, recordOnly }), {
        action: "refuse", error: "paid_at_required", cells: [], sendToMeta: false,
      });
    }
  }
});

test("8 days old, no tick: refused as sale_too_old_for_meta, zero cells", () => {
  const plan = planSaleWrite({ ...base, paidAtMs: NOW - 8 * DAY, recordOnly: false });
  assert.deepEqual(plan, { action: "refuse", error: "sale_too_old_for_meta", cells: [], sendToMeta: false });
});

test("8 days old, tick: saved with a record_only Meta Sent stamp, and not sent", () => {
  const paid = NOW - 8 * DAY;
  const plan = planSaleWrite({ ...base, paidAtMs: paid, recordOnly: true });
  assert.equal(plan.action, "record_only");
  assert.equal(plan.sendToMeta, false);
  const stamp = valueOf(plan.cells, META_SENT_HEADER);
  assert.match(stamp ?? "", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|record_only\|/, "an ISO time, then |record_only|");
  assert.equal(stamp, `${new Date(NOW).toISOString()}|record_only|20000|${EVENT_ID}`);
  // The sale itself carries its real date, 8 days back.
  assert.equal(valueOf(plan.cells, "Paid At"), new Date(paid).toISOString());
  assert.equal(valueOf(plan.cells, "Programme Closed At"), new Date(paid).toISOString());
  assert.equal(valueOf(plan.cells, CLOSED_HEADER), "20000");
});

test("2 days old, no tick: saved and sent, with no Meta Sent cell in the plan", () => {
  const paid = NOW - 2 * DAY;
  const plan = planSaleWrite({ ...base, paidAtMs: paid, recordOnly: false });
  assert.equal(plan.action, "record_and_send");
  assert.equal(plan.sendToMeta, true);
  assert.ok(!titles(plan.cells).includes(META_SENT_HEADER), "the sender stamps it, after Meta accepts");
  assert.equal(plan.closedAtMs, paid, "the time handed to the sender is the sale's own");
  // The cells of a sale that is sent are exactly what the route wrote before.
  assert.deepEqual(plan.cells, [
    [CLOSED_HEADER, "20000"],
    ...programmeCloseCells({ amount: 20000, collected: 20000, paidAt: new Date(paid).toISOString(), rail: "manual" }),
  ]);
});

test("2 days old, tick: saved with the stamp, and not sent", () => {
  const plan = planSaleWrite({ ...base, paidAtMs: NOW - 2 * DAY, recordOnly: true });
  assert.equal(plan.action, "record_only");
  assert.equal(plan.sendToMeta, false);
  assert.equal(valueOf(plan.cells, META_SENT_HEADER), `${new Date(NOW).toISOString()}|${RECORD_ONLY_MARK}|20000|${EVENT_ID}`);
});

test("Meta Sent already filled: the plan never overwrites it", () => {
  for (const cell of ["2026-11-20T00:00:00.000Z|Purchase|20000|program_lead_test_1", "2026-11-25T00:00:00.000Z|record_only|20000|program_lead_test_1", "x"]) {
    for (const ageDays of [2, 8, 60]) {
      const plan = planSaleWrite({ ...base, paidAtMs: NOW - ageDays * DAY, recordOnly: true, metaSentCell: cell });
      assert.equal(plan.action, "record_only");
      assert.equal(plan.sendToMeta, false);
      assert.ok(!titles(plan.cells).includes(META_SENT_HEADER), `"${cell}" at ${ageDays} days is left as it is`);
    }
  }
  // Spaces alone are an empty cell: it is stamped.
  const blank = planSaleWrite({ ...base, paidAtMs: NOW - 8 * DAY, recordOnly: true, metaSentCell: "   " });
  assert.ok(titles(blank.cells).includes(META_SENT_HEADER));
});

// ── Around them ──────────────────────────────────────────────────────────────

test("a record-only plan never sends, at any age; a plan that sends is never older than 7 days", () => {
  for (let h = 0; h <= 24 * 30; h += 5) {
    const paidAtMs = NOW - h * 3_600_000;
    const ticked = planSaleWrite({ ...base, paidAtMs, recordOnly: true });
    assert.equal(ticked.sendToMeta, false, `ticked, ${h} h`);
    const plain = planSaleWrite({ ...base, paidAtMs, recordOnly: false });
    if (plain.sendToMeta) assert.equal(isStaleForMeta(paidAtMs, NOW), false, `sent, ${h} h`);
    else assert.equal(plain.action, "refuse", `not ticked and not sent is a refusal, ${h} h`);
  }
});

test("the refusal uses the sender's own clock: exactly 7 days is still sent, a minute more is refused", () => {
  assert.equal(saleRefusal({ paidAtMs: NOW - 7 * DAY, nowMs: NOW, recordOnly: false }), null);
  assert.equal(saleRefusal({ paidAtMs: NOW - 7 * DAY - 60_000, nowMs: NOW, recordOnly: false }), "sale_too_old_for_meta");
  assert.equal(saleRefusal({ paidAtMs: NOW - 7 * DAY - 60_000, nowMs: NOW, recordOnly: true }), null);
  // The date is checked first.
  assert.equal(saleRefusal({ paidAtMs: null, nowMs: NOW, recordOnly: true }), "paid_at_required");
});

test("a date in the future is the sale time now, never later", () => {
  assert.equal(saleTimeOf(NOW + 3 * DAY, NOW), NOW);
  assert.equal(saleTimeOf(NOW - 3 * DAY, NOW), NOW - 3 * DAY);
  const plan = planSaleWrite({ ...base, paidAtMs: NOW + 3 * DAY, recordOnly: false });
  assert.equal(plan.action, "record_and_send");
  assert.equal(plan.closedAtMs, NOW);
  assert.equal(valueOf(plan.cells, "Paid At"), new Date(NOW).toISOString());
});

test("an instalment sale keeps contracted and collected apart, ticked or not", () => {
  for (const recordOnly of [false, true]) {
    const plan = planSaleWrite({ ...base, amount: 40000, collected: 20000, paidAtMs: NOW - DAY, recordOnly });
    assert.equal(valueOf(plan.cells, "Programme Value"), "40000");
    assert.equal(valueOf(plan.cells, "Programme Collected"), "20000");
    assert.equal(valueOf(plan.cells, "Payment Plan"), "instalments");
  }
  // A collected figure that is not a number falls back to the full amount, as before.
  const full = planSaleWrite({ ...base, collected: NaN, paidAtMs: NOW - DAY, recordOnly: false });
  assert.equal(valueOf(full.cells, "Programme Collected"), "20000");
  assert.equal(valueOf(full.cells, "Payment Plan"), "full");
});

test("the sale cell keeps the amount exactly as it was posted", () => {
  const plan = planSaleWrite({ ...base, amount: 20000.5, closedCell: "20000.50", paidAtMs: NOW - DAY, recordOnly: false });
  assert.equal(valueOf(plan.cells, CLOSED_HEADER), "20000.50");
});

test("parsePaidAt reads an ISO date or date-time and nothing else", () => {
  assert.equal(parsePaidAt("2026-12-01T06:30:00.000Z"), Date.parse("2026-12-01T06:30:00.000Z"));
  assert.equal(parsePaidAt("2026-12-01"), Date.parse("2026-12-01"));
  assert.equal(parsePaidAt(" 2026-12-01T06:30:00+05:30 "), Date.parse("2026-12-01T06:30:00+05:30"));
  for (const bad of [undefined, null, "", "   ", "5", "yesterday", "01/12/2026", 1764570600000, {}, "2026-13-45", "2026-12-01T99:99:99Z"]) {
    assert.equal(parsePaidAt(bad), null, String(bad));
  }
});

test("the stamp has the four parts of a sent sale's stamp, with record_only where the event name is", () => {
  const stamp = recordOnlyStamp(NOW, 20000, EVENT_ID);
  assert.deepEqual(stamp.split("|"), [new Date(NOW).toISOString(), "record_only", "20000", EVENT_ID]);
  assert.notEqual(RECORD_ONLY_MARK, "Purchase");
});

// ── The words and the replies ────────────────────────────────────────────────

test("the words are the guide's, exactly", () => {
  assert.equal(SALE_WORDS.tick, "Record only. Do not send to Meta.");
  assert.equal(SALE_WORDS.tickLocked, "This sale is more than 7 days old. It will be saved here and not sent to Meta.");
  assert.equal(SALE_WORDS.tickOn, "Saved here only. Meta will not learn from this sale.");
  assert.equal(SALE_WORDS.savedRecordOnly, "Saved. Not sent to Meta.");
  assert.equal(SALE_WORDS.savedSent, "Saved and sent to Meta.");
  assert.equal(SALE_WORDS.tooOld, 'This sale is more than 7 days old. Tick "Record only" to save it.');
  assert.equal(SALE_WORDS.dateRequired, "Pick the date she paid.");
  assert.equal(SALE_WORDS.amountLabel, "Full agreed price (₹)");
  assert.equal(SALE_WORDS.amountHelp, "Type the whole programme price she agreed to, even if she pays in parts.");
  assert.equal(SALE_WORDS.oldSaleTitle, "Record an old sale");
  assert.equal(SALE_WORDS.oldSaleButton, "Save, do not send to Meta");
});

test("every place the owner types a sale amount shows the label and the helper under it (TRK-06)", () => {
  const form = read("app/admin/OldSaleForm.tsx");
  const label = form.indexOf("{SALE_WORDS.amountLabel}");
  const help = form.indexOf("{SALE_WORDS.amountHelp}");
  assert.ok(label > 0 && help > label, "the old-sale form: the helper sits under the amount field");
  assert.ok(help < form.indexOf("{SALE_WORDS.oldSaleDateLabel}"), "and before the next field");
  const card = read("app/admin/JourneyCard.tsx");
  assert.ok(
    card.includes("window.prompt(`${SALE_WORDS.amountLabel}\\n${SALE_WORDS.amountHelp}`"),
    "the part-payment prompt on a card carries both",
  );
  // The amount typed there is the whole price (value); what arrived is a separate figure (collected).
  assert.match(card, /markClosed\(total, got\)/);
  assert.doesNotMatch(card, /Total agreed \(₹\)/, "the old label is gone from the card");
});

test("each refusal has its status, its body and its words; each save says what happened", () => {
  assert.deepEqual(SALE_REFUSAL_REPLY.paid_at_required, { status: 400, body: { error: "paid_at_required" } });
  assert.deepEqual(SALE_REFUSAL_REPLY.sale_too_old_for_meta, { status: 409, body: { error: "sale_too_old_for_meta", hint: "record_only" } });
  // lib/sale-words is client-safe and spells the server's strings out again: hold the two copies together.
  assert.equal(saleRefusalText(SALE_REFUSAL_REPLY.paid_at_required.body.error), SALE_WORDS.dateRequired);
  assert.equal(saleRefusalText(SALE_REFUSAL_REPLY.sale_too_old_for_meta.body.error), SALE_WORDS.tooOld);
  assert.equal(saleRefusalText("sheet_write_failed"), "", "an error with no words shows its status instead");
  assert.equal(saleSavedText(RECORD_ONLY_STATUS), "Saved. Not sent to Meta.");
  assert.equal(saleSavedText("sent"), "Saved and sent to Meta.");
  assert.equal(saleSavedText("already_sent"), "");
  assert.match(saleSavedText(TOO_OLD_STATUS), /Meta did not accept the sale \(too_old_not_sent\)/);
  assert.match(saleSavedText("capi_failed"), /Meta did not accept the sale \(capi_failed\)/);
  // A sale still on its way is sent again by the retry job, so he is not asked to mark it again.
  assert.match(saleSavedText("in_flight"), /^Saved\. .*sent again on its own/);
  assert.doesNotMatch(saleSavedText("in_flight"), /mark it again/);
  assert.match(saleSavedText(GIVEN_UP_STATUS), /^Saved\. .*will not be sent again\.$/);
});

// ── The route and the screens keep to it (source text) ───────────────────────

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const MARK = read("app/api/admin/mark/route.ts");
const POST = MARK.slice(MARK.indexOf("export async function POST"));
/** The route's sale path, which it hands every sale to. */
const CORE = read("lib/record-sale-core.ts");

test("the sale route refuses before it opens the sheet, and a record-only sale returns before the sender", () => {
  // From where the sale is recognised: the data-fix fields above it open the sheet for their own writes.
  const from = POST.indexOf('const amount = field === "closed" ? parseFloat(value) : NaN;');
  assert.ok(from >= 0);
  const handOff = POST.slice(from, POST.indexOf("return reply(", from));
  assert.ok(!handOff.includes("getSheetsClient"), "the route reads nothing before it hands the sale on");
  assert.match(POST.slice(from), /if \(isSale\) \{\n\s+return reply\(\n\s+await recordProgrammeSale\(/);
  // The sheet is opened inside recordProgrammeSale, after the two rules.
  const sale = CORE.slice(CORE.indexOf("export async function recordProgrammeSale"));
  assert.ok(sale.indexOf("const refused = saleRefusal(") < sale.indexOf("await sheet.open()"), "nothing is read before the two rules");
  const order = (...needles: string[]) => {
    const at = needles.map((n) => sale.indexOf(n));
    at.forEach((i, k) => assert.ok(i >= 0, `not found: ${needles[k]}`));
    for (let k = 1; k < at.length; k++) assert.ok(at[k - 1] < at[k], `"${needles[k - 1]}" must come before "${needles[k]}"`);
  };
  order(
    "const refused = saleRefusal({ paidAtMs, nowMs, recordOnly });",
    "const cols = await openLeadsColumns(",
    // SEC-05: whose row it is, checked before a header is added or a cell is written.
    "const who = await checkRowIdentity({ sheets, spreadsheetId: sheetId, sheetName, row, header: cols.header, sent });",
    "if (!who.ok) return identityRefusal(who);",
    "const col = await cols.resolve(CLOSED_HEADER);",
    "const plan = planSaleWrite({",
    "await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName, row, cells });",
    "if (!plan.sendToMeta) {",
    "return { status: 200, body: { ok: true, meta: { status: RECORD_ONLY_STATUS } } };",
    // The same call as before, with who the desk says the row is as its last argument.
    "const received = sale.collected > 0 && sale.collected < amount ? sale.collected : amount;",
    "meta = await sendWinToMeta(sheets, sheetId, sheetName, cols, row, received, plan.closedAtMs, nowMs, sent);",
  );
  // The sale and its programme cells go in one write: there is no second write between the plan and the send.
  const salePath = sale.slice(sale.indexOf("const plan = planSaleWrite({"));
  assert.equal(salePath.split("writeRowCells(").length - 1, 1);
  // Only a sale reads the tick, and only `true` turns it on.
  const handed = POST.slice(POST.indexOf("if (isSale) {"), POST.indexOf("{ open: getSheetsClient, sheetName: SHEET_NAME },"));
  assert.match(handed, /recordOnly: body\.recordOnly === true,/);
  assert.match(handed, /paidAtMs: parsePaidAt\(body\.paidAt\),/);
  assert.equal(POST.split("body.recordOnly").length - 1, 1);
});

test("the route hands the sender its own clock, and the sender is still called from one place", () => {
  assert.match(CORE, /return sendProgramConversion\(\{\s*\.\.\.lead,\s*amount,\s*closedAtMs,\s*\.\.\.\(routing\.testCode \? \{ testCode: routing\.testCode \} : \{\}\),\s*\}, nowMs\);/);
  assert.equal(CORE.split("sendProgramConversion(").length - 1, 1);
  assert.equal(MARK.split("sendProgramConversion(").length - 1, 0);
  const sale = CORE.slice(CORE.indexOf("export async function recordProgrammeSale"));
  assert.equal(sale.split("sendWinToMeta(").length - 1, 1);
  assert.equal(POST.split("Date.now()").length - 1, 1, "one clock for the whole request");
  assert.equal(CORE.split("Date.now()").length - 1, 0, "the sale path reads the caller's clock, never its own");
});

test("the card posts the tick, and Analytics no longer enters sales", () => {
  const card = read("app/admin/JourneyCard.tsx");
  assert.match(card, /const recordOnly = when\.stale \|\| tick;/, "older than 7 days: on, whatever he ticked");
  assert.match(card, /\.\.\.\(recordOnly \? \{ recordOnly: true \} : \{\}\),/);
  assert.match(card, /<RecordOnlyTick t=\{t\} locked=\{when\.stale\} on=\{recordOnly\} onChange=\{setTick\} \/>/);
  assert.match(card, /paidAt: new Date\(when\.ms\)\.toISOString\(\),/, "every sale carries its date");
  assert.doesNotMatch(card, /Meta may not attribute/);
  const analytics = read("app/admin/AnalyticsDashboard.tsx");
  assert.doesNotMatch(analytics, /field: "closed"|mark\([^)]*"closed"|\+ Closed ₹<|window\.prompt\(/);
  // Every screen that posts a sale to the mark route sends a date with it.
  for (const f of ["app/admin/Today.tsx", "app/admin/Pipeline.tsx", "app/admin/AnalyticsDashboard.tsx", "app/admin/OldSaleForm.tsx"]) {
    assert.doesNotMatch(read(f), /field: "closed"/, `${f} does not post a sale itself`);
  }
});
