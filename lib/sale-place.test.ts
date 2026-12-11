/**
 * One sale is marked in one place (decision 4): lib/sale-place.ts (the rule
 * and the words), how lib/leads-mark reads a row for it, and where
 * POST /api/admin/mark and the desk use it.
 *
 * The rule itself is pure. The route cannot be loaded here (it needs the
 * Next.js runtime), so its part is pinned as source, and the end-to-end pair,
 * a refused sale and a sent one through the route's own steps with a fake
 * sheet and a fake Meta, is in lib/confirm-sale.test.ts beside the steps it
 * repeats. Every id and status here is made up. Nothing is sent anywhere.
 * Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DIRECT_BOOKING_ID_PREFIX, NO_QUIZ_ROW_ERROR, NO_QUIZ_ROW_LABEL, NO_QUIZ_ROW_MESSAGE, ORPHAN_STATUS_SUFFIX,
  isQuizRow, markedElsewhere,
} from "./sale-place.ts";
import { CONFIRM_SALE_WORDS } from "./confirm-sale.ts";
import { IDENTITY_TITLES, STATUS_TITLE, rowHasQuiz, saleStatusColumn } from "./leads-mark.ts";
import { PIN } from "./lead-sheet.ts";
import { saleRefusalText } from "./sale-words.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a comment naming a call is not code. */
const code = (p: string) =>
  src(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// ── The rule ────────────────────────────────────────────────────────────────

test("isQuizRow: the two ids minted today are quiz rows", () => {
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: "lead_captured" }), true);
  assert.equal(isQuizRow({ leadId: "sched_1765000000000_ab12cd", status: "lead_captured" }), true);
  // Whatever the Status says, short of the one ending the rule names.
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: "" }), true);
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: "payment_received|20000INR" }), true);
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: "booked_direct" }), true);
});

test("isQuizRow: an unknown older shape is a quiz row, so it behaves as it always did", () => {
  for (const leadId of ["lead_2025_0042", "L-1042", "1042", "manual_1765000000000", "CAL-77", "decode_ab12"]) {
    assert.equal(isQuizRow({ leadId, status: "" }), true, leadId);
  }
});

test("isQuizRow: a cal_ row, an orphan payment row and a row with no Lead ID are not quiz rows", () => {
  assert.equal(isQuizRow({ leadId: "cal_fixture_uid_1", status: "booked_direct" }), false);
  assert.equal(isQuizRow({ leadId: "cal_fixture_uid_1", status: "" }), false);
  // Any id, with a Status ending "|orphan".
  for (const leadId of ["order_fixture_77", "dq_1765000000000_ab12cd", "sched_1765000000000_ab12cd", "lead_2025_0042"]) {
    assert.equal(isQuizRow({ leadId, status: "payment_received|20000INR|orphan" }), false, leadId);
  }
  for (const leadId of ["", "   ", undefined, null]) assert.equal(isQuizRow({ leadId, status: "lead_captured" }), false, String(leadId));
});

test("isQuizRow reads the cells as the sheet hands them back: spaces at the ends do not count, and nothing else is guessed", () => {
  assert.equal(isQuizRow({ leadId: "  cal_fixture_uid_1 ", status: "" }), false);
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: " payment_received|20000INR|orphan  " }), false);
  // "orphan" somewhere else in the Status, or "cal_" somewhere else in the id, is not the kind named.
  assert.equal(isQuizRow({ leadId: "dq_1765000000000_ab12cd", status: "orphan|payment_received" }), true);
  assert.equal(isQuizRow({ leadId: "dq_cal_1765000000000", status: "" }), true);
});

test("the two markers are the ones the two writers leave", () => {
  assert.equal(DIRECT_BOOKING_ID_PREFIX, "cal_");
  assert.equal(ORPHAN_STATUS_SUFFIX, "|orphan");
  // The booking webhook: a row it had to create gets `cal_<uid>` unless the booking carried a lead id.
  assert.match(src("lib/booking-state.ts"), /value: booker\.leadId \|\| `cal_\$\{booker\.uid\}` \}/);
  // The payment webhook: a row it had to create ends its Status with "|orphan".
  assert.match(src("app/api/cashfree-webhook/route.ts"), /row\[STATUS_COLUMN\] = `\$\{statusValue\}\|orphan`/);
});

test("markedElsewhere: no Leads row, or a row with no quiz behind it", () => {
  assert.equal(markedElsewhere({ row: null }), true);
  assert.equal(markedElsewhere({ row: 7, noQuizRow: true }), true);
  assert.equal(markedElsewhere({ row: 7, noQuizRow: false }), false);
  assert.equal(markedElsewhere({ row: 7 }), false);
});

// ── The words ───────────────────────────────────────────────────────────────

test("the words are the guide's, exactly, and there is one sentence for the note", () => {
  assert.equal(NO_QUIZ_ROW_MESSAGE, "No quiz row. If she came from the Instant Form, mark her in the CRM.");
  assert.equal(NO_QUIZ_ROW_LABEL, "Paid? Mark her in the CRM");
  assert.equal(NO_QUIZ_ROW_ERROR, "no_quiz_row");
  // The note the card already showed for a booking with no Leads row is the same sentence.
  assert.equal(CONFIRM_SALE_WORDS.noRow, NO_QUIZ_ROW_MESSAGE);
  // A refused save shows that sentence, not a status code.
  assert.equal(saleRefusalText("no_quiz_row"), NO_QUIZ_ROW_MESSAGE);
});

test("lib/sale-place is pure: it imports nothing and names no sender", () => {
  const body = code("lib/sale-place.ts");
  assert.doesNotMatch(body, /\bimport\b|\brequire\(/);
  assert.doesNotMatch(body, /fetch\(|meta-conversion|server-tracking|sendWin|sendProgramConversion|googleapis/);
});

// ── The row as the route reads it ───────────────────────────────────────────

const HEADER = (() => {
  const h = Array.from({ length: 93 }, () => "");
  for (const [i, t] of [[0, "Timestamp"], [1, "Lead ID"], [2, "Name"], [3, "Phone"], [4, "Email"], [16, "Status"], [18, "Booking Status"]] as [number, string][]) h[i] = t;
  return h;
})();
function row(header: string[], fields: Record<string, string>): string[] {
  const r = header.map(() => "");
  for (const [t, v] of Object.entries(fields)) {
    const i = header.lastIndexOf(t);
    if (i < 0) throw new Error(`no column ${t}`);
    r[i] = v;
  }
  return r;
}

test("rowHasQuiz finds Lead ID and Status by title, wherever they sit", () => {
  assert.equal(STATUS_TITLE, "Status");
  assert.equal(IDENTITY_TITLES.leadId, "Lead ID");
  assert.equal(rowHasQuiz(HEADER, row(HEADER, { "Lead ID": "dq_fixture_1", Status: "lead_captured" })), true);
  assert.equal(rowHasQuiz(HEADER, row(HEADER, { "Lead ID": "cal_fixture_uid_1", Status: "booked_direct" })), false);
  assert.equal(rowHasQuiz(HEADER, row(HEADER, { "Lead ID": "dq_fixture_1", Status: "payment_received|20000INR|orphan" })), false);
  assert.equal(rowHasQuiz(HEADER, row(HEADER, { "Lead ID": "", Status: "lead_captured" })), false);
  // A column inserted at the front moves both titles: the answers do not change.
  const moved = ["Notes", ...HEADER];
  assert.equal(saleStatusColumn(moved), 17);
  assert.equal(rowHasQuiz(moved, row(moved, { "Lead ID": "dq_fixture_1", Status: "payment_received|20000INR|orphan" })), false);
  assert.equal(rowHasQuiz(moved, row(moved, { "Lead ID": "dq_fixture_1", Status: "lead_captured" })), true);
  // Titles are compared as every Leads title is: case and outer spaces do not count.
  const spaced = HEADER.map((t) => (t === "Status" ? " status " : t));
  assert.equal(saleStatusColumn(spaced), 16);
  // "Booking Status" is another column: what it holds never decides.
  assert.equal(rowHasQuiz(HEADER, row(HEADER, { "Lead ID": "dq_fixture_1", "Booking Status": "x|orphan" })), true);
  // A short row (the sheet drops trailing empty cells) reads as empty cells.
  assert.equal(rowHasQuiz(HEADER, ["2026-12-01T06:00:00.000Z", "dq_fixture_1"]), true);
  assert.equal(rowHasQuiz(HEADER, ["2026-12-01T06:00:00.000Z"]), false);
});

test("a row 1 with no Status title falls back to the position every writer of Status uses", () => {
  const untitled = HEADER.map((t) => (t === "Status" ? "" : t));
  assert.equal(saleStatusColumn(untitled), PIN.status);
  const orphan = row(HEADER, { "Lead ID": "dq_fixture_1", Status: "payment_received|20000INR|orphan" });
  assert.equal(rowHasQuiz(untitled, orphan), false);
  assert.equal(rowHasQuiz(untitled, row(HEADER, { "Lead ID": "dq_fixture_1", Status: "lead_captured" })), true);
  // The writers this reads after use that same position.
  assert.match(src("app/api/cashfree-webhook/route.ts"), /const STATUS_COLUMN = 16\b/);
  assert.equal(PIN.status, 16);
  assert.match(src("lib/booking-state.ts"), /\{ index: PIN\.status, value: BOOKED_DIRECT \}/);
});

// ── The route, read as source ───────────────────────────────────────────────

const MARK = code("app/api/admin/mark/route.ts");
/** The route's sale path, which it hands every sale to. */
const SALE = code("lib/record-sale-core.ts");

test("/api/admin/mark makes the check once, for a sale only, after the identity check and before any column or cell", () => {
  // The route hands a sale, and only a sale, to recordProgrammeSale; the check is there.
  assert.match(MARK, /if \(isSale\) \{\n\s+return reply\(\n\s+await recordProgrammeSale\(/);
  assert.doesNotMatch(MARK, /rowHasQuiz|NO_QUIZ_ROW/);
  const check = "if (!rowHasQuiz(cols.header, who.values)) {\n      return { status: 409, body: { error: NO_QUIZ_ROW_ERROR, message: NO_QUIZ_ROW_MESSAGE } };\n    }";
  assert.equal(SALE.split(check).length - 1, 1, "exactly one check");
  assert.equal((SALE.match(/rowHasQuiz\(/g) ?? []).length, 1);
  const at = SALE.indexOf(check);
  const start = SALE.indexOf("export async function recordProgrammeSale");
  // After the identity check, on the row that check read.
  const identity = SALE.lastIndexOf("if (!who.ok) return identityRefusal(who);", at);
  assert.ok(identity > start);
  assert.equal(SALE.slice(identity, at).trim(), "if (!who.ok) return identityRefusal(who);");
  // Nothing that resolves a column (which can add a header) or writes a cell sits between the sheet being opened and the check.
  const opened = SALE.lastIndexOf("const cols = await openLeadsColumns(", at);
  assert.doesNotMatch(SALE.slice(opened, at), /cols\.resolve\(|writeRowCells\(|\.update\(|\.append\(|sendWin/);
  // And everything that writes or sends a sale comes after it.
  for (const later of ["const col = await cols.resolve(CLOSED_HEADER);", "const plan = planSaleWrite({", "await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName, row, cells });", "meta = await sendWinToMeta("]) {
    assert.ok(SALE.indexOf(later, at) > at, later);
  }
});

test("only a sale is checked: every other field, and clearing a sale, are written on any row as before", () => {
  // A sale is "closed" with an amount above 0. An empty value or 0 is not one.
  assert.match(MARK, /const isSale = field === "closed" && Number\.isFinite\(amount\) && amount > 0;/);
  // The path every other field takes writes the value only, and has no place check in it.
  const plain = MARK.slice(MARK.indexOf("if (isSale) {"));
  assert.match(plain, /await writeRowCells\(\{ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: \[\{ index: col\.index, value \}\] \}\);\s+return NextResponse\.json\(\{ ok: true \}\);/);
  assert.doesNotMatch(plain, /rowHasQuiz|NO_QUIZ_ROW/);
  // The data-correction path ("paid", "remindersent") is not a sale either.
  const corrections = MARK.slice(MARK.indexOf("if (dataTitle) {"), MARK.indexOf("const field = FIELDS.includes"));
  assert.doesNotMatch(corrections, /rowHasQuiz|NO_QUIZ_ROW/);
});

test("the check adds no read of the sheet, no sender and no event, and the sender is untouched", () => {
  // The route's own reads are the ones it had: row 1 (openLeadsColumns) and her row (checkRowIdentity),
  // on its two paths and on the sale path in lib/record-sale-core.
  for (const src of [MARK, SALE]) assert.doesNotMatch(src, /spreadsheets\.values\.(get|batchGet)\(/);
  assert.equal((MARK.match(/await openLeadsColumns\(/g) ?? []).length + (SALE.match(/await openLeadsColumns\(/g) ?? []).length, 3);
  assert.equal((MARK.match(/await checkRowIdentity\(/g) ?? []).length + (SALE.match(/await checkRowIdentity\(/g) ?? []).length, 3);
  // One place that sends a sale, one event builder, the same id.
  assert.doesNotMatch(MARK, /sendWinOnce|sendProgramConversion/);
  assert.equal((SALE.match(/sendWinOnce\(\{/g) ?? []).length, 1);
  assert.equal((SALE.match(/return sendProgramConversion\(\{/g) ?? []).length, 1);
  assert.match(SALE, /eventId: programEventId\(seed\),/);
  const lib = code("lib/leads-mark.ts");
  const added = lib.slice(lib.indexOf("export const STATUS_TITLE"), lib.indexOf("export function programmeCloseCells"));
  assert.doesNotMatch(added, /sheets\.|await |send|console\./);
  // sendWinOnce reads the row and sends as it did: the place check is not in it.
  const sender = lib.slice(lib.indexOf("export async function sendWinOnce"));
  assert.doesNotMatch(sender, /rowHasQuiz|isQuizRow|saleStatusColumn/);
  assert.match(sender, /seed: cell\(values, headerIndex\(header, "Lead ID"\)\) \|\| `row\$\{row\}`,/);
});

// ── The desk, read as source ────────────────────────────────────────────────

test("her card shows the note and no amount fields for such a row, under a title that is not a question", () => {
  const card = src("app/admin/JourneyCard.tsx");
  const control = card.slice(card.indexOf("export function PaidControl"), card.indexOf("function PaidForm"));
  assert.match(control, /if \(!hasRow\(ask\) \|\| ask\.noQuizRow\) \{/);
  assert.match(control, />\{NO_QUIZ_ROW_LABEL\}<\/div>/);
  assert.match(control, /\{reasonShown \? null : <Note t=\{t\}>\{CONFIRM_SALE_WORDS\.noRow\}<\/Note>\}/);
  assert.doesNotMatch(control, /Did she pay\?/);
  // No field, no button and no request in that branch: the form is only reached past it.
  assert.doesNotMatch(control, /\/api\/admin\/mark|markRequestBody|<input|<Button|Paid \{inr/);
  // As the card's first button, its line above already says the note.
  assert.match(card, /reasonShown=\{role === "primary"\}/);
  // The form itself still asks, and still posts the sale as it did.
  const form = card.slice(card.indexOf("function PaidForm"), card.indexOf("// ── The card"));
  assert.match(form, />Did she pay\?<\/div>/);
  assert.match(form, /post\(hooks\.adminKey, "\/api\/admin\/mark", markRequestBody\(ask\.row, ask, \{\s+field: "closed", value: String\(amount\),/);
});

test("Pipeline's sale control gets the same answer from the Lead ID its feed carries", () => {
  const pipeline = src("app/admin/Pipeline.tsx");
  assert.match(pipeline, /noQuizRow: !isQuizRow\(\{ leadId: r\.saleIdent\?\.leadId \?\? "", status: "" \}\),/);
});
