/**
 * Four public routes that a stranger could use to write rows, trigger a
 * WhatsApp, read a woman's contact details or spend live Cashfree calls
 * (30-Nov-2026). These tests hold each one shut, and hold every live caller to
 * the narrower answer it now gets. /api/events has its own file,
 * lib/pageview-relay.test.ts.
 *
 *  - POST /api/lead and POST /api/leads: retired to 410 on 30-Nov-2026, and the
 *    410 stubs themselves retired on 9-Dec-2026 (OPS-03). No route answers, and
 *    no live page calls them.
 *  - GET /api/leads/[leadId]: her first name only.
 *  - GET /api/lead-status: found, booked, sessionDate, gate, score, and the two
 *    numbers on her own result screen (patternScore, markersHit). No name, no Paid.
 *  - GET /api/booking-access: the state of her call fee, and allowed. The rules
 *    and the answers are run end to end in lib/fee-state-live.test.ts.
 *
 * The pure rules are called directly. The wiring (what a route reads, what a
 * page reads back) is checked in the source, because the risk is a page or
 * route quietly going back to reading the wider answer.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isLeadIdShape, leadFirstName, leadStatusFrom } from "./lead-lookup.ts";
import { BUDGET_30_TO_50 } from "./budget-answers.ts";

const root = (p: string) => join(import.meta.dirname, "..", p);
const read = (p: string) => readFileSync(root(p), "utf8");
/** Source with comments removed, so a doc comment naming a field is not code. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

// ── POST /api/lead and POST /api/leads: no route, nothing written ───────────

for (const [path, retiredPath, stubPath] of [
  ["app/api/lead/route.ts", "retired/2026-11/app/api/lead/route.ts", "retired/2026-12/app/api/lead/route.ts"],
  ["app/api/leads/route.ts", "retired/2026-11/app/api/leads/route.ts", "retired/2026-12/app/api/leads/route.ts"],
] as const) {
  test(`${path} is gone: nothing answers there, so nothing is written`, () => {
    assert.equal(existsSync(root(path)), false, `${path} must not come back`);
    // The 410 stub that stood here is kept beside the December retirements.
    const stub = code(stubPath);
    assert.doesNotMatch(stub, /\bimport\b/);
    assert.match(stub, /status: 410/);
  });

  test(`${path}: the original handler is kept in retired/, not deleted`, () => {
    assert.ok(existsSync(root(retiredPath)), `${retiredPath} must exist`);
    assert.match(read(retiredPath), /export async function POST/);
  });
}

test("the lead lookup beside the retired writer is still there", () => {
  assert.ok(existsSync(root("app/api/leads/[leadId]/route.ts")), "GET /api/leads/[leadId] still answers");
});

/** Every .ts/.tsx file under a folder. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root(dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(root(rel)).isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) out.push(rel);
  }
  return out;
}

test("no live page or library posts to /api/lead or /api/leads", () => {
  const callers = [...sources("app"), ...sources("lib")].filter((f) =>
    /fetch\(\s*["'`]\/api\/leads?["'`]/.test(read(f)),
  );
  assert.deepEqual(callers, [], "a live caller of a retired write route came back");
});

// ── lead ids ────────────────────────────────────────────────────────────────

test("every lead id shape the funnel mints passes; junk does not reach Sheets", () => {
  for (const id of ["dq_1764512345678_ab12cd", "sched_1764512345678_x9y8z7", "lead_1700000000000_abcdef", "web_1_abcdef"]) {
    assert.ok(isLeadIdShape(id), id);
  }
  for (const id of ["", "abc", "dq 1", "../etc", "dq_1;=HYPERLINK(1)", "a".repeat(65), "dq_1764512345678_ab12cd\n"]) {
    assert.ok(!isLeadIdShape(id), JSON.stringify(id));
  }
});

// ── GET /api/leads/[leadId]: first name only ────────────────────────────────

test("the lead lookup answers her first name and nothing else", () => {
  const rows = [
    ["Lead ID", "Name"],
    ["dq_1700000000000_aaaaaa", "Asha Rao"],
    ["dq_1764512345678_ab12cd", "  Priya Kumari Sharma "],
    ["dq_1764512345678_ab12cd", "Priya S (booking row)"],
  ];
  assert.equal(leadFirstName(rows, "dq_1764512345678_ab12cd"), "Priya");
  assert.equal(leadFirstName(rows, "dq_9999999999999_zzzzzz"), null);
  assert.equal(leadFirstName(rows, "Lead ID"), null, "the header row is never a match");
  assert.equal(leadFirstName([["Lead ID", "Name"], ["dq_1700000000000_bbbbbb"]], "dq_1700000000000_bbbbbb"), "");
});

test("/api/leads/[leadId] reads only B:C, checks the id first, and answers { firstName }", () => {
  const src = code("app/api/leads/[leadId]/route.ts");
  assert.match(src, /range: "Leads!B:C"/);
  assert.match(src, /NextResponse\.json\(\{ firstName \}\)/);
  assert.doesNotMatch(src, /\bphone\b|(?<!_)\bemail:|\bpaid\b|\bbooked\b|row\[\d\]/, "no contact details or payment state in the answer");
  assert.ok(src.indexOf("isLeadIdShape(") > 0 && src.indexOf("isLeadIdShape(") < src.indexOf("values.get"));
});

// ── GET /api/lead-status: no name, no Paid ──────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Booking Status", "Session Date", "Lead Score", "Weight Struggles", "Thyroid Score", "Blockers", "Budget"];
/** Gate Outcome past column BZ (index 77): the old A1:BZ read would miss it. */
const WIDE = [...HEADER, ...Array.from({ length: 80 - HEADER.length }, (_, i) => `Col ${i}`), "Gate Outcome"];
const rowFor = (cells: Record<string, string>) => WIDE.map((h) => cells[h] ?? "");

test("lead-status answers only what its callers read: no name, no phone, no email, no Paid", () => {
  const all = [
    WIDE,
    rowFor({ "Lead ID": "dq_1764512345678_ab12cd", Name: "Priya Sharma", Phone: "9876543210", Email: "p@example.com", Paid: "Y", "Lead Score": "72", "Gate Outcome": "nurture_timing" }),
    rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Booking Status": "Booked", "Session Date": "2 Dec 2026, 11:00" }),
  ];
  const s = leadStatusFrom(all, "dq_1764512345678_ab12cd", Date.parse("2026-12-01T06:00:00Z"));
  assert.deepEqual(Object.keys(s).sort(), ["booked", "found", "gate", "markersHit", "patternScore", "score", "sessionDate"]);
  assert.deepEqual(s, { found: true, booked: true, sessionDate: "2 Dec 2026, 11:00", gate: "nurture_timing", score: 72, patternScore: null, markersHit: null });
  const flat = JSON.stringify(s);
  for (const secret of ["Priya", "9876543210", "p@example.com"]) assert.ok(!flat.includes(secret), secret);
});

test("lead-status: the money gate reads back, so the resume link hides the booking", () => {
  // "Not right now" to the budget (lib/decode-gate.ts). Her WhatsApp result's
  // "View my result" button reopens the quiz by lead id, and the quiz reads
  // this to show her the thank-you screen again instead of the scheduler.
  const all = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Gate Outcome": "nurture_money", "Lead Score": "31" })];
  assert.deepEqual(leadStatusFrom(all, "dq_1764512345678_ab12cd"), { found: true, booked: false, sessionDate: "", gate: "nurture_money", score: 31, patternScore: null, markersHit: null });
  // Eligible and unknown values stay "", exactly as before.
  for (const v of ["eligible", "junk", ""]) {
    const rows = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Gate Outcome": v })];
    assert.equal(leadStatusFrom(rows, "dq_1764512345678_ab12cd").gate, "", v);
  }
});

test("lead-status: a cancelled slot is not booked, and an unknown lead is not found", () => {
  const all = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Booking Status": "Cancelled", "Session Date": "2 Dec" })];
  assert.deepEqual(leadStatusFrom(all, "dq_1764512345678_ab12cd"), { found: true, booked: false, sessionDate: "", gate: "", score: null, patternScore: null, markersHit: null });
  assert.deepEqual(leadStatusFrom(all, "dq_0000000000000_nobody"), { found: false, booked: false });
});

test("lead-status: once her call's hour is over she can pick a new time from the same link; until then she is booked", () => {
  const id = "dq_1764512345678_ab12cd";
  const wide = [...WIDE, "Session Time"];
  const row = (cells: Record<string, string>) => wide.map((h) => ({ "Lead ID": id, "Booking Status": "Booked", ...cells })[h] ?? "");
  const booked = (cells: Record<string, string>, now: string) => leadStatusFrom([wide, row(cells)], id, Date.parse(now)).booked;
  // The two cells lib/booking-state writes, India time: 6:00 PM is 12:30 UTC.
  const slot = { "Session Date": "15 Dec 2026 6:00 PM", "Session Time": "18:00" };
  assert.equal(booked(slot, "2026-12-14T12:30:00Z"), true, "the day before");
  assert.equal(booked(slot, "2026-12-15T13:29:00Z"), true, "the call is still on");
  assert.equal(booked(slot, "2026-12-15T13:30:00Z"), false, "the hour is over");
  assert.equal(booked({ "Session Date": "2026-12-15T12:30:00.000Z" }, "2026-12-16T00:00:00Z"), false, "the older ISO cell");
  // Nothing readable to judge by: she stays booked, as before.
  for (const date of ["", "soon", "15 Dec 2026"]) assert.equal(booked({ "Session Date": date }, "2027-02-01T00:00:00Z"), true, date);
  // She missed one and booked again: the new date is the one that counts.
  const again = [wide, row(slot), row({ "Session Date": "30 Dec 2026 6:00 PM", "Session Time": "18:00" })];
  assert.equal(leadStatusFrom(again, id, Date.parse("2026-12-20T00:00:00Z")).booked, true);
  // The date of a call that is over is not handed out.
  assert.equal(leadStatusFrom([wide, row(slot)], id, Date.parse("2026-12-20T00:00:00Z")).sessionDate, "");
});

// The resume link carries her lead id and no score, so the page reads the
// number she saw from her row. Made-up rows throughout.
const ID = "dq_1764512345678_ab12cd";

test("lead-status: a row with a stored score answers that score and the sign count", () => {
  const all = [WIDE, rowFor({ "Lead ID": ID, Name: "Asha Rao", Phone: "9000000000", Email: "test@example.com", "Lead Score": "64", "Thyroid Score": "57", Blockers: "4" })];
  const s = leadStatusFrom(all, ID);
  assert.equal(s.patternScore, 57);
  assert.equal(s.markersHit, 4);
  assert.equal(s.score, 64, "the Lead Score is a different number and is left exactly as it was");
  // The booking writer appends a row that knows nothing about her score; the
  // merge must keep what the quiz row wrote.
  const two = [...all, rowFor({ "Lead ID": ID, "Booking Status": "Booked", "Session Date": "2 Dec 2026, 11:00" })];
  assert.equal(leadStatusFrom(two, ID).patternScore, 57);
  assert.equal(leadStatusFrom(two, ID).markersHit, 4);
});

test("lead-status: a row with no score cell answers null, never 0", () => {
  const all = [WIDE, rowFor({ "Lead ID": ID, "Lead Score": "64" })];
  const s = leadStatusFrom(all, ID);
  assert.equal(s.patternScore, null);
  assert.equal(s.markersHit, null);
  // A sheet with neither column at all (the columns are added on first write).
  const NARROW = HEADER.filter((h) => h !== "Thyroid Score" && h !== "Blockers" && h !== "Weight Struggles");
  const old = [NARROW, NARROW.map((h) => (h === "Lead ID" ? ID : ""))];
  assert.equal(leadStatusFrom(old, ID).patternScore, null);
  assert.equal(leadStatusFrom(old, ID).markersHit, null);
});

test("lead-status: an older row falls back to the score in its sentence; junk reads as null", () => {
  const sentence = "Report: No, I have not done one | Work: Homemaker | Pattern score: 71/100 (5/7)";
  const older = [WIDE, rowFor({ "Lead ID": ID, "Weight Struggles": sentence })];
  assert.equal(leadStatusFrom(older, ID).patternScore, 71);
  // The score cell wins over the sentence when both are there.
  const both = [WIDE, rowFor({ "Lead ID": ID, "Weight Struggles": sentence, "Thyroid Score": "43" })];
  assert.equal(leadStatusFrom(both, ID).patternScore, 43);
  // A real 0 is a score; anything that is not a whole 0 to 100 is not.
  assert.equal(leadStatusFrom([WIDE, rowFor({ "Lead ID": ID, "Thyroid Score": "0", Blockers: "0" })], ID).patternScore, 0);
  assert.equal(leadStatusFrom([WIDE, rowFor({ "Lead ID": ID, "Thyroid Score": "0", Blockers: "0" })], ID).markersHit, 0);
  for (const junk of ["abc", "101", "-1", "=1+1", "57/100"]) {
    const rows = [WIDE, rowFor({ "Lead ID": ID, "Thyroid Score": junk, Blockers: junk })];
    assert.equal(leadStatusFrom(rows, ID).patternScore, null, junk);
    assert.equal(leadStatusFrom(rows, ID).markersHit, null, junk);
  }
});

test("lead-status: the two result numbers are all it adds; no answer, sign list or contact detail", () => {
  const sentence = "Report: Yes, but it is older | Work: Teacher / educator | Pattern score: 57/100 (4/7)";
  const all = [WIDE, rowFor({ "Lead ID": ID, Name: "Asha Rao", Phone: "9000000000", Email: "test@example.com", "Weight Struggles": sentence, "Thyroid Score": "57", Blockers: "4", Budget: BUDGET_30_TO_50 })];
  const s = leadStatusFrom(all, ID);
  assert.deepEqual(Object.keys(s).sort(), ["booked", "found", "gate", "markersHit", "patternScore", "score", "sessionDate"]);
  assert.equal(typeof s.patternScore, "number");
  assert.equal(typeof s.markersHit, "number");
  const flat = JSON.stringify(s);
  for (const secret of ["Asha", "9000000000", "test@example.com", "Report", "Teacher", "Pattern score", BUDGET_30_TO_50]) assert.ok(!flat.includes(secret), secret);
});

test("/api/lead-status reads A1:DZ, checks the id first, and answers through leadStatusFrom", () => {
  const src = code("app/api/lead-status/route.ts");
  assert.match(src, /!A1:DZ`/);
  assert.match(src, /NextResponse\.json\(leadStatusFrom\(/);
  assert.doesNotMatch(src, /firstName|paid/);
  assert.ok(src.indexOf("isLeadIdShape(") > 0 && src.indexOf("isLeadIdShape(") < src.indexOf("getSheetsClient()"));
});

// ── the live callers read only the narrower answers ─────────────────────────

test("the /decode resume link reads only firstName and booked", () => {
  const quiz = code("app/decode/DecodeQuiz.tsx");
  const leads = quiz.slice(quiz.indexOf("fetch(`/api/leads/"), quiz.indexOf("fetch(`/api/lead-status"));
  assert.match(leads, /d\?\.firstName/);
  assert.doesNotMatch(leads, /d\.(name|phone|email)\b/);
  const status = quiz.slice(quiz.indexOf("fetch(`/api/lead-status"), quiz.indexOf(".catch", quiz.indexOf("fetch(`/api/lead-status")));
  assert.doesNotMatch(status, /paid/, "the resume link must not branch on Paid");
  assert.doesNotMatch(quiz, /Your payment is already received|already paid for/, "the paid-only branch is gone (D1)");
});

test("/session-booked takes only her first name and lead id from the access answer, and asks for no lead", () => {
  const page = code("app/session-booked/page.tsx");
  assert.doesNotMatch(page, /\/api\/leads\/|\/api\/lead-status/);
  assert.match(page, /answer\?\.firstName/);
  assert.doesNotMatch(page, /answer\??\.(name|phone|email)\b/);
});

// ── GET /api/booking-access: the state of her call fee and nothing else ──────

test("/api/booking-access answers only the fee's state and allowed, and only an open state allows", () => {
  const src = code("app/api/booking-access/route.ts");
  assert.deepEqual([...src.matchAll(/NextResponse\.json\((\{[^}]*\})/g)].map((m) => m[1]), ['{ ...state, allowed: state.state === "open" }']);
  assert.match(src, /const state = await feeState\(/);
  assert.doesNotMatch(src, /Paid|Session Date|Booking Status|Gate Outcome|fetch\(|catch/, "no older rule and no read of its own");
});

test("the pick is kept and never told; it is booked only behind an open fee of the same lead id", () => {
  const pick = code("app/api/call-fee/pick/route.ts");
  assert.deepEqual([...pick.matchAll(/NextResponse\.json\((\{[^}]*\})/g)].map((m) => m[1]).filter((x) => !/^\{ ok: (true|false) \}$/.test(x)), []);
  const book = code("app/api/call-fee/book/route.ts");
  assert.match(book, /if \(orderId && parseFeeOrderId\(orderId\)\?\.leadId !== leadId\) return reply\(\{ state: "none" \}\);/);
  assert.match(book, /const work = bookOnFee\(leadId, orderId\);/);
  const core = code("lib/book-on-fee.ts");
  assert.match(core, /const on = await feeToBookOn\(\{ leadId, orderId \}, deps\);\s*if \(!on\) return \{ state: "none" \};\s*if \(on === "unreadable"\) return \{ state: "wait" \};/);
  assert.match(core, /return bookPick\(on\.db, \{ \.\.\.on\.question, open: on\.open \}, now,/);
});

test("the two call-fee POST routes take a lead id and her yes to the Terms, never an amount", () => {
  for (const f of ["app/api/call-fee/order/route.ts", "app/api/call-fee/no-time/route.ts"]) {
    const src = code(f);
    assert.match(src, /await feeRequestBody\(req(, MAX_ORDER_CHARS)?\)/, f);
    assert.doesNotMatch(src, /amount|req\.json\(/i, f);
    assert.deepEqual([...src.matchAll(/body\.(\w+)/g)].map((m) => m[1]).filter((k) => !["leadId", "termsAccepted", "pageUrl", ...(f.includes("/order/") ? ["pick", "slot", "bookOnly"] : [])].includes(k)), [], f);
  }
});
