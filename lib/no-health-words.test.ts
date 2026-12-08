/**
 * Event payloads say what happened (a call was booked, a programme was
 * bought) and nothing about her health. Two halves, tested both ways:
 *
 *  A. BLOCKED. No word from HEALTH_WORDS (lib/meta-custom-data.ts) is in any
 *     server custom_data, any dataLayer push that carries a content label, or
 *     any event field typed into a sender file. If one is ever typed back in,
 *     the guard in lib/server-tracking.ts leaves that one field out.
 *
 *  B. SENT. Schedule and Purchase still go out exactly as before: same event
 *     names, same event ids, same values, same times, with the neutral label.
 *     Every dedup id is pinned here so a label change can never move one.
 *
 * Nothing here reaches Meta: fetch is replaced before the senders load, and
 * the browser is a fake. All identities are made up.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  CALL_CONTENT_NAME,
  HEALTH_WORDS,
  PROGRAM_CONTENT_CATEGORY,
  PROGRAM_CONTENT_NAME,
  programCustomData,
  qualifiedScheduleCustomData,
  quizCompleteCustomData,
  scheduleCustomData,
  withoutHealthWords,
} from "./meta-custom-data.ts";

// ── The wire, faked before the senders load ──────────────────────────────────
type Posted = { url: string; body: { data: Array<Record<string, unknown>>; test_event_code?: string } };
const posted: Posted[] = [];
process.env.META_PIXEL_ID ??= "PIXEL_TEST";
globalThis.fetch = (async (url: string, init: { body: string }) => {
  posted.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const { sendCAPIEvent, withCleanCustomData } = await import("./server-tracking.ts");
const { sendProgramConversion, programEventId, PROGRAM_EVENT_NAME } = await import("./meta-conversion.ts");
const { callHeldEventId } = await import("./call-held.ts");

// ── A fake browser, installed before analytics.ts is loaded ─────────────────
// Same method as lib/datalayer-identity.test.ts.
const local = new Map<string, string>();
const session = new Map<string, string>();
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
  setItem: (k: string, v: string) => void m.set(k, String(v)),
  removeItem: (k: string) => void m.delete(k),
});
type DL = Record<string, unknown>;
const localStore = storage(local);
const sessionStore = storage(session);
const win = {
  dataLayer: [] as DL[],
  location: { search: "", hostname: "www.swapnilumbarkarfitness.in" },
  localStorage: localStore,
  sessionStorage: sessionStore,
};
const define = (k: string, v: unknown) =>
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
define("window", win);
define("localStorage", localStore);
define("sessionStorage", sessionStore);
define("document", { cookie: "_visitor_id=v_test_1; _fbp=fb.1.1700000000000.123" });

const A = await import("../app/lib/analytics.ts");

// Made-up identity. Never a real person's details in a test.
const STORED = { email: "asha.example@example.org", phone: "9000000001", first_name: "Asha", last_name: "Example" };

beforeEach(() => {
  posted.length = 0;
  win.dataLayer = [];
  local.clear();
  session.clear();
  local.set("meta_user_identity", JSON.stringify(STORED));
});

const last = (): DL => win.dataLayer[win.dataLayer.length - 1];
const SOURCE_URL = "https://www.swapnilumbarkarfitness.in/book-session";
const clean = (value: unknown, label: string) =>
  assert.doesNotMatch(JSON.stringify(value), HEALTH_WORDS, `${label} must hold no health word`);

// ═════════════════════════════════════════════════════════════════════════════
// A. BLOCKED
// ═════════════════════════════════════════════════════════════════════════════

test("A1 the word list matches a label that names a condition, and passes the neutral labels", () => {
  for (const label of [
    "thyroid_strategy_call",
    "thyroid_3month_program",
    "Private Thyroid Strategy Session",
    "thyroid_coaching",
    "thyroid_landing",
    "hypothyroid_plan",
    "Hashimoto call",
    "tsh",
    "high_tsh",
    "pcos_program",
    "PCOD",
    "diabetes_reversal",
    "medical_review",
    "symptom_check",
    "diagnosis_call",
  ]) {
    assert.match(label, HEALTH_WORDS, `"${label}" must be caught`);
  }
  for (const label of [
    CALL_CONTENT_NAME,
    PROGRAM_CONTENT_NAME,
    PROGRAM_CONTENT_CATEGORY,
    "coaching",
    "service",
    "INR",
    "Schedule",
    "Purchase",
    "QualifiedSchedule",
    "CallHeld",
    "QuizComplete",
    "Lead",
    "PageView",
  ]) {
    assert.doesNotMatch(label, HEALTH_WORDS, `"${label}" is neutral and must pass`);
  }
});

test("A2 no server custom_data builder holds a health word", () => {
  clean(scheduleCustomData(), "scheduleCustomData()");
  clean(programCustomData({ value: 20000, currency: "INR", predictedLtv: 20000 }), "programCustomData()");
  clean(quizCompleteCustomData(), "quizCompleteCustomData()");
  clean(qualifiedScheduleCustomData(), "qualifiedScheduleCustomData()");
});

test("A3 no dataLayer push holds a health word", () => {
  // Every push that carries the content labels, plus page_view.
  A.trackPageView("/decode");
  clean(last(), "page_view");
  A.trackViewContent();
  clean(last(), "view_content");
  A.trackCtaClick("hero", "Start");
  clean(last(), "cta_click");
  A.trackLead({ first_name: "Asha", phone: "9000000001", email: "" }, "lead_1700000000_abcd");
  clean(last(), "lead");
  A.trackInitiateCheckout();
  clean(last(), "initiate_checkout");
  A.trackSchedule({ name: "Asha", date: "2026-12-10", time: "19:00" }, "schedule_uid_test_1", { first_name: "Asha" });
  clean(last(), "schedule");
  A.trackPurchase(undefined, "Purchase_order_test_1", "order_test_1", 1);
  clean(last(), "purchase");
  assert.equal(win.dataLayer.length, 7, "all seven pushes were made and checked");
});

// ── A4: the sender files, read as text ───────────────────────────────────────
const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Every route.ts under app/api, any depth. */
function routeFiles(dir = "app/api"): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return routeFiles(p);
    return e.name === "route.ts" ? [p] : [];
  });
}
const libFiles = (): string[] =>
  readdirSync(join(ROOT, "lib"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => `lib/${f}`);

/**
 * Text literals written into an event field: `content_name: "…"`,
 * `content_category = '…'`, `content_type`, `eventName`, `event_name`, a
 * constant named for one (PROGRAM_CONTENT_NAME = "…"), and the event name
 * passed to sendCAPIEvent("…"). Returns the ones that hold a health word.
 */
function healthWordsInEventFields(src: string): string[] {
  const hits: string[] = [];
  const FIELD = /\w*(?:content_name|content_category|content_type|event_?name)\w*["']?\s*[:=]\s*(["'`])((?:(?!\1)[^\n])*)\1/gi;
  const SEND = /sendCAPIEvent\(\s*(["'`])((?:(?!\1)[^\n])*)\1/g;
  for (const re of [FIELD, SEND]) {
    for (const m of src.matchAll(re)) if (HEALTH_WORDS.test(m[2])) hits.push(m[0]);
  }
  return hits;
}

test("A4 the scanner finds a planted health word in every event field it reads, and passes clean text", () => {
  const planted = [
    `customData: { content_name: 'thyroid_call', value: 0 }`,
    `content_category: "hashimoto_coaching",`,
    `content_type = \`pcos_service\``,
    `{ eventName: "ThyroidBooked" }`,
    `event_name: 'symptom_quiz_done'`,
    `export const CALL_CONTENT_NAME = "diagnosis_call";`,
    `await sendCAPIEvent("MedicalLead", {`,
  ];
  for (const line of planted) {
    assert.equal(healthWordsInEventFields(line).length, 1, `the scanner must catch: ${line}`);
  }
  assert.equal(healthWordsInEventFields(planted.join("\n")).length, planted.length);
  const neutral = [
    `customData: { content_name: 'strategy_call', value: 0 }`,
    `content_category: "coaching_program",`,
    `content_type: "service",`,
    `await sendCAPIEvent("Schedule", {`,
    `export const PROGRAM_EVENT_NAME = 'Purchase'`,
    `// a comment about her thyroid report is not an event field`,
  ];
  assert.deepEqual(healthWordsInEventFields(neutral.join("\n")), []);
});

test("A4 no sender file types a health word into an event field", () => {
  const files = [...routeFiles(), ...libFiles(), "app/lib/analytics.ts"];
  assert.ok(files.length > 50, `the scan must see the code base (saw ${files.length} files)`);
  for (const must of [
    "app/api/cal-webhook/route.ts",
    "app/api/admin/replay-schedule/route.ts",
    "app/api/quiz-lead/route.ts",
    "lib/meta-conversion.ts",
    "lib/meta-custom-data.ts",
    "lib/server-tracking.ts",
    "lib/tracking.ts",
  ]) {
    assert.ok(files.includes(must), `${must} must be in the scan`);
  }
  for (const f of files) {
    assert.deepEqual(healthWordsInEventFields(read(f)), [], `${f} types a health word into an event field`);
  }
});

// ── A5: the guard, both ways, on hand-built custom_data ──────────────────────

test("A5 the guard drops a health word and keeps a clean value", () => {
  // Dropped: the one field, by key name; everything else is kept as it was.
  const bad = withoutHealthWords({ content_name: "thyroid_call", value: 0, currency: "INR" });
  assert.deepEqual(bad.customData, { value: 0, currency: "INR" });
  assert.deepEqual(bad.dropped, ["content_name"]);

  // Kept: a clean custom_data comes back as the very same object.
  const good = { content_name: "strategy_call", value: 0, currency: "INR" };
  const kept = withoutHealthWords(good);
  assert.equal(kept.customData, good, "a clean custom_data is returned untouched");
  assert.deepEqual(kept.dropped, []);

  // A list keeps its clean entries; a list with none left is left out.
  assert.deepEqual(withoutHealthWords({ content_ids: ["plan_3m", "pcos_plan"], num_items: 1 }), {
    customData: { content_ids: ["plan_3m"], num_items: 1 },
    dropped: ["content_ids"],
  });
  assert.deepEqual(withoutHealthWords({ content_ids: ["tsh"], value: 5 }).customData, { value: 5 });

  // Numbers and flags are never text, so they are never dropped.
  const numbers = { value: 20000, predicted_ltv: 20000, num_items: 1, flag: true };
  assert.equal(withoutHealthWords(numbers).customData, numbers);
});

test("A5 an event with no custom_data, or a clean one, passes the guard as the same object", () => {
  const bare = { event_name: "CallHeld", event_id: "call_uid_test_1", event_time: 1, action_source: "phone_call" as const, user_data: {} };
  assert.equal(withCleanCustomData(bare), bare);
  const withData = { ...bare, event_name: "Schedule", event_id: "schedule_uid_test_1", custom_data: scheduleCustomData() };
  assert.equal(withCleanCustomData(withData), withData);
});

test("A6 BLOCKED on the wire: a health word typed into custom_data is not posted; the event still goes, same name and id", async () => {
  const warned: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => void warned.push(args.map(String).join(" "));
  try {
    const r = await sendCAPIEvent("Schedule", {
      eventId: "schedule_uid_test_9",
      sourceUrl: SOURCE_URL,
      userData: {},
      eventTime: 1765000000,
      customData: { content_name: "thyroid_call", content_category: "coaching", value: 0, currency: "INR" },
    });
    assert.equal(r.success, true);
  } finally {
    console.warn = realWarn;
  }
  assert.equal(posted.length, 1, "the event is still sent, once");
  const ev = posted[0].body.data[0];
  assert.equal(ev.event_name, "Schedule");
  assert.equal(ev.event_id, "schedule_uid_test_9");
  assert.equal(ev.event_time, 1765000000);
  assert.deepEqual(ev.custom_data, { content_category: "coaching", value: 0, currency: "INR" });
  clean(posted[0].body, "the posted body");
  // The log names the key, never the value.
  assert.equal(warned.length, 1);
  assert.match(warned[0], /Schedule: .*content_name/);
  assert.doesNotMatch(warned[0], HEALTH_WORDS);
  assert.doesNotMatch(warned[0], /schedule_uid_test_9/, "the log line does not say whose event it was");
});

// ═════════════════════════════════════════════════════════════════════════════
// B. SENT
// ═════════════════════════════════════════════════════════════════════════════

test("B1 SENT: Schedule is posted as before, with the neutral label (same name, id, time, value)", async () => {
  const r = await sendCAPIEvent("Schedule", {
    eventId: "schedule_uid_test_1",
    sourceUrl: SOURCE_URL,
    userData: {},
    eventTime: 1765000000,
    customData: scheduleCustomData(),
  });
  assert.equal(r.success, true);
  assert.equal(r.events_received, 1);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.test_event_code, undefined);
  const ev = posted[0].body.data[0];
  assert.equal(ev.event_name, "Schedule");
  assert.equal(ev.event_id, "schedule_uid_test_1");
  assert.equal(ev.event_time, 1765000000);
  assert.equal(ev.action_source, "website");
  assert.equal(ev.event_source_url, SOURCE_URL);
  // Exactly the three keys it always had; only the label's text is new.
  assert.deepEqual(ev.custom_data, { content_name: "strategy_call", value: 0, currency: "INR" });
  assert.deepEqual(Object.keys(ev.custom_data as object), ["content_name", "value", "currency"]);
});

test("B2 SENT: the programme Purchase is posted as before, with the neutral label (same name, id, time, value)", async () => {
  const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
  const closedAtMs = NOW - 60 * 60 * 1000;
  const r = await sendProgramConversion(
    { seed: "lead_test_1", amount: 20000, name: "Asha Example", phone: "9000000001", closedAtMs },
    NOW,
  );
  // A sale an hour old is sent. Only a sale older than 7 days is skipped (lib/meta-conversion).
  assert.ok(!("skipped" in r), "a recent sale is sent, not skipped");
  assert.equal(r.success, true);
  assert.equal(r.eventName, "Purchase");
  assert.equal(r.eventId, "program_lead_test_1");
  assert.equal(r.eventTime, Math.floor(closedAtMs / 1000));
  assert.equal(r.timestampAdjusted, false);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.test_event_code, undefined);
  const ev = posted[0].body.data[0];
  assert.equal(ev.event_name, "Purchase");
  assert.equal(ev.event_id, "program_lead_test_1");
  assert.equal(ev.event_time, Math.floor(closedAtMs / 1000));
  assert.equal(ev.action_source, "phone_call");
  assert.ok(!("event_source_url" in ev), "an offline sale carries no page address");
  // Exactly the six keys it always had; only content_name's text is new.
  assert.deepEqual(ev.custom_data, {
    value: 20000,
    currency: "INR",
    content_name: "coaching_program_3m",
    content_category: "coaching_program",
    predicted_ltv: 20000,
    num_items: 1,
  });
  assert.deepEqual(Object.keys(ev.custom_data as object), [
    "value",
    "currency",
    "content_name",
    "content_category",
    "predicted_ltv",
    "num_items",
  ]);
  assert.deepEqual(Object.keys(ev.user_data as object).sort(), ["country", "fn", "ln", "ph"]);
});

test("B3 SENT: the browser pushes keep their event names, ids and values; both label keys are still present", () => {
  const leadId = A.trackLead({ first_name: "Asha", phone: "9000000001", email: "" }, "lead_1700000000_abcd");
  let p = last();
  assert.equal(leadId, "lead_1700000000_abcd");
  assert.equal(p.event, "lead");
  assert.equal(p.event_id, "lead_1700000000_abcd", "the shared Lead id is unchanged");
  assert.equal(p.content_name, "strategy_call");
  assert.equal(p.content_category, "coaching");
  assert.equal(p.value, 0);
  assert.equal(p.currency, "INR");

  const schedId = A.trackSchedule({ name: "Asha" }, "schedule_uid_test_1", { first_name: "Asha" });
  p = last();
  assert.equal(schedId, "schedule_uid_test_1");
  assert.equal(p.event, "schedule");
  assert.equal(p.event_id, "schedule_uid_test_1", "schedule_<uid> is unchanged");
  assert.equal(p.content_name, CALL_CONTENT_NAME, "the browser and server Schedule carry the same label");
  assert.equal(p.content_category, "coaching");
  assert.equal(p.value, 0);
  assert.equal(p.currency, "INR");

  const purchaseId = A.trackPurchase(undefined, "Purchase_order_test_1", "order_test_1", 1);
  p = last();
  assert.equal(purchaseId, "Purchase_order_test_1");
  assert.equal(p.event, "purchase");
  assert.equal(p.event_id, "Purchase_order_test_1");
  assert.equal(p.value, 1, "a purchase push still reports the charged amount");
  assert.equal(p.content_type, "service");

  // Renamed, never removed: GTM variables read these keys on all six pushes.
  A.trackViewContent();
  A.trackCtaClick("hero", "Start");
  A.trackInitiateCheckout();
  assert.deepEqual(
    win.dataLayer.map((x) => x.event),
    ["lead", "schedule", "purchase", "view_content", "cta_click", "initiate_checkout"],
  );
  for (const push of win.dataLayer) {
    assert.equal(push.content_name, "strategy_call", `${push.event} keeps content_name`);
    assert.equal(push.content_category, "coaching", `${push.event} keeps content_category`);
    assert.equal(push.currency, "INR");
  }
});

// ── B4: every dedup id, pinned ───────────────────────────────────────────────

/** The object literal passed to sendCAPIEvent(<name>, { ... }), braces balanced. */
function sendBlock(src: string, eventName: string): string {
  const start = src.search(new RegExp(`sendCAPIEvent\\(\\s*['"]${eventName}['"],\\s*\\{`));
  assert.ok(start >= 0, `sendCAPIEvent("${eventName}", …) not found — this test needs rewriting, not deleting`);
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error(`unbalanced braces after sendCAPIEvent("${eventName}"`);
}

const CAL_ROUTE = read("app/api/cal-webhook/route.ts");
const REPLAY_ROUTE = read("app/api/admin/replay-schedule/route.ts");
const QUIZ_ROUTE = read("app/api/quiz-lead/route.ts");
const FATHOM_ROUTE = read("app/api/fathom-webhook/route.ts");
const BACKFILL_ROUTE = read("app/api/admin/fathom-backfill/route.ts");
const BOOKED_PAGE = read("app/booking-confirmed/page.tsx");
const BEACON = read("lib/pageview-beacon.ts");

test("B4 every dedup id is exactly what it was", () => {
  // schedule_<uid>: the live sender, the replay, and the browser leg.
  assert.match(CAL_ROUTE, /const eventId = `schedule_\$\{uid\}`/);
  const schedule = sendBlock(CAL_ROUTE, "Schedule");
  assert.match(schedule, /^\{\s*\n\s*eventId, \/\/ SAME id as the browser Pixel/, "the Schedule send uses that id");
  assert.match(schedule, /customData: scheduleCustomData\(\),/);
  assert.match(schedule, /sourceUrl: SOURCE_URL,/);
  assert.match(schedule, /\btestCode,/);
  const replay = sendBlock(REPLAY_ROUTE, "Schedule");
  assert.match(replay, /eventId: `schedule_\$\{uid\}`,/);
  assert.match(replay, /eventTime: Math\.floor\(createdAt \/ 1000\),/, "the replay keeps the booking's own time");
  assert.match(replay, /customData: scheduleCustomData\(\),/);
  // Since TRK-05 the replay carries a test code for the owner's own booking
  // only, and only the one lib/replay-plan decided (lib/owner-test-routing.test.ts
  // proves a real booking's plan has none). It still never reads a code itself.
  assert.match(replay, /\.\.\.\(plan\.testCode \? \{ testCode: plan\.testCode \} : \{\}\),/, "the replay's only test code is the plan's");
  assert.equal([...replay.matchAll(/testCode/g)].length, 3, "and that one line is the only mention of a code in the send");
  assert.doesNotMatch(REPLAY_ROUTE, /process\.env\.META_TEST_EVENT_CODE/, "the replay never reads the env code itself");
  // Since TRK-02 the browser leg's id is built by scheduleDecision
  // (lib/booking-handoff) from the booking uid, and the page passes it on.
  assert.match(read("lib/booking-handoff.ts"), /eventId: `schedule_\$\{uid\}`/);
  assert.match(BOOKED_PAGE, /trackSchedule\(\s*\{ name, date, time \},\s*decision\.eventId,/);

  // qsched_<uid>
  assert.match(sendBlock(CAL_ROUTE, "QualifiedSchedule"), /eventId: `qsched_\$\{uid\}`,/);

  // call_<uid>
  assert.equal(callHeldEventId("uid_test_1"), "call_uid_test_1");
  // Since TRK-06 the two Fathom routes send through lib/call-held, which makes
  // the id from the booking uid they pass. Neither builds an id of its own.
  for (const route of [FATHOM_ROUTE, BACKFILL_ROUTE]) {
    assert.match(route, /\bsendCallHeld\(/);
    assert.match(route, /bookingUid: match\.uid,/);
    assert.doesNotMatch(route, /sendCAPIEvent\(|`call_\$\{/);
  }
  assert.match(read("lib/call-held.ts"), /return `call_\$\{String\(bookingUid \?\? ''\)\.trim\(\)\}`/);
  assert.match(read("lib/call-held.ts"), /eventId: callHeldEventId\(uid\),/);
  assert.match(read("lib/call-held.ts"), /send\('CallHeld', \{\s*eventId: plan\.eventId,/);

  // program_<lead id>
  assert.equal(programEventId("lead_test_1"), "program_lead_test_1");
  assert.equal(programEventId(""), "program_unknown");
  assert.equal(PROGRAM_EVENT_NAME, "Purchase");

  // The Lead id: minted in the browser, handed to the server, used as is.
  assert.match(QUIZ_ROUTE, /const leadEventId = str\(payload\.leadEventId\);/);
  assert.match(sendBlock(QUIZ_ROUTE, "Lead"), /eventId: leadEventId,/);

  // quiz_<lead id>
  assert.match(sendBlock(QUIZ_ROUTE, "QuizComplete"), /eventId: `quiz_\$\{leadId\}`,/);

  // pv_…
  assert.match(BEACON, /"pv_" \+ now \+ "_" \+ random\(\)\.toString\(36\)\.slice\(2, 11\)/);
});

test("B4 no sender changed which events it sends: the same event names, from the same files", () => {
  const sends = (src: string) => [...src.matchAll(/sendCAPIEvent\(\s*['"](\w+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(sends(CAL_ROUTE), ["Schedule", "QualifiedSchedule"]);
  assert.deepEqual(sends(REPLAY_ROUTE), ["Schedule"]);
  assert.deepEqual(sends(QUIZ_ROUTE), ["QuizComplete", "Lead"]);
  assert.deepEqual(sends(read("lib/meta-conversion.ts")), [], "the Purchase send names its event through PROGRAM_EVENT_NAME");
  assert.match(read("lib/meta-conversion.ts"), /sendCAPIEvent\(PROGRAM_EVENT_NAME, \{/);
});
