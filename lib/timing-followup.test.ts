/**
 * The day 7 and day 30 messages (lib/timing-followup) and the two answers that
 * can open the calls again (lib/timing-reopen, PUT /api/quiz-lead).
 * Made-up rows; no network, no Sheets, no Meta. D1 is node:sqlite.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { BOOKING_CLAIMS_DDL } from "./booking-state.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT } from "./budget-answers.ts";
import { gateOutcome } from "./decode-gate.ts";
import { defaultModes, type SendMode } from "./send-modes.ts";
import { isMarketingTemplate } from "./wa-optout.ts";
import { TIMING_ANSWERS, againAnswers, planReopen } from "./timing-reopen.ts";
import {
  TIMING_LIMIT, TIMING_STAGES, planTimingFollowups, prepareTimingFollowups, runTimingFollowups,
  type TimingCandidate, type TimingPrepareDeps,
} from "./timing-followup.ts";
import type { CalBookingForRecentScan, SendOutcome } from "./reminder-plan.ts";
import { qualifiedLeadCustomData } from "./meta-custom-data.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Booking Status", "Session Date", "City", "Timing", "Budget", "Decision Maker", "Partner On Call", "Gate Outcome", "Bot Check", "FBC", "FBP", "Visitor ID"];
const row = (c: Record<string, string>) => HEADER.map((h) => c[h] ?? "");
const at = (h: string) => HEADER.indexOf(h);
const COLS = {
  createdAt: 0, leadId: 1, name: 2, phone: 3, email: 4, paid: at("Paid"),
  bookingStatus: at("Booking Status"), sessionDate: at("Session Date"), gateOutcome: at("Gate Outcome"),
  botCheck: at("Bot Check"),
};
/** 12:00 in India. */
const NOW = Date.parse("2027-02-10T06:30:00Z");
const ago = (days: number) => new Date(NOW - days * 86400_000).toISOString();
const ID = "dq_1764512345678_ab12cd";
const PHONE = "9000000001";
const her = (days: number, more: Record<string, string> = {}) =>
  row({ Timestamp: ago(days), "Lead ID": ID, Name: "Asha Rao", Phone: PHONE, "Gate Outcome": "nurture_timing", ...more });
const plan = (rows: string[][], more: Partial<Parameters<typeof planTimingFollowups>[0]> = {}) =>
  planTimingFollowups({ rows, cols: COLS, now: NOW, cal: { bookedPhones: new Set() }, ...more });

// ── Who is in a window ──────────────────────────────────────────────────────

test("day 7 to 10 is the story, day 30 to 34 is the question, every other day is nothing", () => {
  const stage = (d: number) => plan([her(d)])[0]?.stage;
  for (const d of [0, 1, 6.9, 10, 15, 29.9, 34, 90]) assert.equal(stage(d), undefined, `day ${d}`);
  for (const d of [7, 8, 9.9]) assert.equal(stage(d), "timing_story_day7", `day ${d}`);
  for (const d of [30, 33.9]) assert.equal(stage(d), "timing_ready_day30", `day ${d}`);
});

test("only the timing gate: money, eligible, blank and unknown get nothing", () => {
  for (const g of ["nurture_money", "eligible", "", "junk"]) {
    for (const d of [8, 31]) assert.deepEqual(plan([her(d, { "Gate Outcome": g })]), [], `${g} day ${d}`);
  }
});

test("her latest quiz decides, whichever way she changed", () => {
  const later = (g: string) => her(2, { "Lead ID": "dq_1764512399999_zz99zz", "Gate Outcome": g });
  for (const g of ["nurture_money", "eligible", "nurture_timing"]) assert.deepEqual(plan([her(8), later(g)]), [], g);
  const back = plan([her(20, { "Lead ID": "dq_1764512300000_yy88yy", "Gate Outcome": "nurture_money" }), her(8)]);
  assert.equal(back.length, 1);
  assert.deepEqual(back[0].leadIds.sort(), ["dq_1764512300000_yy88yy", ID].sort());
});

test("a booking or a payment on any of her rows stops both, and so does Cal.com", () => {
  for (const d of [8, 31]) {
    for (const more of [{ "Booking Status": "Booked" }, { "Booking Status": "Cancelled" }, { "Session Date": "2 Dec 2026" }, { Paid: "Y" }] as Record<string, string>[]) {
      assert.deepEqual(plan([her(d), row({ Phone: `+91 ${PHONE}`, ...more })]), [], JSON.stringify(more));
    }
    assert.deepEqual(plan([her(d)], { cal: { bookedPhones: new Set([PHONE]) } }), []);
    assert.deepEqual(plan([her(d, { Email: "Asha@Example.com" })], { bookedEmails: new Set(["asha@example.com"]) }), []);
    assert.deepEqual(plan([her(d)], { cal: null }), [], "Cal.com unreadable holds");
  }
});

test("a quiz the bot check could not verify is never messaged, and still counts as her latest", () => {
  const bot = { "Bot Check": "unverified" };
  assert.deepEqual(plan([her(8, bot)]), []);
  assert.deepEqual(plan([her(8), her(2, { ...bot, "Lead ID": "dq_1764512399999_zz99zz", "Gate Outcome": "nurture_money" })]), []);
  assert.deepEqual(plan([her(8), her(20, { ...bot, "Lead ID": "dq_1764512300000_yy88yy", Paid: "Y" })]), []);
});

test("a blanked phone (his list), a bad lead id or a missing gate column: nothing", () => {
  assert.deepEqual(plan([her(8, { Phone: "" })]), []);
  assert.deepEqual(plan([her(8, { "Lead ID": "x" })]), []);
  assert.deepEqual(plan([her(8)], { cols: { ...COLS, gateOutcome: -1 } }), []);
});

// ── What each run checks before it sends ────────────────────────────────────

type SqliteDb = { exec(s: string): void; prepare(s: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } } };
async function d1(): Promise<{ db: D1Database; claims: () => string[] }> {
  const specifier = "node:sqlite";
  const { DatabaseSync } = (await import(specifier)) as { DatabaseSync: new (p: string) => SqliteDb };
  const sql = new DatabaseSync(":memory:");
  for (const s of BOOKING_CLAIMS_DDL) sql.exec(s);
  const prepare = (q: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const st = {
      bind: (...a: unknown[]) => { args = a; return st; },
      first: async () => sql.prepare(q).get(...args) ?? null,
      all: async () => ({ results: sql.prepare(q).all(...args) }),
      run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...args).changes) } }),
    };
    return st as unknown as D1PreparedStatement;
  };
  const db = { prepare, batch: async (l: D1PreparedStatement[]) => Promise.all(l.map((s) => s.run())) } as unknown as D1Database;
  return { db, claims: () => (sql.prepare("SELECT kind || '|' || uid AS k FROM booking_claims ORDER BY k").all() as { k: string }[]).map((r) => r.k) };
}

const deps = (db: D1Database | null, mode: SendMode, more: Partial<TimingPrepareDeps> = {}): TimingPrepareDeps => ({
  readModes: async () => ({ ...defaultModes(), timing_followup: mode }),
  db: async () => db,
  optedOut: async () => new Set<string>(),
  capHold: async () => new Set<string>(),
  calSince: async () => ({ bookings: [], complete: true }),
  ...more,
});
const input = (rows: string[][], more = {}) => ({
  rows, cols: COLS, now: NOW, cal: { bookedPhones: new Set<string>() }, messagesOffReadable: true, dryRun: false, ...more,
});

test("the switch: off sends to nobody, owner only to his own test number, on to her", async () => {
  const { db } = await d1();
  const rows = [her(8), her(8, { "Lead ID": "dq_1764512345679_owner1", Phone: "7987880954", Name: "Test" })];
  const go = async (m: SendMode) => (await prepareTimingFollowups(input(rows), deps(db, m))).sends.map((c) => c.phone);
  assert.deepEqual(await go("off"), []);
  assert.deepEqual(await go("owner"), ["7987880954"]);
  assert.deepEqual((await go("on")).sort(), ["7987880954", PHONE]);
  assert.equal(defaultModes().timing_followup, "owner", "ships at owner");
});

test("a STOP reply, a Cal.com booking since her quiz, Meta's 24-hour hold: she is left out", async () => {
  const { db } = await d1();
  const sends = async (more: Partial<TimingPrepareDeps>) => (await prepareTimingFollowups(input([her(31)]), deps(db, "on", more))).sends.length;
  assert.equal(await sends({}), 1);
  assert.equal(await sends({ optedOut: async () => new Set([PHONE]) }), 0);
  assert.equal(await sends({ capHold: async () => new Set([PHONE]) }), 0);
  const booking = { start: ago(15), attendees: [{ phoneNumber: `+91${PHONE}` }] } as unknown as CalBookingForRecentScan;
  let since = "";
  assert.equal(await sends({ calSince: async (s) => { since = s; return { bookings: [booking], complete: true }; } }), 0);
  assert.equal(since, ago(31), "Cal.com is read back to her quiz, not 11 days");
});

test("anything unreadable holds the message, and night hours hold it", async () => {
  const { db } = await d1();
  const held = async (i: object, more: Partial<TimingPrepareDeps> = {}, base: D1Database | null = db) => {
    const r = await prepareTimingFollowups(input([her(31)], i), deps(base, "on", more));
    assert.deepEqual(r.sends, []);
    return r.summary.held;
  };
  assert.equal(await held({ messagesOffReadable: false }), "messages_off");
  assert.equal(await held({}, { optedOut: async () => null }), "opt_out");
  assert.equal(await held({}, { calSince: async () => ({ error: "HTTP 500" }) }), "cal");
  assert.equal(await held({}, { calSince: async () => ({ bookings: [], complete: false }) }), "cal");
  assert.equal(await held({}, {}, null), "claims");
  assert.equal(await held({}, { readModes: async () => { throw new Error("x"); } }), "error");
  assert.equal(await held({ now: NOW + 5 * 60_000 }), "next_half_hour");
  assert.equal(await held({ now: NOW + 29 * 60_000 }), "next_half_hour");
  const night = Date.parse("2027-02-10T18:00:00Z"); // 23:30 IST
  assert.equal(await held({ now: night }), "hours");
});

test("nobody in a window: not one read is made", async () => {
  const boom = async () => { throw new Error("must not be read"); };
  const r = await prepareTimingFollowups(input([her(3)]), { readModes: boom, db: boom, optedOut: boom, capHold: boom, calSince: boom });
  assert.deepEqual(r, { sends: [], summary: { inWindow: 0, covered: 0, toSend: 0 } });
});

test("a run takes a few and leaves the rest for the next", async () => {
  const { db } = await d1();
  const rows = Array.from({ length: 8 }, (_, i) => her(8 + i / 10, { Phone: `900000010${i}`, "Lead ID": `dq_176451234567${i}_ab12cd` }));
  const { sends } = await prepareTimingFollowups(input(rows), deps(db, "on"));
  assert.equal(sends.length, TIMING_LIMIT);
  assert.equal(sends[0].phone, "9000000107", "the oldest quiz first");
});

test("a message Meta keeps refusing takes two polls an hour, and the automatic jobs keep the other ten", async () => {
  const { db } = await d1();
  let polls = 0;
  for (let m = 0; m < 60; m += 5) {
    const { sends } = await prepareTimingFollowups(input([her(8)], { now: NOW + m * 60_000 }), deps(db, "on"));
    if (!sends.length) continue;
    polls++;
    await run(db, sends, sender({ sent: false, error: "132001: Template name does not exist" }));
  }
  assert.equal(polls, 2);
});

test("booked and already messaged women never take the place of the next one", async () => {
  const { db } = await d1();
  const four = [0, 1, 2, 3].map((i) => her(33 - i / 10, { Phone: `900000020${i}`, "Lead ID": `dq_176451234568${i}_ab12cd` }));
  const bookings = [0, 1, 2].map((i) => ({ start: ago(15), attendees: [{ phoneNumber: `+91900000020${i}` }] })) as unknown as CalBookingForRecentScan[];
  const booked = await prepareTimingFollowups(input(four), deps(db, "on", { calSince: async () => ({ bookings, complete: true }) }));
  assert.deepEqual(booked.sends.map((c) => c.phone), ["9000000203"]);
  // 100 lead ids, more than one claims read holds: every claim is still seen.
  const many = Array.from({ length: 100 }, (_, i) => her(9 - i / 100, { Phone: `90000003${String(i).padStart(2, "0")}`, "Lead ID": `dq_17645123${String(i).padStart(5, "0")}_ab12cd` }));
  const seen: string[] = [];
  for (let n = 0; n < 34; n++) {
    const { sends } = await prepareTimingFollowups(input(many), deps(db, "on"));
    const s = sender();
    await run(db, sends, s);
    seen.push(...s.calls.map((c) => String(c[0])));
  }
  assert.equal(seen.length, 100);
  assert.equal(new Set(seen).size, 100, "each once");
});

// ── Sending, once ───────────────────────────────────────────────────────────

const sender = (answer: SendOutcome | (() => never) = { sent: true }) => {
  const calls: unknown[][] = [];
  return { calls, send: async (...a: unknown[]) => { calls.push(a); return typeof answer === "function" ? answer() : answer; } };
};
const run = (db: D1Database | null, sends: TimingCandidate[], s: ReturnType<typeof sender>, more = {}) =>
  runTimingFollowups(sends, { takeSend: () => true, db: async () => db, send: s.send, isConfigError: (e) => /132001/.test(e ?? ""), ...more });

test("each message goes once: the second run finds the claim, on any of her lead ids", async () => {
  const { db, claims } = await d1();
  const s = sender();
  const once = async (rows: string[][]) => run(db, (await prepareTimingFollowups(input(rows), deps(db, "on"))).sends, s);
  await once([her(8)]);
  await once([her(8)]);
  assert.deepEqual(s.calls, [[PHONE, "timing_story_day7_v1", ["Asha"], undefined]]);
  assert.deepEqual(claims(), [`timing_story_day7|${ID}`]);
  // She takes the quiz again and says "not now" again: the story does not repeat.
  await once([her(20), her(8, { "Lead ID": "dq_1764512399999_zz99zz" })]);
  assert.equal(s.calls.length, 1);
  // Day 30 is its own message, with her link.
  await once([her(31)]);
  assert.deepEqual(s.calls[1], [PHONE, "timing_ready_day30_v1", ["Asha"], ID]);
});

test("refused by Meta: the claim is freed and she is tried again. Unknown outcome: never twice", async () => {
  const { db, claims } = await d1();
  const list = plan([her(8)]);
  await run(db, list, sender({ sent: false, error: "131000: try later" }));
  assert.deepEqual(claims(), []);
  await run(db, list, sender({ sent: false, error: "The operation was aborted" }));
  assert.equal(claims().length, 1);
  const after = sender();
  await run(db, list, after);
  assert.equal(after.calls.length, 0);
});

test("a template that is not approved halts its stage only; no budget or no ledger sends nothing", async () => {
  const { db, claims } = await d1();
  const list = plan([
    her(8), her(8, { Phone: "9000000002", "Lead ID": "dq_1764512345670_bb22bb" }), her(31, { Phone: "9000000003", "Lead ID": "dq_1764512345671_cc33cc" }),
  ]);
  const s = sender({ sent: false, error: "132001: Template name does not exist" });
  await run(db, list, s);
  assert.deepEqual(s.calls.map((c) => c[1]).sort(), ["timing_ready_day30_v1", "timing_story_day7_v1"]);
  assert.deepEqual(claims(), []);
  const none = sender();
  await run(db, list, none, { takeSend: () => false });
  await run(null, list, none);
  assert.equal(none.calls.length, 0);
});

test("both templates count as marketing, and their drafts match the code", () => {
  for (const { template } of Object.values(TIMING_STAGES)) {
    assert.ok(isMarketingTemplate(template), template);
    const doc = read(`docs/templates/${template}.md`);
    assert.match(doc, /DRAFT — NOT SUBMITTED/);
    assert.match(doc, /\| Body parameters \| 1 \|/);
    const body = doc.split("```text\n")[1].split("\n```")[0];
    assert.doesNotMatch(body, /₹|\bRs\b|diagnos|normal|guarantee/i);
  }
  assert.match(read("docs/templates/timing_ready_day30_v1.md"), /\/decode\/quiz\?again=1&leadId=\{\{1\}\}/);
});

// ── The two answers ─────────────────────────────────────────────────────────

const sheet = (more: Record<string, string> = {}) => [
  HEADER,
  row({ "Lead ID": "dq_1700000000000_other1", Name: "Someone Else", "Gate Outcome": "nurture_timing" }),
  her(31, { City: "Mumbai", Timing: "In a month or two", Budget: BUDGET_ONE_PAYMENT, "Decision Maker": "Yes, I decide on my own", ...more }),
];
const reopen = (all: string[][], budget: string, timing: string, id = ID) => planReopen(all, id, { budget, timing }, "Leads");

test("only the quiz's own answers are accepted, and the timing list is the quiz's", () => {
  assert.deepEqual(againAnswers({ budget: BUDGET_ONE_PAYMENT, timing: "This week", leadId: ID }), { budget: BUDGET_ONE_PAYMENT, timing: "This week" });
  for (const b of [null, {}, { budget: BUDGET_ONE_PAYMENT }, { budget: "=1+1", timing: "This week" }, { budget: BUDGET_ONE_PAYMENT, timing: "Tomorrow" }, { budget: 1, timing: ["This week"] }]) {
    assert.equal(againAnswers(b), null, JSON.stringify(b));
  }
  const quiz = read("app/decode/DecodeQuiz.tsx");
  assert.ok(quiz.includes(`options: [${TIMING_ANSWERS.map((t) => JSON.stringify(t)).join(", ")}]`), "the quiz's timing options moved");
});

test("a timing-closed lead: every pair of answers is stored and gives exactly the quiz's own gate", () => {
  for (const budget of BUDGET_ANSWERS) for (const timing of TIMING_ANSWERS) {
    const p = reopen(sheet(), budget, timing);
    assert.equal(p.kind, "save");
    if (p.kind !== "save") continue;
    assert.equal(p.outcome, gateOutcome({ budget, timing }), `${budget} / ${timing}`);
    assert.deepEqual(p.cells, [
      { range: "Leads!K3", values: [[budget]] },
      { range: "Leads!J3", values: [[timing]] },
      { range: "Leads!N3", values: [[p.outcome]] },
    ]);
  }
});

test("a money-closed lead never opens, whatever is sent", () => {
  for (const budget of BUDGET_ANSWERS) for (const timing of TIMING_ANSWERS) {
    assert.deepEqual(reopen(sheet({ "Gate Outcome": "nurture_money" }), budget, timing), { kind: "asis", outcome: "nurture_money" });
  }
});

test("a lead timing never closed is not written and not qualified; an unknown id is not found", () => {
  for (const g of ["eligible", ""]) assert.deepEqual(reopen(sheet({ "Gate Outcome": g }), BUDGET_ONE_PAYMENT, "This week"), { kind: "asis", outcome: "eligible" });
  assert.deepEqual(reopen(sheet(), BUDGET_ONE_PAYMENT, "This week", "dq_1764512345678_nobody"), { kind: "unknown" });
  assert.throws(() => planReopen([HEADER.map((h) => (h === "Budget" ? "" : h)), ...sheet().slice(1)], ID, { budget: BUDGET_ONE_PAYMENT, timing: "This week" }, "Leads"));
});

test("two rows for one lead: both are written, so no later read finds the old answer", () => {
  const p = reopen([...sheet(), row({ "Lead ID": ID, Phone: PHONE })], BUDGET_ONE_PAYMENT, "This week");
  assert.ok(p.kind === "save" && p.cells.map((c) => c.range).join() === "Leads!K3,Leads!J3,Leads!N3,Leads!K4,Leads!J4,Leads!N4");
});

test("qualified follows lib/ideal-client, both ways", () => {
  const q = (more: Record<string, string>, budget = BUDGET_ONE_PAYMENT, timing = "This week") => {
    const p = reopen(sheet(more), budget, timing);
    return p.kind === "save" && p.qualified;
  };
  assert.equal(q({}), true);
  assert.equal(q({}, BUDGET_ONE_PAYMENT, "This month"), true);
  assert.equal(q({}, BUDGET_DISCUSS, "This month"), false, "discuss at home counts only for this week");
  assert.equal(q({}, BUDGET_ONE_PAYMENT, "In a month or two"), false);
  assert.equal(q({}, BUDGET_NOT_NOW, "This week"), false);
  assert.equal(q({ City: "" }), false);
  assert.equal(q({ "Decision Maker": "No, I need to discuss it with my spouse or family", "Partner On Call": "no" }), false);
  assert.equal(q({ "Bot Check": "unverified" }), false, "never for a submission the bot check could not verify");
});

test("the route: QualifiedLead only, once, by qlead_<leadId>; no Lead, no QuizComplete, no new row, no message", () => {
  const src = code("app/api/quiz-lead/route.ts");
  const post = src.slice(src.indexOf("export async function PUT"));
  assert.doesNotMatch(src.slice(0, src.indexOf("export async function PUT")), /QualifiedLead"|qlead_|planReopen\(/, "a finished quiz never sends it");
  // The reply is the outcome or an error, nothing about her.
  const replies = [...post.matchAll(/NextResponse\.json\(([^;]*)\);/g)].map((m) => m[1]);
  assert.ok(replies.length >= 5);
  for (const r of replies) assert.match(r, /^\{ (outcome(: plan\.outcome)?|error: "\w+") \}/, r);
  assert.deepEqual([...post.matchAll(/sendCAPIEvent\(\s*"(\w+)"/g)].map((m) => m[1]), ["QualifiedLead"]);
  assert.match(post, /eventId: `qlead_\$\{leadId\}`/);
  assert.match(post, /customData: qualifiedLeadCustomData\(\)/);
  assert.match(post, /metaRoutingFor\(who\)/);
  assert.doesNotMatch(post, /ledger: false|values\.append|writeQuizLeadRow|sendWhatsApp|QuizComplete/);
  assert.ok(post.indexOf("batchUpdate(") < post.indexOf("sendCAPIEvent("), "stored first");
  assert.deepEqual(qualifiedLeadCustomData(), { value: 0, currency: "INR" });
  const senders = ["app/api/lead-status/route.ts", "app/api/cal-webhook/route.ts", "app/api/events/route.ts", "app/decode/DecodeQuiz.tsx", "app/decode/AgainQuestions.tsx"];
  for (const f of senders) assert.doesNotMatch(code(f), /QualifiedLead|qlead_/, f);
});

test("the page: the two questions send no event, and only the server's answer replaces what is remembered", () => {
  const again = code("app/decode/AgainQuestions.tsx");
  assert.doesNotMatch(again, /pushDL|trackLead|dataLayer|fbq|clarity|leadEventId/i);
  const quiz = code("app/decode/DecodeQuiz.tsx");
  assert.match(quiz, /const asking = again && resumed && statusLoaded && !already && !moneyGated && \(gatedOut \|\| !found\);/);
  assert.match(quiz, /fromSheet === "nurture_timing" && !wasReopened\(id\)\) \|\| fromSheet === "nurture_money"/);
  assert.equal(quiz.match(/rememberGateOutcome\(leadId, outcome, outcome === "eligible"\)/g)?.length, 1, "only the server's answer marks her reopened");
  assert.equal(quiz.match(/setRemembered\(outcome\)/g)?.length, 1);
  assert.match(quiz, /strictestGateOutcome\(prev, fromSheet\)/, "every other visit keeps the strictest answer");
});
