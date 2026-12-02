/**
 * Speed to lead (owner, 2-Dec-2026): an ideal-client booking is stamped on her
 * Leads row and surfaces at the top of Today with an "Ideal client" badge.
 * These tests hold the stamp, the read-back, the card ordering, and the
 * wiring in the webhook and the Today feed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  IDEAL_CLIENT_AT_HEADER,
  IDEAL_CLIENT_HEADER,
  idealRowsOf,
  idealStampData,
  idealStampRow,
  isFreshIdeal,
  laterIso,
  stampIdealClient,
} from "./ideal-client-stamp.ts";
import { sortCards, type ClientCard } from "./next-action.ts";
import type { SheetsClient } from "./lead-sheet.ts";

// ── The row and the cells ───────────────────────────────────────────────────

test("her NEWEST matched row is the one stamped; the header row and junk never are", () => {
  assert.equal(idealStampRow([12, 498, 37]), 498);
  assert.equal(idealStampRow([1, 0, -4, 2.5]), null);
  assert.equal(idealStampRow([]), null);
  assert.equal(idealStampRow(undefined), null);
});

test("the stamp is exactly two cells on her row: Y and the time", () => {
  assert.deepEqual(idealStampData("Leads", 498, 101, 102, "2026-12-02T10:19:27.000Z"), [
    { range: "Leads!CX498", values: [["Y"]] },
    { range: "Leads!CY498", values: [["2026-12-02T10:19:27.000Z"]] },
  ]);
});

// ── The IO, with a fake sheet ───────────────────────────────────────────────

function fakeSheets(header: string[], opts: { failStamp?: boolean; gridColumns?: number } = {}) {
  const calls: { headerWrites: { range: string; value: string }[]; stamps: { range: string; values: string[][] }[][]; widened: number } = {
    headerWrites: [],
    stamps: [],
    widened: 0,
  };
  const row = [...header];
  const client = {
    spreadsheets: {
      get: async () => ({
        data: { sheets: [{ properties: { title: "Leads", sheetId: 7, gridProperties: { columnCount: opts.gridColumns ?? 200 } } }] },
      }),
      batchUpdate: async () => {
        calls.widened++;
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => {
          assert.equal(range, "Leads!1:1", "only row 1 is read");
          return { data: { values: [row] } };
        },
        update: async ({ range, requestBody }: { range: string; requestBody: { values: string[][] } }) => {
          assert.match(range, /^Leads![A-Z]+1$/, "a header write is ONE cell in row 1, never the whole row");
          calls.headerWrites.push({ range, value: requestBody.values[0][0] });
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: string[][] }[] } }) => {
          if (opts.failStamp) throw new Error("quota");
          calls.stamps.push(requestBody.data);
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, calls };
}

const DEPS = (sheets: SheetsClient) => ({ sheets, spreadsheetId: "sheet", sheetName: "Leads" });

test("first ever ideal client: both headers are added one cell each after the last column, then her row is stamped", async () => {
  const { sheets, calls } = fakeSheets(["Timestamp", "Lead ID", "Name", "Phone"]);
  const out = await stampIdealClient(DEPS(sheets), [3, 9], "2026-12-02T10:00:00.000Z");
  assert.equal(out, "stamped");
  assert.deepEqual(calls.headerWrites, [
    { range: "Leads!E1", value: IDEAL_CLIENT_HEADER },
    { range: "Leads!F1", value: IDEAL_CLIENT_AT_HEADER },
  ]);
  assert.deepEqual(calls.stamps, [[
    { range: "Leads!E9", values: [["Y"]] },
    { range: "Leads!F9", values: [["2026-12-02T10:00:00.000Z"]] },
  ]]);
});

test("columns already there: no header write, one batch to her row", async () => {
  const { sheets, calls } = fakeSheets(["Timestamp", "Lead ID", IDEAL_CLIENT_HEADER, "Name", IDEAL_CLIENT_AT_HEADER]);
  assert.equal(await stampIdealClient(DEPS(sheets), [44], "t"), "stamped");
  assert.equal(calls.headerWrites.length, 0);
  assert.deepEqual(calls.stamps, [[
    { range: "Leads!C44", values: [["Y"]] },
    { range: "Leads!E44", values: [["t"]] },
  ]]);
});

test("no row of hers: nothing is read or written", async () => {
  const { sheets, calls } = fakeSheets(["Timestamp"]);
  assert.equal(await stampIdealClient(DEPS(sheets), [], "t"), "no_row");
  assert.equal(calls.headerWrites.length + calls.stamps.length, 0);
});

test("a sheet failure costs only the badge: no throw, outcome 'failed'", async () => {
  const { sheets } = fakeSheets([IDEAL_CLIENT_HEADER, IDEAL_CLIENT_AT_HEADER], { failStamp: true });
  assert.equal(await stampIdealClient(DEPS(sheets), [5], "t"), "failed");
});

test("a header that cannot be placed: nothing is stamped", async () => {
  const sheets = {
    spreadsheets: {
      values: {
        get: async () => { throw new Error("read failed"); },
        batchUpdate: async () => { throw new Error("must not be called"); },
      },
    },
  } as unknown as SheetsClient;
  const out = await stampIdealClient(DEPS(sheets), [5], "t");
  assert.ok(out === "failed" || out === "no_column", out);
});

// ── Reading it back ─────────────────────────────────────────────────────────

test("only rows marked Y come back, with who she is and when", () => {
  const rows = [
    ["", "", "", "9876543210", "Y", "2026-12-02T10:00:00Z", "a@b.com"],
    ["", "", "", "9811111111", "", "", ""],
    ["", "", "", "9822222222", "y", "2026-12-01T09:00:00Z", ""],
    undefined,
  ];
  assert.deepEqual(idealRowsOf(rows, { ideal: 4, at: 5, phone: 3, email: 6 }), [
    { phone: "9876543210", email: "a@b.com", at: "2026-12-02T10:00:00Z" },
    { phone: "9822222222", email: "", at: "2026-12-01T09:00:00Z" },
  ]);
  assert.deepEqual(idealRowsOf(rows, { ideal: -1, at: 5, phone: 3, email: 6 }), [], "no column yet: nobody");
});

test("the newer verdict wins; a blank time never replaces a real one", () => {
  assert.equal(laterIso("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z"), "2026-12-02T00:00:00Z");
  assert.equal(laterIso("2026-12-02T00:00:00Z", "2026-12-01T00:00:00Z"), "2026-12-02T00:00:00Z");
  assert.equal(laterIso("2026-12-02T00:00:00Z", ""), "2026-12-02T00:00:00Z");
  assert.equal(laterIso(undefined, "2026-12-02T00:00:00Z"), "2026-12-02T00:00:00Z");
});

test("the 'reach her now' band holds 48 hours", () => {
  const now = Date.parse("2026-12-03T10:00:00Z");
  assert.equal(isFreshIdeal("2026-12-03T09:55:00Z", now), true);
  assert.equal(isFreshIdeal("2026-12-01T10:30:00Z", now), true);
  assert.equal(isFreshIdeal("2026-12-01T09:00:00Z", now), false);
  assert.equal(isFreshIdeal("", now), false);
  assert.equal(isFreshIdeal("2026-12-04T10:00:00Z", now), false, "a future time is not trusted");
});

// ── Card order ──────────────────────────────────────────────────────────────

const card = (o: Partial<ClientCard>): ClientCard =>
  ({ key: o.name ?? "x", name: "x", rank: 5, callAt: "", summaryDue: null, ideal: null, ...o }) as ClientCard;

test("an ideal client comes first among equally urgent cards", () => {
  const sorted = sortCards([
    card({ name: "Asha", rank: 5, callAt: "2026-12-03T09:00:00Z" }),
    card({ name: "Bina", rank: 5, callAt: "2026-12-03T15:00:00Z", ideal: { at: "2026-12-02T10:00:00Z" } }),
  ]);
  assert.deepEqual(sorted.map((c) => c.name), ["Bina", "Asha"]);
});

test("ideal never jumps a MORE urgent rank", () => {
  const sorted = sortCards([
    card({ name: "Bina", rank: 5, ideal: { at: "2026-12-02T10:00:00Z" } }),
    card({ name: "Overdue", rank: 1 }),
  ]);
  assert.deepEqual(sorted.map((c) => c.name), ["Overdue", "Bina"]);
});

test("without any ideal client the order is exactly as before", () => {
  const cards = [
    card({ name: "C", rank: 3, callAt: "2026-12-03T12:00:00Z" }),
    card({ name: "A", rank: 3, callAt: "2026-12-03T09:00:00Z" }),
    card({ name: "B", rank: 1 }),
  ];
  assert.deepEqual(sortCards(cards).map((c) => c.name), ["B", "A", "C"]);
});

// ── Wiring ──────────────────────────────────────────────────────────────────

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

test("the webhook stamps ONLY in the ideal branch, after the QualifiedSchedule send", () => {
  const hook = src("app/api/cal-webhook/route.ts");
  const branch = hook.indexOf("if (verdict.ideal) {");
  const send = hook.indexOf("sendCAPIEvent('QualifiedSchedule'", branch);
  const stamp = hook.indexOf("stampIdealClientOnSheet(found?.rows", branch);
  // The verdict's own else (not the owner-test guard's): where "not qualified" is logged.
  const elseAt = hook.indexOf("Schedule not qualified", branch);
  assert.ok(branch > 0 && send > branch && stamp > send && stamp < elseAt, "stamp sits after the send, inside the ideal branch");
  // The owner's own test bookings (sent with a Test Events code) are never stamped.
  const guard = hook.indexOf("if (testCode) {", send);
  assert.ok(guard > send && guard < stamp, "owner test bookings skip the stamp");
  assert.equal(hook.split("stampIdealClientOnSheet(").length - 1, 1, "called exactly once");
  // It runs inside qualifyBooking, which after() runs and which has its own try/catch.
  const qualify = hook.indexOf("const qualifyBooking = async () => {");
  assert.ok(qualify > 0 && qualify < stamp && hook.indexOf("after(qualifyBooking)") > stamp);
});

test("Today feeds the verdict into the cards and always shows a fresh ideal booking", () => {
  const today = src("app/api/admin/today/route.ts");
  assert.match(today, /idealClient: col\(header, IDEAL_CLIENT_HEADER\)/);
  assert.match(today, /ideal: idealAt,/);
  assert.match(today, /isFreshIdeal\(at, now\)\) shown\.add\(id\)/);
});

test("the admin screen reads the freshness rule from the import-free module, never the Sheets one", () => {
  const ui = src("app/admin/Today.tsx");
  assert.match(ui, /from "@\/lib\/ideal-client-fresh"/);
  assert.doesNotMatch(ui, /from "@\/lib\/ideal-client-stamp/, "the Sheets module never reaches the browser");
  const fresh = src("lib/ideal-client-fresh.ts");
  assert.doesNotMatch(fresh, /^import /m, "no imports: it ships to the browser");
});
