/**
 * Whose row a mark writes to (SEC-05): lib/mark-identity (pure), the check in
 * lib/leads-mark, and how POST /api/admin/mark and the desk use them.
 *
 * Every sheet here is an in-memory fake and every "send" is a counter. No
 * network, no Google, no Meta. Test identities only.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROW_CHANGED_ERROR, ROW_CHANGED_WORDS, markRequestBody, phoneLast4Of, rowIdentity, rowMatches,
} from "./mark-identity.ts";
import {
  IDENTITY_TITLES, META_SENT_HEADER, ROW_CHANGED_STATUS, checkRowIdentity, openLeadsColumns, rowIdentityVerdict,
  sendWinOnce, writeRowCells,
} from "./leads-mark.ts";
import { saleRefusalText } from "./sale-words.ts";
import type { SheetsClient } from "./lead-sheet.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ── rowMatches (pure) ───────────────────────────────────────────────────────

test("the same lead id and the same last 4 digits match", () => {
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900001", leadId: "dq_test_1", phoneLast4: "0001" }), true);
  // The sheet's shapes of one phone: a number read back with ".0", and text with a country code.
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900001.0", leadId: "dq_test_1", phoneLast4: "0001" }), true);
  assert.equal(rowMatches({ rowLeadId: " dq_test_1 ", rowPhone: "+91 99999 00001", leadId: "dq_test_1", phoneLast4: "0001" }), true);
});

test("another lead id on the row does not match, even with the same digits", () => {
  assert.equal(rowMatches({ rowLeadId: "dq_test_2", rowPhone: "9999900001", leadId: "dq_test_1", phoneLast4: "0001" }), false);
  assert.equal(rowMatches({ rowLeadId: "dq_test_2", rowPhone: "9999900001", leadId: "", phoneLast4: "0001" }), false, "a filled row id and none sent");
});

test("the same lead id with other phone digits does not match", () => {
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900002", leadId: "dq_test_1", phoneLast4: "0001" }), false);
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900001", leadId: "dq_test_1", phoneLast4: "" }), false, "the row has a phone and none was sent");
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900001", leadId: "dq_test_1", phoneLast4: "001" }), false, "three digits are not four");
});

test("a row with no lead id is decided by the phone digits alone", () => {
  assert.equal(rowMatches({ rowLeadId: "", rowPhone: "9999900001", leadId: "", phoneLast4: "0001" }), true);
  assert.equal(rowMatches({ rowLeadId: "", rowPhone: "9999900001", leadId: "", phoneLast4: "0002" }), false);
  assert.equal(rowMatches({ rowLeadId: "", rowPhone: "", leadId: "dq_test_1", phoneLast4: "" }), false, "an empty row matches nobody");
});

test("empty body values never match", () => {
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "9999900001", leadId: "", phoneLast4: "" }), false);
  assert.equal(rowMatches({ rowLeadId: "", rowPhone: "", leadId: "", phoneLast4: "" }), false);
  assert.equal(rowMatches({ rowLeadId: undefined, rowPhone: undefined, leadId: undefined, phoneLast4: undefined }), false);
});

test("a row with a lead id and no phone matches its own lead id and no digits", () => {
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "", leadId: "dq_test_1", phoneLast4: "" }), true);
  assert.equal(rowMatches({ rowLeadId: "dq_test_1", rowPhone: "", leadId: "dq_test_1", phoneLast4: "0001" }), false);
});

test("the identity a desk API hands out for a row is the one that row matches", () => {
  assert.equal(phoneLast4Of("9999900001.0"), "0001");
  assert.equal(phoneLast4Of("+91 99999 00001"), "0001");
  assert.equal(phoneLast4Of("123"), "");
  assert.equal(phoneLast4Of(undefined), "");
  for (const [id, phone] of [["dq_test_1", "9999900001"], ["", "9999900001.0"], ["dq_test_1", ""], [" dq_test_1 ", "+91 99999 00001"]]) {
    const ident = rowIdentity(id, phone);
    assert.equal(rowMatches({ rowLeadId: id, rowPhone: phone, ...ident }), true, `${id}/${phone ? "phone" : "no phone"}`);
  }
});

// ── The request builder the desk uses ───────────────────────────────────────

test("a mark request carries the row, its lead id, its last 4 digits and the mark's own fields", () => {
  assert.deepEqual(
    markRequestBody(7, { leadId: "dq_test_1", phoneLast4: "0001" }, { field: "msg1", value: "Y" }),
    { field: "msg1", value: "Y", row: 7, leadId: "dq_test_1", phoneLast4: "0001" },
  );
  // A sale keeps every field it had: the date, the tick, the collected amount.
  assert.deepEqual(
    markRequestBody(7, { leadId: "dq_test_1", phoneLast4: "0001" }, { field: "closed", value: "20000", paidAt: "2026-12-01T06:00:00.000Z", recordOnly: true, collected: 10000 }),
    { field: "closed", value: "20000", paidAt: "2026-12-01T06:00:00.000Z", recordOnly: true, collected: 10000, row: 7, leadId: "dq_test_1", phoneLast4: "0001" },
  );
  // The object the desk was handed may carry more than the identity; only the two values travel.
  const ask = { row: 7, leadId: "dq_test_1", phoneLast4: "0001", pitched: 20000, objection: "", daysSince: 1, dmPresent: "" };
  assert.deepEqual(Object.keys(markRequestBody(ask.row, ask, { field: "dmPresent", value: "yes" })).sort(), ["field", "leadId", "phoneLast4", "row", "value"]);
  // No identity known: both are sent empty, which the route refuses.
  assert.deepEqual(markRequestBody(7, null, { field: "msg1", value: "Y" }), { field: "msg1", value: "Y", row: 7, leadId: "", phoneLast4: "" });
  // A field named row can never replace the row.
  assert.equal(markRequestBody(7, null, { row: 9 } as Record<string, unknown>).row, 7);
});

test("the desk's words for a refused row are the guide's", () => {
  assert.equal(ROW_CHANGED_ERROR, "row_changed");
  assert.equal(ROW_CHANGED_WORDS, "This row changed in the sheet. Reload the page and try again.");
  assert.equal(saleRefusalText("row_changed"), ROW_CHANGED_WORDS);
});

// ── The check against a sheet (fake) ────────────────────────────────────────

const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;
/** 93 columns, the width the tab is known to have, with the titles a sale reads and writes. */
const HEADER = (() => {
  const h = Array.from({ length: 93 }, () => "");
  const put: [number, string][] = [
    [0, "Timestamp"], [1, "Lead ID"], [2, "Name"], [3, "Phone"], [4, "Email"], [37, "City"],
    [53, "Paid"], [54, "Paid Amount"], [59, "Paid At"], [65, "Showed"], [82, "Rail"], [83, "Programme Value"],
    [84, "Programme Collected"], [86, "Payment Plan"], [87, META_SENT_HEADER], [90, "Closed ₹"], [91, "Programme Closed At"], [92, "Bot Check"],
  ];
  for (const [i, t] of put) h[i] = t;
  return h;
})();
const at = (title: string) => HEADER.lastIndexOf(title);
function leadRow(fields: Record<string, string>): string[] {
  const r = HEADER.map(() => "");
  for (const [t, v] of Object.entries(fields)) {
    if (at(t) < 0) throw new Error(`no column ${t}`);
    r[at(t)] = v;
  }
  return r;
}

function colIndex(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

/** An in-memory Leads tab: row reads, single-cell writes, and a log of every write. */
function fakeSheet(header: string[], data: Record<number, string[]>) {
  const rows = new Map<number, string[]>([[1, [...header]], ...Object.entries(data).map(([n, r]) => [Number(n), [...r]] as [number, string[]])]);
  const writes: { range: string; value: string; raw: boolean }[] = [];
  const trim = (a: string[]) => {
    let end = a.length;
    while (end > 0 && !a[end - 1]) end--;
    return a.slice(0, end);
  };
  const rowValues = (n: number) => {
    const r = trim(rows.get(n) ?? []);
    return r.length ? [r] : undefined;
  };
  const readRange = (range: string) => {
    const m = /^Leads!(\d+):(\d+)$/.exec(range);
    if (m && m[1] === m[2]) return rowValues(Number(m[1]));
    const c = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    if (c) {
      const v = rows.get(Number(c[2]))?.[colIndex(c[1])] ?? "";
      return v ? [[v]] : undefined;
    }
    throw new Error(`fake sheet: unexpected read ${range}`);
  };
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => ({ data: { values: readRange(range) } }),
        batchGet: async ({ ranges }: { ranges: string[] }) => ({ data: { valueRanges: ranges.map((range) => ({ range, values: readRange(range) })) } }),
        batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: unknown[][] }[] } }) => {
          for (const d of requestBody.data) {
            const m = /^Leads!([A-Z]+)(\d+)$/.exec(d.range);
            if (!m) throw new Error(`fake sheet: not a single cell: ${d.range}`);
            const r = rows.get(Number(m[2])) ?? (rows.set(Number(m[2]), []), rows.get(Number(m[2]))!);
            while (r.length < colIndex(m[1])) r.push("");
            r[colIndex(m[1])] = String(d.values[0][0]);
            writes.push({ range: d.range, value: String(d.values[0][0]), raw: requestBody.valueInputOption === "RAW" });
          }
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, rows, writes };
}

const HERS = { "Lead ID": "dq_test_mark", Name: "Test Lead", Phone: "9999900001", Email: "lead@example.com" };
const OTHER = { "Lead ID": "dq_test_other", Name: "Test Other", Phone: "9999900002", Email: "other@example.com" };
const SENT = { leadId: "dq_test_mark", phoneLast4: "0001" };

test("the two identity columns are found by title, wherever they sit", () => {
  assert.deepEqual(IDENTITY_TITLES, { leadId: "Lead ID", phone: "Phone" });
  // The same two titles, moved: a column inserted at the front shifts both.
  const moved = ["Notes", ...HEADER];
  const row = ["", ...leadRow(HERS)];
  assert.deepEqual(rowIdentityVerdict(moved, row, SENT), { ok: true, values: row });
  assert.equal(rowIdentityVerdict(moved, ["", ...leadRow(OTHER)], SENT).ok, false);
  // Titles are compared the way every Leads column is: case and outer spaces do not count.
  assert.equal(rowIdentityVerdict(HEADER.map((h) => (h === "Lead ID" ? " lead id " : h)), leadRow(HERS), SENT).ok, true);
});

test("a row 1 without one of the two titles cannot be checked, and says so", () => {
  for (const gone of ["Lead ID", "Phone"]) {
    const header = HEADER.map((h) => (h === gone ? "" : h));
    assert.deepEqual(rowIdentityVerdict(header, leadRow(HERS), SENT), { ok: false, reason: "identity_columns" }, gone);
  }
});

test("checkRowIdentity reads that one row and passes the woman the desk meant", async () => {
  const s = fakeSheet(HEADER, { 5: leadRow(HERS), 6: leadRow(OTHER) });
  const ok = await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: 5, header: HEADER, sent: SENT });
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.values[at("Name")], "Test Lead", "the row comes back for the caller to use");
  assert.equal(s.writes.length, 0);
});

test("checkRowIdentity refuses a row that now holds someone else, an empty row, and an empty identity", async () => {
  const s = fakeSheet(HEADER, { 5: leadRow(HERS), 6: leadRow(OTHER) });
  // The desk read her on row 5; the row number it holds now points at row 6.
  assert.deepEqual(await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: 6, header: HEADER, sent: SENT }), { ok: false, reason: "row_changed" });
  assert.deepEqual(await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: 40, header: HEADER, sent: SENT }), { ok: false, reason: "row_changed" });
  assert.deepEqual(await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: 5, header: HEADER, sent: { leadId: "", phoneLast4: "" } }), { ok: false, reason: "row_changed" });
  assert.equal(s.writes.length, 0, "a check writes nothing");
});

// ── The sale that is sent: the guard, both ways ─────────────────────────────

const accepted = { success: true, eventName: "Purchase", eventId: "program_dq_test_mark", timestampAdjusted: false };

test("a correct identity passes and the sale is sent exactly as before, once, with the same lead id as its seed", async () => {
  const s = fakeSheet(HEADER, { 5: leadRow(HERS) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const seen: { seed: string; name: string; phone: string; email: string }[] = [];
  const send = async (lead: { seed: string; name: string; phone: string; email: string }) => { seen.push(lead); return accepted; };

  const withIdentity = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 5, amount: 20000, cols, identity: SENT, send });
  assert.equal(withIdentity.status, "sent");
  assert.equal(seen.length, 1, "one send");
  // The event id is built from the seed (lib/meta-conversion programEventId): program_<lead id>, unchanged.
  assert.equal(seen[0].seed, "dq_test_mark");
  assert.deepEqual({ name: seen[0].name, phone: seen[0].phone, email: seen[0].email }, { name: "Test Lead", phone: "9999900001", email: "lead@example.com" });
  assert.equal(s.writes.length, 1, "only the Meta Sent stamp");
  assert.match(s.writes[0].value, /\|Purchase\|20000\|program_dq_test_mark$/);
  assert.equal(s.writes[0].range, `Leads!CJ5`);

  // The same sale with no identity given reads, sends and stamps the same way (callers that do not pass one are unchanged).
  const s2 = fakeSheet(HEADER, { 5: leadRow(HERS) });
  const cols2 = await openLeadsColumns({ sheets: s2.sheets, ...SHEET });
  const seen2: { seed: string }[] = [];
  const plain = await sendWinOnce({ sheets: s2.sheets, ...SHEET, row: 5, amount: 20000, cols: cols2, send: async (lead) => { seen2.push(lead); return accepted; } });
  assert.equal(plain.status, "sent");
  assert.deepEqual(seen2.map((l) => l.seed), ["dq_test_mark"]);
  assert.deepEqual(s2.writes.map((w) => w.range), s.writes.map((w) => w.range));
});

test("a wrong identity is refused and sends nothing: no event, no stamp", async () => {
  // The desk read her on row 5. By the time the sale is sent, row 5 holds another woman.
  const s = fakeSheet(HEADER, { 5: leadRow(OTHER) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  let sends = 0;
  const out = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 5, amount: 20000, cols, identity: SENT, send: async () => { sends++; return accepted; } });
  assert.equal(out.status, ROW_CHANGED_STATUS);
  assert.equal(sends, 0, "nothing was sent");
  assert.equal(s.writes.length, 0, "nothing was stamped");
  assert.equal(s.rows.get(5)?.[at(META_SENT_HEADER)] ?? "", "", "her Meta Sent cell is still empty");

  // Same lead id, other phone digits: refused the same way.
  const s2 = fakeSheet(HEADER, { 5: leadRow({ ...HERS, Phone: "9999900002" }) });
  const cols2 = await openLeadsColumns({ sheets: s2.sheets, ...SHEET });
  const out2 = await sendWinOnce({ sheets: s2.sheets, ...SHEET, row: 5, amount: 20000, cols: cols2, identity: SENT, send: async () => { sends++; return accepted; } });
  assert.equal(out2.status, ROW_CHANGED_STATUS);
  assert.equal(sends, 0);
  assert.equal(s2.writes.length, 0);
});

test("the route's order on a refused row: the check comes first, so no cell and no header is written", async () => {
  const s = fakeSheet(HEADER, { 5: leadRow(OTHER) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const who = await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: 5, header: cols.header, sent: SENT });
  assert.equal(who.ok, false);
  // The route returns here. Had it gone on, this is the write it would have made:
  if (who.ok) await writeRowCells({ sheets: s.sheets, ...SHEET, row: 5, cells: [{ index: at("Showed"), value: "Y" }] });
  assert.equal(s.writes.length, 0);
  assert.equal(s.rows.get(5)?.[at("Showed")] ?? "", "");
});

// ── The route and the desk, read as source ──────────────────────────────────

const MARK = read("app/api/admin/mark/route.ts");
/** The mark route's sale path (lib/record-sale-core), which the route hands every sale to. */
const SALE = read("lib/record-sale-core.ts");

test("/api/admin/mark checks the row before it resolves a column or writes, on both of its paths", () => {
  const checks = [...MARK.matchAll(/const who = await checkRowIdentity\(\{[^}]*\bsent \}\);\n\s+if \(!who\.ok\) return identityRefused\(who\);/g)];
  assert.equal(checks.length, 2, "the data-correction path and the outcome path");
  for (const c of checks) {
    const after = MARK.slice(c.index! + c[0].length);
    const next = after.search(/cols\.resolve\(|writeRowCells\(/);
    assert.ok(next >= 0, "a column is resolved after the check");
    // Nothing that writes sits between the request body and the check.
    const before = MARK.slice(MARK.lastIndexOf("await openLeadsColumns(", c.index!), c.index!);
    assert.doesNotMatch(before, /cols\.resolve\(|writeRowCells\(|\.update\(|\.append\(/);
  }
  // The sale path makes the same check, in lib/record-sale-core, with the same replies.
  const sale = [...SALE.matchAll(/const who = await checkRowIdentity\(\{[^}]*\bsent \}\);\n\s+if \(!who\.ok\) return identityRefusal\(who\);/g)];
  assert.equal(sale.length, 1, "the sale path");
  const afterSale = SALE.slice(sale[0].index! + sale[0][0].length);
  assert.ok(afterSale.search(/cols\.resolve\(|writeRowCells\(/) >= 0, "a column is resolved after the check");
  const beforeSale = SALE.slice(SALE.lastIndexOf("await openLeadsColumns(", sale[0].index!), sale[0].index!);
  assert.doesNotMatch(beforeSale, /cols\.resolve\(|writeRowCells\(|\.update\(|\.append\(/);
  assert.match(SALE, /if \(c\.reason === "identity_columns"\) return \{ status: 503, body: \{ error: "identity_columns_missing" \} \};/);
  assert.match(SALE, /return \{ status: 409, body: \{ error: ROW_CHANGED_ERROR \} \};/);
  assert.match(MARK, /function identityRefused\(c: Extract<RowIdentityCheck, \{ ok: false \}>\) \{\n\s+return reply\(identityRefusal\(c\)\);/);
});

test("/api/admin/mark hands the identity to the sender, and never logs the digits", () => {
  assert.match(SALE, /meta = await sendWinToMeta\(sheets, sheetId, sheetName, cols, row, received, plan\.closedAtMs, nowMs, sent\)/);
  assert.match(SALE, /return sendWinOnce\(\{[\s\S]{0,200}?\bidentity,/);
  for (const line of [...MARK.split("\n"), ...SALE.split("\n")].filter((l) => /console\.(log|warn|error)/.test(l))) {
    assert.doesNotMatch(line, /phoneLast4|sent\b|body\./, line.trim());
  }
  const LIB = read("lib/leads-mark.ts");
  for (const line of LIB.split("\n").filter((l) => /console\.(log|warn|error)/.test(l))) {
    assert.doesNotMatch(line, /phoneLast4|identity|sent\./, line.trim());
  }
});

test("every desk caller of /api/admin/mark builds its body with markRequestBody", () => {
  const card = read("app/admin/JourneyCard.tsx");
  const calls = [...card.matchAll(/post\(hooks\.adminKey, "\/api\/admin\/mark", ([^\n]+)/g)];
  assert.equal(calls.length, 2, "the sale and the decision-maker answer");
  for (const c of calls) assert.match(c[1], /^markRequestBody\(ask\.row, ask, \{/);

  const analytics = read("app/admin/AnalyticsDashboard.tsx");
  assert.match(analytics, /fetch\("\/api\/admin\/mark", \{[\s\S]{0,200}?body: JSON\.stringify\(markRequestBody\(row, who, \{ field, value \}\)\)/);
  assert.match(analytics, /if \(body\.error === ROW_CHANGED_ERROR\) setLoadError\(ROW_CHANGED_WORDS\)/);

  // "Confirm this sale" (Today): its one request is lib/confirm-sale's
  // confirmSaleRequest, which is markRequestBody with the card's own row,
  // lead id and last 4 digits.
  const confirm = read("app/admin/ConfirmSaleCard.tsx");
  assert.match(confirm, /fetch\("\/api\/admin\/mark", \{[\s\S]{0,220}?body: JSON\.stringify\(confirmSaleRequest\(sale, old\)\),/);
  assert.match(read("lib/confirm-sale.ts"), /return markRequestBody\(sale\.row, sale, \{/);

  // No other file in app/ posts to the route (lib/confirm-sale.test.ts walks app/ for this).
  assert.equal((card.match(/"\/api\/admin\/mark"/g) ?? []).length, 2);
  assert.equal((analytics.match(/"\/api\/admin\/mark"/g) ?? []).length, 1);
  assert.equal((confirm.match(/"\/api\/admin\/mark"/g) ?? []).length, 1);
});

test("every desk API that hands out a row for a mark hands out its identity beside it", () => {
  const today = read("app/api/admin/today/route.ts");
  // The "Did she pay?" list is built in lib/pay-asks from the rows Today reads;
  // the identity is still read from the row itself, at the two columns Today finds.
  const payAsks = read("lib/pay-asks.ts");
  assert.match(payAsks, /\.\.\.rowIdentity\(cell\(r, c\.identity\.leadId\), cell\(r, c\.identity\.phone\)\)/);
  assert.match(today, /identityAt = \{ leadId: headerIndex\(header, IDENTITY_TITLES\.leadId\), phone: headerIndex\(header, IDENTITY_TITLES\.phone\) \}/);
  assert.match(today, /identity: identityAt,/);
  assert.match(today, /paidAsk\.set\(j\.id, \{ row: p\.row, leadId: p\.leadId, phoneLast4: p\.phoneLast4,/);

  const crm = read("app/api/admin/crm/route.ts");
  assert.match(crm, /saleIdent: !j\.won && j\.person\.rows\.length \? rowIdentity\(j\.person\.rows\[0\]\.leadId, j\.person\.rows\[0\]\.phone\) : null/);
  const pipeline = read("app/admin/Pipeline.tsx");
  assert.match(pipeline, /row: r\.saleRow,\s+leadId: r\.saleIdent\?\.leadId \?\? "",\s+phoneLast4: r\.saleIdent\?\.phoneLast4 \?\? "",/);

  const dashboard = read("app/api/admin/dashboard/route.ts");
  assert.match(dashboard, /phoneLast4: phoneLast4Of\(/);
  assert.match(dashboard, /leadId: /);
});
