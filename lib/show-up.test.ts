/**
 * The three timed show-up messages and the two reminder rules (lib/show-up.ts;
 * WA-02, BK-03, WA-09). No test here reaches Meta, WhatsApp, Google or
 * Cal.com: sends, switches and Cal.com bookings are fakes, D1 is node:sqlite,
 * and every name, number and address is made up.
 *
 * Each switch is tested both ways (off: nothing is sent and nothing is
 * claimed; on: exactly one, once per booking, never twice across polls).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { CALL_HEADER, parseCallRows } from "./crm-calls.ts";
import { claimKind, PRECALL_CLAIMS_DDL } from "./precall-story.ts";
import { formatSessionTimeIST, phoneKey, type CallReminderCalGate, type CallReminderCandidate, type SendOutcome } from "./reminder-plan.ts";
import { defaultFlags, setFlag } from "./automation-flags.ts";
import { allModesOff, MODE_DEFAULTS, type Modes } from "./send-modes.ts";
import { UTILITY_TEMPLATES } from "./wa-optout.ts";
import { SESSION_BOOKED_BASE } from "./waiting-nudge.ts";
import { BOOKING_V3_CONFIRM_BUTTON, isTemplateConfigError } from "./whatsapp.ts";
import {
  BOOKING_CLAIMS_KIND_AT_INDEX_SQL,
  bookingForSlot,
  callStartsWithin,
  dropFreshBookings,
  dropLateOneHour,
  FRESH_BOOKING_MS,
  inMorningOfWindow,
  isFreshBooking,
  callOutcomesFrom,
  noShowCasesForOwner,
  pastFreeCalls,
  MORNING_OF_KIND,
  MORNING_OF_TEMPLATE,
  NOSHOW_MARKED_KIND,
  NOSHOW_REBOOK_KIND,
  NOSHOW_REBOOK_TEMPLATE,
  planMorningOf,
  planNoShowRebooks,
  planStarting10m,
  prepareShowUp,
  readNoShowMarks,
  recordNoShowMark,
  runShowUpStage,
  sendDidNotGo,
  settleShowUpOptOut,
  SHOW_UP_STAGES,
  showUpBookings,
  showUpDryRun,
  showUpSendKind,
  showUpSends,
  STARTING_10M_KIND,
  STARTING_10M_TEMPLATE,
  type ShowUpRun,
  type ShowUpSend,
} from "./show-up.ts";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IST = 330 * MIN;
/** An instant on Thu 10 Dec 2026 by its Indian clock time. */
const ist = (h: number, m = 0, dayOffset = 0) => Date.UTC(2026, 11, 10 + dayOffset, h, m) - IST;
const iso = (t: number) => new Date(t).toISOString();

const MEET = "https://meet.google.com/abc-defg-hij";
const OWNER_EMAILS = ["owner-test@example.com"];
const COLS = { name: 0, phone: 1, sessionDate: 2, sessionTime: 3, bookingStatus: 4, email: 5 };
const LEAD_ID_COL = 6;

type Person = {
  uid: string;
  phone: string;
  at: number;
  name?: string;
  email?: string;
  /** When she booked. Default: two days before `at`. */
  created?: number | null;
  meet?: boolean;
  status?: string;
  leadId?: string;
};

const lead = (n: number, at: number, o: Partial<Person> = {}): Person => ({
  uid: `booking-uid-${n}`,
  phone: `900000000${n}`,
  at,
  name: `Lead${n} Demo`,
  email: `lead${n}@example.com`,
  leadId: `lead-id-${n}`,
  ...o,
});

function rowOf(p: Person): string[] {
  const local = new Date(p.at + IST).toISOString();
  return [p.name ?? "", p.phone, local.slice(0, 10), local.slice(11, 16), "", p.email ?? "", p.leadId ?? ""];
}

function rawOf(p: Person) {
  const created = p.created === undefined ? p.at - 2 * DAY : p.created;
  return {
    uid: p.uid,
    status: p.status ?? "accepted",
    start: iso(p.at),
    eventType: { slug: "60min" },
    attendees: [{ name: p.name ?? "", email: p.email ?? "", phoneNumber: `+91${p.phone}` }],
    ...(created === null ? {} : { createdAt: iso(created) }),
    ...(p.meet === false ? {} : { location: MEET }),
  };
}

const isLive = (p: Person) => (p.status ?? "accepted") === "accepted";

function gateOf(people: Person[]): CallReminderCalGate {
  const activeStarts = new Map<string, number[]>();
  const cancelled = new Set<string>();
  for (const p of people) {
    for (const key of [phoneKey(p.phone), (p.email ?? "").toLowerCase()].filter(Boolean)) {
      if (isLive(p)) activeStarts.set(key, [...(activeStarts.get(key) ?? []), p.at]);
      else cancelled.add(key);
    }
  }
  return { activeStarts, cancelled };
}

const candidateOf = (p: Person, rowNumber: number, now: number): CallReminderCandidate => ({
  rowNumber,
  name: p.name ?? "",
  phone: p.phone,
  sessionAt: p.at,
  hoursUntil: (p.at - now) / HOUR,
});

const modesOf = (o: Partial<Modes> = {}): Modes => ({ ...allModesOff(), ...o });

// ── node:sqlite as D1 ────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(opts: { table?: boolean } = {}) {
  const specifier = "node:sqlite";
  const mod = (await import(specifier)) as { DatabaseSync: new (path: string) => SqliteDb };
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.table !== false) for (const sql of PRECALL_CLAIMS_DDL) sqlite.exec(sql);
  const counts = { statements: 0 };
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        counts.statements++;
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        counts.statements++;
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        counts.statements++;
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    } as D1PreparedStatement;
    return stmt;
  };
  const db = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  } as unknown as D1Database;
  const claims = (kind?: string) =>
    sqlite
      .prepare(kind ? "SELECT uid, kind, at FROM booking_claims WHERE kind = ? ORDER BY uid" : "SELECT uid, kind, at FROM booking_claims ORDER BY kind, uid")
      .all(...(kind ? [kind] : []))
      .map(plain) as { uid: string; kind: string; at: number }[];
  return { db, sqlite, claims, counts };
}

// ── Harness: one poll ────────────────────────────────────────────────────────

type World = {
  now: number;
  people: Person[];
  modes?: Partial<Modes>;
  db?: D1Database | null;
  dryRun?: boolean;
  call24?: Person[];
  call1?: Person[];
  ownerAlertPhone?: string;
  calDown?: boolean;
  /** show_up_templates_approved. Default: on. */
  approved?: boolean;
  /** Read show_up_templates_approved from `db` (lib/automation-flags) instead. */
  realFlags?: boolean;
  /** What lib/fathom-health answers. Default: not healthy (its placeholder). */
  healthy?: boolean;
  /** The Calls tab as booking uid → attended. Default: not wired. Null: unreadable. */
  outcomes?: ReadonlyMap<string, boolean> | null;
  spy?: { healthReads: number; outcomeReads: number };
};

async function plan(w: World, spy: { modeReads?: number } = {}): Promise<ShowUpRun> {
  const rows = w.people.map(rowOf);
  const rowNumber = (p: Person) => w.people.indexOf(p) + 2;
  const live = w.people.filter(isLive);
  return prepareShowUp(
    {
      rows,
      cols: COLS,
      leadIdCol: LEAD_ID_COL,
      now: w.now,
      dryRun: !!w.dryRun,
      gate: w.calDown ? null : gateOf(w.people),
      raw: w.calDown ? null : w.people.map(rawOf),
      activePhones: w.calDown ? null : new Set(live.filter((p) => p.at > w.now).map((p) => phoneKey(p.phone))),
      call24: (w.call24 ?? []).map((p) => candidateOf(p, rowNumber(p), w.now)),
      call1: (w.call1 ?? []).map((p) => candidateOf(p, rowNumber(p), w.now)),
    },
    {
      readModes: async () => {
        spy.modeReads = (spy.modeReads ?? 0) + 1;
        return modesOf(w.modes);
      },
      db: async () => w.db ?? null,
      // realFlags: the flag is read from `db`, as on the worker.
      ...(w.realFlags ? {} : { readFlags: async () => ({ ...defaultFlags(), show_up_templates_approved: w.approved ?? true }) }),
      fathomHealthy: async () => {
        if (w.spy) w.spy.healthReads++;
        return w.healthy ?? false;
      },
      ...(w.outcomes === undefined
        ? {}
        : {
            readCallOutcomes: async () => {
              if (w.spy) w.spy.outcomeReads++;
              return w.outcomes ?? null;
            },
          }),
      ownerAlertPhone: w.ownerAlertPhone ?? "",
      ownerEmails: OWNER_EMAILS,
      warn: () => {},
    },
  );
}

function sender(outcome: (s: ShowUpSend) => SendOutcome = () => ({ sent: true, messageId: "wamid.made-up" })) {
  const sent: ShowUpSend[] = [];
  return {
    sent,
    send: async (s: ShowUpSend) => {
      sent.push(s);
      return outcome(s);
    },
  };
}

const budget = (n: number) => {
  let left = n;
  return () => left-- > 0;
};

const stageDeps = (db: D1Database | null, s: ReturnType<typeof sender>, takeSend: () => boolean = () => true) => ({
  takeSend,
  db: async () => db,
  send: s.send,
  isConfigError: isTemplateConfigError,
  log: () => {},
  warn: () => {},
});

/** One whole poll: plan, drop the opted-out, send the three stages in the route's order. */
async function poll(w: World, s: ReturnType<typeof sender>, optedOut: ReadonlySet<string> | null = new Set(), takeSend: () => boolean = () => true) {
  const run = settleShowUpOptOut(await plan(w), optedOut);
  const deps = stageDeps(w.db ?? null, s, takeSend);
  await runShowUpStage(run.starting10m, deps);
  await runShowUpStage(run.morningOf, deps);
  await runShowUpStage(run.noShow, deps);
  return run;
}

// ── Names, switches, words ───────────────────────────────────────────────────

test("the template names, the claim kinds and the switch each stage reads", () => {
  assert.equal(MORNING_OF_TEMPLATE, "call_morning_of_v1");
  assert.equal(STARTING_10M_TEMPLATE, "call_starting_10m_v1");
  assert.equal(NOSHOW_REBOOK_TEMPLATE, "noshow_rebook_v1");
  assert.deepEqual(SHOW_UP_STAGES, {
    starting_10m: { mode: "starting_10m", template: "call_starting_10m_v1", claimKind: "starting_10m" },
    morning_of: { mode: "morning_of", template: "call_morning_of_v1", claimKind: "morning_of" },
    noshow_rebook: { mode: "noshow_rebook", template: "noshow_rebook_v1", claimKind: "noshow_rebook" },
  });
  // Every stage's switch exists and starts on only-me.
  for (const stage of Object.values(SHOW_UP_STAGES)) assert.equal(MODE_DEFAULTS[stage.mode], "owner");
});

test("a new template is treated as marketing by the opt-out rule until it is on the Utility list", () => {
  for (const name of [MORNING_OF_TEMPLATE, STARTING_10M_TEMPLATE, NOSHOW_REBOOK_TEMPLATE]) {
    assert.equal(showUpSendKind(name), UTILITY_TEMPLATES.has(name) ? "booking" : "marketing");
  }
  assert.equal(showUpSendKind("call_reminder_1h_v3"), "booking");
  assert.equal(showUpSendKind("a_template_nobody_listed"), "marketing");
});

// ── Small pure pieces ────────────────────────────────────────────────────────

test("isFreshBooking: under six hours is fresh, over is not, and no time is not", () => {
  const now = ist(12);
  assert.equal(FRESH_BOOKING_MS, 6 * HOUR);
  assert.equal(isFreshBooking(now - (5 * HOUR + 59 * MIN), now), true);
  assert.equal(isFreshBooking(now - (6 * HOUR + MIN), now), false);
  assert.equal(isFreshBooking(now - 6 * HOUR, now), false);
  assert.equal(isFreshBooking(undefined, now), false);
  assert.equal(isFreshBooking(null, now), false);
  assert.equal(isFreshBooking(Number.NaN, now), false);
});

test("the morning-of window is 08:30 to 10:00 IST, both ends included", () => {
  assert.equal(inMorningOfWindow(ist(8, 29)), false);
  assert.equal(inMorningOfWindow(ist(8, 30)), true);
  assert.equal(inMorningOfWindow(ist(10, 0)), true);
  assert.equal(inMorningOfWindow(ist(10, 1)), false);
  assert.equal(inMorningOfWindow(ist(20, 30)), false);
});

test("bookingForSlot: her live booking at that slot, never a cancelled one, never another woman's", () => {
  const at = ist(19);
  const a = lead(1, at);
  const cancelled = lead(2, at, { status: "cancelled" });
  const bookings = showUpBookings([rawOf(a), rawOf(cancelled)]);
  assert.equal(bookingForSlot(bookings, a.phone, at)?.uid, a.uid);
  assert.equal(bookingForSlot(bookings, a.phone, at + HOUR), null, "another slot");
  assert.equal(bookingForSlot(bookings, cancelled.phone, at), null, "cancelled");
  assert.equal(bookingForSlot(bookings, "9000000009", at), null, "nobody's number");
  assert.equal(bookingForSlot(null, a.phone, at), null, "Cal.com not read");
  assert.equal(showUpBookings(null), null);
  // Two rows for one slot: the one that has a Meet link is the one used.
  const twin = showUpBookings([rawOf({ ...a, uid: "booking-uid-twin", meet: false }), rawOf(a)]);
  assert.equal(bookingForSlot(twin, a.phone, at)?.uid, a.uid);
});

test("callStartsWithin: only a live call that has not started and is this near", () => {
  const now = ist(18, 45);
  assert.equal(callStartsWithin(gateOf([lead(1, now + 15 * MIN)]), now, 15), true);
  assert.equal(callStartsWithin(gateOf([lead(1, now + 16 * MIN)]), now, 15), false);
  assert.equal(callStartsWithin(gateOf([lead(1, now - MIN)]), now, 15), false);
  assert.equal(callStartsWithin(gateOf([lead(1, now + 5 * MIN, { status: "cancelled" })]), now, 15), false);
  assert.equal(callStartsWithin(null, now, 15), false);
});

// ── BK-03: the 24-hour reminder and a fresh booking ──────────────────────────

test("BK-03 both ways: a booking under six hours old gets no 24-hour reminder yet, an older one does", () => {
  const now = ist(20);
  const at = ist(17, 0, 1);
  const fresh = lead(1, at, { created: now - 10 * MIN });
  const old = lead(2, at, { created: now - 7 * HOUR });
  const unknownAge = lead(3, at, { created: null });
  const bookings = showUpBookings([fresh, old, unknownAge].map(rawOf));
  const candidates = [fresh, old, unknownAge].map((p, i) => candidateOf(p, i + 2, now));
  const r = dropFreshBookings(candidates, bookings, now);
  assert.deepEqual(r.keep.map((c) => c.phone), [old.phone, unknownAge.phone]);
  assert.equal(r.dropped, 1);
  // Cal.com not read: nobody is dropped, a reminder matters more.
  assert.equal(dropFreshBookings(candidates, null, now).keep.length, 3);
});

test("BK-03 in a poll: the fresh booking leaves the 24-hour list and is counted; six hours on it is back", async () => {
  const booked = ist(20);
  const p = lead(1, ist(17, 0, 1), { created: booked });
  const early = await plan({ now: booked + 10 * MIN, people: [p], call24: [p] });
  assert.equal(early.call24.length, 0);
  assert.equal(early.summary.freshBooking, 1);
  assert.equal(showUpDryRun(early, booked + 10 * MIN).showUpSkipped.freshBooking, 1);
  const later = await plan({ now: booked + 6 * HOUR + MIN, people: [p], call24: [p] });
  assert.equal(later.call24.length, 1);
  assert.equal(later.summary.freshBooking, 0);
});

// ── The morning-of message: planning ─────────────────────────────────────────

test("planMorningOf: 08:30 to 10:00 on the day of the call, two hours or more ahead, not a fresh booking", () => {
  const evening = lead(1, ist(19));
  const bookings = showUpBookings([rawOf(evening)]);
  const at = (now: number, p: Person = evening, b = bookings) => planMorningOf({ candidates: [candidateOf(p, 2, now)], bookings: b, now });

  assert.equal(at(ist(8, 29)).sends.length, 0);
  assert.equal(at(ist(8, 29)).skipped.outsideWindow, 1);
  assert.equal(at(ist(8, 30)).sends.length, 1);
  assert.equal(at(ist(8, 30)).sends[0].booking.uid, evening.uid);
  assert.equal(at(ist(10, 0)).sends.length, 1);
  assert.equal(at(ist(10, 1)).sends.length, 0);

  // A call tomorrow is not "today".
  const tomorrow = lead(2, ist(9, 0, 1));
  assert.equal(at(ist(9), tomorrow, showUpBookings([rawOf(tomorrow)])).skipped.notToday, 1);

  // A call 1 hour 50 minutes away is too near.
  const near = lead(3, ist(10, 50));
  assert.equal(at(ist(9), near, showUpBookings([rawOf(near)])).skipped.tooSoon, 1);
  // Exactly two hours away still goes.
  const twoHours = lead(4, ist(11));
  assert.equal(at(ist(9), twoHours, showUpBookings([rawOf(twoHours)])).sends.length, 1);

  // Booked under six hours ago: she has just had the confirmation.
  const justBooked = lead(5, ist(19), { created: ist(7) });
  assert.equal(at(ist(9), justBooked, showUpBookings([rawOf(justBooked)])).skipped.freshBooking, 1);
  // Booked yesterday for 19:00 today: sent.
  const yesterday = lead(6, ist(19), { created: ist(15, 0, -1) });
  assert.equal(at(ist(9), yesterday, showUpBookings([rawOf(yesterday)])).sends.length, 1);

  // No Cal.com booking to take the uid from: no message.
  assert.equal(at(ist(9), evening, []).skipped.noUid, 1);
  assert.equal(at(ist(9), evening, null).skipped.noUid, 1);
});

// ── The 10-minute message: planning ──────────────────────────────────────────

test("planStarting10m: more than 4 and at most 15 minutes before, and only with a Meet link", () => {
  const call = ist(19);
  const p = lead(1, call);
  const at = (minutesBefore: number, q: Person = p) =>
    planStarting10m({ candidates: [candidateOf(q, 2, call - minutesBefore * MIN)], bookings: showUpBookings([rawOf(q)]), now: call - minutesBefore * MIN });
  assert.equal(at(16).sends.length, 0);
  assert.equal(at(16).skipped.notInWindow, 1);
  assert.equal(at(15).sends.length, 1);
  assert.equal(at(10).sends.length, 1);
  assert.equal(at(5).sends.length, 1);
  assert.equal(at(4).sends.length, 0);
  assert.equal(at(0).sends.length, 0);
  assert.equal(at(-5).sends.length, 0, "after the start");
  const noLink = at(10, lead(2, call, { meet: false }));
  assert.equal(noLink.sends.length, 0);
  assert.equal(noLink.skipped.noMeetLink, 1);
});

// ── The switches, both ways ──────────────────────────────────────────────────

test("morning_of OFF: nothing is planned, nothing is sent and nothing is claimed", async () => {
  const d = await openDb();
  const s = sender();
  const run = await poll({ now: ist(9), people: [lead(1, ist(19))], modes: { morning_of: "off" }, db: d.db }, s);
  assert.equal(showUpSends(run).length, 0);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
});

test("morning_of ON: she gets exactly one, with her first name and her slot time, and a second poll sends nothing", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(19), { name: "Asha Demo" });
  const w = { now: ist(9), people: [p], modes: { morning_of: "on" as const }, db: d.db };
  const first = await poll(w, s);
  assert.equal(first.summary.morningOf.toSend, 1);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].template, "call_morning_of_v1");
  assert.equal(s.sent[0].phone, p.phone);
  assert.deepEqual(s.sent[0].params, ["Asha", formatSessionTimeIST(p.at)]);
  assert.doesNotMatch(s.sent[0].params[1], /IST/, "the template's own words say IST");
  assert.equal(s.sent[0].buttonParam, undefined);
  assert.deepEqual(d.claims().map((c) => [c.uid, c.kind]), [[p.uid, MORNING_OF_KIND]]);

  // Five minutes later, and again: the booking already had it.
  const second = await poll({ ...w, now: ist(9, 5) }, s);
  assert.equal(second.summary.morningOf.alreadySent, 1);
  assert.equal(second.morningOf.length, 0);
  await poll({ ...w, now: ist(9, 10) }, s);
  assert.equal(s.sent.length, 1);
});

test("morning_of on only-me: a lead gets nothing and nothing is claimed; his test booking gets one", async () => {
  const d = await openDb();
  const s = sender();
  const real = lead(1, ist(19));
  const his = lead(2, ist(18), { email: OWNER_EMAILS[0], name: "Trial Booking" });
  const run = await poll({ now: ist(9), people: [real, his], modes: { morning_of: "owner" }, db: d.db }, s);
  assert.equal(run.summary.morningOf.modeOff, 1);
  assert.deepEqual(s.sent.map((x) => x.phone), [his.phone]);
  assert.deepEqual(d.claims().map((c) => c.uid), [his.uid]);
});

test("starting_10m OFF: nothing is sent, nothing is claimed, and the 1-hour reminder is left alone", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(19));
  const run = await poll({ now: ist(18, 50), people: [p], modes: { starting_10m: "off" }, db: d.db, call1: [p] }, s);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
  assert.equal(run.call1.length, 1, "the 1-hour reminder still goes");
  assert.equal(run.summary.late1h, 0);
});

test("starting_10m ON: she gets exactly one with her Meet link, once per booking across polls", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(19), { name: "Asha Demo" });
  const w = { now: ist(18, 46), people: [p], modes: { starting_10m: "on" as const }, db: d.db };
  await poll(w, s);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].template, "call_starting_10m_v1");
  assert.deepEqual(s.sent[0].params, ["Asha", MEET]);
  assert.deepEqual(d.claims().map((c) => [c.uid, c.kind]), [[p.uid, STARTING_10M_KIND]]);
  const second = await poll({ ...w, now: ist(18, 51) }, s);
  assert.equal(second.summary.starting10m.alreadySent, 1);
  await poll({ ...w, now: ist(18, 55) }, s);
  assert.equal(s.sent.length, 1);
});

test("starting_10m: 16 minutes before is too early, 4 minutes before is too late, no Meet link is counted", async () => {
  const s = sender();
  const d = await openDb();
  const p = lead(1, ist(19));
  const on = { modes: { starting_10m: "on" as const }, db: d.db };
  assert.equal((await poll({ now: ist(18, 44), people: [p], ...on }, s)).starting10m.length, 0);
  assert.equal((await poll({ now: ist(18, 56), people: [p], ...on }, s)).starting10m.length, 0);
  const noLink = await poll({ now: ist(18, 50), people: [lead(2, ist(19), { meet: false })], ...on }, s);
  assert.equal(noLink.summary.starting10m.noMeetLink, 1);
  assert.equal(showUpDryRun(noLink, ist(18, 50)).showUpSkipped.noMeetLink, 1);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
});

test("a cancelled booking, or one moved to another time, gets neither message", async () => {
  const d = await openDb();
  const s = sender();
  const on = { modes: { morning_of: "on" as const, starting_10m: "on" as const }, db: d.db };
  // Cancelled in Cal.com; her sheet row still shows the slot.
  const cancelled = lead(1, ist(19), { status: "cancelled" });
  await poll({ now: ist(9), people: [cancelled], ...on }, s);
  await poll({ now: ist(18, 50), people: [cancelled], ...on }, s);
  // Moved: the row shows the old slot, Cal.com has the old one cancelled and a new one tomorrow.
  const old = lead(2, ist(19), { status: "cancelled" });
  const moved = { ...lead(2, ist(19, 0, 1)), uid: "booking-uid-moved" };
  const rows = [rowOf(old)];
  const raw = [rawOf(old), rawOf(moved)];
  for (const now of [ist(9), ist(18, 50)]) {
    const run = await prepareShowUp(
      { rows, cols: COLS, leadIdCol: LEAD_ID_COL, now, dryRun: false, gate: gateOf([old, moved]), raw, activePhones: new Set([phoneKey(moved.phone)]), call24: [], call1: [] },
      { readModes: async () => modesOf(on.modes), db: async () => d.db, ownerEmails: OWNER_EMAILS },
    );
    assert.equal(showUpSends(run).length, 0);
  }
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
});

test("Cal.com not readable: no show-up message at all", async () => {
  const d = await openDb();
  const s = sender();
  const on = { modes: { morning_of: "on" as const, starting_10m: "on" as const, noshow_rebook: "on" as const }, db: d.db };
  await recordNoShowMark({ uid: "booking-uid-1", attended: false, occurredAt: iso(ist(10)) }, { db: async () => d.db });
  await poll({ now: ist(9), people: [lead(1, ist(19))], calDown: true, ...on }, s);
  await poll({ now: ist(13), people: [lead(1, ist(10))], calDown: true, ...on }, s);
  assert.equal(s.sent.length, 0);
});

test("a switch that cannot be read counts as off; a read that throws plans nothing and keeps the reminders", async () => {
  const d = await openDb();
  const p = lead(1, ist(19));
  // lib/send-modes readModes answers all-off when D1 cannot be read.
  const off = await plan({ now: ist(9), people: [p], db: d.db });
  assert.equal(showUpSends(off).length, 0);
  const late = lead(2, ist(9, 10));
  const thrown = await prepareShowUp(
    { rows: [rowOf(late)], cols: COLS, leadIdCol: LEAD_ID_COL, now: ist(9), dryRun: false, gate: gateOf([late]), raw: [rawOf(late)], activePhones: new Set(), call24: [], call1: [candidateOf(late, 2, ist(9))] },
    {
      readModes: async () => {
        throw new Error("made-up failure");
      },
      db: async () => d.db,
      warn: () => {},
    },
  );
  assert.equal(showUpSends(thrown).length, 0);
  assert.equal(thrown.call1.length, 1);
  assert.deepEqual(d.claims(), []);
});

test("nothing can be due at night: the switches are not even read", async () => {
  const spy: { modeReads?: number } = {};
  const d = await openDb();
  const run = await plan({ now: ist(23, 30), people: [lead(1, ist(19, 0, 1))], modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" }, db: d.db }, spy);
  assert.equal(spy.modeReads ?? 0, 0);
  assert.equal(run.summary.modes, null);
  assert.equal(d.counts.statements, 0);
});

// ── WA-09: the 1-hour reminder with under 20 minutes left ────────────────────

test("the late 1-hour rule both ways: 15 minutes left and covered, the 1-hour is not planned; switch off, it is", async () => {
  const d = await openDb();
  const p = lead(1, ist(19));
  const now = ist(18, 45);
  const on = await plan({ now, people: [p], modes: { starting_10m: "on" }, db: d.db, call1: [p] });
  assert.equal(on.call1.length, 0);
  assert.equal(on.summary.late1h, 1);
  assert.equal(on.starting10m.length, 1, "the 10-minute message carries the link instead");

  const off = await plan({ now, people: [p], modes: { starting_10m: "off" }, db: d.db, call1: [p] });
  assert.equal(off.call1.length, 1);
  assert.equal(off.starting10m.length, 0);

  // Only-me and she is a lead: the 10-minute message will not reach her, so the 1-hour stays.
  const owner = await plan({ now, people: [p], modes: { starting_10m: "owner" }, db: d.db, call1: [p] });
  assert.equal(owner.call1.length, 1);
  assert.equal(owner.starting10m.length, 0);
});

test("dropLateOneHour: 20 minutes or more left is kept; no Meet link is kept", () => {
  const now = ist(18);
  const twenty = lead(1, now + 20 * MIN);
  const nineteen = lead(2, now + 19 * MIN);
  const noLink = lead(3, now + 10 * MIN, { meet: false });
  const bookings = showUpBookings([twenty, nineteen, noLink].map(rawOf));
  const r = dropLateOneHour([twenty, nineteen, noLink].map((p, i) => candidateOf(p, i + 2, now)), { bookings, now, covers: () => true });
  assert.deepEqual(r.keep.map((c) => c.phone), [twenty.phone, noLink.phone]);
  assert.equal(r.dropped, 1);
});

// ── STOP, and his own alert number ───────────────────────────────────────────

test("a number that replied STOP gets none of the three; an unreadable list holds them while the templates are not on the Utility list", async () => {
  const d = await openDb();
  const now = ist(9);
  const morning = lead(1, ist(19));
  const soon = lead(2, ist(9, 10));
  const missed = lead(3, ist(6, 30));
  await recordNoShowMark({ uid: missed.uid, attended: false, occurredAt: iso(missed.at) }, { db: async () => d.db });
  const w = { now, people: [morning, soon, missed], modes: { morning_of: "on" as const, starting_10m: "on" as const, noshow_rebook: "on" as const }, db: d.db };

  const before = await plan(w);
  assert.deepEqual([before.starting10m.length, before.morningOf.length, before.noShow.length], [1, 1, 1]);

  // His do-not-message list unreadable: the same hold as for an unreadable STOP list.
  const unreadOff = settleShowUpOptOut(await plan(w), new Set(), true);
  for (const [sends, counts, template] of [
    [unreadOff.starting10m, unreadOff.summary.starting10m, STARTING_10M_TEMPLATE],
    [unreadOff.morningOf, unreadOff.summary.morningOf, MORNING_OF_TEMPLATE],
    [unreadOff.noShow, unreadOff.summary.noShow, NOSHOW_REBOOK_TEMPLATE],
  ] as const) {
    assert.deepEqual([sends.length, counts.held], showUpSendKind(template) === "marketing" ? [0, 1] : [1, 0], template);
  }

  const s = sender();
  const stopped = await poll(w, s, new Set([morning, soon, missed].map((p) => phoneKey(p.phone))));
  assert.equal(showUpSends(stopped).length, 0);
  assert.deepEqual([stopped.summary.starting10m.optedOut, stopped.summary.morningOf.optedOut, stopped.summary.noShow.optedOut], [1, 1, 1]);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND), []);
  assert.deepEqual(d.claims(MORNING_OF_KIND), []);

  // The other way: nobody on the list, all three go.
  const free = sender();
  await poll(w, free, new Set());
  assert.equal(free.sent.length, 3);

  // The list could not be read: a template not yet on the Utility list is held.
  const d2 = await openDb();
  await recordNoShowMark({ uid: missed.uid, attended: false, occurredAt: iso(missed.at) }, { db: async () => d2.db });
  const unread = sender();
  const held = await poll({ ...w, db: d2.db }, unread, null);
  for (const [stage, list, counts] of [
    ["starting_10m", held.starting10m, held.summary.starting10m],
    ["morning_of", held.morningOf, held.summary.morningOf],
    ["noshow_rebook", held.noShow, held.summary.noShow],
  ] as const) {
    const marketing = showUpSendKind(SHOW_UP_STAGES[stage].template) === "marketing";
    assert.equal(list.length, marketing ? 0 : 1, stage);
    assert.equal(counts.held, marketing ? 1 : 0, stage);
  }
});

test("his own alert number is never messaged as a lead", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(19));
  const run = await poll({ now: ist(9), people: [p], modes: { morning_of: "on" }, db: d.db, ownerAlertPhone: `91${p.phone}` }, s);
  assert.equal(run.summary.morningOf.ownerNumber, 1);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
  // Another number as the alert number: she gets hers.
  await poll({ now: ist(9), people: [p], modes: { morning_of: "on" }, db: d.db, ownerAlertPhone: "919000000009" }, s);
  assert.equal(s.sent.length, 1);
});

// ── The no-show rebook ───────────────────────────────────────────────────────

const noShowWorld = (now: number, people: Person[], db: D1Database, mode: "off" | "owner" | "on" = "on") => ({
  now,
  people,
  modes: { noshow_rebook: mode },
  db,
});
const markNoShow = (db: D1Database, p: Person) => recordNoShowMark({ uid: p.uid, attended: false, occurredAt: iso(p.at) }, { db: async () => db });

test("noshow_rebook OFF: a marked no-show gets nothing and nothing is claimed", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(10));
  assert.equal(await markNoShow(d.db, p), "marked");
  const run = await poll(noShowWorld(ist(12, 30), [p], d.db, "off"), s);
  assert.equal(run.noShow.length, 0);
  assert.equal(run.summary.noShow.marks, null, "the marks are not even read");
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND), []);
});

test("noshow_rebook ON: two hours after the slot she gets exactly one, with her lead id on the button, and never a second", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(10), { name: "Asha Demo" });
  await markNoShow(d.db, p);

  // 1 hour 59 minutes after the slot: not yet.
  await poll(noShowWorld(ist(11, 59), [p], d.db), s);
  assert.equal(s.sent.length, 0);

  const run = await poll(noShowWorld(ist(12), [p], d.db), s);
  assert.equal(run.summary.noShow.marks, 1);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].template, "noshow_rebook_v1");
  assert.deepEqual(s.sent[0].params, ["Asha"]);
  assert.equal(s.sent[0].buttonParam, p.leadId);
  assert.equal(s.sent[0].phone, p.phone);
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND).map((c) => c.uid), [p.uid]);

  for (const now of [ist(12, 5), ist(15), ist(9, 0, 1)]) await poll(noShowWorld(now, [p], d.db), s);
  assert.equal(s.sent.length, 1);
});

test("noshow_rebook on only-me: a lead gets nothing; his own test booking gets one", async () => {
  const d = await openDb();
  const s = sender();
  const real = lead(1, ist(10));
  const his = lead(2, ist(10), { email: OWNER_EMAILS[0] });
  await markNoShow(d.db, real);
  await markNoShow(d.db, his);
  const run = await poll(noShowWorld(ist(13), [real, his], d.db, "owner"), s);
  assert.equal(run.summary.noShow.modeOff, 1);
  assert.deepEqual(s.sent.map((x) => x.phone), [his.phone]);
  // With the switch on for everyone, his test booking is left out.
  const d2 = await openDb();
  await markNoShow(d2.db, his);
  const s2 = sender();
  const on = await poll(noShowWorld(ist(13), [his], d2.db, "on"), s2);
  assert.equal(on.summary.noShow.testIdentity, 1);
  assert.equal(s2.sent.length, 0);
});

test("no-show: 25 hours after the slot is too late", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(10));
  await markNoShow(d.db, p);
  const run = await poll(noShowWorld(ist(11, 0, 1), [p], d.db), s);
  assert.equal(run.summary.noShow.marks, 0);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(await readNoShowMarks(d.db, ist(10) + 24 * HOUR), [{ uid: p.uid, slotMs: p.at }], "24 hours exactly is still inside");
});

test("no-show: marking the call as joined before it goes cancels it", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(10));
  await markNoShow(d.db, p);
  assert.equal(await recordNoShowMark({ uid: p.uid, attended: true, occurredAt: iso(p.at) }, { db: async () => d.db }), "cleared");
  assert.deepEqual(d.claims(NOSHOW_MARKED_KIND), []);
  await poll(noShowWorld(ist(13), [p], d.db), s);
  assert.equal(s.sent.length, 0);
});

test("no-show: she already has a new call, or the booking was cancelled, or she has no lead id: nothing", async () => {
  const s = sender();
  // Rebooked: a live call is coming on her number.
  const d1 = await openDb();
  const missed = lead(1, ist(10));
  await markNoShow(d1.db, missed);
  const next = { ...lead(1, ist(18, 0, 1)), uid: "booking-uid-next" };
  const rebooked = await poll(noShowWorld(ist(13), [missed, next], d1.db), s);
  assert.equal(rebooked.summary.noShow.rebooked, 1);

  // The marked booking is cancelled in Cal.com.
  const d2 = await openDb();
  const cancelled = lead(2, ist(10), { status: "cancelled" });
  await markNoShow(d2.db, cancelled);
  assert.equal((await poll(noShowWorld(ist(13), [cancelled], d2.db), s)).summary.noShow.notLive, 1);

  // No lead id on her row: the button would have nowhere to go.
  const d3 = await openDb();
  const noId = lead(3, ist(10), { leadId: "" });
  await markNoShow(d3.db, noId);
  assert.equal((await poll(noShowWorld(ist(13), [noId], d3.db), s)).summary.noShow.noLeadId, 1);

  // Cal.com does not list the booking at all.
  const d4 = await openDb();
  await markNoShow(d4.db, lead(4, ist(10)));
  assert.equal((await poll(noShowWorld(ist(13), [], d4.db), s)).summary.noShow.noBooking, 1);

  assert.equal(s.sent.length, 0);
  for (const d of [d1, d2, d3, d4]) assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND), []);
});

test("no-show: due at 21:30 IST it waits, and goes at 09:00 the next morning", async () => {
  const d = await openDb();
  const s = sender();
  const p = lead(1, ist(19));
  await markNoShow(d.db, p);
  const night = await poll(noShowWorld(ist(21, 30), [p], d.db), s);
  assert.equal(night.noShow.length, 0);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND), [], "nothing claimed while it waits");
  // A dry run at night shows why.
  const dry = await plan({ ...noShowWorld(ist(21, 30), [p], d.db), dryRun: true });
  assert.equal(dry.summary.noShow.outsideHours, 1);
  await poll(noShowWorld(ist(9, 0, 1), [p], d.db), s);
  assert.equal(s.sent.length, 1);
});

test("planNoShowRebooks: the time window, sending hours, and the newest row that has a lead id", () => {
  const p = lead(1, ist(10));
  const bookings = showUpBookings([rawOf(p)]);
  const rows = [rowOf({ ...p, leadId: "lead-id-old" }), rowOf({ ...p, leadId: "lead-id-new" }), rowOf({ ...p, leadId: "" })];
  const at = (now: number, civilHour = true) =>
    planNoShowRebooks({ marks: [{ uid: p.uid, slotMs: p.at }], bookings, rows, cols: { leadId: LEAD_ID_COL, name: 0, phone: 1 }, activePhones: new Set(), now, civilHour });
  assert.equal(at(p.at + 2 * HOUR - MIN).skipped.notDue, 1);
  assert.equal(at(p.at + 2 * HOUR).sends.length, 1);
  assert.equal(at(p.at + 2 * HOUR).sends[0].leadId, "lead-id-new");
  assert.equal(at(p.at + 2 * HOUR).sends[0].rowNumber, 3);
  assert.equal(at(p.at + 24 * HOUR).sends.length, 1);
  assert.equal(at(p.at + 24 * HOUR + MIN).skipped.notDue, 1);
  assert.equal(at(p.at + 3 * HOUR, false).skipped.outsideHours, 1);
});

test("recordNoShowMark: the row holds the slot start, once; a call time that cannot be read stores nothing", async () => {
  const d = await openDb({ table: false });
  const dbOf = { db: async () => d.db };
  const slot = ist(10);
  assert.equal(await recordNoShowMark({ uid: "booking-uid-1", attended: false, occurredAt: iso(slot) }, dbOf), "marked");
  assert.equal(await recordNoShowMark({ uid: "booking-uid-1", attended: false, occurredAt: iso(slot) }, dbOf), "already");
  assert.deepEqual(d.claims(), [{ uid: "booking-uid-1", kind: NOSHOW_MARKED_KIND, at: slot }]);
  assert.equal(await recordNoShowMark({ uid: "booking-uid-2", attended: false, occurredAt: "not a time" }, dbOf), "no_slot");
  assert.equal(await recordNoShowMark({ uid: "booking-uid-2", attended: false, occurredAt: null }, dbOf), "no_slot");
  assert.equal(await recordNoShowMark({ uid: "", attended: false, occurredAt: iso(slot) }, dbOf), "no_ledger");
  assert.equal(await recordNoShowMark({ uid: "booking-uid-3", attended: false, occurredAt: iso(slot) }, { db: async () => null }), "no_ledger");
  assert.equal(d.claims().length, 1);
  // The index the poll's read uses was created with the first mark.
  const index = d.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_booking_claims_kind_at'").get();
  assert.ok(index);
});

test("the lazy index and migrations/0029 are the same statement", () => {
  const norm = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/;\s*$/, "").trim();
  const migration = src("migrations/0029_booking_claims_kind_at.sql");
  assert.equal(norm(migration), norm(BOOKING_CLAIMS_KIND_AT_INDEX_SQL));
  assert.match(migration, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

// ── The rebook without his mark: Fathom healthy, no sign she attended ────────

/** A call 10:00 IST that he did not mark, seen 2.5 hours later. */
const fathomWorld = (db: D1Database, o: Partial<World> = {}): World => ({
  now: ist(12, 30),
  people: [lead(1, ist(10), { name: "Test Lead" })],
  modes: { noshow_rebook: "on" },
  db,
  spy: { healthReads: 0, outcomeReads: 0 },
  ...o,
});

test("Fathom gate, healthy: an unmarked call with no recording gets exactly one rebook, with her lead id, and never a second", async () => {
  const d = await openDb();
  const s = sender();
  const w = fathomWorld(d.db, { healthy: true, outcomes: new Map() });
  const run = await poll(w, s);
  assert.equal(run.summary.noShow.marks, 0);
  assert.equal(run.summary.noShow.auto, 1);
  assert.deepEqual(s.sent.map((x) => [x.template, x.params, x.buttonParam, x.phone]), [["noshow_rebook_v1", ["Test"], "lead-id-1", "9000000001"]]);
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND).map((c) => c.uid), ["booking-uid-1"]);
  // Later polls: already had it, so Fathom and the Calls tab are not asked again.
  const later = fathomWorld(d.db, { now: ist(15), healthy: true, outcomes: new Map() });
  const again = await poll(later, s);
  assert.equal(s.sent.length, 1);
  assert.equal(again.summary.noShow.alreadySent, 1);
  assert.deepEqual(later.spy, { healthReads: 0, outcomeReads: 0 });
});

test("Fathom gate, not healthy: nothing is sent or claimed, the Calls tab is not read, and the call is counted for him", async () => {
  const d = await openDb();
  const s = sender();
  const w = fathomWorld(d.db, { healthy: false, outcomes: new Map() });
  const run = await poll(w, s);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
  assert.equal(run.summary.noShow.fathomUnhealthy, 1);
  assert.deepEqual(w.spy, { healthReads: 1, outcomeReads: 0 });
  // The same call is what noShowCasesForOwner lists for "Needs you".
  const cases = noShowCasesForOwner({ bookings: showUpBookings(w.people.map(rawOf)), outcomes: new Map(), healthy: false, now: w.now });
  assert.deepEqual(cases, [{ uid: "booking-uid-1", slotMs: ist(10), name: "Test Lead", phone: "9000000001" }]);
  // Healthy since: the next poll sends it.
  await poll(fathomWorld(d.db, { now: ist(13), healthy: true, outcomes: new Map() }), s);
  assert.equal(s.sent.length, 1);
});

test("Fathom gate: the Calls tab says she attended, nothing; it says she did not (Fathom heard only him), the rebook goes", async () => {
  const d = await openDb();
  const s = sender();
  const attended = await poll(fathomWorld(d.db, { healthy: true, outcomes: new Map([["booking-uid-1", true]]) }), s);
  assert.equal(attended.summary.noShow.attended, 1);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
  const notAttended = await poll(fathomWorld(d.db, { healthy: true, outcomes: new Map([["booking-uid-1", false]]) }), s);
  assert.equal(notAttended.summary.noShow.attended, 0);
  assert.equal(s.sent.length, 1);
});

test("Fathom gate: the Calls tab not wired, or not readable, sends nothing", async () => {
  const d = await openDb();
  const s = sender();
  const notWired = await poll(fathomWorld(d.db, { healthy: true }), s);
  assert.equal(notWired.summary.noShow.outcomeUnknown, 1);
  const unreadable = await poll(fathomWorld(d.db, { healthy: true, outcomes: null }), s);
  assert.equal(unreadable.summary.noShow.outcomeUnknown, 1);
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims(), []);
});

test("Fathom gate: under 2 hours or over 24 hours after the slot, a cancelled call, or a new call booked: not even looked at", async () => {
  const d = await openDb();
  const s = sender();
  const early = fathomWorld(d.db, { now: ist(11, 59), healthy: true, outcomes: new Map() });
  assert.equal((await poll(early, s)).summary.noShow.auto, 0);
  const late = fathomWorld(d.db, { now: ist(10, 1, 1), healthy: true, outcomes: new Map() });
  assert.equal((await poll(late, s)).summary.noShow.auto, 0);
  const cancelled = fathomWorld(d.db, { people: [lead(1, ist(10), { status: "cancelled" })], healthy: true, outcomes: new Map() });
  assert.equal((await poll(cancelled, s)).summary.noShow.auto, 0);
  const missed = lead(1, ist(10));
  const rebooked = fathomWorld(d.db, { people: [missed, { ...lead(1, ist(18, 0, 1)), uid: "booking-uid-next" }], healthy: true, outcomes: new Map() });
  assert.equal((await poll(rebooked, s)).summary.noShow.rebooked, 1);
  assert.equal(s.sent.length, 0);
  for (const w of [early, late, cancelled, rebooked]) assert.equal(w.spy?.healthReads, 0, "Fathom is not asked");
});

test("Fathom gate on only-me: a lead is left out before Fathom or the Calls tab is asked; his test booking gets one", async () => {
  const d = await openDb();
  const s = sender();
  const real = lead(1, ist(10));
  const his = lead(2, ist(10), { email: OWNER_EMAILS[0] });
  const leadOnly = fathomWorld(d.db, { people: [real], modes: { noshow_rebook: "owner" }, healthy: true, outcomes: new Map() });
  assert.equal((await poll(leadOnly, s)).summary.noShow.modeOff, 1);
  assert.deepEqual(leadOnly.spy, { healthReads: 0, outcomeReads: 0 });
  await poll(fathomWorld(d.db, { people: [real, his], modes: { noshow_rebook: "owner" }, healthy: true, outcomes: new Map() }), s);
  assert.deepEqual(s.sent.map((x) => x.phone), [his.phone]);
});

test("his mark still works while Fathom is not healthy, and a marked call is never sent twice by the two ways", async () => {
  const d = await openDb();
  const s = sender();
  const marked = lead(1, ist(10));
  const unmarked = lead(2, ist(10));
  await markNoShow(d.db, marked);
  const sick = fathomWorld(d.db, { people: [marked, unmarked], healthy: false, outcomes: new Map() });
  const run = await poll(sick, s);
  assert.deepEqual([run.summary.noShow.marks, run.summary.noShow.auto, run.summary.noShow.fathomUnhealthy], [1, 1, 1]);
  assert.deepEqual(s.sent.map((x) => x.uid), [marked.uid]);
  // Fathom healthy since: the unmarked call goes; the marked one is not sent again.
  await poll(fathomWorld(d.db, { now: ist(13), people: [marked, unmarked], healthy: true, outcomes: new Map() }), s);
  assert.deepEqual(s.sent.map((x) => x.uid), [marked.uid, unmarked.uid]);
});

test("noShowCasesForOwner: only while Fathom is not healthy, only calls 2 to 24 hours old with no row in the Calls tab", () => {
  const now = ist(12, 30);
  const none = lead(1, ist(10));
  const joined = lead(2, ist(10));
  const marked = lead(3, ist(10));
  const tooEarly = lead(4, ist(11));
  const old = lead(5, ist(10, 0, -1));
  const cancelled = lead(6, ist(10), { status: "cancelled" });
  const bookings = showUpBookings([none, joined, marked, tooEarly, old, cancelled].map(rawOf));
  const outcomes = new Map([[joined.uid, true], [marked.uid, false]]);
  assert.deepEqual(noShowCasesForOwner({ bookings, outcomes, healthy: false, now }).map((c) => c.uid), [none.uid]);
  assert.deepEqual(noShowCasesForOwner({ bookings, outcomes, healthy: true, now }), []);
  assert.deepEqual(noShowCasesForOwner({ bookings: null, outcomes, healthy: false, now }), []);
  assert.deepEqual(pastFreeCalls(bookings, now).map((b) => b.uid), [none.uid, joined.uid, marked.uid]);
});

test("callOutcomesFrom: the Calls tab by header, Y and N only, Y wins over N for one booking", () => {
  const header = CALL_HEADER;
  const row = (uid: string, attended: string) => header.map((h) => (h === "Booking UID" ? uid : h === "Attended" ? attended : ""));
  const values = [header, row("booking-uid-1", "Y"), row("booking-uid-2", "N"), row("booking-uid-3", ""), row("booking-uid-4", "N"), row("booking-uid-4", "Y"), row("", "Y")];
  assert.deepEqual(
    [...callOutcomesFrom(parseCallRows(values)).entries()],
    [["booking-uid-1", true], ["booking-uid-2", false], ["booking-uid-4", true]],
  );
});

// ── Nothing before Meta approves the three templates ─────────────────────────

test("show_up_templates_approved OFF: a live run plans none of the three, claims nothing, and the 1-hour reminder stays", async () => {
  const d = await openDb();
  const s = sender();
  const morning = lead(1, ist(19));
  const soon = lead(2, ist(9, 10));
  const missed = lead(3, ist(6, 30));
  const unmarked = lead(4, ist(6, 30));
  await markNoShow(d.db, missed);
  const before = d.counts.statements;
  const w: World = {
    now: ist(9),
    people: [morning, soon, missed, unmarked],
    modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" },
    db: d.db,
    call1: [soon],
    approved: false,
    healthy: true,
    outcomes: new Map(),
    spy: { healthReads: 0, outcomeReads: 0 },
  };
  const run = await poll(w, s);
  assert.equal(run.summary.approved, false);
  assert.equal(showUpSends(run).length, 0);
  assert.equal(run.call1.length, 1, "no 10-minute message can carry the link, so the 1-hour reminder goes");
  assert.equal(run.summary.late1h, 0);
  assert.equal(run.summary.noShow.marks, null, "the marks are not even read");
  assert.equal(d.counts.statements, before, "no D1 read for a stage that cannot go");
  assert.deepEqual(w.spy, { healthReads: 0, outcomeReads: 0 });
  assert.equal(s.sent.length, 0);
  assert.deepEqual(d.claims().map((c) => c.kind), [NOSHOW_MARKED_KIND]);

  // Approved: the same poll sends all four.
  const on = await poll({ ...w, approved: true, spy: undefined }, s);
  assert.equal(on.summary.approved, true);
  assert.equal(on.call1.length, 0);
  assert.deepEqual(s.sent.map((x) => x.stage), ["starting_10m", "morning_of", "noshow_rebook", "noshow_rebook"]);
});

test("show_up_templates_approved OFF in a dry run: every stage is planned and each would-be send is counted as notApproved", async () => {
  const d = await openDb();
  const missed = lead(3, ist(6, 30));
  await markNoShow(d.db, missed);
  const run = await plan({
    now: ist(9),
    people: [lead(1, ist(19)), lead(2, ist(9, 10)), missed],
    modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" },
    db: d.db,
    approved: false,
    dryRun: true,
  });
  assert.equal(showUpSends(run).length, 0);
  assert.deepEqual([run.summary.starting10m.notApproved, run.summary.morningOf.notApproved, run.summary.noShow.notApproved], [1, 1, 1]);
  assert.equal(showUpDryRun(run, ist(9)).showUpSkipped.notApproved, 3);
});

test("the flag is read from the ledger the poll already uses: off until he turns it on, unreadable is off", async () => {
  const d = await openDb();
  const w: World = { now: ist(9), people: [lead(1, ist(19))], modes: { morning_of: "on" }, db: d.db, realFlags: true };
  const off = await plan(w);
  assert.equal(off.summary.approved, false);
  assert.equal(off.morningOf.length, 0);
  await setFlag("show_up_templates_approved", true, d.db);
  const on = await plan(w);
  assert.equal(on.summary.approved, true);
  assert.equal(on.morningOf.length, 1);
  const noLedger = await plan({ ...w, db: null });
  assert.equal(noLedger.summary.approved, false);
  assert.equal(noLedger.morningOf.length, 0);
});

// ── Sending: the claim, the budget, a refusal ────────────────────────────────

const sendOf = (n: number, stage: ShowUpSend["stage"] = "morning_of"): ShowUpSend => ({
  stage,
  uid: `booking-uid-${n}`,
  phone: `900000000${n}`,
  name: `Lead${n} Demo`,
  rowNumber: n + 1,
  sessionAt: ist(19),
  template: SHOW_UP_STAGES[stage].template,
  params: [`Lead${n}`],
});

test("the claim comes before the send: the same list run twice at once sends each booking once", async () => {
  const d = await openDb();
  const s = sender();
  const list = [sendOf(1), sendOf(2)];
  const [a, b] = await Promise.all([runShowUpStage(list, stageDeps(d.db, s)), runShowUpStage(list, stageDeps(d.db, s))]);
  assert.equal(s.sent.length, 2);
  assert.equal([...a, ...b].filter((r) => r.sent).length, 2);
  assert.equal(d.claims(MORNING_OF_KIND).length, 2);
});

test("no ledger to claim in: nothing is sent", async () => {
  const s = sender();
  const r = await runShowUpStage([sendOf(1)], stageDeps(null, s));
  assert.equal(s.sent.length, 0);
  assert.deepEqual(r.map((x) => [x.sent, x.detail]), [[false, "not claimed: no ledger"]]);
});

test("the run's send budget covers the show-up stages: 9 due, 8 sent, the 10-minute ones first", async () => {
  const d = await openDb();
  const s = sender();
  const takeSend = budget(8);
  const deps = stageDeps(d.db, s, takeSend);
  const starting = [sendOf(1, "starting_10m"), sendOf(2, "starting_10m")];
  const morning = [3, 4, 5, 6].map((n) => sendOf(n, "morning_of"));
  const noShow = [7, 8, 9].map((n) => sendOf(n, "noshow_rebook"));
  await runShowUpStage(starting, deps);
  await runShowUpStage(morning, deps);
  await runShowUpStage(noShow, deps);
  assert.equal(s.sent.length, 8);
  assert.deepEqual(s.sent.slice(0, 2).map((x) => x.stage), ["starting_10m", "starting_10m"]);
  // The ninth was neither sent nor claimed: the next poll takes it.
  assert.deepEqual(d.claims(NOSHOW_REBOOK_KIND).map((c) => c.uid), ["booking-uid-7", "booking-uid-8"]);
  const next = sender();
  await runShowUpStage(noShow, stageDeps(d.db, next));
  assert.deepEqual(next.sent.map((x) => x.uid), ["booking-uid-9"]);
});

test("a template Meta has not approved: the claim is freed, the stage stops for the run, the next run tries again", async () => {
  const d = await openDb();
  const refused = sender(() => ({ sent: false, error: "132001: Template name does not exist in the translation" }));
  const list = [sendOf(1), sendOf(2), sendOf(3)];
  const warned: string[] = [];
  const r = await runShowUpStage(list, { ...stageDeps(d.db, refused), warn: (l) => warned.push(l) });
  assert.equal(refused.sent.length, 1, "the second and third are not tried");
  assert.deepEqual(r.map((x) => x.sent), [false]);
  assert.deepEqual(d.claims(), [], "nothing stays claimed");
  assert.equal(warned.length, 1);
  assert.match(warned[0], /call_morning_of_v1 not sendable yet/);
  assert.doesNotMatch(warned[0], /9000000001/, "no full number in a log line");
  // Approved since: the same bookings go.
  const ok = sender();
  await runShowUpStage(list, stageDeps(d.db, ok));
  assert.equal(ok.sent.length, 3);
});

test("a send Meta refused frees the claim; a send whose outcome is unknown keeps it, so it never goes twice", async () => {
  assert.equal(sendDidNotGo({ sent: false, error: "131026: Message undeliverable" }), true);
  assert.equal(sendDidNotGo({ sent: false, error: "131000: Something went wrong" }), true);
  assert.equal(sendDidNotGo({ sent: false, error: "500: unknown" }), false, "a server error with no code of Meta's own");
  assert.equal(sendDidNotGo({ sent: false, skipped: "no token" }), true);
  assert.equal(sendDidNotGo({ sent: false, error: "The operation was aborted due to timeout" }), false);
  assert.equal(sendDidNotGo({ sent: false, error: "inbox mirror failed" }), false);
  assert.equal(sendDidNotGo({ sent: true }), false);

  const d = await openDb();
  const refused = sender(() => ({ sent: false, error: "131026: Message undeliverable" }));
  await runShowUpStage([sendOf(1), sendOf(2)], stageDeps(d.db, refused));
  assert.equal(refused.sent.length, 2, "an ordinary refusal does not stop the stage");
  assert.deepEqual(d.claims(), []);

  const unknown = sender(() => {
    throw new Error("The operation was aborted due to timeout");
  });
  await runShowUpStage([sendOf(1)], stageDeps(d.db, unknown));
  assert.deepEqual(d.claims().map((c) => c.uid), ["booking-uid-1"]);
  const again = sender();
  await runShowUpStage([sendOf(1)], stageDeps(d.db, again));
  assert.equal(again.sent.length, 0);
});

test("a booking another kind already claimed is still free for this kind", async () => {
  const d = await openDb();
  await claimKind(d.db, "booking-uid-1", "story", ist(8));
  const s = sender();
  await runShowUpStage([sendOf(1)], stageDeps(d.db, s));
  assert.equal(s.sent.length, 1);
});

// ── What leaves the building ─────────────────────────────────────────────────

test("message parameters carry a first name, a clock time or a link, and nothing else", async () => {
  const d = await openDb();
  const s = sender();
  const morning = lead(1, ist(19), { name: "Asha Demo" });
  const soon = lead(2, ist(9, 10), { name: "Bina Demo" });
  const missed = lead(3, ist(6, 30), { name: "Chitra Demo" });
  await markNoShow(d.db, missed);
  await poll({ now: ist(9), people: [morning, soon, missed], modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" }, db: d.db }, s);
  assert.deepEqual(
    s.sent.map((x) => [x.template, x.params, x.buttonParam]),
    [
      ["call_starting_10m_v1", ["Bina", MEET], undefined],
      ["call_morning_of_v1", ["Asha", formatSessionTimeIST(morning.at)], undefined],
      ["noshow_rebook_v1", ["Chitra"], "lead-id-3"],
    ],
  );
});

test("the dry run lists who would get each message, with the number masked", async () => {
  const d = await openDb();
  const now = ist(9);
  const p = lead(1, ist(19));
  const run = await plan({ now, people: [p], modes: { morning_of: "off" }, db: d.db, dryRun: true });
  const out = showUpDryRun(run, now);
  // A dry run plans a stage whose switch is off, and says so in the counts.
  assert.deepEqual(out.wouldSendMorningOf, []);
  assert.equal(out.showUpSkipped.modeOff, 1);
  const on = showUpDryRun(await plan({ now, people: [p], modes: { morning_of: "on" }, db: d.db, dryRun: true }), now);
  assert.deepEqual(on.wouldSendMorningOf, [
    { row: 2, name: p.name, phone: "***0001", sessionTimeIST: formatSessionTimeIST(p.at), hoursUntil: 10, wouldUseTemplate: "call_morning_of_v1" },
  ]);
  assert.deepEqual(on.wouldSendStarting10m, []);
  assert.deepEqual(on.wouldRebookNoShow, []);
  assert.deepEqual(d.claims(), [], "planning claims nothing");
});

// ── The three template specs (docs/templates) against what the code sends ────

/** The fenced block under "## Body (exact)", as lib/thank-you.test.ts reads it. */
const bodyOfDoc = (doc: string) => doc.match(/## Body \(exact\)\s*\n```text\n([\s\S]*?)\n```/)?.[1] ?? "";
const rowOf_ = (doc: string, field: string) => doc.match(new RegExp(`^\\| ${field.replace(/[{}]/g, "\\$&")} \\| (.*) \\|$`, "m"))?.[1] ?? "";

/** One poll that sends all three, so each spec is checked against a real send. */
async function sentByStage() {
  const d = await openDb();
  const s = sender();
  const morning = lead(1, ist(19), { name: "Test Lead" });
  const soon = lead(2, ist(9, 10), { name: "Test Lead" });
  const missed = lead(3, ist(6, 30), { name: "Test Lead" });
  await markNoShow(d.db, missed);
  await poll({ now: ist(9), people: [morning, soon, missed], modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" }, db: d.db }, s);
  const by = new Map(s.sent.map((x) => [x.stage, x]));
  assert.equal(by.size, 3);
  return { by, morning, missed };
}

test("each spec: a DRAFT for the right WABA, UTILITY, English, no header or footer, and the copy rules", () => {
  for (const name of [MORNING_OF_TEMPLATE, STARTING_10M_TEMPLATE, NOSHOW_REBOOK_TEMPLATE]) {
    const doc = src(`docs/templates/${name}.md`);
    const body = bodyOfDoc(doc);
    assert.match(doc, /\*\*DRAFT — NOT SUBMITTED\.\*\*/, name);
    assert.match(doc, new RegExp(`\\| Name \\| \`${name}\` \\|`), name);
    assert.match(doc, /WABA `976081968452524`/, name);
    assert.equal(rowOf_(doc, "Category"), "UTILITY", name);
    assert.equal(rowOf_(doc, "Language"), "English (`en`)", name);
    assert.equal(rowOf_(doc, "Header"), "none", name);
    assert.equal(rowOf_(doc, "Footer"), "none", name);
    assert.match(body, /^Hi \{\{1\}\}, Swapnil here\./, name);
    assert.doesNotMatch(body.trim(), /\}\}$/, `${name}: Meta refuses a body that ends on a parameter`);
    assert.doesNotMatch(doc, /[–]/, `${name}: no en dash`);
    assert.doesNotMatch(body, /[—–]/, `${name}: no em or en dash`);
    assert.match(body, /^[\x20-\x7E\n]+$/, `${name}: plain ASCII`);
    assert.doesNotMatch(body, /\n{3,}/, name);
    assert.doesNotMatch(body.replace(/\{\{\d\}\}/g, ""), /\d|₹|\bRs\b|https?:|www\./i, `${name}: no number, no price, no hard-coded link`);
    assert.doesNotMatch(body, /price|fee|offer|discount|free|rupee|payment|pay\b/i, `${name}: no price, no offer`);
    assert.doesNotMatch(body, /\b(unlock\w*|elevat\w*|transform\w*|journey\w*|weigh\w*|dive into|last chance|guarantee\w*|cure\w*|revers\w*|heal\w*)\b/i, `${name}: banned words`);
    assert.doesNotMatch(body, /story|testimonial|video|image|before and after|kg\b|inches|thyroid|report|tsh|diagnos|medicine/i, `${name}: logistics only`);
  }
});

test("call_morning_of_v1: two values as the code sends them, the time without IST, and the webhook's Confirm my call button", async () => {
  const { by, morning } = await sentByStage();
  const doc = src("docs/templates/call_morning_of_v1.md");
  const body = bodyOfDoc(doc);
  const sent = by.get("morning_of")!;
  assert.equal(sent.template, "call_morning_of_v1");
  assert.deepEqual([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]), ["1", "2"]);
  assert.equal(rowOf_(doc, "Body parameters"), String(sent.params.length));
  assert.deepEqual(sent.params, ["Test", formatSessionTimeIST(morning.at)]);
  assert.equal(sent.params[1], "7:00 pm");
  assert.doesNotMatch(sent.params[1], /IST/);
  assert.match(body, /today at \{\{2\}\} IST\./, "the body adds IST");
  assert.equal(sent.buttonParam, undefined, "a quick reply takes no parameter");
  assert.equal(rowOf_(doc, "Buttons"), `Quick reply: \`${BOOKING_V3_CONFIRM_BUTTON}\``);
  assert.ok(BOOKING_V3_CONFIRM_BUTTON.length <= 25, "Meta's quick-reply limit");
  assert.ok(body.includes(`tap ${BOOKING_V3_CONFIRM_BUTTON} below`));
  assert.match(doc, /`\{\{1\}\}` = `Meera`, `\{\{2\}\}` = `7:00 pm`/);
});

test("call_starting_10m_v1: two values as the code sends them, the Meet link on its own line, no button", async () => {
  const { by } = await sentByStage();
  const doc = src("docs/templates/call_starting_10m_v1.md");
  const body = bodyOfDoc(doc);
  const sent = by.get("starting_10m")!;
  assert.equal(sent.template, "call_starting_10m_v1");
  assert.deepEqual([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]), ["1", "2"]);
  assert.equal(rowOf_(doc, "Body parameters"), String(sent.params.length));
  assert.deepEqual(sent.params, ["Test", MEET]);
  assert.match(body, /\n\{\{2\}\}\n/, "the link sits on its own line");
  assert.equal(rowOf_(doc, "Buttons"), "none");
  assert.equal(sent.buttonParam, undefined);
  assert.match(doc, /`\{\{2\}\}` = `https:\/\/meet\.google\.com\/abc-defg-hij`/);
});

test("noshow_rebook_v1: one value as the code sends it, and a dynamic URL button that takes her lead id", async () => {
  const { by, missed } = await sentByStage();
  const doc = src("docs/templates/noshow_rebook_v1.md");
  const body = bodyOfDoc(doc);
  const sent = by.get("noshow_rebook")!;
  assert.equal(sent.template, "noshow_rebook_v1");
  assert.deepEqual([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]), ["1"]);
  assert.equal(rowOf_(doc, "Body parameters"), String(sent.params.length));
  assert.deepEqual(sent.params, ["Test"]);
  assert.equal(sent.buttonParam, missed.leadId, "her lead id fills the button's {{1}}");
  const label = "Pick a new time";
  assert.equal(rowOf_(doc, "Buttons"), `Visit website, dynamic URL: \`${label}\` → \`${SESSION_BOOKED_BASE}{{1}}\``);
  assert.ok(label.length <= 25, "Meta's button text limit");
  assert.ok(body.includes(`tap ${label} below`));
  assert.match(body, /If you did join and I have this wrong, just reply here\./, "a way back for the call that did happen");
  assert.doesNotMatch(body, /missed|no-show|did not (show|join|attend)/i, "never says she missed it");
});

// ── A dry run at a test slot ─────────────────────────────────────────────────

test("a dry run at a test slot lists the right sends for all three, and sends, claims and stamps nothing", async () => {
  const d = await openDb();
  const now = ist(9);
  const morning = lead(1, ist(19), { name: "Test Lead" });
  const soon = lead(2, ist(9, 10), { name: "Test Lead" });
  const marked = lead(3, ist(6, 30), { name: "Test Lead" });
  const unrecorded = lead(4, ist(6, 30), { name: "Test Lead" });
  const attended = lead(5, ist(6, 30), { name: "Test Lead" });
  const tooSoon = lead(6, ist(10, 30), { name: "Test Lead" });
  await markNoShow(d.db, marked);
  const before = d.claims();
  const w: World = {
    now,
    people: [morning, soon, marked, unrecorded, attended, tooSoon],
    modes: { morning_of: "on", starting_10m: "on", noshow_rebook: "on" },
    db: d.db,
    dryRun: true,
    healthy: true,
    outcomes: new Map([[attended.uid, true]]),
  };
  const run = await plan(w);
  const out = showUpDryRun(run, now);
  const listed = (xs: { row: number; wouldUseTemplate: string }[]) => xs.map((x) => [x.row, x.wouldUseTemplate]);
  const row = (p: Person) => w.people.indexOf(p) + 2;
  assert.deepEqual(listed(out.wouldSendStarting10m), [[row(soon), "call_starting_10m_v1"]]);
  assert.deepEqual(listed(out.wouldSendMorningOf), [[row(morning), "call_morning_of_v1"]], "10:30 is under two hours away");
  assert.deepEqual(listed(out.wouldRebookNoShow), [[row(marked), "noshow_rebook_v1"], [row(unrecorded), "noshow_rebook_v1"]]);
  assert.equal(run.summary.noShow.attended, 1);
  assert.ok(out.wouldRebookNoShow.every((x) => x.phone.startsWith("***") && x.phone.length === 7), "numbers masked");
  assert.deepEqual(d.claims(), before, "a dry run claims nothing");

  // Fathom not healthy: only the call he marked is listed, and the count says why.
  const sick = showUpDryRun(await plan({ ...w, healthy: false }), now);
  assert.deepEqual(listed(sick.wouldRebookNoShow), [[row(marked), "noshow_rebook_v1"]]);
  assert.equal(sick.showUpSkipped.fathomUnhealthy, 2);
});

// ── The poll and the call-outcome route (source) ─────────────────────────────

const CRON = src("app/api/cron/payment-reminder/route.ts");
const OUTCOME = src("app/api/admin/call-outcome/route.ts");

test("the poll: the show-up sends ask the run's budget, the cap is unchanged, and the 10-minute message goes first", () => {
  assert.match(CRON, /const MAX_SENDS_PER_RUN = 8;/);
  assert.match(CRON, /await runShowUpStage\(sends, \{\s*takeSend,/);
  const starting = CRON.indexOf("await sendShowUp(showUp.starting10m);");
  const oneHour = CRON.indexOf("for (const c of call1Plan.candidates)");
  const stamps1h = CRON.indexOf("await writeStamps(call1Stamps)");
  const morning = CRON.indexOf("await sendShowUp(showUp.morningOf);");
  const day = CRON.indexOf("for (const c of call24Plan.candidates)");
  const welcome = CRON.indexOf("for (const c of welcomePlan.candidates)");
  const noShow = CRON.indexOf("await sendShowUp(showUp.noShow);");
  assert.ok(starting > 0 && starting < oneHour, "10 minutes before the 1-hour loop");
  assert.ok(stamps1h < morning && morning < day, "morning-of after the 1-hour stamps, before the 24-hour loop");
  assert.ok(welcome < noShow, "the no-show message after the welcome");
  // One opt-out read covers the new sends, and they are settled with it.
  assert.match(CRON, /\.\.\.showUpSends\(showUp\),/);
  assert.match(CRON, /settleShowUpOptOut\(showUp, optedOut, messagesOff === null\);/);
  // The reminders go on from the lists the two rules returned.
  assert.match(CRON, /call24Plan\.candidates = showUp\.call24;/);
  assert.match(CRON, /call1Plan\.candidates = showUp\.call1;/);
  // No Cal.com call of its own: the plan works from the bookings already read.
  assert.match(CRON, /raw: cal\?\.state\.pollBookings \?\? null,/);
});

test("the poll: ?at= moves the clock only in a dry run", () => {
  assert.match(CRON, /const atMs = dryRun \? Date\.parse\(q\.get\("at"\) \?\? ""\) : NaN;/);
  assert.match(CRON, /const planNow = \(\) => \(Number\.isFinite\(atMs\) \? atMs : Date\.now\(\)\);/);
});

test("the call-outcome route stores the no-show mark after its response, for either answer", () => {
  assert.match(OUTCOME, /after\(\(\) => recordNoShowMark\(\{ uid, attended, occurredAt: fields\.occurredAt \}, \{ db: getLedgerDb \}\)\);/);
  const mark = OUTCOME.indexOf("recordNoShowMark({");
  assert.ok(mark > 0 && mark < OUTCOME.indexOf("if (body.attended) {"), "before the attended branch, so a no-show is stored too");
});
