/**
 * The owner's own tests stop counting as real Meta conversions, and a real
 * woman's never go to Test Events (Phase D row 610).
 *
 * Before 30-Nov-2026: cal-webhook sent his bookings as real unless
 * META_TEST_EVENT_CODE happened to be set; /api/quiz-lead had no owner check at
 * all; /api/events and the programme Purchase read the code for EVERY request,
 * so setting it for one test would have moved every real visitor's Lead, and a
 * real ₹20,000 sale, into Test Events. His 28-Nov 11:20 test reached Meta as a
 * counted Lead, Schedule, QuizComplete and QualifiedSchedule.
 *
 * Now every server sender asks lib/owner-filter metaRoutingFor(): a real woman
 * is sent with no code, whatever the env says; the owner is sent under a valid
 * TEST code, or not sent at all. Event ids, the ledger and dedup are untouched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUILT_IN_OWNER_PHONES,
  PLACEHOLDER_EMAIL,
  isOwnerRouting,
  isOwnerTestIdentity,
  metaRoutingFor,
  metaRoutingForDevice,
  metaTestRouting,
  ownerTestListCounts,
} from "./owner-filter.ts";
import { quizLeadAnswer } from "./quiz-lead-answer.ts";
import { queuedReply } from "./lead-outbox.ts";
import { planScheduleReplay } from "./replay-plan.ts";
import { PLACEHOLDER_EMAIL as METRICS_PLACEHOLDER, isTestIdentity } from "./metrics.ts";

const OWNER_PHONE = BUILT_IN_OWNER_PHONES[0];
// Made-up women. Never a real client's details in a test.
const WOMAN = { name: "Asha Example", email: "asha@mail.invalid", phone: "9000000001" };

// ── Who is him ───────────────────────────────────────────────────────────────

test("the owner is recognised by his email, his domain, his phone or his first name", () => {
  assert.equal(isOwnerTestIdentity({ name: "Akash", email: "fitnessbyswapnil+test7@gmail.com" }), true, "alias of his address");
  assert.equal(isOwnerTestIdentity({ name: "", email: "hello@swapnilumbarkarfitness.in" }), true, "his domain");
  assert.equal(isOwnerTestIdentity({ name: "Test", phone: OWNER_PHONE }), true, "his phone");
  assert.equal(isOwnerTestIdentity({ name: "R", phone: `+91 ${OWNER_PHONE}` }), true, "his phone with country code");
  for (const n of ["Swapnil", "swapnil umbarkar", "SWAPNIL test"]) {
    assert.equal(isOwnerTestIdentity({ name: n, phone: "9000000002" }), true, n);
  }
});

test("extra owner phones come from OWNER_TEST_PHONES, without a deploy", () => {
  const saved = process.env.OWNER_TEST_PHONES;
  try {
    process.env.OWNER_TEST_PHONES = "9000012345";
    assert.equal(isOwnerTestIdentity({ name: "Anyone", phone: "9000012345" }), true);
  } finally {
    if (saved === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = saved;
  }
});

test("a real woman is never him", () => {
  assert.equal(isOwnerTestIdentity(WOMAN), false);
  assert.equal(isOwnerTestIdentity({ name: "Asha", phone: "9000000003", email: "" }), false);
});

test("the shared placeholder email is not him, though it is on his domain", () => {
  assert.equal(PLACEHOLDER_EMAIL, METRICS_PLACEHOLDER, "owner-filter and metrics must agree on the placeholder");
  assert.equal(isOwnerTestIdentity({ name: "Asha Example", email: PLACEHOLDER_EMAIL, phone: "9000000001" }), false);
  assert.equal(isOwnerTestIdentity({ name: "Asha", email: PLACEHOLDER_EMAIL.toUpperCase() }), false);
});

test("a woman with his name as her MIDDLE name is not him (Maharashtrian naming)", () => {
  // Husband's first name as the middle name is common in Maharashtra. For Meta,
  // only the first word counts, so her Schedule is not held back.
  assert.equal(isOwnerTestIdentity({ name: "Priya Swapnil Example", phone: "9000000004" }), false);
});

// ── Where the send goes ─────────────────────────────────────────────────────

test("a real woman is sent with NO test code, even when a code is configured", () => {
  assert.deepEqual(metaTestRouting(false, "TEST12345"), { send: true });
  assert.deepEqual(metaRoutingFor(WOMAN, "TEST12345"), { send: true });
});

test("the owner with a valid TEST code is sent under that code", () => {
  assert.deepEqual(metaTestRouting(true, "TEST12345"), { send: true, testCode: "TEST12345" });
  assert.deepEqual(metaRoutingFor({ name: "Swapnil" }, " TEST999 "), { send: true, testCode: "TEST999" });
});

test("the owner with no code, or a malformed one, is not sent at all", () => {
  for (const code of [undefined, "", "test123", "TEST", "LIVE123", "TEST12x"]) {
    assert.deepEqual(metaTestRouting(true, code), { send: false, reason: "owner_test" }, String(code));
  }
});

test("metaRoutingFor reads META_TEST_EVENT_CODE itself when no code is passed", () => {
  const saved = process.env.META_TEST_EVENT_CODE;
  try {
    process.env.META_TEST_EVENT_CODE = "TEST4242";
    assert.deepEqual(metaRoutingFor({ phone: OWNER_PHONE }), { send: true, testCode: "TEST4242" });
    assert.deepEqual(metaRoutingFor(WOMAN), { send: true });
    delete process.env.META_TEST_EVENT_CODE;
    assert.deepEqual(metaRoutingFor({ phone: OWNER_PHONE }), { send: false, reason: "owner_test" });
  } finally {
    if (saved === undefined) delete process.env.META_TEST_EVENT_CODE;
    else process.env.META_TEST_EVENT_CODE = saved;
  }
});

test("the CRM test rule is unchanged by the move of the owner phone list", () => {
  assert.equal(isTestIdentity({ name: "Anyone", phone: OWNER_PHONE }), true);
  assert.equal(isTestIdentity({ name: "Anyone", phone: `91${OWNER_PHONE}` }), true);
  assert.equal(isTestIdentity(WOMAN), false);
  // The CRM keeps its any-word name rule; only Meta's is first-word.
  assert.equal(isTestIdentity({ name: "Priya Swapnil Example", phone: "9000000004" }), true);
});

// ── What actually goes over the wire ─────────────────────────────────────────
type Body = { data: Array<{ event_name: string; event_id: string }>; test_event_code?: string };
const posted: Body[] = [];
process.env.META_PIXEL_ID ??= "PIXEL_TEST";
globalThis.fetch = (async (_url: string, init: { body: string }) => {
  posted.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const { sendCAPIEvent } = await import("./server-tracking.ts");
const { sendProgramConversion } = await import("./meta-conversion.ts");

/** The exact pattern each route follows: decide, then send or skip. */
async function sendAs(who: Parameters<typeof metaRoutingFor>[0], code: string | undefined) {
  const routing = metaRoutingFor(who, code);
  if (!routing.send) return "skipped";
  await sendCAPIEvent("Schedule", {
    eventId: "schedule_uid_test_9",
    sourceUrl: "https://www.swapnilumbarkarfitness.in/session-booked",
    userData: {},
    customData: { value: 0, currency: "INR" },
    testCode: routing.testCode,
  });
  return "sent";
}

test("owner + code: test_event_code is on the request and the event_id is unchanged", async () => {
  posted.length = 0;
  assert.equal(await sendAs({ name: "Swapnil" }, "TEST777"), "sent");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].test_event_code, "TEST777");
  assert.equal(posted[0].data[0].event_id, "schedule_uid_test_9");
});

test("real woman + code configured: no test_event_code, same event_id", async () => {
  posted.length = 0;
  assert.equal(await sendAs(WOMAN, "TEST777"), "sent");
  assert.equal(posted.length, 1);
  assert.ok(!("test_event_code" in posted[0]));
  assert.equal(posted[0].data[0].event_id, "schedule_uid_test_9");
});

test("owner + no code: nothing is fetched", async () => {
  posted.length = 0;
  assert.equal(await sendAs({ phone: OWNER_PHONE }, undefined), "skipped");
  assert.equal(posted.length, 0);
});

test("the programme Purchase no longer reads META_TEST_EVENT_CODE itself", async () => {
  const saved = process.env.META_TEST_EVENT_CODE;
  try {
    process.env.META_TEST_EVENT_CODE = "TEST5555";
    posted.length = 0;
    const real = await sendProgramConversion({ seed: "lead_test_1", amount: 20000, name: "Asha Example", phone: "9000000001" });
    assert.ok(!("skipped" in real), "a sale dated now is sent, not skipped");
    assert.equal(real.eventId, "program_lead_test_1", "event id unchanged");
    assert.equal(posted.length, 1);
    assert.ok(!("test_event_code" in posted[0]), "a real sale must never go to Test Events");

    posted.length = 0;
    await sendProgramConversion({ seed: "lead_test_2", amount: 1, name: "Swapnil", testCode: "TEST5555" });
    assert.equal(posted[0].test_event_code, "TEST5555", "the caller's code is used");
    assert.equal(posted[0].data[0].event_id, "program_lead_test_2");
  } finally {
    if (saved === undefined) delete process.env.META_TEST_EVENT_CODE;
    else process.env.META_TEST_EVENT_CODE = saved;
  }
});

// ── Every server sender is wired through the helper ──────────────────────────
const root = (p: string) => join(import.meta.dirname, "..", p);
const read = (p: string) => readFileSync(root(p), "utf8");
const QUIZ = read("app/api/quiz-lead/route.ts");
const CAL = read("app/api/cal-webhook/route.ts");
const EVENTS = read("app/api/events/route.ts");
const MARK = read("app/api/admin/mark/route.ts");
const CONVERSION = read("lib/meta-conversion.ts");

test("no sender reads META_TEST_EVENT_CODE directly any more", () => {
  const REPLAY = read("app/api/admin/replay-schedule/route.ts");
  for (const [f, src] of Object.entries({ QUIZ, CAL, EVENTS, MARK, CONVERSION, REPLAY })) {
    assert.doesNotMatch(src, /process\.env\.META_TEST_EVENT_CODE/, `${f} must ask metaRoutingFor, not read the env`);
  }
});

test("/api/quiz-lead decides once, before after(), and applies it to QuizComplete and Lead", () => {
  const decide = QUIZ.indexOf("const metaRouting = metaRoutingFor({");
  const fence = QUIZ.indexOf("if (str(payload.phone) && !unverified) {");
  assert.ok(decide > 0 && decide < fence, "decided before the after() block");
  for (const name of ["QuizComplete", "Lead"]) {
    const send = QUIZ.indexOf(`sendCAPIEvent("${name}"`);
    const guard = QUIZ.lastIndexOf("if (metaRouting.send) {", send);
    assert.ok(guard > fence && guard < send, `${name} is sent only when metaRouting.send`);
    const block = QUIZ.slice(send, QUIZ.indexOf("});", send));
    assert.match(block, /\.\.\.metaTestCode,/, `${name} carries the owner's test code when there is one`);
  }
});

test("/api/cal-webhook returns 200 for the owner without sending, and routes both events", () => {
  const decide = CAL.indexOf("const routing = metaRoutingFor({ name, email, phone })");
  const skip = CAL.indexOf("if (!routing.send) {", decide);
  const schedule = CAL.indexOf("sendCAPIEvent('Schedule'");
  assert.ok(decide > 0 && skip > decide && skip < schedule, "owner check happens before the Schedule send");
  assert.match(CAL.slice(skip, schedule), /return NextResponse\.json\(\{ received: true,/, "still a 200 for Cal.com");
  assert.doesNotMatch(CAL, /\/swapnil\/i\.test\(email\)/, "the email substring rule is gone");
  assert.match(CAL.slice(schedule, CAL.indexOf("})", schedule)), /\n\s*testCode,\n/);
  assert.match(CAL, /\.\.\.\(testCode \? \{ testCode \} : \{\}\),/, "QualifiedSchedule shares the decision");
});

// Integration of #218 with #220: /api/events is the PageView-only relay and
// ignores user_data, so there is no identity to route on. Since the site calls
// it on every page (3-Dec-2026, lib/pageview-beacon), the owner's own devices
// say so with owner_device (the browser holds the dashboard key), and the
// route asks metaRoutingForDevice, which is metaTestRouting like every other
// sender. Without that flag a PageView is a real one and never carries a test
// code, whatever META_TEST_EVENT_CODE says.
test("/api/events: a real visitor's PageView never carries a test code; the owner's device goes to Test Events or nowhere", () => {
  assert.deepEqual(metaRoutingFor({}, "TEST12345"), { send: true }, "no identity is never the owner");
  assert.deepEqual(metaRoutingForDevice(false, "TEST12345"), { send: true }, "no owner_device: real, no code");
  assert.deepEqual(metaRoutingForDevice(true, "TEST16993"), { send: true, testCode: "TEST16993" });
  assert.deepEqual(metaRoutingForDevice(true, undefined), { send: false, reason: "owner_test" });
  assert.deepEqual(metaRoutingForDevice(true, "LIVE1"), { send: false, reason: "owner_test" });

  const decide = EVENTS.indexOf("const routing = metaRoutingForDevice(verdict.ownerDevice)");
  const skip = EVENTS.indexOf("if (!routing.send) {", decide);
  const send = EVENTS.indexOf("sendCAPIEvent('PageView'");
  assert.ok(decide > 0 && skip > decide && send > skip, "decided, and the owner skipped, before the PageView send");
  const call = EVENTS.slice(send, EVENTS.indexOf("return NextResponse.json(result)", send));
  assert.match(call, /\.\.\.\(routing\.testCode \? \{ testCode: routing\.testCode \} : \{\}\),/, "only the routing's code");
  assert.doesNotMatch(EVENTS, /user_data\./, "the route still ignores the posted user_data");
});

// Integration of #218 with #221: the "Meta Sent" guard and stamp moved into
// lib/leads-mark sendWinOnce, so the owner check lives in the route's send
// callback and answers { skipped } instead of sending. sendWinOnce returns
// that status WITHOUT stamping (tested on the fake sheet in
// lib/leads-header.test.ts).
test("admin/mark skips the owner's own sale without stamping, and passes the code otherwise", () => {
  const skip = MARK.indexOf('if (!routing.send) return { skipped: "owner_test_skipped" };');
  assert.ok(skip > 0, "owner rows are skipped");
  assert.ok(skip < MARK.indexOf("return sendProgramConversion({"), "before the send");
  assert.ok(MARK.lastIndexOf("send: async (lead) => {", skip) > 0, "inside sendWinOnce's send, so the stamp never runs for it");
  assert.match(MARK, /metaRoutingFor\(\{\s*name: lead\.name,\s*phone: normalizeSheetPhone\(lead\.phone\) \|\| lead\.phone,\s*email: lead\.email,/);
  assert.match(MARK, /\.\.\.\(routing\.testCode \? \{ testCode: routing\.testCode \} : \{\}\),/);
});

// ── TRK-05: the server tells the browser, and the replay asks the same question ──
//
// The owner in these tests is MADE UP and reaches the code the way a real one
// will: through the two Worker settings. Nothing typed into lib/owner-filter.ts
// is used or needed here.
const TEST_OWNER_PHONE = "9999900001";
const TEST_OWNER_EMAIL = "owner.test@example.com";
const TEST_OWNER = { name: "Test Owner", email: TEST_OWNER_EMAIL, phone: TEST_OWNER_PHONE };

/** Runs fn with the two settings holding the made-up owner, then restores them. */
function withOwnerList<T>(fn: () => T, env: { emails?: string; phones?: string } = { emails: TEST_OWNER_EMAIL, phones: TEST_OWNER_PHONE }): T {
  const saved = { e: process.env.OWNER_TEST_EMAILS, p: process.env.OWNER_TEST_PHONES };
  const put = (k: "OWNER_TEST_EMAILS" | "OWNER_TEST_PHONES", v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  try {
    put("OWNER_TEST_EMAILS", env.emails);
    put("OWNER_TEST_PHONES", env.phones);
    return fn();
  } finally {
    put("OWNER_TEST_EMAILS", saved.e);
    put("OWNER_TEST_PHONES", saved.p);
  }
}

test("isOwnerRouting: true for both owner answers, never for a real woman", () => {
  assert.equal(isOwnerRouting({ send: true }), false, "a real send");
  assert.equal(isOwnerRouting({ send: true, testCode: "TEST12345" }), true, "the owner, to Test Events");
  assert.equal(isOwnerRouting({ send: false, reason: "owner_test" }), true, "the owner, not sent");
  assert.equal(isOwnerRouting(metaRoutingFor(WOMAN, "TEST12345")), false);
  assert.equal(isOwnerRouting(metaRoutingFor(WOMAN, undefined)), false);
});

test("the quiz-lead answer carries ownerTest: true for the owner, with or without a test code", () => {
  withOwnerList(() => {
    for (const code of ["TEST12345", "", "LIVE1"]) {
      for (const who of [TEST_OWNER, { name: "Anyone", phone: TEST_OWNER_PHONE }, { name: "Anyone", email: TEST_OWNER_EMAIL, phone: "9000000002" }]) {
        const body = quizLeadAnswer({ ownerTest: isOwnerRouting(metaRoutingFor(who, code)) });
        assert.deepEqual(body, { ok: true, ownerTest: true }, `code=${code || "(none)"}`);
      }
    }
    // The bot check's mark is kept beside it.
    assert.deepEqual(quizLeadAnswer({ botCheck: "unverified", ownerTest: true }), { ok: true, botCheck: "unverified", ownerTest: true });
  });
});

test("the quiz-lead answer for anyone else is byte for byte what it was: no ownerTest key at all", () => {
  withOwnerList(() => {
    for (const code of ["TEST12345", "", undefined]) {
      for (const who of [WOMAN, { name: "Asha", phone: "9000000002", email: "" }, { name: "Priya Swapnil Example", phone: "9000000003" }]) {
        const body = quizLeadAnswer({ ownerTest: isOwnerRouting(metaRoutingFor(who, code)) });
        assert.equal(JSON.stringify(body), '{"ok":true}');
        assert.ok(!("ownerTest" in body), "the key does not exist, rather than being false");
        const unverified = quizLeadAnswer({ botCheck: "unverified", ownerTest: isOwnerRouting(metaRoutingFor(who, code)) });
        assert.equal(JSON.stringify(unverified), '{"ok":true,"botCheck":"unverified"}');
      }
    }
  });
});

test("/api/quiz-lead answers through quizLeadAnswer, with the routing it already decided", () => {
  // Since SEC-06 the answer passes through queuedReply (lib/lead-outbox.ts),
  // which adds queued: true for a submission kept in D1 and otherwise hands
  // back the very object quizLeadAnswer built.
  assert.match(
    QUIZ,
    /return NextResponse\.json\(\s*queuedReply\(quizLeadAnswer\(\{ botCheck: unverified \? UNVERIFIED : undefined, ownerTest: isOwnerRouting\(metaRouting\) \}\), kept\),\s*\);/,
  );
  assert.equal([...QUIZ.matchAll(/quizLeadAnswer\(/g)].length, 1, "one answer, built in one place");
  const visitor = quizLeadAnswer({ botCheck: undefined, ownerTest: false });
  assert.equal(queuedReply(visitor, false), visitor, "not kept: untouched");
  assert.equal(JSON.stringify(queuedReply(visitor, false)), '{"ok":true}');
  assert.deepEqual(queuedReply(quizLeadAnswer({ botCheck: undefined, ownerTest: true }), true), { ok: true, ownerTest: true, queued: true });
  assert.ok(!("ownerTest" in queuedReply(visitor, true)), "kept: a visitor's answer still has no ownerTest key");
  assert.ok(QUIZ.indexOf("const metaRouting = metaRoutingFor({") < QUIZ.indexOf("quizLeadAnswer({"), "decided before it answers");
  assert.equal([...QUIZ.matchAll(/metaRoutingFor\(/g)].length, 1, "one decision per submission, shared by the sends and the answer");
});

test("replay BLOCKED: the owner's own booking goes to Test Events, or is not sent, under schedule_<uid>", () => {
  withOwnerList(() => {
    assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER, "TEST12345"), {
      action: "send",
      eventId: "schedule_uid_test_1",
      testCode: "TEST12345",
    });
    for (const code of ["", "LIVE1", "TEST"]) {
      assert.deepEqual(
        planScheduleReplay("uid_test_1", TEST_OWNER, code),
        { action: "skip", eventId: "schedule_uid_test_1", reason: "owner_test" },
        `code=${code || "(none)"}`,
      );
    }
    // Phone alone, as Cal.com gives it, is enough.
    assert.equal(planScheduleReplay("uid_test_2", { name: "Anyone", phone: `+91 ${TEST_OWNER_PHONE}` }, "").action, "skip");
  });
});

test("replay SENT: a real booking is a real send with schedule_<uid> and never a test code", () => {
  withOwnerList(() => {
    for (const code of ["TEST12345", "", "LIVE1"]) {
      const plan = planScheduleReplay("uid_test_1", WOMAN, code);
      assert.deepEqual(plan, { action: "send", eventId: "schedule_uid_test_1" }, `code=${code || "(none)"}`);
      assert.ok(!("testCode" in plan), "a configured code never reaches a real booking");
    }
  });
});

test("the replay planner reads META_TEST_EVENT_CODE itself when no code is passed, as the route calls it", () => {
  const saved = process.env.META_TEST_EVENT_CODE;
  try {
    withOwnerList(() => {
      process.env.META_TEST_EVENT_CODE = "TEST4242";
      assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER), { action: "send", eventId: "schedule_uid_test_1", testCode: "TEST4242" });
      assert.deepEqual(planScheduleReplay("uid_test_1", WOMAN), { action: "send", eventId: "schedule_uid_test_1" });
      delete process.env.META_TEST_EVENT_CODE;
      assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER), { action: "skip", eventId: "schedule_uid_test_1", reason: "owner_test" });
      assert.deepEqual(planScheduleReplay("uid_test_1", WOMAN), { action: "send", eventId: "schedule_uid_test_1" });
    });
  } finally {
    if (saved === undefined) delete process.env.META_TEST_EVENT_CODE;
    else process.env.META_TEST_EVENT_CODE = saved;
  }
});

test("replay, over the wire: owner + code carries test_event_code; a real booking does not; owner + no code fetches nothing", async () => {
  /** The route's own order: plan, skip or send. */
  async function replayAs(who: Parameters<typeof planScheduleReplay>[1], code: string) {
    const plan = planScheduleReplay("uid_test_7", who, code);
    if (plan.action === "skip") return "skipped";
    await sendCAPIEvent("Schedule", {
      eventId: plan.eventId,
      sourceUrl: "https://www.swapnilumbarkarfitness.in/book-session",
      userData: {},
      customData: { value: 0, currency: "INR" },
      ...(plan.testCode ? { testCode: plan.testCode } : {}),
    });
    return "sent";
  }
  const savedEmails = process.env.OWNER_TEST_EMAILS;
  const savedPhones = process.env.OWNER_TEST_PHONES;
  process.env.OWNER_TEST_EMAILS = TEST_OWNER_EMAIL;
  process.env.OWNER_TEST_PHONES = TEST_OWNER_PHONE;
  try {
    posted.length = 0;
    assert.equal(await replayAs(TEST_OWNER, "TEST777"), "sent");
    assert.equal(posted.length, 1);
    assert.equal(posted[0].test_event_code, "TEST777");
    assert.equal(posted[0].data[0].event_id, "schedule_uid_test_7");

    posted.length = 0;
    assert.equal(await replayAs(WOMAN, "TEST777"), "sent");
    assert.equal(posted.length, 1);
    assert.ok(!("test_event_code" in posted[0]));
    assert.equal(posted[0].data[0].event_id, "schedule_uid_test_7", "the same id either way");

    posted.length = 0;
    assert.equal(await replayAs(TEST_OWNER, ""), "skipped");
    assert.equal(posted.length, 0);
  } finally {
    if (savedEmails === undefined) delete process.env.OWNER_TEST_EMAILS;
    else process.env.OWNER_TEST_EMAILS = savedEmails;
    if (savedPhones === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = savedPhones;
  }
});

test("/api/admin/replay-schedule plans before it sends, skips the owner, and never reads the code itself", () => {
  const REPLAY = read("app/api/admin/replay-schedule/route.ts");
  const plan = REPLAY.indexOf("const plan = planScheduleReplay(uid, { name, email, phone });");
  const skip = REPLAY.indexOf('if (plan.action === "skip") {', plan);
  const send = REPLAY.indexOf('sendCAPIEvent("Schedule"');
  assert.ok(plan > 0 && skip > plan && send > skip, "planned, and the owner skipped, before the Schedule send");
  assert.match(REPLAY.slice(skip, send), /return \{\s*status: 200,/, "a skip is answered, not sent");
  const call = REPLAY.slice(send, REPLAY.indexOf("});", send));
  assert.match(call, /eventId: `schedule_\$\{uid\}`,/, "the id is unchanged");
  assert.match(call, /\.\.\.\(plan\.testCode \? \{ testCode: plan\.testCode \} : \{\}\),/, "only the plan's code");
  assert.doesNotMatch(REPLAY, /process\.env\.META_TEST_EVENT_CODE/, "the route asks the planner, not the env");
  assert.equal([...REPLAY.matchAll(/sendCAPIEvent\(/g)].length, 1, "still one send, of one event");
});

// ── The desk line: counts only ───────────────────────────────────────────────

test("ownerTestListCounts counts what the two settings hold, and only that", () => {
  assert.deepEqual(ownerTestListCounts({}), { emails: 0, phones: 0 }, "nothing set: zero, whatever is typed into the file");
  assert.deepEqual(ownerTestListCounts({ OWNER_TEST_EMAILS: "", OWNER_TEST_PHONES: " , " }), { emails: 0, phones: 0 });
  assert.deepEqual(
    ownerTestListCounts({ OWNER_TEST_EMAILS: "owner.test@example.com, second.test@example.com", OWNER_TEST_PHONES: "9999900001" }),
    { emails: 2, phones: 1 },
  );
  // Repeats count once; a phone needs ten digits; a country code is fine.
  assert.deepEqual(
    ownerTestListCounts({
      OWNER_TEST_EMAILS: "Owner.Test@Example.com,owner.test@example.com,",
      OWNER_TEST_PHONES: "9999900001, +91 99999 00001, 12345, 9999900002",
    }),
    { emails: 1, phones: 2 },
  );
  // Read from the Worker's own settings when called with no argument, as the route calls it.
  withOwnerList(() => assert.deepEqual(ownerTestListCounts(), { emails: 1, phones: 1 }));
  withOwnerList(() => assert.deepEqual(ownerTestListCounts(), { emails: 0, phones: 0 }), {});
});

test("the count never carries a value: two numbers, nothing else", () => {
  const counts = ownerTestListCounts({ OWNER_TEST_EMAILS: TEST_OWNER_EMAIL, OWNER_TEST_PHONES: TEST_OWNER_PHONE });
  assert.deepEqual(Object.keys(counts).sort(), ["emails", "phones"]);
  for (const v of Object.values(counts)) assert.equal(typeof v, "number");
  const out = JSON.stringify(counts);
  assert.ok(!out.includes(TEST_OWNER_PHONE) && !out.includes("example.com"));
});

test("the desk shows the count line, in the agreed words, from the automation route", () => {
  const ROUTE = read("app/api/admin/automation/route.ts");
  assert.match(ROUTE, /const ownerTestList = ownerTestListCounts\(\);/);
  assert.doesNotMatch(ROUTE, /process\.env\.OWNER_TEST_/, "the route never reads the settings itself, only the counts");
  const ui = read("app/admin/AutomationToggles.tsx");
  assert.match(ui, /Owner test list: \{ownerTestList\.emails\} emails, \{ownerTestList\.phones\} phones/);
});
