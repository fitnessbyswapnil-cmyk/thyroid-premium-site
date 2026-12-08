/**
 * The "FBC" and "FBP" columns of the Leads sheet (lib/click-ids, TRK-06).
 *
 * Both ways, throughout: the columns PRESENT (her values are written once and
 * read back) and the columns ABSENT (nothing is written, nothing is read, and
 * no header is ever created by this code). The sheet-level reads, against an
 * in-memory sheet, are in lib/leads-header.test.ts.
 *
 * Every identity and every cookie value here is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FBC_HEADER,
  FBP_HEADER,
  VISITOR_ID_HEADER,
  clickIdCells,
  describeSignals,
  findLeadSignals,
  keepFirstClickIds,
  pickClickIds,
  signalColumns,
  signalsFromCells,
} from "./click-ids.ts";
import { MATCH_COLUMNS } from "./lead-sheet.ts";
import { PLACEHOLDER_EMAIL } from "./owner-filter.ts";

const FBC = "fb.1.1765000000000.TESTclick0001";
const FBC_LATER = "fb.1.1765900000000.TESTclick0002";
const FBP = "fb.1.1765000000000.1234567890";
const FBP_LATER = "fb.1.1765900000000.9876543210";

// A small sheet in the live order of its first columns, with the two new
// headers where the owner is asked to put them: at the right-hand end.
const BASE = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "FBclid", "Visitor ID", "Status", "", "Bot Check"];
const WITH = [...BASE, "FBC", "FBP"];
const at = (header: string[], name: string) => header.lastIndexOf(name);

test("the header text the owner adds is exactly FBC and FBP", () => {
  assert.equal(FBC_HEADER, "FBC");
  assert.equal(FBP_HEADER, "FBP");
  assert.equal(VISITOR_ID_HEADER, "Visitor ID");
});

// ── Writing ──────────────────────────────────────────────────────────────────

test("FBC and FBP are placed by name and a resubmit keeps the first values", () => {
  // First submission: both land under their own headers, wherever those are.
  const first = clickIdCells(WITH, { fbc: [FBC, ""], fbp: [FBP, ""] });
  assert.deepEqual(first, [
    { index: at(WITH, "FBC"), value: FBC },
    { index: at(WITH, "FBP"), value: FBP },
  ]);
  // Moved columns are still found: the position comes from row 1, never a number.
  const moved = ["FBP", ...BASE, "FBC"];
  assert.deepEqual(clickIdCells(moved, { fbc: [FBC], fbp: [FBP] }), [
    { index: moved.length - 1, value: FBC },
    { index: 0, value: FBP },
  ]);

  // The resubmit (resume link, retried request) carries a later click. The
  // rule, as a pure function: "incoming non-empty wins", then
  // keepFirstClickIds puts the first values back. The route applies the same
  // rule cell by cell through the writer's keepIfFilled list (see the source
  // test below and lib/quiz-lead-write.test.ts).
  const existing = WITH.map(() => "");
  existing[at(WITH, "Lead ID")] = "dq_test_first";
  existing[at(WITH, "FBC")] = FBC;
  existing[at(WITH, "FBP")] = FBP;
  const again = clickIdCells(WITH, { fbc: [FBC_LATER], fbp: [FBP_LATER] });
  const incoming = WITH.map(() => "");
  for (const c of again) incoming[c.index] = c.value;
  const merged = incoming.map((v, i) => (v !== "" ? v : existing[i]));
  assert.equal(merged[at(WITH, "FBC")], FBC_LATER, "the plain merge alone would have replaced it");
  keepFirstClickIds(merged, existing, again);
  assert.equal(merged[at(WITH, "FBC")], FBC);
  assert.equal(merged[at(WITH, "FBP")], FBP);
  assert.equal(merged[at(WITH, "Lead ID")], "dq_test_first", "nothing else on the row is touched");
});

test("a row whose FBC and FBP cells are still blank takes the values from a later submission", () => {
  const existing = WITH.map(() => "");
  existing[at(WITH, "FBP")] = "   ";
  const cells = clickIdCells(WITH, { fbc: [FBC_LATER], fbp: [FBP_LATER] });
  const merged = WITH.map(() => "");
  for (const c of cells) merged[c.index] = c.value;
  keepFirstClickIds(merged, existing, cells);
  assert.equal(merged[at(WITH, "FBC")], FBC_LATER);
  assert.equal(merged[at(WITH, "FBP")], FBP_LATER, "a cell of spaces is blank");
  // One filled, one blank: each cell is decided on its own.
  existing[at(WITH, "FBC")] = FBC;
  keepFirstClickIds(merged, existing, cells);
  assert.equal(merged[at(WITH, "FBC")], FBC);
  assert.equal(merged[at(WITH, "FBP")], FBP_LATER);
});

test("columns absent → no cell at all, so the row written is today's row", () => {
  assert.deepEqual(clickIdCells(BASE, { fbc: [FBC], fbp: [FBP] }), []);
  assert.deepEqual(clickIdCells([], { fbc: [FBC], fbp: [FBP] }), []);
  // And with nothing to keep, the merge is left exactly as it was.
  const merged = ["a", "b"];
  keepFirstClickIds(merged, ["x", "y"], []);
  assert.deepEqual(merged, ["a", "b"]);
});

test("only one of the two columns on the sheet: that one is written, the other is not invented", () => {
  const onlyFbc = [...BASE, "FBC"];
  assert.deepEqual(clickIdCells(onlyFbc, { fbc: [FBC], fbp: [FBP] }), [{ index: onlyFbc.length - 1, value: FBC }]);
  const onlyFbp = [...BASE, "FBP"];
  assert.deepEqual(clickIdCells(onlyFbp, { fbc: [FBC], fbp: [FBP] }), [{ index: onlyFbp.length - 1, value: FBP }]);
});

test("the header is matched whatever its case or stray spaces, and the rightmost one wins", () => {
  const odd = [...BASE, " fbc ", "Fbp"];
  assert.deepEqual(clickIdCells(odd, { fbc: [FBC], fbp: [FBP] }).map((c) => c.index), [BASE.length, BASE.length + 1]);
  const twice = ["FBC", ...BASE, "FBC"];
  assert.equal(clickIdCells(twice, { fbc: [FBC], fbp: [] })[0].index, twice.length - 1);
  // "FBclid" is a different column and is never mistaken for it.
  assert.deepEqual(clickIdCells(BASE, { fbc: [FBC], fbp: [] }), []);
});

test("the page's value comes first, then the request's cookie; only Meta's own format is ever written", () => {
  const cell = (fbc: (string | null | undefined)[]) => clickIdCells(WITH, { fbc, fbp: [] })[0]?.value;
  assert.equal(cell([FBC, FBC_LATER]), FBC, "the page's value wins");
  assert.equal(cell(["", FBC_LATER]), FBC_LATER, "no page value: the cookie");
  assert.equal(cell([undefined, null, FBC]), FBC);
  assert.equal(cell(["IwAR-a-bare-click-id", FBC_LATER]), FBC_LATER, "a value that is not a cookie is skipped, not written");
  assert.equal(cell(["=HYPERLINK(1)", "fb.1.12.abc", "fb.1.1765000000000.has space"]), undefined, "nothing usable: no cell");
  assert.deepEqual(clickIdCells(WITH, { fbc: [], fbp: ["not-a-cookie"] }), []);
  assert.deepEqual(clickIdCells(WITH, { fbc: [], fbp: ["", FBP] }), [{ index: at(WITH, "FBP"), value: FBP }]);
});

// ── Reading ──────────────────────────────────────────────────────────────────

test("signalColumns finds the three by name, and says -1 for a column the sheet does not have", () => {
  assert.deepEqual(signalColumns(WITH), { fbc: at(WITH, "FBC"), fbp: at(WITH, "FBP"), visitorId: at(WITH, "Visitor ID") });
  assert.deepEqual(signalColumns(BASE), { fbc: -1, fbp: -1, visitorId: at(BASE, "Visitor ID") });
  assert.deepEqual(signalColumns(["Name"]), { fbc: -1, fbp: -1, visitorId: -1 });
});

test("signalsFromCells: columns present → her values; columns absent → none; a mangled cell is left out", () => {
  const row = WITH.map(() => "");
  row[at(WITH, "FBC")] = ` ${FBC} `;
  row[at(WITH, "FBP")] = FBP;
  row[at(WITH, "Visitor ID")] = "visitor-test-0001";
  assert.deepEqual(signalsFromCells(row, signalColumns(WITH)), { fbc: FBC, fbp: FBP, externalId: "visitor-test-0001" });
  // The same row read on a sheet without the two columns: the visitor id only.
  assert.deepEqual(signalsFromCells(row.slice(0, BASE.length), signalColumns(BASE)), { externalId: "visitor-test-0001" });
  assert.deepEqual(signalsFromCells([], signalColumns(["Name"])), {});
  // Hand-edited or mangled cells never leave this function.
  row[at(WITH, "FBC")] = "TESTclick0001";
  row[at(WITH, "FBP")] = "fb.1.12.x";
  row[at(WITH, "Visitor ID")] = "v".repeat(129);
  assert.deepEqual(signalsFromCells(row, signalColumns(WITH)), {});
});

test("describeSignals names what was found and never a value", () => {
  assert.equal(describeSignals({ fbc: FBC, fbp: FBP, externalId: "visitor-test-0001" }), "fbc+fbp+external_id");
  assert.equal(describeSignals({ fbp: FBP }), "fbp");
  assert.equal(describeSignals({}), "none");
  assert.equal(describeSignals(null), "none");
});

const COLS = { ...MATCH_COLUMNS, ...signalColumns(WITH) };
const line = (f: Record<string, string>) => {
  const r = WITH.map(() => "");
  for (const [k, v] of Object.entries(f)) r[at(WITH, k)] = v;
  return r;
};

test("the match columns are where the sheet has always kept them", () => {
  assert.deepEqual(MATCH_COLUMNS, { leadId: at(WITH, "Lead ID"), phone: at(WITH, "Phone"), email: at(WITH, "Email") });
});

test("findLeadSignals finds her by phone (any way it is written), else by email", () => {
  const all = [
    WITH,
    line({ "Lead ID": "dq_other", Phone: "9999900002", Email: "other@example.com", FBC: FBC_LATER }),
    line({ "Lead ID": "dq_test_1", Phone: "919999900001", Email: "lead@example.com", FBC, FBP, "Visitor ID": "visitor-test-0001" }),
  ];
  const hers = { fbc: FBC, fbp: FBP, externalId: "visitor-test-0001" };
  assert.deepEqual(findLeadSignals(all, { phone: "9999900001" }, COLS), hers);
  assert.deepEqual(findLeadSignals(all, { phone: "+91 99999 00001" }, COLS), hers);
  assert.deepEqual(findLeadSignals(all, { phone: "9999900001.0" }, COLS), hers, "the Sheets float form");
  assert.deepEqual(findLeadSignals(all, { phone: "", email: " Lead@Example.com " }, COLS), hers);
  assert.deepEqual(findLeadSignals(all, { phone: "9999900009", email: "lead@example.com" }, COLS), hers, "phone unknown: the email");
  assert.equal(findLeadSignals(all, { phone: "9999900009", email: "nobody@example.com" }, COLS), null);
  assert.equal(findLeadSignals(all, {}, COLS), null);
  assert.equal(findLeadSignals(all, { phone: "12345" }, COLS), null, "a short number matches nobody");
});

test("findLeadSignals never matches on the shared placeholder address", () => {
  const all = [WITH, line({ "Lead ID": "dq_other", Phone: "9999900002", Email: PLACEHOLDER_EMAIL, FBC: FBC_LATER })];
  assert.equal(findLeadSignals(all, { email: PLACEHOLDER_EMAIL }, COLS), null);
  assert.equal(findLeadSignals(all, { phone: "9999900001", email: PLACEHOLDER_EMAIL }, COLS), null);
});

test("findLeadSignals: a lead id is exact and is the only key used when there is one", () => {
  const all = [
    WITH,
    line({ "Lead ID": "dq_test_1", Phone: "9999900001", FBC }),
    line({ "Lead ID": "dq_test_2", Phone: "9999900001", FBC: FBC_LATER }),
  ];
  assert.deepEqual(findLeadSignals(all, { leadId: "dq_test_1", phone: "9999900001" }, COLS), { fbc: FBC });
  assert.deepEqual(findLeadSignals(all, { leadId: " dq_test_2 " }, COLS), { fbc: FBC_LATER });
  assert.equal(findLeadSignals(all, { leadId: "dq_unknown", phone: "9999900001" }, COLS), null, "no fall back to a looser key");
});

test("findLeadSignals: several rows for one woman are merged, the newest non-empty value per column", () => {
  const all = [
    WITH,
    line({ Phone: "9999900001", FBC, "Visitor ID": "visitor-test-0001" }),
    undefined,
    line({ Phone: "9999900001", FBP: FBP_LATER }),
    line({ Phone: "9999900001", FBC: FBC_LATER }),
  ];
  assert.deepEqual(findLeadSignals(all, { phone: "9999900001" }, COLS), {
    fbc: FBC_LATER,
    fbp: FBP_LATER,
    externalId: "visitor-test-0001",
  });
});

test("findLeadSignals: her row found but holding none of the three → null, the event goes as before", () => {
  const all = [WITH, line({ "Lead ID": "dq_test_1", Phone: "9999900001", Email: "lead@example.com" })];
  assert.equal(findLeadSignals(all, { phone: "9999900001" }, COLS), null);
  assert.equal(findLeadSignals(all, { leadId: "dq_test_1" }, COLS), null);
  assert.equal(findLeadSignals([WITH], { phone: "9999900001" }, COLS), null);
  assert.equal(findLeadSignals([], { phone: "9999900001" }, COLS), null);
});

// ── The code ─────────────────────────────────────────────────────────────────

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const QUIZ = read("app/api/quiz-lead/route.ts");
// Since SEC-06 the route's sheet block, the click-id cells included, is
// lib/quiz-lead-row.ts (writeQuizLeadRow), shared with the timed run that
// writes a kept lead. The route decides the two values and hands them over.
const QUIZ_ROW = read("lib/quiz-lead-row.ts");
const LIB = read("lib/click-ids.ts");
/** Code only, comments removed. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("lib/click-ids never creates a header and never writes to the sheet", () => {
  assert.doesNotMatch(LIB, /columnPlacer|placeColumn|headerCellWrites|appendDimension/);
  assert.doesNotMatch(code(LIB), /values\.(update|batchUpdate|append)\(/);
  assert.match(LIB, /readHeaderRow\(sheets, spreadsheetId, sheetName\)/, "row 1 is read whole, as everywhere else");
  assert.doesNotMatch(code(LIB), /A1:[A-Z]+/, "no bounded range, so a 93-wide sheet is not cut short");
  assert.doesNotMatch(code(LIB), /console\./, "and it logs nothing");
});

test("/api/quiz-lead places FBC and FBP by name only: it never asks for either header to be added", () => {
  // The route chooses the two values, in the order it always did, when she
  // submits (pickClickIds makes clickIdCells' own choice, without a sheet)...
  assert.match(QUIZ, /import \{ pickClickIds \} from "@\/lib\/click-ids";/);
  assert.ok(
    QUIZ.includes(
      [
        "  const clickIds = pickClickIds({",
        "    fbc: [fbc],",
        "    fbp: [payload.attribution?.fbp, cookieFbp],",
        "  });",
      ].join("\n"),
    ),
    // Since TRK-07 the FBC cell holds the one fbc the route decides at the top
    // of POST (lib/fbc.ts), the same string its events carry. FBP is as it was.
    "fbc: the one value decided for this request; fbp: the page's value first, then the request's cookie",
  );
  assert.match(QUIZ, /return writeQuizLeadRow\(\{ sheets, sheetId, sheetName: SHEET_NAME, payload, unverified, at: rowAt\.toISOString\(\), clickIds \}\);/);
  // ...and the row writer turns exactly that pair into cells, by header name.
  assert.match(QUIZ_ROW, /import \{ clickIdCells, type ClickIdPair \} from "\.\/click-ids\.ts";/);
  assert.ok(
    QUIZ_ROW.includes(
      [
        "  const clickCells = clickIdCells(hdr, {",
        "    fbc: [opts.clickIds?.fbc],",
        "    fbp: [opts.clickIds?.fbp],",
        "  });",
        "  for (const c of clickCells) cells.set(c.index, c.value);",
      ].join("\n"),
    ),
    "the cells are made from the pair handed in, and from nothing else",
  );
  for (const src of [QUIZ, QUIZ_ROW]) {
    assert.doesNotMatch(src, /placeColumn\(\s*(FBC_HEADER|FBP_HEADER|["']FBC["']|["']FBP["'])/);
    assert.doesNotMatch(src, /FBC_HEADER|FBP_HEADER/, "neither the route nor its row writer names the headers itself");
  }
  // Placed after every header the writer may add, and before the row is laid out.
  const place = QUIZ_ROW.indexOf("const clickCells = clickIdCells(hdr, {");
  assert.ok(place > QUIZ_ROW.lastIndexOf("await placeColumn("), "after the last column the writer places");
  assert.ok(place < QUIZ_ROW.indexOf("await writeQuizLead({"), "before the row is written, on either path");
  assert.ok(place < QUIZ_ROW.indexOf("const wrote = await writeQuizLead({"));
});

test("pickClickIds makes clickIdCells' choice without a sheet: the first real value of each list, unchanged, or nothing", () => {
  const header = [FBC_HEADER, FBP_HEADER];
  const fbc = "fb.1.1765000000000.TESTclick0001";
  const fbp = "fb.1.1765000000000.1234567890";
  const later = "fb.1.1765000999000.9876543210";
  for (const got of [
    { fbc: [fbc], fbp: [fbp, later] },
    { fbc: ["", fbc], fbp: ["not a cookie", later] },
    { fbc: [undefined, null, "fb.1.2.short"], fbp: [] },
    { fbc: [], fbp: [` ${fbp} `] },
  ]) {
    const picked = pickClickIds(got);
    const cells = clickIdCells(header, got);
    assert.deepEqual(picked, Object.fromEntries(cells.map((c) => [c.index === 0 ? "fbc" : "fbp", c.value])));
    // Handing the picked pair back in gives the very same cells: nothing is decided twice.
    assert.deepEqual(clickIdCells(header, { fbc: [picked.fbc], fbp: [picked.fbp] }), cells);
  }
  assert.deepEqual(pickClickIds({ fbc: [fbc], fbp: [fbp, later] }), { fbc, fbp });
  assert.deepEqual(pickClickIds({ fbc: [""], fbp: [undefined] }), {});
});

test("/api/quiz-lead keeps the first click ids on a resubmit: their cells are in the writer's keep list", () => {
  // Since the sheet-safety change the route writes single cells through
  // lib/quiz-lead-write, which leaves a keepIfFilled cell alone once her row
  // holds a value there. The click-id cells ride on that same rule.
  // The keep list is in the row writer (lib/quiz-lead-row.ts) with the write
  // itself, so it holds for a row the timed run writes late as well.
  assert.match(QUIZ_ROW, /keepIfFilled: \[\.\.\.\(welcomeIdx >= 0 \? \[welcomeIdx\] : \[\]\), \.\.\.clickCells\.map\(\(c\) => c\.index\)\],/);
  // Its one other write (a late write onto a row a newer submission holds) keeps every cell that is filled.
  assert.equal(QUIZ_ROW.match(/keepIfFilled:/g)?.length, 2);
  assert.match(QUIZ_ROW, /keepIfFilled: \[\.\.\.cells\.keys\(\)\],/);
  for (const src of [QUIZ, QUIZ_ROW]) assert.doesNotMatch(src, /keepFirstClickIds\(/, "no whole-row merge is left in the route or its row writer");
});

test("the click ids are never logged and never put in a URL by the code this change added", () => {
  for (const [name, src] of [["quiz-lead", QUIZ], ["quiz-lead-row", QUIZ_ROW], ["click-ids", LIB], ["call-held", read("lib/call-held.ts")], ["call-outcome", read("app/api/admin/call-outcome/route.ts")]] as const) {
    const logs = code(src).match(/console\.(log|warn|error|info)\([^;]*;/g) ?? [];
    for (const l of logs) {
      assert.doesNotMatch(l, /clickCells|clickIds|cookieFbc|cookieFbp|attribution\?\.fb[cp]|signals\.fb[cp]\b(?! \?)|\.externalId\b(?! \?)/, `${name}: ${l.slice(0, 80)}`);
    }
    assert.doesNotMatch(code(src), /[?&](fbc|fbp)=/, `${name}: no fbc or fbp in a query string`);
  }
});
