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
  isOwnerTestIdentity,
  metaRoutingFor,
  metaRoutingForDevice,
  metaTestRouting,
} from "./owner-filter.ts";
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
  for (const [f, src] of Object.entries({ QUIZ, CAL, EVENTS, MARK, CONVERSION })) {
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
