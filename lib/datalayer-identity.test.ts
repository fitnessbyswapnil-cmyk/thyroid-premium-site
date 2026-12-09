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
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
