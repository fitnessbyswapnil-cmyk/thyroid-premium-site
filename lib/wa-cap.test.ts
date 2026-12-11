/**
 * The 24-hour hold after Meta's per-user limit on marketing templates
 * (#131049), WA-10. Every guard is run both ways: inside 24 hours of a block
 * a marketing template is not sent; outside it, or for a utility template, the
 * send goes exactly as before.
 *
 * Nothing here reaches Meta, WhatsApp or Google: wa_status is SQLite in
 * memory, fetch is a stub, and every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAP_HOLD_ERROR,
  CAP_HOLD_HINT,
  capKeyOf,
  heldAmong,
  isCappedNow,
  openWindowPhones,
  readCapHold,
  splitByCap,
  splitMarketingByWindow,
  windowMessagesFrom,
} from "./wa-cap.ts";
import { CAP_HOLD_MS, MARKETING_CAP_CODE, cappedKeys } from "./wa-delivery.ts";
import { recordStatuses } from "./wa-status.ts";
import { hashKey } from "./journey-store.ts";
import { isMarketingTemplate } from "./wa-optout.ts";
import { sendQuizResult } from "./whatsapp.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const CRON = src("app/api/cron/payment-reminder/route.ts");
const SEND_TEMPLATE = src("app/api/admin/send-template/route.ts");
const BROADCAST = src("retired/2026-12/app/api/admin/broadcast/route.ts");
const WA = src("lib/whatsapp.ts");

const HOUR = 3_600_000;
/** 7-Dec-2026 15:30 IST. */
const NOW = Date.parse("2026-12-07T10:00:00Z");

// Made-up women. The sheet holds 10 digits; Meta's status carries 91 + 10.
const BLOCKED = { rowNumber: 2, name: "Test Lead", phone: "9999900001" };
const FREE = { rowNumber: 3, name: "Sample Person", phone: "9999900002" };
const OTHER_ERROR = { rowNumber: 4, name: "Another Sample", phone: "9999900003" };

const statusDb = (opts: { failReads?: boolean } = {}) =>
  sqliteD1({ schema: [src("migrations/0009_wa_status.sql")], ...opts });

/** A failed status as the webhook stores it (Meta's time is in seconds). */
async function fail(o: SqliteD1, id: string, phone10: string, atMs: number, code: number) {
  await recordStatuses(
    [{ messageId: id, status: "failed", timestamp: String(Math.floor(atMs / 1000)), errorCode: code, phone: `91${phone10}` }],
    { db: async () => o.db, now: () => atMs },
  );
}

/** A database where BLOCKED had a #131049 two hours before NOW, and OTHER_ERROR a different failure. */
async function blockedTwoHoursAgo() {
  const o = statusDb();
  await fail(o, "wamid.cap", BLOCKED.phone, NOW - 2 * HOUR, MARKETING_CAP_CODE);
  await fail(o, "wamid.other", OTHER_ERROR.phone, NOW - 2 * HOUR, 131026);
  return o;
}

const deps = (o: SqliteD1, now = NOW) => ({ db: async () => o.db, now: () => now });

// ── The poll's planning ──────────────────────────────────────────────────────

type Row = { rowNumber: number; name: string; phone: string };

/**
 * One stage of the poll, as the route runs it: the held women leave the list
 * (splitByCap), then each one left asks the budget, is sent, and is stamped
 * only when the send went.
 */
async function runStage(candidates: Row[], o: SqliteD1, now: number, budget = 8) {
  const held = await readCapHold(candidates.map((c) => c.phone), deps(o, now));
  const cap = splitByCap(candidates, held);
  const sent: number[] = [];
  const stamped: number[] = [];
  let left = budget;
  for (const c of cap.keep) {
    if (left <= 0) continue;
    left--;
    sent.push(c.rowNumber);
    stamped.push(c.rowNumber);
  }
  return { sent, stamped, heldForCap: cap.held.length, budgetLeft: left };
}

test("BLOCKS: a woman with a #131049 two hours ago is not sent the stage-2 nudge, her row is not stamped, and she takes nothing from the budget", async () => {
  const o = await blockedTwoHoursAgo();
  const run = await runStage([BLOCKED, FREE, OTHER_ERROR], o, NOW, 2);
  assert.deepEqual(run.sent, [FREE.rowNumber, OTHER_ERROR.rowNumber], "the other two go as before, a different error code holds nobody");
  assert.ok(!run.sent.includes(BLOCKED.rowNumber), "no marketing template to her inside 24 hours");
  assert.ok(!run.stamped.includes(BLOCKED.rowNumber), "her row is not stamped, so a later run finds her again");
  assert.equal(run.heldForCap, 1);
  assert.equal(run.budgetLeft, 0, "both sends of a budget of two went to the women who were not held");
});

test("LETS THROUGH: 25 hours after the same #131049 she is sent the stage-2 nudge and stamped, as before", async () => {
  const o = await blockedTwoHoursAgo();
  const later = NOW - 2 * HOUR + 25 * HOUR;
  const run = await runStage([BLOCKED, FREE], o, later);
  assert.deepEqual(run.sent, [BLOCKED.rowNumber, FREE.rowNumber]);
  assert.deepEqual(run.stamped, [BLOCKED.rowNumber, FREE.rowNumber]);
  assert.equal(run.heldForCap, 0);
});

test("LETS THROUGH: with nobody capped the lists are untouched, same objects, same order, and no number is hashed", async () => {
  const o = statusDb();
  const list = [FREE, BLOCKED, OTHER_ERROR];
  const held = await readCapHold(list.map((c) => c.phone), deps(o));
  assert.equal(held.size, 0);
  const cap = splitByCap(list, held);
  assert.deepEqual(cap.keep, list);
  assert.ok(cap.keep.every((c, i) => c === list[i]));
  assert.equal(cap.held.length, 0);
  assert.equal((await heldAmong(["not a number", ""], new Set())).size, 0);
});

test("the hold is by her number, whatever its format, and only hashes are compared", async () => {
  const o = await blockedTwoHoursAgo();
  for (const phone of ["9999900001", "919999900001", "+91 99999 00001", "09999900001"]) {
    assert.equal(await isCappedNow(phone, deps(o)), true, phone);
  }
  assert.equal(await isCappedNow(FREE.phone, deps(o)), false);
  assert.equal(await isCappedNow(OTHER_ERROR.phone, deps(o)), false, "another failure code is not the marketing limit");
  assert.equal(await isCappedNow("12345", deps(o)), false, "not a number: not held");
  assert.equal(await capKeyOf(BLOCKED.phone), await hashKey(`p:${BLOCKED.phone}`));
  assert.equal(await capKeyOf("123"), "");
  const stored = JSON.stringify(o.sql.prepare("SELECT * FROM wa_status").all());
  assert.ok(!stored.includes(BLOCKED.phone), "the table never holds her number");
});

test("the hold ends by itself: held at exactly 24 hours, free one minute later", async () => {
  const o = await blockedTwoHoursAgo();
  const blockedAt = NOW - 2 * HOUR;
  assert.equal(await isCappedNow(BLOCKED.phone, deps(o, blockedAt + CAP_HOLD_MS)), true);
  assert.equal(await isCappedNow(BLOCKED.phone, deps(o, blockedAt + CAP_HOLD_MS + 60_000)), false);
});

test("FAILS OPEN: no database, an unreadable one, or an empty list holds nobody and never throws", async () => {
  assert.equal((await readCapHold([BLOCKED.phone], { db: async () => null })).size, 0);
  const saved = console.error;
  console.error = () => {};
  try {
    assert.equal((await readCapHold([BLOCKED.phone], { db: async () => { throw new Error("no binding"); } })).size, 0);
    const down = statusDb({ failReads: true });
    assert.equal((await readCapHold([BLOCKED.phone], deps(down))).size, 0);
    assert.equal(await isCappedNow(BLOCKED.phone, deps(down)), false);
  } finally {
    console.error = saved;
  }
  const o = await blockedTwoHoursAgo();
  const before = o.reads();
  assert.equal((await readCapHold([], deps(o))).size, 0);
  assert.equal(o.reads(), before, "an empty list reads nothing");
});

test("one bulk check is ONE D1 read, however long the list", async () => {
  const o = await blockedTwoHoursAgo();
  const before = o.reads();
  const many = Array.from({ length: 40 }, (_, i) => `99999${String(10000 + i)}`);
  await readCapHold([...many, BLOCKED.phone], deps(o));
  assert.equal(o.reads() - before, 1);
  // And cappedKeys is the only reader.
  assert.equal((await cappedKeys(o.db, NOW)).size, 1);
});

// ── The route wiring: what is held, and what never is ────────────────────────

test("the poll holds the two free nudges and a marketing-only welcome, before any send loop", () => {
  const hold = CRON.indexOf("const capHold = await readCapHold(");
  const firstSendLoop = CRON.indexOf("for (const c of call1Plan.candidates)");
  assert.ok(hold > 0 && hold < firstSendLoop, "the hold is settled before the first send");
  assert.ok(hold > CRON.indexOf("const nudge2Opt = applyOptOut("), "after the STOP list, on what it left");
  const block = CRON.slice(hold, CRON.indexOf("const heldForCap = {", hold));
  // Her open window first (free-form text, never held), then the cap.
  assert.match(block, /const nudge1Split = splitMarketingByWindow\(freeNudgePlan\.candidates, windowOpen, capHold\);/);
  assert.match(block, /const nudge2Split = splitMarketingByWindow\(freeNudge2Plan\.candidates, windowOpen, capHold\);/);
  assert.match(block, /freeNudgePlan\.candidates = freeNudgePlan\.candidates\.filter\(\(c\) => !nudge1Split\.held\.includes\(c\)\);/);
  assert.match(block, /freeNudge2Plan\.candidates = freeNudge2Plan\.candidates\.filter\(\(c\) => !nudge2Split\.held\.includes\(c\)\);/);
  assert.match(block, /welcomePlan\.candidates = welcomePlan\.candidates\.filter\(\(c\) => !welcomeCap\.held\.includes\(c\)\);/);
  // The welcome that is held up front is only the one with no score to send:
  // every other welcome tries her utility result first.
  assert.match(CRON, /const welcomeNeedsMarketing = \(c: WelcomeCandidate\) => !c\.resultOnly && !\(c\.leadId && c\.score && c\.markers\);/);
  assert.match(CRON, /heldForCap,\n(?:\s*\/\/[^\n]*\n)*\s+showUp: showUp\.summary,\n\s+call24SameDaySkipped/, "heldForCap is in the summary, so the dry run shows it too (the show-up summary now sits after it)");
});

test("the poll never holds a call reminder or the report reminder: the utility lists do not reach the hold", () => {
  const hold = CRON.indexOf("const capHold = await readCapHold(");
  const block = CRON.slice(hold, CRON.indexOf("const heldForCap = {", hold));
  assert.doesNotMatch(block, /call24Plan|call1Plan|reportNudgePlan|nudgeBase/);
  assert.equal(CRON.split("splitByCap(").length - 1, 1, "the welcome is split by the cap alone");
  assert.equal(CRON.split("splitMarketingByWindow(").length - 1, 2, "stage 1 and stage 2: her window first, then the cap");
  // The reminder templates are Utility, so the rule would not hold them either.
  for (const t of ["call_reminder_24h", "call_reminder_24h_v2", "call_reminder_1h", "call_reminder_1h_v2", "assessment_result_v2"]) {
    assert.equal(isMarketingTemplate(t), false, t);
  }
  for (const t of ["free_booking_nudge_v1", "free_booking_nudge_day3_v1", "welcome_lead_v2", "welcome_lead_score_v2"]) {
    assert.equal(isMarketingTemplate(t), true, t);
  }
});

test("a marketing fallback held at send time leaves the welcome row due: not stamped, not counted as a failure", () => {
  const loop = CRON.indexOf("for (const c of welcomePlan.candidates) {", CRON.indexOf("const welcomeUpdates"));
  const held = CRON.indexOf("if (r.error === CAP_HOLD_ERROR) {", loop);
  const push = CRON.indexOf("results.push({", loop);
  const stamp = CRON.indexOf("if (r.sent) stampWelcome(c.rowNumber, WELCOME_SENT);", loop);
  assert.ok(loop > 0 && held > loop && held < push && push < stamp, "the held check comes before the result is recorded or stamped");
  assert.match(CRON.slice(held, push), /heldForCap\.welcome\+\+;\s+continue;/);
});

test("the send budget is as it was: 8 a run", () => {
  assert.match(CRON, /const MAX_SENDS_PER_RUN = 8;/);
});

test("send-template: a marketing template to a held number is refused with 409 capped_24h; a utility template is never asked", () => {
  const check = SEND_TEMPLATE.indexOf("if (isMarketingTemplate(template) && (await isCappedNow(phone))) {");
  const send = SEND_TEMPLATE.indexOf("await sendWhatsAppTemplate(phone, template, params, language)");
  assert.ok(check > 0 && check < send, "asked before the send");
  const refusal = SEND_TEMPLATE.slice(check, send);
  assert.match(refusal, /error: CAP_HOLD_ERROR, hint: CAP_HOLD_HINT/);
  assert.match(refusal, /status: 409/);
  assert.equal(CAP_HOLD_ERROR, "capped_24h");
  assert.equal(
    CAP_HOLD_HINT,
    "WhatsApp blocked a marketing message to her in the last 24 hours. Try again tomorrow, or send from your phone.",
  );
});

test("broadcast: held women are left out and unstamped for a marketing template only; all held is 409", () => {
  const read = BROADCAST.indexOf("const capHold = isMarketingTemplate(template)");
  const loop = BROADCAST.indexOf("for (const c of plan.candidates) {");
  assert.ok(read > 0 && read < loop, "settled before the send loop");
  assert.match(BROADCAST.slice(read, loop), /plan\.candidates = cap\.keep;/);
  assert.match(BROADCAST, /heldForCap: cap\.held\.length/);
  assert.match(BROADCAST, /if \(cap\.held\.length\) \{\s+return NextResponse\.json\(\{ error: CAP_HOLD_ERROR, hint: CAP_HOLD_HINT,[^}]*\}, \{ status: 409 \}\);/);
});

// ── The quiz result's marketing fallbacks (lib/whatsapp sendQuizResult) ──────

type Stub = { templates: string[] };

/**
 * Meta stubbed. `utility` decides what her result template answers: "missing"
 * is the config error that makes the chain fall back to marketing, "ok" sends.
 * Every marketing template is accepted. No Google variable is set, so the
 * inbox mirror stops before it builds a client.
 */
async function withMeta(utility: "missing" | "ok", run: (s: Stub) => Promise<void>) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env }, error: console.error, log: console.log };
  const s: Stub = { templates: [] };
  process.env.WHATSAPP_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "TESTPNID";
  delete process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  delete process.env.GOOGLE_PRIVATE_KEY;
  delete process.env.GOOGLE_SHEETS_ID;
  console.error = () => {};
  console.log = () => {};
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { template?: { name?: string } };
    const name = body.template?.name ?? "";
    s.templates.push(name);
    if (name === "assessment_result_v2" && utility === "missing") {
      return new Response(JSON.stringify({ error: { code: 132001, message: "Template name does not exist in the translation" } }), {
        status: 404, headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await run(s);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
    console.error = saved.error;
    console.log = saved.log;
  }
}

const capped = { capped: async () => true };
const notCapped = { capped: async () => false };
const SCORE = { score: "43", markers: "3" };
const NO_SCORE = { score: "", markers: "" };

test("BLOCKS: her result template is not sendable and she is inside the 24 hours: no marketing fallback goes, and the row is left due", async () => {
  await withMeta("missing", async (s) => {
    const { result, template } = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", SCORE, NOW, {}, capped);
    assert.equal(result.sent, false);
    assert.equal(result.error, CAP_HOLD_ERROR);
    assert.equal(result.skipped, undefined, "not `skipped`: the poll would settle her row on that word");
    assert.match(template, /held/);
    assert.deepEqual([...new Set(s.templates)], ["assessment_result_v2"], "only her utility result was tried");
  });
});

test("LETS THROUGH: the same failure outside the 24 hours falls back to the marketing welcome exactly as before", async () => {
  await withMeta("missing", async (s) => {
    const { result, template } = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", SCORE, NOW, {}, notCapped);
    assert.equal(result.sent, true);
    assert.equal(template, "welcome_lead_score_v2 (fallback)");
    assert.deepEqual([...new Set(s.templates)], ["assessment_result_v2", "welcome_lead_score_v2"]);
  });
});

test("LETS THROUGH: her utility result goes even inside the 24 hours, and the hold is never even asked", async () => {
  await withMeta("ok", async (s) => {
    let asked = 0;
    const { result, template } = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", SCORE, NOW, {}, {
      capped: async () => { asked++; return true; },
    });
    assert.equal(result.sent, true);
    assert.equal(template, "assessment_result_v2");
    assert.deepEqual(s.templates, ["assessment_result_v2"]);
    assert.equal(asked, 0, "a utility send costs no hold check");
  });
});

test("BLOCKS / LETS THROUGH: a welcome with no score is the marketing template, so it is held inside the 24 hours and sent outside", async () => {
  await withMeta("ok", async (s) => {
    const held = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", NO_SCORE, NOW, {}, capped);
    assert.equal(held.result.sent, false);
    assert.equal(held.result.error, CAP_HOLD_ERROR);
    assert.deepEqual(s.templates, [], "nothing was sent at all");
    const sent = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", NO_SCORE, NOW, {}, notCapped);
    assert.equal(sent.result.sent, true);
    assert.equal(sent.template, "welcome_lead_v2");
    assert.deepEqual(s.templates, ["welcome_lead_v2"]);
  });
});

test("with no database (as here) the default check holds nobody, and a check that throws holds nobody", async () => {
  await withMeta("missing", async (s) => {
    const a = await sendQuizResult(FREE.phone, "Sample Person", "dq_test_2", SCORE, NOW);
    assert.equal(a.result.sent, true);
    assert.equal(a.template, "welcome_lead_score_v2 (fallback)");
    s.templates.length = 0;
    const b = await sendQuizResult(FREE.phone, "Sample Person", "dq_test_2", SCORE, NOW, {}, {
      capped: async () => { throw new Error("D1 down"); },
    });
    assert.equal(b.result.sent, true, "unknown is not held");
  });
});

test("result-only is untouched: no marketing template either way, and the hold is not asked", async () => {
  await withMeta("missing", async (s) => {
    let asked = 0;
    const { result } = await sendQuizResult(BLOCKED.phone, "Test Lead", "dq_test_1", SCORE, NOW, { resultOnly: true }, {
      capped: async () => { asked++; return true; },
    });
    assert.match(result.skipped ?? "", /^result only/);
    assert.equal(asked, 0);
    assert.deepEqual([...new Set(s.templates)], ["assessment_result_v2"]);
  });
});

test("the hold sits between her utility result and the marketing chain, and nowhere a utility template is sent", () => {
  const at = WA.indexOf("export async function sendQuizResult(");
  const body = WA.slice(at, WA.indexOf("\n}\n", at));
  const utility = body.indexOf("sendAssessmentResult(");
  const hold = body.indexOf("if (await heldForCap()) {", utility);
  const marketing = body.indexOf("sendWelcomeLeadWithLink(");
  assert.ok(utility > 0 && hold > utility && hold < marketing);
  assert.equal(body.split("await heldForCap()").length - 1, 2, "asked at the two places a marketing template can start");
});

// ── Her open window before any marketing template (12-Dec-2026) ────────────

const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();

test("the Messages tab's first three columns read as replyWindow reads them", () => {
  const rows = windowMessagesFrom([
    [at(1), "+91 99999 00001", "in"],
    [at(2), "919999900002", "out"],
    ["", "919999900003", "in"],
    [at(3), "", "in"],
    [at(4), "919999900004"],
  ]);
  assert.deepEqual(rows, [
    { ts: at(1), phone: "919999900001", direction: "in" },
    { ts: at(2), phone: "919999900002", direction: "out" },
    { ts: at(4), phone: "919999900004", direction: "in" },
  ]);
  assert.deepEqual(windowMessagesFrom(null), []);
});

test("her window is open only after a message FROM her in the last 24 hours", () => {
  const messages = windowMessagesFrom([
    [at(2), "919999900001", "in"], // wrote 2 h ago: open
    [at(1), "919999900002", "out"], // only we wrote: shut
    [at(25), "919999900003", "in"], // wrote 25 h ago: shut
  ]);
  const open = openWindowPhones(messages, ["9999900001", "9999900002", "9999900003", "9999900004"], NOW);
  assert.deepEqual([...(open ?? [])], ["9999900001"]);
  assert.equal(openWindowPhones(null, ["9999900001"], NOW), null, "unreadable tab: unknown");
  assert.deepEqual([...(openWindowPhones(messages, [], NOW) ?? [])], []);
});

test("open window: text, even when she is held for the cap; shut: the cap decides", () => {
  const items = [BLOCKED, FREE, OTHER_ERROR];
  const open = new Set([BLOCKED.phone]);
  const held = new Set([BLOCKED.phone, FREE.phone]);
  const split = splitMarketingByWindow(items, open, held);
  assert.deepEqual(split.text, [BLOCKED], "open window wins over the hold");
  assert.deepEqual(split.held, [FREE], "shut and held: nothing this run");
  assert.deepEqual(split.template, [OTHER_ERROR], "shut and not held: the template as before");
});

test("window unknown: every send takes the template path, the hold still applies", () => {
  const split = splitMarketingByWindow([BLOCKED, FREE], null, new Set([BLOCKED.phone]));
  assert.deepEqual(split.text, []);
  assert.deepEqual(split.held, [BLOCKED]);
  assert.deepEqual(split.template, [FREE]);
});
