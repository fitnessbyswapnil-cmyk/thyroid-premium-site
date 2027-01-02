/**
 * The owner's own devices send no browser conversion (TRK-05).
 *
 * When he tests his own funnel the server legs already go to Test Events or
 * are not sent (lib/owner-test-routing.test.ts). The browser legs are GTM tags
 * that fire on the `lead`, `schedule` and `purchase` dataLayer pushes, and
 * until now those pushes went out from his phone like anyone's.
 *
 * The guard is tested BOTH ways, for each of the three pushes and for the
 * identity push (metaUserDataReady):
 *  - on an owner device (the marker, or the dashboard key, in storage) nothing
 *    real is pushed; `{ event: "owner_test", of }` is pushed instead, which no
 *    GTM trigger listens for;
 *  - on a visitor's device exactly ONE event is pushed, with the SAME event id
 *    the caller gave, carrying what it always carried.
 *
 * It runs app/lib/analytics.ts against a fake browser, as
 * lib/datalayer-identity.test.ts does. Every identity here is made up.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_KEY_STORE, OWNER_DEVICE_MARKER } from "./pageview-beacon.ts";
import { answerSaysOwnerTest, quizLeadAnswer, saysOwnerTest } from "./quiz-lead-answer.ts";

// ── A fake browser, installed before analytics.ts is loaded ─────────────────
const local = new Map<string, string>();
const session = new Map<string, string>();
let storageBlocked = false;
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => {
    if (storageBlocked) throw new Error("SecurityError");
    return m.has(k) ? m.get(k)! : null;
  },
  setItem: (k: string, v: string) => {
    if (storageBlocked) throw new Error("SecurityError");
    m.set(k, String(v));
  },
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

// Made up. Never a real person's details in a test.
const HER = { first_name: "Asha", phone: "9000000001", email: "" };
const LEAD_ID = "lead_1700000000_abcd";
const SCHEDULE_ID = "schedule_uid_test_1";
const PURCHASE_ID = "Purchase_order_test_1";
const REAL_EVENTS = ["lead", "schedule", "purchase", "metaUserDataReady"];
/** What persistUserIdentity hands to pushIdentityReady. */
const identityPayload = (): DL => ({
  event: "metaUserDataReady",
  event_id: "meta_userdata_1700000000_abcd",
  user_data: { ...HER },
  phone: "919000000001",
  first_name: "Asha",
});

beforeEach(() => {
  storageBlocked = false;
  win.dataLayer = [];
  local.clear();
  session.clear();
});

const events = () => win.dataLayer.map((p) => p.event);
const only = (event: string): DL[] => win.dataLayer.filter((p) => p.event === event);
const md = (p: DL) => (p.metaUserData ?? {}) as Record<string, string>;

/** Puts this browser in one of the states that mean "his own device". */
const OWNER_STATES: Array<[string, () => void]> = [
  ["the marker in localStorage", () => local.set(OWNER_DEVICE_MARKER, "1")],
  ["the marker in sessionStorage", () => session.set(OWNER_DEVICE_MARKER, "1")],
  ["the dashboard key in localStorage", () => local.set(ADMIN_KEY_STORE, "not-a-real-key-0000")],
  ["the dashboard key in sessionStorage", () => session.set(ADMIN_KEY_STORE, "not-a-real-key-0000")],
];

function fireAll() {
  return {
    lead: A.trackLead(HER, LEAD_ID),
    schedule: A.trackSchedule(SCHEDULE_ID, { first_name: "Asha" }),
    purchase: A.trackPurchase(undefined, PURCHASE_ID, "order_test_1", 1),
    identity: A.pushIdentityReady(identityPayload()),
  };
}

// ── BLOCKS: an owner device pushes nothing real ─────────────────────────────

test("BLOCKED on an owner device: no lead, schedule, purchase or metaUserDataReady is pushed; owner_test is", () => {
  for (const [state, enter] of OWNER_STATES) {
    win.dataLayer = [];
    local.clear();
    session.clear();
    enter();
    assert.equal(A.ownerDevice(), true, state);

    const out = fireAll();
    for (const real of REAL_EVENTS) assert.equal(only(real).length, 0, `${state}: no ${real} push`);
    assert.deepEqual(
      win.dataLayer,
      [
        { event: "owner_test", of: "lead" },
        { event: "owner_test", of: "schedule" },
        { event: "owner_test", of: "purchase" },
      ],
      `${state}: exactly the three owner_test pushes, and nothing else`,
    );
    assert.equal(out.identity, false, `${state}: the identity push was withheld`);
    // The ids the callers hold are still the ones they passed in.
    assert.equal(out.lead, LEAD_ID);
    assert.equal(out.schedule, SCHEDULE_ID);
    assert.equal(out.purchase, PURCHASE_ID);
  }
});

test("BLOCKED: an owner_test push carries no event id and nothing about anyone", () => {
  local.set(OWNER_DEVICE_MARKER, "1");
  local.set("meta_user_identity", JSON.stringify({ ...HER, email: "asha.example@example.org" }));
  fireAll();
  for (const p of win.dataLayer) {
    assert.deepEqual(Object.keys(p).sort(), ["event", "of"]);
  }
  const all = JSON.stringify(win.dataLayer);
  for (const leak of ["9000000001", "asha", "example.org", LEAD_ID, SCHEDULE_ID, PURCHASE_ID, "v_test_1"]) {
    assert.ok(!all.toLowerCase().includes(leak.toLowerCase()), `owner_test must not carry ${leak}`);
  }
});

// ── LETS THROUGH: a visitor's pushes are exactly what they were ─────────────

test("SENT from a visitor's device: exactly one lead, with the event id it was given", () => {
  assert.equal(A.ownerDevice(), false);
  const id = A.trackLead(HER, LEAD_ID);
  assert.equal(id, LEAD_ID);
  assert.deepEqual(events(), ["lead"], "one push, and it is the lead");
  const [p] = win.dataLayer;
  assert.equal(p.event_id, LEAD_ID, "the shared Lead id is unchanged");
  assert.equal(md(p).event_id, LEAD_ID);
  assert.equal(md(p).ph, "919000000001", "her match keys are still on it");
  assert.equal(p.content_name, "strategy_call");
});

test("SENT from a visitor's device: exactly one schedule, with schedule_<uid>", () => {
  const id = A.trackSchedule(SCHEDULE_ID, { first_name: "Asha" });
  assert.equal(id, SCHEDULE_ID);
  assert.deepEqual(events(), ["schedule"]);
  assert.equal(win.dataLayer[0].event_id, SCHEDULE_ID, "schedule_<uid> is unchanged");
  assert.equal(md(win.dataLayer[0]).fn, "asha");
});

test("SENT from a visitor's device: exactly one purchase, with Purchase_<orderId>", () => {
  const id = A.trackPurchase(undefined, PURCHASE_ID, "order_test_1", 1);
  assert.equal(id, PURCHASE_ID);
  assert.deepEqual(events(), ["purchase"]);
  assert.equal(win.dataLayer[0].event_id, PURCHASE_ID, "Purchase_<orderId> is unchanged");
  assert.equal(win.dataLayer[0].value, 1);
});

test("SENT from a visitor's device: exactly one metaUserDataReady, the payload untouched", () => {
  const payload = identityPayload();
  assert.equal(A.pushIdentityReady(payload), true);
  assert.deepEqual(events(), ["metaUserDataReady"]);
  assert.equal(win.dataLayer[0], payload, "the very object persistUserIdentity built");
  assert.deepEqual(payload, identityPayload(), "and nothing was added to or taken from it");
});

test("a visitor's device never pushes owner_test, whatever else it has stored", () => {
  local.set("meta_user_identity", JSON.stringify(HER));
  local.set("schedule_fired_uid_other", "1");
  session.set("_fbc_cache", "fb.1.1700000000000.x");
  fireAll();
  assert.equal(only("owner_test").length, 0);
  assert.deepEqual(events(), ["lead", "schedule", "purchase", "metaUserDataReady"]);
});

test("storage that cannot be read is a visitor's: every push still goes out once", () => {
  storageBlocked = true;
  assert.equal(A.ownerDevice(), false);
  A.trackLead(HER, LEAD_ID);
  A.trackSchedule(SCHEDULE_ID, { first_name: "Asha" });
  assert.deepEqual(events(), ["lead", "schedule"]);
  assert.equal(win.dataLayer[0].event_id, LEAD_ID);
  assert.equal(win.dataLayer[1].event_id, SCHEDULE_ID);
});

// ── What the guard leaves alone ──────────────────────────────────────────────

test("on an owner device the other pushes are untouched: page_view, cta_click", () => {
  local.set(OWNER_DEVICE_MARKER, "1");
  A.trackPageView("/decode");
  A.trackCtaClick("hero", "Start");
  assert.deepEqual(events(), ["page_view", "cta_click"]);
});

test("the once-per-booking claim is still made on an owner device, so a reload cannot fire either", () => {
  local.set(OWNER_DEVICE_MARKER, "1");
  // What /booking-confirmed does: claim, then track.
  const visit = () => {
    if (A.claimScheduleOnce("uid_test_1")) A.trackSchedule(SCHEDULE_ID, { first_name: "Asha" });
  };
  visit();
  assert.deepEqual(win.dataLayer, [{ event: "owner_test", of: "schedule" }]);
  visit();
  assert.equal(win.dataLayer.length, 1, "the reload pushes nothing more");
  // Even if the marker and key were later gone, this booking's Schedule is spent.
  local.delete(OWNER_DEVICE_MARKER);
  assert.equal(A.ownerDevice(), false);
  visit();
  assert.equal(only("schedule").length, 0, "no real schedule for a booking already claimed on his device");
});

// ── The server tells an in-app browser ───────────────────────────────────────

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/**
 * A second instance of the module, as a second page load would have: its own
 * in-memory mark, the same storage. The specifier is built at run time because
 * the type checker cannot resolve a query string.
 */
async function freshPage(tag: string): Promise<typeof A> {
  const specifier = `../app/lib/analytics.ts?${tag}`;
  return (await import(specifier)) as typeof A;
}

/** The gate's own order (app/decode/DecodeQuiz.tsx submitGate, bot check on). */
async function gate(M: typeof A, res: Response) {
  if (await answerSaysOwnerTest(res)) M.markOwnerDevice();
  M.trackLead(HER, LEAD_ID);
}

test("BLOCKED: the server says ownerTest, so this browser is marked and its Lead is withheld", async () => {
  assert.equal(A.ownerDevice(), false, "an in-app browser starts with nothing in storage");
  // Its own page, so this page's in-memory mark does not leak into the other tests.
  const B = await freshPage("in-app-browser");
  await gate(B, answer(quizLeadAnswer({ ownerTest: true })));
  assert.deepEqual(win.dataLayer, [{ event: "owner_test", of: "lead" }]);
  assert.equal(local.get(OWNER_DEVICE_MARKER), "1", "the marker is now in this browser");
  // The booking page, later, in the same browser (a fresh page load reads storage).
  assert.equal(A.ownerDevice(), true);
  A.trackSchedule(SCHEDULE_ID, { first_name: "Asha" });
  assert.equal(only("schedule").length, 0);
  assert.deepEqual(win.dataLayer[1], { event: "owner_test", of: "schedule" });
});

test("SENT: a visitor's answer has no ownerTest, so her Lead goes out once with her id", async () => {
  for (const body of [quizLeadAnswer({ ownerTest: false }), quizLeadAnswer({ botCheck: "unverified", ownerTest: false })]) {
    win.dataLayer = [];
    await gate(A, answer(body));
    assert.deepEqual(events(), ["lead"]);
    assert.equal(win.dataLayer[0].event_id, LEAD_ID);
    assert.equal(local.has(OWNER_DEVICE_MARKER), false, "her browser is never marked");
    assert.equal(session.has(OWNER_DEVICE_MARKER), false);
  }
});

test("SENT: an answer that cannot be read, or says anything but the literal true, is a visitor's", async () => {
  assert.equal(await answerSaysOwnerTest(new Response("not json", { status: 200 })), false);
  assert.equal(await answerSaysOwnerTest(new Response("", { status: 500 })), false);
  assert.equal(await answerSaysOwnerTest({ clone() { throw new Error("gone"); } }), false);
  for (const body of [null, undefined, "true", 1, [], {}, { ownerTest: "true" }, { ownerTest: 1 }, { ownerTest: false }, { ok: true }]) {
    assert.equal(saysOwnerTest(body), false, JSON.stringify(body));
  }
  assert.equal(saysOwnerTest({ ok: true, ownerTest: true }), true);
  // Reading it leaves the body for the caller: leadCounted reads the same Response.
  const res = answer({ ok: true, ownerTest: true });
  assert.equal(await answerSaysOwnerTest(res), true);
  assert.deepEqual(await res.json(), { ok: true, ownerTest: true });
});

test("BLOCKED even where storage refuses the write: the mark holds for the rest of that page", async () => {
  storageBlocked = true;
  const C = await freshPage("storage-blocked");
  assert.equal(C.ownerDevice(), false);
  await gate(C, answer(quizLeadAnswer({ ownerTest: true })));
  assert.deepEqual(win.dataLayer, [{ event: "owner_test", of: "lead" }]);
  assert.equal(C.ownerDevice(), true);
  // A different page (module instance) in a browser that kept nothing is a visitor's again.
  assert.equal(A.ownerDevice(), false);
});

// ── Wiring: the pages call the guard the way the tests above assume ──────────
const root = (p: string) => join(import.meta.dirname, "..", p);
const ANALYTICS = readFileSync(root("app/lib/analytics.ts"), "utf8");
const TRACKER = readFileSync(root("app/components/tracking/UserIdentityTracker.tsx"), "utf8");
const QUIZ = readFileSync(root("app/decode/DecodeQuiz.tsx"), "utf8");
const BOOKED = readFileSync(root("app/booking-confirmed/page.tsx"), "utf8");

/** The body of one exported function, up to the next top-level declaration. */
function fn(src: string, name: string): string {
  const start = src.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  const next = src.slice(start + 1).search(/\n(?:export )?(?:async )?function |\n\/\/ ──/);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
}

test("the guard is the FIRST thing each of the three functions does", () => {
  for (const [name, of] of [["trackLead", "lead"], ["trackSchedule", "schedule"], ["trackPurchase", "purchase"]] as const) {
    const body = fn(ANALYTICS, name);
    const guard = body.indexOf("if (ownerDevice()) {");
    assert.ok(guard > 0, `${name} has the guard`);
    assert.ok(body.includes(`pushOwnerTest("${of}");`), `${name} says owner_test of ${of}`);
    for (const later of ["pushDL(", "withUserSignals(", "generateEventId(", "claimPurchaseOnce("]) {
      const at = body.indexOf(later);
      assert.ok(at < 0 || at > guard, `${name}: ${later} comes after the guard`);
    }
  }
  assert.match(ANALYTICS, /function pushOwnerTest\(of: OwnerTestOf\) \{\s*pushDL\(\{ event: "owner_test", of \}\);\s*\}/);
});

test("the guard mints, changes and sends no event id, and adds no Meta event", () => {
  const block = ANALYTICS.slice(ANALYTICS.indexOf("// ── The owner's own devices"), ANALYTICS.indexOf("// ── Browser Pixel leg"));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block.replace(/^\s*\/\/.*$/gm, ""), /generateEventId|event_id|fbq|fetch\(|sendBeacon/);
});

test("persistUserIdentity's one push goes through the guard", () => {
  assert.equal([...TRACKER.matchAll(/pushIdentityReady\(/g)].length, 1);
  assert.match(TRACKER, /pushIdentityReady\(buildIdentityPayload\(merged\)\);/);
  assert.doesNotMatch(TRACKER, /\bpushDL\b/, "no unguarded push is left in the file");
});

test("the quiz gate marks the device from the server's answer BEFORE the Lead it holds back", () => {
  const mark = QUIZ.indexOf("if (await answerSaysOwnerTest(res)) markOwnerDevice();");
  const lead = QUIZ.indexOf("if (bot.enabled && counted && !resubmit) trackLead(leadUser, leadEventId);");
  assert.ok(mark > 0 && lead > mark, "mark first, then the Lead that waited for the server");
  // And it reads the same Response the bot check read, after it.
  assert.ok(QUIZ.indexOf("if (bot.enabled) counted = await leadCounted(res);") < mark);
});

test("the booked page still claims before it tracks", () => {
  // Since TRK-02 the claim's answer goes to scheduleDecision (lib/booking-handoff),
  // on the line before the track call. Same order: claim, then track.
  const claim = BOOKED.indexOf("const decision = scheduleDecision({ handoff, alreadyClaimed: !claimScheduleOnce(uid) });");
  assert.ok(claim > 0 && claim < BOOKED.indexOf("trackSchedule("));
});

// ── The quiz post: owner_device, on his own devices only ─────────────────────

/** Every key of a visitor's body, in order. */
const VISITOR_KEYS = [
  "leadId", "name", "phone", "email", "leadEventId",
  "city", "age", "diagnosis", "onMedication",
  "struggleDuration", "biggestChallenge", "triedBefore", "amountSpent",
  "goal", "budget", "timing", "decisionMaker", "profession",
  "partnerOnCall", "gateOutcome", "symptoms",
  "leadScore", "leadTier", "patternScore", "markersHit", "decidesAlone",
  "source", "attribution", "consent", "consentVersion",
];

/** The body object cut out of submitGate, as a function that builds it from stand-ins and the real ownerDevice. */
function quizBody(): () => DL {
  const from = 'const res = await postWithBotCheck(bot, "/api/quiz-lead", ';
  const at = QUIZ.indexOf(from);
  const end = QUIZ.indexOf(");\n      if (bot.enabled) counted =", at);
  assert.ok(at > 0 && end > at, "the quiz post is where this test looks for it");
  const names: DL = {
    id: LEAD_ID, gate: { name: " Asha " }, phone10: HER.phone, leadEventId: LEAD_ID, a: {},
    partnerOnCallValue: () => "", outcome: "ok", scoreNow: 50, hitsNow: 3, MARKER_COUNT: 6,
    leadNow: { score: 1, tier: "C" }, utms: {}, fbclid: "", visitorId: "v_test_1", fbcCookie: "", fbpCookie: "",
    CONSENT_WORDING: { quiz_gate: { version: "v-test" } },
    ownerDevice: A.ownerDevice,
  };
  const build = new Function(...Object.keys(names), `return (${QUIZ.slice(at + from.length, end)});`);
  return () => build(...Object.values(names)) as DL;
}

test("a visitor's quiz body has the same keys in the same order, and no owner_device", () => {
  const body = quizBody();
  assert.deepEqual(Object.keys(body()), VISITOR_KEYS);
  assert.ok(!JSON.stringify(body()).includes("owner_device"));
  storageBlocked = true;
  assert.deepEqual(Object.keys(body()), VISITOR_KEYS, "storage that cannot be read is a visitor's");
});

test("on an owner device the quiz body is the same plus owner_device: true, the last key", () => {
  const body = quizBody();
  const visitor = body();
  for (const [state, enter] of OWNER_STATES) {
    local.clear();
    session.clear();
    enter();
    const his = body();
    assert.deepEqual(Object.keys(his), [...VISITOR_KEYS, "owner_device"], state);
    assert.deepEqual(his, { ...visitor, owner_device: true }, state);
  }
});

test("the quiz reads ownerDevice() as it posts, not earlier", () => {
  const body = quizBody();
  assert.ok(!("owner_device" in body()));
  local.set(OWNER_DEVICE_MARKER, "1");
  assert.equal(body().owner_device, true, "marked since the last post");
  local.clear();
  assert.ok(!("owner_device" in body()), "and unmarked again");
  // The one call in the file is the one inside the body that was run above.
  assert.equal([...QUIZ.matchAll(/\bownerDevice\(/g)].length, 1);
});
