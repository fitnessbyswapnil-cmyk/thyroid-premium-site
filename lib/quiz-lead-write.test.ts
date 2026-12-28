/**
 * How a quiz submission and a payment are put on the Leads tab (SEC-05):
 * every value RAW, a resubmit as single cells, and readers that take both the
 * shape older rows hold and the shape written now.
 *
 * The sheet is an in-memory fake that records every call. No network, no
 * Google. Test identities only.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findLeadRow, newLeadRow, resubmitCellWrites, writeQuizLead } from "./quiz-lead-write.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import { leadStatusFrom } from "./lead-lookup.ts";
import { isTestIdentity, isWonRow, paymentsOf, personKey, phoneKey, type LeadRecord } from "./metrics.ts";
import { normalizeSheetPhone } from "./meta-conversion.ts";
import { parseAmountCell, planPaidRow, refCellValue, refsIn } from "./payment-row.ts";
import { phoneLast4Of } from "./mark-identity.ts";
import { BUDGET_ANSWERS } from "./budget-answers.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;

type Call =
  | { kind: "get"; range: string }
  | { kind: "batchGet"; ranges: string[] }
  | { kind: "append"; range: string; option: string; values: unknown[][] }
  | { kind: "batchUpdate"; option: string; data: { range: string; values: unknown[][] }[] }
  | { kind: "update"; range: string };

/** Records every call. `cellsNow` answers single-cell reads; `leadIds` is the Lead ID column, header first. */
function fakeSheets(opts: { cellsNow?: Record<string, string>; leadIds?: string[] } = {}) {
  const calls: Call[] = [];
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => {
          calls.push({ kind: "get", range });
          return { data: { values: (opts.leadIds ?? []).map((v) => [v]) } };
        },
        batchGet: async ({ ranges }: { ranges: string[] }) => {
          calls.push({ kind: "batchGet", ranges });
          return { data: { valueRanges: ranges.map((range) => (opts.cellsNow?.[range] ? { range, values: [[opts.cellsNow[range]]] } : { range })) } };
        },
        append: async (p: { range: string; valueInputOption: string; requestBody: { values: unknown[][] } }) => {
          calls.push({ kind: "append", range: p.range, option: p.valueInputOption, values: p.requestBody.values });
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: unknown[][] }[] } }) => {
          calls.push({ kind: "batchUpdate", option: requestBody.valueInputOption, data: requestBody.data });
          return { data: {} };
        },
        update: async ({ range }: { range: string }) => {
          calls.push({ kind: "update", range });
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, calls };
}

/** Column index → value, the way the route builds it. */
const cellsOf = (o: Record<number, string>) => new Map<number, string>(Object.entries(o).map(([i, v]) => [Number(i), v]));

const FORMULA_NAME = '=IMPORTXML("https://example.com/x","//a")';

// ── RAW ─────────────────────────────────────────────────────────────────────

test("a name =IMPORTXML(...) is sent with RAW, as the text she typed", async () => {
  const s = fakeSheets();
  const out = await writeQuizLead({
    sheets: s.sheets, ...SHEET, targetRow: 0,
    cells: cellsOf({ 0: "2026-12-09T05:30:00.000Z", 1: "dq_test_raw", 2: FORMULA_NAME, 3: "+919999900001", 52: "72" }),
  });
  assert.deepEqual(out, { action: "append" });
  assert.equal(s.calls.length, 1);
  const call = s.calls[0];
  assert.equal(call.kind, "append");
  if (call.kind !== "append") return;
  assert.equal(call.option, "RAW");
  assert.equal(call.range, "Leads!A1");
  const row = call.values[0] as string[];
  assert.equal(row[2], FORMULA_NAME, "the name is the exact text");
  assert.equal(row[0], "2026-12-09T05:30:00.000Z", "the ISO time is text");
  assert.equal(row[3], "+919999900001", "the phone is the text she typed");
  assert.equal(row[52], "72", "a score is its digits, as text");
  assert.ok(row.every((v) => typeof v === "string"), "every value is a string");
  assert.equal(row.length, 53);
  assert.equal(row[10], "", "columns this submission does not set are blank in a NEW row");
});

test("a resubmit with a formula-looking value is RAW too", async () => {
  const s = fakeSheets();
  await writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 9, cells: cellsOf({ 2: FORMULA_NAME, 5: "+35" }) });
  const call = s.calls[0];
  assert.equal(call.kind, "batchUpdate");
  if (call.kind !== "batchUpdate") return;
  assert.equal(call.option, "RAW");
  assert.deepEqual(call.data, [
    { range: "Leads!C9", values: [[FORMULA_NAME]] },
    { range: "Leads!F9", values: [["+35"]] },
  ]);
});

test("each budget answer is written word for word, on a new row and over an older answer", async () => {
  // BD is index 55: where the Budget column happens to sit in this test.
  for (const budget of BUDGET_ANSWERS) {
    const s = fakeSheets();
    await writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 0, cells: cellsOf({ 1: "dq_test_budget", 55: budget }) });
    await writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 9, cells: cellsOf({ 55: budget }) });
    const [append, update] = s.calls;
    assert.ok(append.kind === "append" && append.option === "RAW" && append.values[0][55] === budget, budget);
    assert.ok(update.kind === "batchUpdate" && update.option === "RAW", budget);
    assert.deepEqual(update.data, [{ range: "Leads!BD9", values: [[budget]] }]);
  }
});

// ── A resubmit writes cells, not the row ────────────────────────────────────

test("a resubmit sends only the cells it owns and never a whole-row range", async () => {
  const s = fakeSheets();
  const cells = cellsOf({ 0: "2026-12-09T05:30:00.000Z", 1: "dq_test_again", 2: "Test Lead", 3: "9999900001", 16: "lead_captured", 47: "", 77: "eligible" });
  const out = await writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 14, cells });
  assert.deepEqual(out, { action: "update", row: 14, written: 6 });

  assert.deepEqual(s.calls.map((c) => c.kind), ["batchUpdate"], "one write, no read of her row, no append");
  const call = s.calls[0];
  if (call.kind !== "batchUpdate") return;
  assert.deepEqual(call.data.map((d) => d.range), ["Leads!A14", "Leads!B14", "Leads!C14", "Leads!D14", "Leads!Q14", "Leads!BZ14"]);
  for (const d of call.data) {
    assert.match(d.range, /^Leads![A-Z]+14$/, "each range names one cell on her row");
    assert.equal(d.values.length, 1);
    assert.equal(d.values[0].length, 1);
  }
  // A blank incoming value is not written: what her row holds there stays.
  assert.ok(!call.data.some((d) => d.range === "Leads!AV14"));
  // No range covers a row or a span of columns.
  for (const c of s.calls) {
    const ranges = c.kind === "batchUpdate" ? c.data.map((d) => d.range) : c.kind === "batchGet" ? c.ranges : [c.range];
    for (const r of ranges) assert.doesNotMatch(r, /:/, `${r} spans more than one cell`);
  }
});

test("a welcome that is already settled on her row is not queued again, and only that cell is read", async () => {
  // CT is index 97: where the route happened to place the welcome column in this test.
  const s = fakeSheets({ cellsNow: { "Leads!CT14": "sent" } });
  const out = await writeQuizLead({
    sheets: s.sheets, ...SHEET, targetRow: 14, keepIfFilled: [97],
    cells: cellsOf({ 2: "Test Lead", 97: "due" }),
  });
  assert.deepEqual(out, { action: "update", row: 14, written: 1 });
  assert.deepEqual(s.calls[0], { kind: "batchGet", ranges: ["Leads!CT14"] });
  const write = s.calls[1];
  assert.equal(write.kind, "batchUpdate");
  if (write.kind === "batchUpdate") assert.deepEqual(write.data, [{ range: "Leads!C14", values: [["Test Lead"]] }]);
});

test("a welcome her row does not have yet is queued by the resubmit", async () => {
  const s = fakeSheets();
  await writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 14, keepIfFilled: [97], cells: cellsOf({ 2: "Test Lead", 97: "due" }) });
  const write = s.calls[1];
  assert.equal(write.kind, "batchUpdate");
  if (write.kind === "batchUpdate") assert.deepEqual(write.data.map((d) => d.range), ["Leads!C14", "Leads!CT14"]);
});

test("a click id her row already holds is not replaced by a resubmit; a blank one is filled", async () => {
  // CU and CV (98, 99): where "FBC" and "FBP" happen to sit in this test. Made-up values.
  const held = fakeSheets({ cellsNow: { "Leads!CU14": "fb.1.1700000000000.TestClickFirst" } });
  await writeQuizLead({
    sheets: held.sheets, ...SHEET, targetRow: 14, keepIfFilled: [98, 99],
    cells: cellsOf({ 2: "Test Lead", 98: "fb.1.1700000999000.TestClickLater", 99: "fb.1.1700000000000.1234567890" }),
  });
  assert.deepEqual(held.calls[0], { kind: "batchGet", ranges: ["Leads!CU14", "Leads!CV14"] });
  const write = held.calls[1];
  assert.equal(write.kind, "batchUpdate");
  if (write.kind === "batchUpdate") {
    assert.deepEqual(write.data.map((d) => d.range), ["Leads!C14", "Leads!CV14"], "FBC is left alone, FBP is filled");
  }
});

test("row 1 is never a resubmit's target", async () => {
  const s = fakeSheets();
  await assert.rejects(writeQuizLead({ sheets: s.sheets, ...SHEET, targetRow: 1, cells: cellsOf({ 2: "Test Lead" }) }), /row 1 is the header/);
  assert.equal(s.calls.length, 0);
});

test("the pure planners: cells in column order, blanks and kept columns left out, a new row padded", () => {
  assert.deepEqual(
    resubmitCellWrites("Leads", 6, cellsOf({ 30: "c", 2: "a", 5: "", 9: "b" }), new Set([9])),
    [{ range: "Leads!C6", values: [["a"]] }, { range: "Leads!AE6", values: [["c"]] }],
  );
  assert.deepEqual(newLeadRow(cellsOf({ 0: "t", 3: "p" })), ["t", "", "", "p"]);
  assert.deepEqual(newLeadRow(new Map()), []);
});

test("her existing row is found in the Lead ID column, first match, header skipped", async () => {
  const s = fakeSheets({ leadIds: ["Lead ID", "dq_test_a", "dq_test_b", "", "dq_test_b"] });
  assert.equal(await findLeadRow({ sheets: s.sheets, ...SHEET, leadIdColumn: 1, leadId: "dq_test_b" }), 3);
  assert.deepEqual(s.calls[0], { kind: "get", range: "Leads!B:B" });
  assert.equal(await findLeadRow({ sheets: s.sheets, ...SHEET, leadIdColumn: 1, leadId: "dq_test_none" }), 0);
  // A lead whose id is the header text is not row 1.
  assert.equal(await findLeadRow({ sheets: s.sheets, ...SHEET, leadIdColumn: 1, leadId: "Lead ID" }), 0);
  // The column is the one it is told, not a letter of its own.
  const moved = fakeSheets({ leadIds: ["Lead ID", "dq_test_a"] });
  assert.equal(await findLeadRow({ sheets: moved.sheets, ...SHEET, leadIdColumn: 4, leadId: "dq_test_a" }), 2);
  assert.deepEqual(moved.calls[0], { kind: "get", range: "Leads!E:E" });
  // No id, or no column: no read at all.
  const none = fakeSheets();
  assert.equal(await findLeadRow({ sheets: none.sheets, ...SHEET, leadIdColumn: 1, leadId: " " }), 0);
  assert.equal(await findLeadRow({ sheets: none.sheets, ...SHEET, leadIdColumn: -1, leadId: "dq_test_a" }), 0);
  assert.equal(none.calls.length, 0);
});

// ── The writers, read as source ─────────────────────────────────────────────

test("/api/quiz-lead writes through lib/quiz-lead-write and holds no write mode of its own", () => {
  // Since SEC-06 the route reaches the writer through lib/quiz-lead-row.ts
  // (writeQuizLeadRow), the block it always ran, shared with the timed run.
  const route = read("app/api/quiz-lead/route.ts");
  const row = read("lib/quiz-lead-row.ts");
  assert.match(route, /return writeQuizLeadRow\(\{/);
  assert.match(row, /const wrote = await writeQuizLead\(\{/);
  assert.match(row, /keepIfFilled: \[\.\.\.\(welcomeIdx >= 0 \? \[welcomeIdx\] : \[\]\), \.\.\.clickCells\.map\(\(c\) => c\.index\)\],/);
  for (const src of [route, row]) {
    assert.doesNotMatch(src, /USER_ENTERED/);
    assert.doesNotMatch(src, /spreadsheets\.values\.(update|append|batchUpdate)\(/, "no write call outside lib/quiz-lead-write");
    assert.doesNotMatch(src, /\$\{targetRow\}:\$\{targetRow\}/, "her whole row is neither read nor written");
  }
});

test("no writer of visitor or payer text uses USER_ENTERED", () => {
  for (const f of ["app/api/quiz-lead/route.ts", "lib/quiz-lead-row.ts", "app/api/cashfree-webhook/route.ts", "lib/lead-sheet.ts", "lib/quiz-lead-write.ts"]) {
    const code = read(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(code, /valueInputOption:\s*['"]USER_ENTERED['"]/, f);
    // The route holds no write call at all; the other three write RAW.
    if (!f.includes("quiz-lead/route") && !f.includes("quiz-lead-row")) assert.match(code, /valueInputOption:\s*['"]RAW['"]/, f);
  }
});

// ── Readers: the shape older rows hold, and the shape written now ───────────
//
// Until this change these cells were written USER_ENTERED, so Sheets decided
// their type: a phone or a score became a number, an all-digit payment
// reference needed a leading apostrophe to stay text, and an amount cell could
// carry the sheet's number format. Written RAW they are the text sent. Every
// read is a formatted read, so each parser below is given both.

test("a phone reads the same from a number cell and from the text she typed", () => {
  const shapes = {
    old: ["9999900001", "919999900001"],
    now: ["9999900001", "+919999900001", "+91 99999 00001", "09999900001", "99999-00001"],
  };
  for (const cell of [...shapes.old, ...shapes.now]) {
    assert.equal(phoneKey(cell), "9999900001", `phoneKey ${cell}`);
    assert.equal(normalizeSheetPhone(cell), "9999900001", `normalizeSheetPhone ${cell}`);
    assert.equal(phoneLast4Of(cell), "0001", `phoneLast4Of ${cell}`);
    assert.equal(personKey({ phone: cell }), personKey({ phone: "9999900001" }), `personKey ${cell}`);
  }
  // The legacy ".0" shape is still read where it always was.
  assert.equal(normalizeSheetPhone("9999900001.0"), "9999900001");
  assert.equal(phoneLast4Of("9999900001.0"), "0001");
  // His own test number is recognised in either shape (the number is lib/owner-filter's, not written here).
  assert.equal(isTestIdentity({ name: "Test Lead", phone: "+91 99999 00001" }), isTestIdentity({ name: "Test Lead", phone: "9999900001" }));
});

test("a score reads the same from a number cell and from text digits", () => {
  const header = ["Timestamp", "Lead ID", "Name", "Phone", "Lead Score", "Session Date", "Booking Status", "Gate Outcome"];
  for (const cell of ["72", " 72 ", "72.0"]) {
    const all = [header, ["2026-12-09T05:30:00.000Z", "dq_test_score", "Test Lead", "9999900001", cell, "", "", ""]];
    assert.equal(leadStatusFrom(all, "dq_test_score").score, 72, JSON.stringify(cell));
  }
  // A blank score is still "none", not 0.
  assert.equal(leadStatusFrom([header, ["2026-12-09T05:30:00.000Z", "dq_test_score", "Test Lead", "9999900001", "", "", "", ""]], "dq_test_score").score, null);
});

test("the ISO time of a row reads the same either way", () => {
  // Sheets leaves an ISO string with T and Z as text under both modes; the readers parse it with Date.parse.
  const iso = "2026-12-09T05:30:00.000Z";
  assert.equal(Date.parse(iso), Date.UTC(2026, 11, 9, 5, 30, 0));
  assert.match(iso, /^\d{4}-\d{2}-\d{2}T/, "the dashboard's own test for a funnel row");
});

test("an amount reads the same from a formatted number cell and from text digits", () => {
  for (const cell of ["20000", "20,000", "₹20,000.00", "20000.00", " 20000 "]) {
    assert.equal(parseAmountCell(cell), 20000, cell);
  }
  const lead = (paidAmount: number | null, over: Partial<LeadRecord> = {}): LeadRecord => ({
    row: 2, createdAt: "2026-12-01T06:00:00.000Z", name: "Test Lead", phone: "9999900001", email: "lead@example.com",
    paid: true, paidAmount, paidAt: "2026-12-02T06:00:00.000Z", closedAmt: null, programmeValue: null, programmeCollected: null, closedAt: "", ...over,
  });
  // The record the readers build is the same number whichever cell it came from.
  const fromOld = paymentsOf([lead(parseAmountCell("20,000"))]);
  const fromNow = paymentsOf([lead(parseAmountCell("20000"))]);
  assert.deepEqual(fromNow, fromOld);
  assert.equal(isWonRow({ closedAmt: null, paidAmount: parseAmountCell("20000") }), isWonRow({ closedAmt: null, paidAmount: parseAmountCell("₹20,000.00") }));
});

test("a payment reference reads the same with the old apostrophe and as plain text", () => {
  assert.deepEqual(refsIn("'5114915270123"), ["5114915270123"], "older rows");
  assert.deepEqual(refsIn("5114915270123"), ["5114915270123"], "rows written now");
  assert.equal(refCellValue("5114915270123"), "5114915270123", "written as the text itself");
  const stored = { paid: "Y", amount: "15000", at: "2026-11-30T06:00:00.000Z", status: "paid" };
  for (const ref of ["'5114915270123", "5114915270123"]) {
    assert.deepEqual(
      planPaidRow({ ...stored, ref }, { refId: "5114915270123", amount: 15000 }, Date.parse("2026-12-01T12:00:00Z")),
      { action: "duplicate", reason: "same_ref" },
      `a replay is still caught: ${ref}`,
    );
  }
  // A second part of her fee adds to the stored amount in either shape.
  for (const amount of ["15000", "15,000", "₹15,000.00"]) {
    const plan = planPaidRow({ ...stored, amount, ref: "CFPay_test_part1" }, { refId: "CFPay_test_part2", amount: 5000 }, Date.parse("2026-12-05T12:00:00Z"));
    assert.equal(plan.action, "write");
    if (plan.action === "write") assert.equal(plan.paidAmount, 20000, amount);
  }
});
