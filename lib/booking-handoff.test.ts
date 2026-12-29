/**
 * The booking hand-off (TRK-02).
 *
 * /session-booked stores a confirmed booking in this tab's sessionStorage and
 * opens /booking-confirmed with a bare address. The booked page reads it back,
 * shows her name and slot, asks the server whether this booking's Schedule is
 * due, and then pushes `schedule` once, with `schedule_<uid>`, the id
 * /api/cal-webhook sends. Without a readable hand-off it shows its plain
 * heading, asks nothing and pushes nothing.
 *
 * The guard is tested BOTH ways:
 *  - SENT: a hand-off is present → exactly one `schedule`, id `schedule_<uid>`;
 *  - BLOCKED: no hand-off, an expired one, one whose uid is not a booking uid,
 *    or a server that does not say "send" → no `schedule`, and no claim is spent.
 *
 * The second half runs app/lib/analytics.ts against a fake browser, as
 * lib/owner-device-guard.test.ts does, through the same four calls the booked
 * page makes. The last part reads the two pages as text, so those four calls
 * cannot drift from what is tested here. Every name and id here is made up.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BOOKING_HANDOFF_KEY,
  BOOKING_HANDOFF_MAX_AGE_MS,
  readHandoff,
  scheduleDecision,
  scheduleIsDue,
  writeHandoff,
} from "./booking-handoff.ts";
import { OWNER_DEVICE_MARKER } from "./pageview-beacon.ts";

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

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const UID = "bk_uid_Test-0001";
const BOOKING = { uid: UID, name: "Test Lead", date: "Saturday, 12 December 2026", time: "10:00 am" };
const THROWS = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("SecurityError"); },
};

beforeEach(() => {
  win.dataLayer = [];
  win.location.search = "";
  local.clear();
  session.clear();
});

const only = (event: string): DL[] => win.dataLayer.filter((p) => p.event === event);

// ── readHandoff / writeHandoff ───────────────────────────────────────────────

test("a hand-off written by the calendar page is read back by the booked page", () => {
  assert.equal(writeHandoff(sessionStore, BOOKING, NOW), true);
  assert.deepEqual(readHandoff(sessionStore, NOW), BOOKING);
  assert.deepEqual(readHandoff(sessionStore, NOW + 29 * MINUTE), BOOKING, "still good at 29 minutes");
  // Reading does not use it up: a reload in the same tab shows her slot again.
  assert.deepEqual(readHandoff(sessionStore, NOW + MINUTE), BOOKING);
});

test("no hand-off reads as null", () => {
  assert.equal(readHandoff(sessionStore, NOW), null);
  assert.equal(readHandoff(null, NOW), null);
  assert.equal(readHandoff(undefined, NOW), null);
});

test("a hand-off 30 minutes old or more, or dated in the future, reads as null", () => {
  writeHandoff(sessionStore, BOOKING, NOW);
  assert.equal(readHandoff(sessionStore, NOW + 31 * MINUTE), null, "31 minutes");
  assert.equal(readHandoff(sessionStore, NOW + BOOKING_HANDOFF_MAX_AGE_MS), null, "exactly 30 minutes");
  assert.equal(readHandoff(sessionStore, NOW - MINUTE), null, "written after now");
});

test("a uid that is not a booking uid reads as null", () => {
  for (const uid of ["bk uid 1", "x".repeat(200), "", "abc", "bk_uid_1?x=1", "bk_uid_1&y", "bk/uid/0001", "<bk_uid_1>"]) {
    writeHandoff(sessionStore, { ...BOOKING, uid }, NOW);
    assert.equal(readHandoff(sessionStore, NOW), null, JSON.stringify(uid.slice(0, 20)));
  }
  // The shapes a real uid takes still pass.
  for (const uid of ["abcdef", "A1b2C3d4E5f6G7h8J9k0Lm", "bk_uid-0001", "x".repeat(64)]) {
    writeHandoff(sessionStore, { ...BOOKING, uid }, NOW);
    assert.equal(readHandoff(sessionStore, NOW)?.uid, uid);
  }
});

test("anything unreadable in the slot reads as null", () => {
  const at = NOW;
  for (const raw of [
    "{not json",
    "null",
    "[]",
    '"bk_uid_Test-0001"',
    JSON.stringify({ uid: UID }), // no time stamp
    JSON.stringify({ uid: UID, at: "now" }),
    JSON.stringify({ uid: 12345678, at }),
    JSON.stringify({ at }),
  ]) {
    session.set(BOOKING_HANDOFF_KEY, raw);
    assert.equal(readHandoff(sessionStore, NOW), null, raw);
  }
});

test("storage that throws costs nothing: no hand-off, no error", () => {
  assert.doesNotThrow(() => writeHandoff(THROWS, BOOKING, NOW));
  assert.equal(writeHandoff(THROWS, BOOKING, NOW), false);
  assert.equal(writeHandoff(null, BOOKING, NOW), false);
  assert.doesNotThrow(() => readHandoff(THROWS, NOW));
  assert.equal(readHandoff(THROWS, NOW), null);
});

test("name, date and time come back as short text whatever was stored", () => {
  session.set(BOOKING_HANDOFF_KEY, JSON.stringify({ uid: UID, name: 42, date: null, time: "t".repeat(500), at: NOW }));
  const h = readHandoff(sessionStore, NOW);
  assert.equal(h?.name, "");
  assert.equal(h?.date, "");
  assert.equal(h?.time.length, 120);
  // A booking with no name (the lead lookup found none) is still a booking.
  writeHandoff(sessionStore, { uid: UID }, NOW);
  assert.deepEqual(readHandoff(sessionStore, NOW), { uid: UID, name: "", date: "", time: "" });
});

// ── scheduleDecision ─────────────────────────────────────────────────────────

test("scheduleDecision SENT: a hand-off, not yet claimed → fire with schedule_<uid>", () => {
  assert.deepEqual(scheduleDecision({ handoff: BOOKING, alreadyClaimed: false }), {
    fire: true,
    eventId: `schedule_${UID}`,
  });
});

test("scheduleDecision BLOCKED: no hand-off → do not fire", () => {
  for (const handoff of [null, undefined, { uid: "" }, { uid: "bk uid 1" }, { uid: "x".repeat(200) }]) {
    assert.deepEqual(scheduleDecision({ handoff, alreadyClaimed: false }), { fire: false, reason: "no_handoff" });
  }
});

test("scheduleDecision BLOCKED: already claimed → do not fire", () => {
  assert.deepEqual(scheduleDecision({ handoff: BOOKING, alreadyClaimed: true }), {
    fire: false,
    reason: "already_claimed",
  });
});

// ── scheduleIsDue: the question the booked page asks ─────────────────────────

/** What the server answers, first one first; the last one is repeated. */
let answers: (string | number | Error)[];
let asked: string[];
/** How long the page waited, in all. */
let waited: number;
const clock = { now: () => NOW + waited, wait: async (ms: number) => { waited += ms; } };
const isDue = (uid: string) => scheduleIsDue(uid, clock);

const realFetch = globalThis.fetch;
beforeEach(() => {
  answers = ["send"]; asked = []; waited = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    assert.equal(init.cache, "no-store");
    asked.push(url);
    const a = answers.length > 1 ? answers.shift()! : answers[0];
    if (a instanceof Error) throw a;
    return typeof a === "number" ? new Response("<html>", { status: a }) : new Response(a.startsWith("{") ? a : JSON.stringify({ schedule: a }));
  }) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; });

test("scheduleIsDue asks once when the server knows: send is yes, no is no", async () => {
  assert.equal(await isDue(UID), true);
  answers = ["no"];
  assert.equal(await isDue(UID), false);
  assert.deepEqual([asked, waited], [Array(2).fill(`/api/call-fee/schedule?uid=${UID}`), 0]);
});

test("scheduleIsDue asks again every 2 to 3 seconds while the answer is later, an error or unreadable", async () => {
  answers = ["later", 500, new Error("offline"), "{not json", "{}", "null", "send"];
  assert.equal(await isDue(UID), true);
  assert.equal(asked.length, 7);
  assert.ok(waited / 6 >= 2000 && waited / 6 <= 3000, `${waited / 6} ms between two questions`);
});

test("scheduleIsDue gives up after about 45 seconds, and then it is a no", async () => {
  answers = ["later"];
  assert.equal(await isDue(UID), false);
  assert.ok(waited > 40_000 && waited <= 45_000, `${waited} ms`);
});

// ── The two pages, through the real analytics code ──────────────────────────

/** What /session-booked's handleBooked does with a confirmed booking. */
function calendarPageBooked(booking: typeof BOOKING, nowMs: number) {
  writeHandoff(sessionStore, booking, nowMs);
}

/** What /booking-confirmed does on load (the lines the source test below pins). */
async function bookedPageLoad(nowMs: number) {
  const handoff = readHandoff(sessionStore, nowMs);
  const { uid, name } = handoff ?? { uid: "", name: "" };
  if (uid && (await isDue(uid))) {
    const decision = scheduleDecision({ handoff, alreadyClaimed: !A.claimScheduleOnce(uid) });
    if (decision.fire) {
      A.trackSchedule(
        decision.eventId,
        name ? { first_name: name.split(" ")[0] } : undefined,
      );
    }
  }
  return handoff;
}

test("SENT: a booking handed over fires exactly one schedule, with the id it always had", async () => {
  calendarPageBooked(BOOKING, NOW);
  const shown = await bookedPageLoad(NOW + 1000);
  assert.deepEqual(shown, BOOKING, "the page has her name and slot to show");
  assert.deepEqual(win.dataLayer.map((p) => p.event), ["schedule"], "one push, and it is the schedule");
  const [p] = win.dataLayer;
  assert.equal(p.event_id, `schedule_${UID}`, "schedule_<uid>, the id /api/cal-webhook sends");
  assert.equal((p.metaUserData as Record<string, string>).event_id, `schedule_${UID}`);
  assert.equal((p.metaUserData as Record<string, string>).fn, "test");
  // Her slot is shown on the page; it is not in the push.
  for (const key of ["name", "date", "time"]) assert.ok(!(key in p), `the schedule push carries no ${key}`);
  const pushed = JSON.stringify(p);
  for (const slot of [BOOKING.date, BOOKING.time, BOOKING.name]) assert.ok(!pushed.includes(slot), `"${slot}" is not in the push`);
});

test("SENT once: a reload, a second tab and a later visit fire nothing more for the same booking", async () => {
  calendarPageBooked(BOOKING, NOW);
  await bookedPageLoad(NOW + 1000);
  await bookedPageLoad(NOW + 5000); // reload in the same tab: the hand-off is still there
  assert.equal(only("schedule").length, 1);
  session.clear(); // a new tab has no hand-off
  await bookedPageLoad(NOW + 6000);
  assert.equal(only("schedule").length, 1);
  // Even a fresh hand-off for the same uid cannot fire it again: the claim is durable.
  calendarPageBooked(BOOKING, NOW + 7000);
  await bookedPageLoad(NOW + 8000);
  assert.equal(only("schedule").length, 1, "one booking, one schedule");
});

test("BLOCKED: no hand-off (a bare or typed address) fires no schedule and spends no claim", async () => {
  // Whatever the address carries is never read: only sessionStorage is.
  win.location.search = `?uid=${UID}&name=Test%20Lead&date=x&time=y`;
  assert.equal(await bookedPageLoad(NOW), null);
  assert.deepEqual(win.dataLayer, [], "nothing is pushed");
  assert.equal(local.size, 0, "no claim was written");
  assert.equal(session.size, 0);
  // So a real booking with that uid, afterwards, still fires its one schedule.
  win.location.search = "";
  calendarPageBooked(BOOKING, NOW + 1000);
  await bookedPageLoad(NOW + 2000);
  assert.equal(only("schedule").length, 1);
  assert.equal(only("schedule")[0].event_id, `schedule_${UID}`);
});

test("BLOCKED: an expired hand-off, or one whose uid was altered, fires no schedule", async () => {
  calendarPageBooked(BOOKING, NOW);
  assert.equal(await bookedPageLoad(NOW + 31 * MINUTE), null, "31 minutes later");
  assert.deepEqual(win.dataLayer, []);

  for (const uid of ["bk uid 1", "x".repeat(200), "", "bk_uid_1&event=schedule"]) {
    session.set(BOOKING_HANDOFF_KEY, JSON.stringify({ ...BOOKING, uid, at: NOW }));
    assert.equal(await bookedPageLoad(NOW), null, JSON.stringify(uid.slice(0, 24)));
  }
  session.set(BOOKING_HANDOFF_KEY, "{not json");
  assert.equal(await bookedPageLoad(NOW), null);
  assert.deepEqual(win.dataLayer, [], "nothing was pushed for any of them");
  assert.equal(local.size, 0, "and no claim was spent");
});

test("BLOCKED where sessionStorage is refused: no browser schedule; the server Schedule carries the same id", async () => {
  // The calendar page cannot store it, so the booked page has nothing to read.
  assert.equal(writeHandoff(THROWS, BOOKING, NOW), false);
  assert.equal(readHandoff(THROWS, NOW), null);
  assert.deepEqual(scheduleDecision({ handoff: null, alreadyClaimed: false }), { fire: false, reason: "no_handoff" });
  // The server builds the same id from the same uid, so the booking is
  // still counted once (lib/no-health-words.test.ts B4 pins that line).
  const cal = readFileSync(join(import.meta.dirname, "fee-schedule.ts"), "utf8");
  assert.match(cal, /const eventId = `schedule_\$\{uid\}`/);
});

test("BLOCKED: the server says no, or never decides: no schedule and no claim, so a later yes still fires once", async () => {
  calendarPageBooked(BOOKING, NOW);
  for (const answer of ["no", "later", 500]) {
    answers = [answer];
    await bookedPageLoad(NOW + 1000);
  }
  assert.deepEqual([win.dataLayer, local.size], [[], 0]);
  answers = ["later", "send"];
  await bookedPageLoad(NOW + 2000);
  await bookedPageLoad(NOW + 3000);
  assert.deepEqual(only("schedule").map((p) => p.event_id), [`schedule_${UID}`]);
});

test("the owner's own device still pushes owner_test, not schedule, for a handed-over booking", async () => {
  local.set(OWNER_DEVICE_MARKER, "1");
  assert.equal(A.ownerDevice(), true);
  calendarPageBooked(BOOKING, NOW);
  await bookedPageLoad(NOW + 1000);
  assert.equal(only("schedule").length, 0);
  assert.deepEqual(win.dataLayer, [{ event: "owner_test", of: "schedule" }]);
});

// ── Source: the pages do exactly the calls above, and nothing rides in an address ──
const root = (p: string) => join(import.meta.dirname, "..", p);
const BOOKED = readFileSync(root("app/booking-confirmed/page.tsx"), "utf8");
const CALENDAR = readFileSync(root("app/session-booked/page.tsx"), "utf8");
/** Code only, so a comment about the old address cannot fail or satisfy a check. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

test("the booked page takes the booking from the hand-off and reads nothing from its address", () => {
  const page = code(BOOKED);
  assert.match(page, /return readHandoff\(handoffStore\(\), Date\.now\(\)\);/);
  assert.match(page, /const \[handoff\] = useState\(readBookingHandoff\);/);
  assert.match(page, /const \{ uid, name, date, time \} = handoff \?\? NO_BOOKING;/);
  assert.doesNotMatch(page, /get\("uid"\)|get\("name"\)|get\("date"\)|get\("time"\)/);
  // (The page's one URLSearchParams builds the Google Calendar link; it reads nothing.)
  assert.doesNotMatch(page, /URLSearchParams\(\s*(?:window\.)?location|useSearchParams|searchParams|location\.hash/, "no part of the address is parsed");
  assert.equal([...page.matchAll(/location\.search/g)].length, 1, "the address's query is only tested for presence, to strip it");
  // An old link's query is still stripped, in the first render, and ignored.
  assert.match(page, /if \(window\.location\.search\) \{\s*try \{\s*history\.replaceState\(null, "", window\.location\.pathname\);/);
});

test("the booked page's Schedule block is the one tested above", () => {
  const BLOCK = [
    "    if (!scheduleFiredRef.current && uid) {",
    "      scheduleFiredRef.current = true;",
    "      void scheduleIsDue(uid).then((due) => {",
    "        if (!due) return;",
    "        const decision = scheduleDecision({ handoff, alreadyClaimed: !claimScheduleOnce(uid) });",
    "        if (decision.fire) {",
    "          trackSchedule(",
    "            decision.eventId,",
    '            name ? { first_name: name.split(" ")[0] } : undefined,',
    "          );",
    "        }",
    "      });",
    "    }",
  ].join("\n");
  assert.ok(BOOKED.includes(BLOCK), "the Schedule block was edited: update bookedPageLoad() in this file with it");
  assert.equal(BOOKED.split("trackSchedule(").length - 1, 1, "Schedule fires from exactly one call");
  assert.equal(BOOKED.split("claimScheduleOnce(").length - 1, 1, "and is claimed in exactly one place");
  // The id is built in one place, from the uid, with the prefix it always had.
  const lib = readFileSync(root("lib/booking-handoff.ts"), "utf8");
  assert.match(lib, /return \{ fire: true, eventId: `schedule_\$\{uid\}` \};/);
  assert.doesNotMatch(code(BOOKED), /schedule_\$\{|"schedule_"/, "the page builds no id of its own");
});

test("the calendar page hands the booking over in storage and opens a bare address", () => {
  const page = code(CALENDAR);
  assert.match(page, /writeHandoff\(handoffStore\(\), \{ uid, name, date, time \}, Date\.now\(\)\);\s*window\.location\.href = "\/booking-confirmed";/);
  assert.doesNotMatch(page, /\/booking-confirmed\?/, "no query on the way to the booked page");
  assert.equal([...page.matchAll(/window\.location\.(?:href|replace|assign)/g)].length, 2, "to the booked page, or back to her score when gated");
  assert.doesNotMatch(page, /params\.set\(/);
  assert.doesNotMatch(page, /fetch\("\/api\/booking"/, "the page posts nothing on a booking");
});

test("the calendar page reads no name, email or phone from its address", () => {
  const page = code(CALENDAR);
  for (const key of ["email", "customer_email", "phone", "customer_phone", "mobile", "name", "customer_name", "first_name"]) {
    assert.ok(!page.includes(`get("${key}")`), `get("${key}") is back`);
  }
  // What it does read from the address, through idsToAsk: the lead id and the order id.
  assert.match(page, /idsToAsk\(bookingLinkParams\(handoffStore\(\)\), stored\)/);
  const ids = code(readFileSync(root("lib/session-booked-view.ts"), "utf8"));
  const read = [...(page + ids.slice(ids.indexOf("export function idsToAsk("), ids.indexOf("export function savedDetailsAreHers("))).matchAll(/\.get\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(read)].sort(), ["leadId", "orderId", "order_id"]);
});

// ── BK-04 step 7: built only after the owner's check of the payment links' return URLs (OWN-21) ──
test.todo("BK-04 step 7 (after OWN-21): no file imports /api/verify-payment, and /payment-success is a static page");
