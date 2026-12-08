/**
 * What each dataLayer push carries about HER (Phase D row 72).
 *
 * Until 30-Nov-2026 two things put her unhashed email and phone into the
 * dataLayer on every page she opened after she first typed them:
 *  1. <UserIdentityTracker />, mounted on every page by app/layout.tsx, pushed
 *     metaUserDataReady with the stored identity on each load;
 *  2. withUserSignals() fell back to that stored identity for EVERY push, so
 *     page_view, view_content, cta_click, symptom_pattern_reached and video_*
 *     all carried user_data, email, phone and metaUserData.em/ph/fn/ln.
 *
 * The rule now: only the four conversion pushes (lead, initiate_checkout,
 * purchase, schedule) carry her identity. Everything else is anonymous:
 * external_id, fbc, fbp. The lead moment keeps everything the browser Lead
 * tag needs: persistUserIdentity's metaUserDataReady, then trackLead with the
 * same event_id the server leg gets.
 *
 * The first half runs app/lib/analytics.ts against a fake browser and reads
 * the pushes. The second half reads source, because the risk there is a
 * component coming back into the layout.
 *
 * HASHED IDENTITY (TRK-03, PR 1 of 2, 9-Dec-2026). The pushes that carry her
 * identity also carry em_sha256, ph_sha256 and fn_sha256 once their hashes are
 * ready. The third part of this file pins that: the values equal the server's
 * hashes, they are added beside the readable keys and change nothing else, a
 * push that is not ready still goes out with its event id, an anonymous push
 * never gets them, and on the owner's own device nothing is pushed at all.
 * The store behind it is tested in lib/identity-hash.test.ts.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HASHED_IDENTITY_STORE, HASHED_KEYS } from "./identity-hash.ts";
import { OWNER_DEVICE_MARKER } from "./pageview-beacon.ts";
import { hashPhone, hashValue } from "./server-tracking.ts";

// ── A fake browser, installed before analytics.ts is loaded ─────────────────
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
const STORED = { email: "Asha.Example@Example.org", phone: "9000000001", first_name: "Asha", last_name: "Example" };
const PII_KEYS = ["user_data", "email", "phone", "first_name", "last_name"];
const PII_MD_KEYS = ["em", "ph", "fn", "ln"];

beforeEach(() => {
  win.dataLayer = [];
  local.clear();
  session.clear();
  local.set("meta_user_identity", JSON.stringify(STORED));
});

const last = (): DL => win.dataLayer[win.dataLayer.length - 1];
const md = (p: DL) => (p.metaUserData ?? {}) as Record<string, string>;

function assertAnonymous(p: DL, label: string) {
  for (const k of PII_KEYS) assert.ok(!(k in p), `${label} must not carry ${k}`);
  for (const k of PII_MD_KEYS) assert.ok(!(k in md(p)), `${label} metaUserData must not carry ${k}`);
  // The anonymous match keys are still there.
  assert.equal(md(p).external_id, "v_test_1", `${label} keeps external_id`);
  assert.equal(md(p).fbp, "fb.1.1700000000000.123", `${label} keeps fbp`);
  assert.equal(p.external_id, "v_test_1");
  assert.equal(md(p).event_id, p.event_id, `${label} metaUserData.event_id matches the push`);
}

test("page_view carries no email, phone or name even when her identity is stored", () => {
  const id = A.trackPageView("/decode");
  const p = last();
  assert.equal(p.event, "page_view");
  assert.equal(p.event_id, id);
  assertAnonymous(p, "page_view");
});

test("view_content, cta_click, symptom_pattern_reached and video_* are anonymous too", () => {
  A.trackViewContent();
  assertAnonymous(last(), "view_content");
  A.trackCtaClick("hero", "Start");
  assertAnonymous(last(), "cta_click");
  A.trackSymptomPattern(3);
  assertAnonymous(last(), "symptom_pattern_reached");
  A.trackVideoEvent("video_progress_50", 30, 60);
  assertAnonymous(last(), "video_progress_50");
});

test("Lead still carries her identity and the caller's event_id", () => {
  const id = A.trackLead({ first_name: "Asha", phone: "9000000001", email: "" }, "lead_1700000000_abcd");
  const p = last();
  assert.equal(id, "lead_1700000000_abcd");
  assert.equal(p.event, "lead");
  assert.equal(p.event_id, "lead_1700000000_abcd", "the shared Lead id is unchanged");
  assert.equal(md(p).ph, "919000000001");
  assert.equal(md(p).fn, "asha");
  assert.equal(md(p).event_id, "lead_1700000000_abcd");
  assert.equal(p.phone, "919000000001");
});

test("Lead with no userData still falls back to the stored identity", () => {
  A.trackLead();
  const p = last();
  assert.equal(md(p).em, "asha.example@example.org");
  assert.equal(md(p).ph, "919000000001");
});

test("initiate_checkout and purchase keep the stored-identity fallback", () => {
  A.trackInitiateCheckout();
  assert.equal(md(last()).em, "asha.example@example.org");
  assert.equal(md(last()).ph, "919000000001");

  const id = A.trackPurchase(undefined, "Purchase_order_test_1", "order_test_1", 1);
  assert.equal(id, "Purchase_order_test_1");
  const p = last();
  assert.equal(p.event, "purchase");
  assert.equal(p.event_id, "Purchase_order_test_1");
  assert.equal(md(p).ph, "919000000001");
});

test("Schedule merges the stored email and phone under the first name it is given", () => {
  // /booking-confirmed passes only { first_name }. Tag 77 reads
  // metaUserData.em/ph from THIS push, so they must be on it.
  const id = A.trackSchedule("schedule_uid_test_1", { first_name: "Asha" });
  const p = last();
  assert.equal(id, "schedule_uid_test_1");
  assert.equal(p.event, "schedule");
  assert.equal(p.event_id, "schedule_uid_test_1", "schedule_<uid> is unchanged");
  assert.equal(md(p).em, "asha.example@example.org");
  assert.equal(md(p).ph, "919000000001");
  assert.equal(md(p).fn, "asha");
});

test("Schedule carries the event id, the product labels and the user signals, and no slot details", () => {
  // Since 9-Dec-2026 (TRK-02) trackSchedule takes no name, date or time, so
  // none of the three is a top-level key of the push.
  A.trackSchedule("schedule_uid_test_4", { first_name: "Asha" });
  const p = last();
  for (const key of ["name", "date", "time"]) assert.ok(!(key in p), `schedule must not carry ${key}`);
  assert.deepEqual(
    Object.keys(p).sort(),
    [
      "content_category", "content_name", "currency", "email", "event", "event_id", "external_id",
      "fbp", "first_name", "last_name", "metaUserData", "phone", "user_data", "value",
    ],
  );
});

test("Schedule: what the caller passes wins over what is stored, and blanks do not erase", () => {
  A.trackSchedule("schedule_uid_test_2", { first_name: "Meera", email: "" });
  const p = last();
  assert.equal(md(p).fn, "meera");
  assert.equal(md(p).em, "asha.example@example.org", "an empty email from the caller must not wipe the stored one");
});

test("with nothing stored, conversions carry only what they are given", () => {
  local.clear();
  A.trackSchedule("schedule_uid_test_3", { first_name: "Asha" });
  assert.ok(!("em" in md(last())));
  assert.equal(md(last()).fn, "asha");
  A.trackPageView("/");
  assertAnonymous(last(), "page_view (nothing stored)");
});

// ── Source: the every-page re-push is gone, the lead-moment push stays ──────
const root = (p: string) => join(import.meta.dirname, "..", p);
const LAYOUT = readFileSync(root("app/layout.tsx"), "utf8");
const TRACKER = readFileSync(root("app/components/tracking/UserIdentityTracker.tsx"), "utf8");
const QUIZ = readFileSync(root("app/decode/DecodeQuiz.tsx"), "utf8");
const SCHEDULE = readFileSync(root("app/schedule/ScheduleClient.tsx"), "utf8");

test("the layout no longer mounts an every-page identity push", () => {
  assert.doesNotMatch(LAYOUT, /<UserIdentityTracker\b/, "app/layout.tsx must not render <UserIdentityTracker />");
  assert.doesNotMatch(TRACKER, /export function UserIdentityTracker\b/, "the every-page component must not come back");
  assert.doesNotMatch(TRACKER, /useEffect/, "nothing in this file may push on mount");
});

test("metaUserDataReady is pushed only by persistUserIdentity", () => {
  // The push goes through pushIdentityReady (app/lib/analytics.ts), which is
  // pushDL for a visitor and nothing on one of the owner's own devices
  // (lib/owner-device-guard.test.ts). Still exactly one push in this file.
  assert.doesNotMatch(TRACKER, /\bpushDL\(/, "no push in UserIdentityTracker.tsx goes around pushIdentityReady");
  const pushes = [...TRACKER.matchAll(/pushIdentityReady\(/g)].map((m) => m.index!);
  assert.equal(pushes.length, 1, "exactly one dataLayer push in UserIdentityTracker.tsx");
  const persist = TRACKER.indexOf("export function persistUserIdentity");
  assert.ok(persist > 0 && pushes[0] > persist, "and it is the one inside persistUserIdentity");
});

test("at the lead moment the identity push still comes before the Lead push", () => {
  // GTM tag 182 copies metaUserDataReady into localStorage and tag 96 (Lead)
  // reads it, so the order is the dependency.
  assert.ok(QUIZ.indexOf("persistUserIdentity({") < QUIZ.indexOf("trackLead(leadUser, leadEventId)"));
  // Since #220 the booking form fires no Lead of its own (the quiz gate's Lead
  // is the only one), so its only job here is to push her identity before it
  // hands over to /session-booked.
  assert.doesNotMatch(SCHEDULE, /trackLead\(/, "the booking form sends no Lead");
  const persist = SCHEDULE.indexOf("persistUserIdentity({");
  assert.ok(persist > 0 && persist < SCHEDULE.indexOf("window.location.href = `/session-booked"));
});

// ── Hashed identity beside the readable keys (TRK-03, PR 1 of 2) ────────────
// prepareIdentityHashes is what persistUserIdentity calls the moment she gives
// her details. The tests await it, then read the pushes. Nothing here reaches
// Meta, GTM or any network: the dataLayer is the array above.

const HASHED = { email: "Meera.Example@Example.org", phone: "9000000002", first_name: "Meera" };
const hashedOf = (p: DL) => Object.fromEntries(HASHED_KEYS.filter((k) => k in p).map((k) => [k, p[k]]));
const withoutHashed = (p: DL) =>
  Object.fromEntries(Object.entries(p).filter(([k]) => !(HASHED_KEYS as readonly string[]).includes(k)));
const anyHashedKeyAnywhere = () => JSON.stringify(win.dataLayer).includes("_sha256");

test("SENT: a visitor's Lead carries em_sha256, ph_sha256 and fn_sha256 equal to the server's hashes", async () => {
  await A.prepareIdentityHashes(HASHED);
  const id = A.trackLead(HASHED, "lead_1700000000_hash");
  const p = last();
  assert.equal(p.event, "lead");
  assert.equal(id, "lead_1700000000_hash");
  assert.equal(p.event_id, "lead_1700000000_hash", "the shared Lead id is unchanged");
  assert.equal(p.em_sha256, hashValue(HASHED.email), "same digest as lib/server-tracking hashValue(email)");
  assert.equal(p.ph_sha256, hashPhone(HASHED.phone), "same digest as lib/server-tracking hashPhone(phone)");
  assert.equal(p.fn_sha256, hashValue(HASHED.first_name), "same digest as hashValue(first name)");
});

test("phone: typed with +91 or without it, the push holds the one hash the server sends", async () => {
  for (const typed of ["9000000002", "+919000000002", "+91 90000 00002"]) {
    win.dataLayer = [];
    session.clear();
    await A.prepareIdentityHashes({ phone: typed });
    A.trackLead({ phone: typed }, "lead_1700000000_ph91");
    assert.equal(last().ph_sha256, hashPhone(typed), `${typed}: the server's hash of the same text`);
    assert.equal(last().ph_sha256, hashPhone("9000000002"), `${typed}: the same person as the 10-digit form`);
    assert.equal(last().phone, "919000000002", "the readable key is still there in PR 1");
  }
});

test("the /decode gate's Lead (first name and phone, no email) carries ph_sha256 and fn_sha256 and no em_sha256", async () => {
  const leadUser = { first_name: "Meera", phone: "9000000002", email: "" };
  await A.prepareIdentityHashes(leadUser);
  A.trackLead(leadUser, "lead_1700000000_gate");
  assert.deepEqual(hashedOf(last()), {
    ph_sha256: hashPhone("9000000002"),
    fn_sha256: hashValue("Meera"),
  });
});

test("NOT READY: the event is still pushed, with its event id, without the hashed keys", async () => {
  // Same tick as the hashing starts, which is what a Lead fired straight after
  // persistUserIdentity sees.
  const work = A.prepareIdentityHashes(HASHED);
  const leadId = A.trackLead(HASHED, "lead_1700000000_soon");
  const lead = last();
  assert.equal(leadId, "lead_1700000000_soon");
  assert.equal(lead.event, "lead");
  assert.equal(lead.event_id, "lead_1700000000_soon");
  assert.deepEqual(hashedOf(lead), {}, "no hashed key yet");
  // Nothing else about the push waits for the hashes.
  assert.equal(lead.phone, "919000000002");
  assert.equal(md(lead).ph, "919000000002");
  assert.equal(md(lead).event_id, "lead_1700000000_soon");

  const scheduleId = A.trackSchedule("schedule_uid_hash_0", HASHED);
  assert.equal(scheduleId, "schedule_uid_hash_0");
  assert.equal(last().event_id, "schedule_uid_hash_0");
  assert.deepEqual(hashedOf(last()), {});
  await work;
  assert.equal(win.dataLayer.length, 2, "finishing the hashes pushes nothing by itself");
});

test("never hashed at all (no persistUserIdentity on this tab): the conversion pushes are exactly what they were", () => {
  A.trackLead();
  A.trackInitiateCheckout();
  A.trackSchedule("schedule_uid_hash_1", { first_name: "Asha" });
  A.trackPurchase(undefined, "Purchase_order_hash_1", "order_hash_1", 1);
  assert.deepEqual(win.dataLayer.map((p) => p.event), ["lead", "initiate_checkout", "schedule", "purchase"]);
  assert.equal(anyHashedKeyAnywhere(), false);
});

test("ADDITIVE: with the hashes ready, every key the push had before is still there with the same value", async () => {
  local.set("meta_user_identity", JSON.stringify(HASHED));
  A.trackSchedule("schedule_uid_hash_2", { first_name: "Meera" });
  const before = last();
  assert.deepEqual(hashedOf(before), {});

  await A.prepareIdentityHashes(HASHED);
  A.trackSchedule("schedule_uid_hash_2", { first_name: "Meera" });
  const after = last();
  assert.deepEqual(withoutHashed(after), before, "the old push, key for key");
  assert.deepEqual(
    Object.keys(after).sort(),
    [
      "content_category", "content_name", "currency", "em_sha256", "email", "event", "event_id", "external_id",
      "fbp", "first_name", "fn_sha256", "metaUserData", "ph_sha256", "phone", "user_data", "value",
    ],
  );
  assert.equal(after.event_id, "schedule_uid_hash_2", "schedule_<uid> is unchanged");
  // The hashed keys are top-level only: metaUserData is the object it was.
  assert.deepEqual(Object.keys(md(after)).sort(), ["country", "em", "event_id", "external_id", "fbp", "fn", "ph"]);
});

test("SENT: Schedule, initiate_checkout and purchase read the stored identity's hashes, ids unchanged", async () => {
  local.set("meta_user_identity", JSON.stringify(HASHED));
  await A.prepareIdentityHashes(HASHED);
  const want = {
    em_sha256: hashValue(HASHED.email),
    ph_sha256: hashPhone(HASHED.phone),
    fn_sha256: hashValue(HASHED.first_name),
  };

  // /booking-confirmed: only her first name is passed; email and phone are the stored ones.
  assert.equal(A.trackSchedule("schedule_uid_hash_3", { first_name: "Meera" }), "schedule_uid_hash_3");
  assert.equal(last().event, "schedule");
  assert.deepEqual(hashedOf(last()), want);

  A.trackInitiateCheckout();
  assert.equal(last().event, "initiate_checkout");
  assert.deepEqual(hashedOf(last()), want);

  assert.equal(A.trackPurchase(undefined, "Purchase_order_hash_2", "order_hash_2", 1), "Purchase_order_hash_2");
  assert.equal(last().event, "purchase");
  assert.equal(last().event_id, "Purchase_order_hash_2");
  assert.deepEqual(hashedOf(last()), want);
});

test("the live path: quiz gate, booking form, calendar step with her full name, then the booked page's Schedule", async () => {
  const email = "meera.example@example.org";
  await A.prepareIdentityHashes({ first_name: "Meera", phone: "9000000002" }); // the quiz gate
  await A.prepareIdentityHashes({ first_name: "Meera", phone: "9000000002", email }); // the booking form
  await A.prepareIdentityHashes({ first_name: "Meera Example", phone: "9000000002", email }); // the calendar step
  // The booked page: persistUserIdentity({ first_name }) and trackSchedule in the same tick.
  const merged = { first_name: "Meera", phone: "9000000002", email };
  local.set("meta_user_identity", JSON.stringify(merged));
  const work = A.prepareIdentityHashes(merged);
  A.trackSchedule("schedule_uid_hash_6", { first_name: "Meera" });
  assert.equal(last().event_id, "schedule_uid_hash_6");
  assert.deepEqual(hashedOf(last()), {
    em_sha256: hashValue(email),
    ph_sha256: hashPhone("9000000002"),
    fn_sha256: hashValue("Meera"),
  });
  await work;
});

test("a push never carries the hash of a value it does not carry itself", async () => {
  local.set("meta_user_identity", JSON.stringify(HASHED));
  await A.prepareIdentityHashes(HASHED);

  // A different first name on the booking: its hash is not ready, so fn_sha256
  // is left out; the email and phone are the hashed ones, so those two stay.
  A.trackSchedule("schedule_uid_hash_4", { first_name: "Asha" });
  assert.equal(md(last()).fn, "asha");
  assert.deepEqual(hashedOf(last()), { em_sha256: hashValue(HASHED.email), ph_sha256: hashPhone(HASHED.phone) });

  // A corrected phone: the first number's hash never rides with the second number.
  A.trackLead({ ...HASHED, phone: "9000000003" }, "lead_1700000000_fix1");
  assert.equal(last().phone, "919000000003");
  assert.ok(!("ph_sha256" in last()));
  assert.equal(last().em_sha256, hashValue(HASHED.email));

  await A.prepareIdentityHashes({ ...HASHED, phone: "9000000003" });
  A.trackLead({ ...HASHED, phone: "9000000003" }, "lead_1700000000_fix2");
  assert.equal(last().ph_sha256, hashPhone("9000000003"));
});

test("BLOCKED: page_view, view_content, cta_click, symptom and video pushes never get a hashed key, ready or not", async () => {
  local.set("meta_user_identity", JSON.stringify(HASHED));
  await A.prepareIdentityHashes(HASHED);
  A.trackPageView("/decode");
  A.trackViewContent();
  A.trackCtaClick("hero", "Start");
  A.trackSymptomPattern(3);
  A.trackVideoEvent("video_play", 0, 60);
  A.trackCalcomView();
  A.trackScrollDepth(50);
  assert.equal(win.dataLayer.length, 7);
  assert.equal(anyHashedKeyAnywhere(), false, "an anonymous push stays anonymous");
  for (const p of win.dataLayer.slice(0, 5)) assertAnonymous(p, String(p.event));
});

test("BLOCKED: on the owner's own device no hashed key reaches the dataLayer, and no lead or schedule is pushed", async () => {
  local.set("meta_user_identity", JSON.stringify(HASHED));
  await A.prepareIdentityHashes(HASHED);
  local.set(OWNER_DEVICE_MARKER, "1");

  A.trackLead(HASHED, "lead_1700000000_own1");
  A.trackSchedule("schedule_uid_hash_5", { first_name: "Meera" });
  A.trackPurchase(undefined, "Purchase_order_hash_3", "order_hash_3", 1);
  const pushed = A.pushIdentityReady({ event: "metaUserDataReady", ...A.readyIdentityHashes(HASHED) });

  assert.equal(pushed, false);
  assert.deepEqual(win.dataLayer.map((p) => p.event), ["owner_test", "owner_test", "owner_test"]);
  assert.equal(anyHashedKeyAnywhere(), false);
  assert.doesNotMatch(JSON.stringify(win.dataLayer), /[0-9a-f]{64}/, "no digest of any kind");

  // The same calls from a visitor's device, to prove the guard is what held them back.
  local.delete(OWNER_DEVICE_MARKER);
  win.dataLayer = [];
  A.trackLead(HASHED, "lead_1700000000_vis1");
  assert.equal(last().event, "lead");
  assert.equal(last().ph_sha256, hashPhone(HASHED.phone));
  assert.equal(A.pushIdentityReady({ event: "metaUserDataReady", ...A.readyIdentityHashes(HASHED) }), true);
  assert.equal(last().event, "metaUserDataReady");
  assert.equal(last().fn_sha256, hashValue(HASHED.first_name));
});

test("the tab's storage holds digests and check numbers only: no email, no phone, no name", async () => {
  await A.prepareIdentityHashes(HASHED);
  const raw = session.get(HASHED_IDENTITY_STORE)!;
  assert.ok(raw, "kept in sessionStorage");
  assert.doesNotMatch(raw, /@/);
  assert.doesNotMatch(raw, /meera|example|9000000002/i);
  assert.doesNotMatch(raw.replace(/[0-9a-f]{64}/g, ""), /\d{10}/);
  assert.equal(local.has(HASHED_IDENTITY_STORE), false, "not in localStorage");
});

test("the readable keys and the hashed keys are made from the same normalised text", async () => {
  const typed = { email: "  Meera.Example@Example.org ", phone: "+91 90000 00002", first_name: " Meera " };
  await A.prepareIdentityHashes(typed);
  A.trackLead(typed, "lead_1700000000_norm");
  const p = last();
  assert.equal(p.em_sha256, hashValue(String(p.email)), "em_sha256 is the hash of the push's own email key");
  assert.equal(p.ph_sha256, hashValue(String(p.phone)), "ph_sha256 is the hash of the push's own phone key");
  assert.equal(p.em_sha256, hashValue(md(p).em));
  assert.equal(p.ph_sha256, hashValue(md(p).ph));
  assert.equal(p.fn_sha256, hashValue(md(p).fn));
});

// ── Source: where the hashing starts, and what PR 1 leaves alone ────────────
const ANALYTICS = readFileSync(root("app/lib/analytics.ts"), "utf8");
const HASH_LIB = readFileSync(root("lib/identity-hash.ts"), "utf8");
const BOOKED = readFileSync(root("app/booking-confirmed/page.tsx"), "utf8");
const codeOnly = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("persistUserIdentity starts the hashing before its one push, and the payload reads what is ready", () => {
  const persist = TRACKER.slice(TRACKER.indexOf("export function persistUserIdentity"));
  const start = persist.indexOf("void prepareIdentityHashes(merged);");
  const push = persist.indexOf("pushIdentityReady(buildIdentityPayload(merged));");
  assert.ok(start > 0 && push > start, "hash first, then push");
  assert.equal(codeOnly(TRACKER).split("prepareIdentityHashes(").length - 1, 1, "started in exactly one place");
  const build = TRACKER.slice(
    TRACKER.indexOf("function buildIdentityPayload"),
    TRACKER.indexOf("export function persistUserIdentity"),
  );
  assert.match(build, /Object\.assign\(payload, readyIdentityHashes\(identity\)\);/);
  // PR 1 is additive: the readable keys of metaUserDataReady are all still built.
  for (const kept of [
    "user_data: { ...identity }",
    "payload.email =",
    "payload.phone =",
    "payload.first_name =",
    "payload.last_name =",
    "payload.metaUserData =",
  ]) {
    assert.ok(build.includes(kept), `metaUserDataReady still carries: ${kept}`);
  }
});

test("only a push that carries her identity reads the hashes", () => {
  const fn = ANALYTICS.slice(ANALYTICS.indexOf("function withUserSignals("), ANALYTICS.indexOf("// ── Tracking functions"));
  const block = fn.slice(
    fn.indexOf("if (identity && Object.keys(identity).length > 0) {"),
    fn.indexOf("if (external_id) payload.external_id"),
  );
  assert.match(block, /Object\.assign\(payload, readyIdentityHashes\(identity\)\);/, "inside the identity block");
  assert.equal(ANALYTICS.split("readyIdentityHashes(identity)").length - 1, 1, "and nowhere else in analytics.ts");
  // Hashing starts only where she gives her details, never from a track function.
  assert.equal(ANALYTICS.split("identityHasher.prepare(").length - 1, 1);
  assert.doesNotMatch(codeOnly(fn), /prepareIdentityHashes/);
});

test("PR 1 changes no event id, adds no event and leaves the PageView path and the flag alone", () => {
  // The hashing code mints no id, names no event and sends nothing anywhere.
  assert.doesNotMatch(codeOnly(HASH_LIB), /generateEventId|event_id|dataLayer|fbq|fetch\(|sendBeacon|localStorage/);
  const hashed = ANALYTICS.slice(
    ANALYTICS.indexOf("// ── Hashed identity"),
    ANALYTICS.indexOf("// Builds the `metaUserData` object"),
  );
  assert.ok(hashed.length > 0);
  assert.doesNotMatch(codeOnly(hashed), /generateEventId|event_id|pushDL|fbq|fetch\(|sendBeacon/);
  // Still read in one place, still off unless the build sets it.
  assert.equal(ANALYTICS.split("process.env.NEXT_PUBLIC_DIRECT_PIXEL").length - 1, 1);
  assert.match(ANALYTICS, /const DIRECT_PIXEL = isFlagOn\(process\.env\.NEXT_PUBLIC_DIRECT_PIXEL\);/);
  // The ids the browser legs share with the server legs are built where they were.
  assert.match(ANALYTICS, /if \(!eventId\.startsWith\("schedule_"\)\)/);
  assert.match(ANALYTICS, /const event_id = eventId \|\| generateEventId\("lead"\);/);
  assert.match(ANALYTICS, /if \(!isPurchaseEventId\(eventId\)\)/);
  // The pages that call the track functions were not edited for this.
  assert.doesNotMatch(QUIZ, /_sha256|IdentityHashes/);
  assert.doesNotMatch(BOOKED, /_sha256|IdentityHashes/);
});
