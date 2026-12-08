/**
 * Four public routes that a stranger could use to write rows, trigger a
 * WhatsApp, read a woman's contact details or spend live Cashfree calls
 * (30-Nov-2026). These tests hold each one shut, and hold every live caller to
 * the narrower answer it now gets. /api/events has its own file,
 * lib/pageview-relay.test.ts.
 *
 *  - POST /api/lead and POST /api/leads: retired to 410. No live page calls them.
 *  - GET /api/leads/[leadId]: her first name only.
 *  - GET /api/lead-status: found, booked, sessionDate, gate, score. No name, no Paid.
 *  - GET /api/booking-access: no Cashfree call, no Sheets read.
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
import { bookingAccessVerdict } from "./booking-access.ts";

const root = (p: string) => join(import.meta.dirname, "..", p);
const read = (p: string) => readFileSync(root(p), "utf8");
/** Source with comments removed, so a doc comment naming a field is not code. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

// ── POST /api/lead and POST /api/leads: 410, nothing written ────────────────

for (const [path, retiredPath] of [
  ["app/api/lead/route.ts", "retired/2026-11/app/api/lead/route.ts"],
  ["app/api/leads/route.ts", "retired/2026-11/app/api/leads/route.ts"],
] as const) {
  test(`${path} answers 410 and writes nothing`, async () => {
    const src = code(path);
    assert.doesNotMatch(src, /\bimport\b/, "the stub must import nothing (no Sheets client, no lead writer)");
    assert.doesNotMatch(src, /writeLeadRow|googleapis|spreadsheets|sendCAPIEvent/);
    const mod = (await import(root(path))) as { POST: () => Response };
    const res = mod.POST();
    assert.equal(res.status, 410);
  });

  test(`${path}: the original handler is kept in retired/, not deleted`, () => {
    assert.ok(existsSync(root(retiredPath)), `${retiredPath} must exist`);
    assert.match(read(retiredPath), /export async function POST/);
  });
}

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

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Booking Status", "Session Date", "Lead Score"];
/** Gate Outcome past column BZ (index 77): the old A1:BZ read would miss it. */
const WIDE = [...HEADER, ...Array.from({ length: 80 - HEADER.length }, (_, i) => `Col ${i}`), "Gate Outcome"];
const rowFor = (cells: Record<string, string>) => WIDE.map((h) => cells[h] ?? "");

test("lead-status answers only what its callers read: no name, no phone, no email, no Paid", () => {
  const all = [
    WIDE,
    rowFor({ "Lead ID": "dq_1764512345678_ab12cd", Name: "Priya Sharma", Phone: "9876543210", Email: "p@example.com", Paid: "Y", "Lead Score": "72", "Gate Outcome": "nurture_timing" }),
    rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Booking Status": "Booked", "Session Date": "2 Dec 2026, 11:00" }),
  ];
  const s = leadStatusFrom(all, "dq_1764512345678_ab12cd");
  assert.deepEqual(Object.keys(s).sort(), ["booked", "found", "gate", "score", "sessionDate"]);
  assert.deepEqual(s, { found: true, booked: true, sessionDate: "2 Dec 2026, 11:00", gate: "nurture_timing", score: 72 });
  const flat = JSON.stringify(s);
  for (const secret of ["Priya", "9876543210", "p@example.com"]) assert.ok(!flat.includes(secret), secret);
});

test("lead-status: the money gate reads back, so the resume link hides the booking", () => {
  // "Not right now" to the budget (lib/decode-gate.ts). Her WhatsApp result's
  // "View my result" button reopens the quiz by lead id, and the quiz reads
  // this to show her the thank-you screen again instead of the scheduler.
  const all = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Gate Outcome": "nurture_money", "Lead Score": "31" })];
  assert.deepEqual(leadStatusFrom(all, "dq_1764512345678_ab12cd"), { found: true, booked: false, sessionDate: "", gate: "nurture_money", score: 31 });
  // Eligible and unknown values stay "", exactly as before.
  for (const v of ["eligible", "junk", ""]) {
    const rows = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Gate Outcome": v })];
    assert.equal(leadStatusFrom(rows, "dq_1764512345678_ab12cd").gate, "", v);
  }
});

test("lead-status: a cancelled slot is not booked, and an unknown lead is not found", () => {
  const all = [WIDE, rowFor({ "Lead ID": "dq_1764512345678_ab12cd", "Booking Status": "Cancelled", "Session Date": "2 Dec" })];
  assert.deepEqual(leadStatusFrom(all, "dq_1764512345678_ab12cd"), { found: true, booked: false, sessionDate: "", gate: "", score: null });
  assert.deepEqual(leadStatusFrom(all, "dq_0000000000000_nobody"), { found: false, booked: false });
});

test("/api/lead-status reads A1:DZ, checks the id first, and answers through leadStatusFrom", () => {
  const src = code("app/api/lead-status/route.ts");
  // The read is the shared one (lib/leads-read readLeads), whose range is A1:DZ.
  assert.match(src, /await readLeads\(\{ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME \}\)/);
  assert.match(code("lib/leads-read.ts"), /!A1:DZ`/);
  assert.match(src, /NextResponse\.json\(leadStatusFromTable\(/);
  assert.match(code("lib/lead-lookup.ts"), /export function leadStatusFrom\(.*\): LeadStatus \{\s*return leadStatusFromTable\(leadsTable\(all\), leadId\);/);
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

test("/session-booked reads only firstName from the lead lookup", () => {
  const page = code("app/session-booked/page.tsx");
  const at = page.indexOf("fetch(`/api/leads/");
  assert.ok(at > 0);
  const block = page.slice(at, page.indexOf(".catch", at));
  assert.match(block, /data\?\.firstName/);
  assert.doesNotMatch(block, /data\.(name|phone|email)\b|data\?\.(name|phone|email)\b/);
});

// ── GET /api/booking-access: no Cashfree, no Sheets ─────────────────────────

test("booking access: a lead id or an order id opens the calendar, neither keeps it shut", () => {
  assert.deepEqual(bookingAccessVerdict({ leadId: "dq_1764512345678_ab12cd" }), { allowed: true, via: "free_consultation" });
  assert.deepEqual(bookingAccessVerdict({ leadId: "dq_1", orderId: "thyroid_x" }), { allowed: true, via: "free_consultation" });
  assert.deepEqual(bookingAccessVerdict({ orderId: "thyroid_dq_1_1700000000000" }), { allowed: true, via: "order_id" });
  assert.deepEqual(bookingAccessVerdict({}), { allowed: false, via: "none" });
  assert.deepEqual(bookingAccessVerdict({ leadId: "  ", orderId: "" }), { allowed: false, via: "none" });
});

test("/api/booking-access makes no network call and holds no Cashfree or Sheets client", () => {
  const src = code("app/api/booking-access/route.ts");
  assert.doesNotMatch(src, /fetch\(|cashfree|CASHFREE_|googleapis|spreadsheets/i);
  assert.match(src, /bookingAccessVerdict\(/);
});
