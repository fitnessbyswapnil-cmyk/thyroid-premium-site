/**
 * lib/jobs/blocker-map.test.ts — every send rule of the Blocker Map job, each
 * both ways, against real SQLite and fake WhatsApp. Made-up people only.
 */
import test from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { sqliteD1, type SqliteD1 } from "../sqlite-d1.testkit.ts";
import { MODE_DEFAULTS, type Modes, type SendMode } from "../send-modes.ts";
import { defaultFlags, type Flags } from "../automation-flags.ts";
import type { VerifiedMarker } from "../report-markers.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import { MESSAGES } from "../blocker-copy.ts";
import { bookingsFromSheet, findMap, mapUrl, phoneKeyOf, readBookingMaps, mapsFor } from "../blocker-map.ts";
import { runBlockerMapJobs, type BlockerMapDeps } from "./blocker-map.ts";
import type { JobCtx } from "./types.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;

const PHONE = "9999900001";
const OWNER_PHONE = "9999900009";
/** 18 Dec 2026, 11:00 IST. */
const SLOT = Date.parse("2026-12-18T05:30:00Z");
/** 17 Dec 2026, 10:00 IST: inside sending hours, 25 hours before the call. */
const T0 = Date.parse("2026-12-17T04:30:00Z");

const HEADER = ["Timestamp", "Name", "Phone", "Email", "Booking Status", "Session Date", ""];
const booked = (phone = PHONE, name = "Test Lead", status = "Booked"): string[] => ["", name, phone, "lead@example.com", status, "18 Dec 2026 11:00 AM", "11:00"];

type Sent = { kind: "text" | "template"; to: string; text?: string; first?: string; token?: string };

type World = {
  d1: SqliteD1;
  sent: Sent[];
  logged: { phone: string; text: string }[];
  mode: SendMode;
  flags: Partial<Flags>;
  markers: Map<string, VerifiedMarker[]>;
  /** The phone keys of each verified-report read the job made. */
  reportReads: string[][];
  inbox: { phone: string; direction: "in" | "out"; ts: string }[] | Error;
  reply: (s: Sent) => WhatsAppResult;
  tokens: number;
};

function world(over: Partial<World> = {}): World {
  return {
    d1: sqliteD1(),
    sent: [],
    logged: [],
    mode: "on",
    flags: {},
    markers: new Map(),
    reportReads: [],
    inbox: [],
    reply: () => ({ sent: true, messageId: "wamid.TEST" }),
    tokens: 0,
    ...over,
  };
}

/** Her 24-hour window: open when she wrote in an hour before `now`. */
const openWindow = (now: number, phone = PHONE) => [{ phone: `91${phone}`, direction: "in" as const, ts: new Date(now - HOUR).toISOString() }];

function deps(w: World): BlockerMapDeps {
  return {
    readModes: async () => ({ ...MODE_DEFAULTS, blocker_map: w.mode }) as Modes,
    readFlags: async () => ({ ...defaultFlags(), ...w.flags }),
    covers: (mode, who) => mode === "on" || (mode === "owner" && who.phone === OWNER_PHONE),
    verifiedReports: async (_db, keys) => {
      w.reportReads.push([...keys]);
      return new Set(keys.filter((k) => (w.markers.get(k) ?? []).length > 0));
    },
    messages: async () => {
      if (w.inbox instanceof Error) throw w.inbox;
      return w.inbox;
    },
    sendText: async (to, text) => {
      const s: Sent = { kind: "text", to, text };
      w.sent.push(s);
      return w.reply(s);
    },
    sendTemplate: async (to, first, token) => {
      const s: Sent = { kind: "template", to, first, token };
      w.sent.push(s);
      return w.reply(s);
    },
    logOut: async (e) => {
      w.logged.push({ phone: e.phone, text: e.text });
    },
    newToken: () => String.fromCharCode(65 + w.tokens++).repeat(43),
  };
}

/** Cal.com as the sheet says: every booked row's slot live under her phone. */
const calOf = (rows: string[][]): Map<string, number[]> => {
  const live = new Map<string, number[]>();
  for (const b of bookingsFromSheet(HEADER, rows, 0)) if (!b.cancelled) live.set(b.phone10, [...(live.get(b.phone10) ?? []), b.slotAt]);
  return live;
};

type CtxOpts = {
  rows?: string[][];
  dryRun?: boolean;
  budget?: number;
  optedOut?: string[];
  messagesOff?: string[] | null;
  noDb?: boolean;
  /** Cal.com's live bookings; null: unreadable. Default: what the rows say. */
  cal?: Map<string, number[]> | null;
};

function ctx(w: World, now: number, o: CtxOpts = {}): JobCtx {
  let budget = o.budget ?? 8;
  const rows = o.rows ?? [booked()];
  return {
    now,
    dryRun: o.dryRun ?? false,
    takeSend: () => budget-- > 0,
    db: async () => (o.noDb ? null : w.d1.db),
    sheet: { header: HEADER, rows },
    optedOut: stopListOf(o.optedOut ?? []),
    messagesOff: o.messagesOff === null ? null : new Set(o.messagesOff ?? []),
    calBookings: o.cal === undefined ? calOf(rows) : o.cal,
  };
}

const run = (w: World, now: number, o: CtxOpts = {}) => runBlockerMapJobs(ctx(w, now, o), deps(w));

/** The booking is first seen at T0; the quiz map is due 3 hours later. */
async function seenAtT0(w: World, rows?: string[][]) {
  const r = await run(w, T0, { rows });
  assert.equal(r.sent, 0);
  return r;
}

const verified = (): VerifiedMarker[] => [{ name: "TSH", value: 6.2, unit: "uIU/mL", low: 0.4, high: 4.5, reportDate: "2026-12-01" }];

// ── The quiz map ────────────────────────────────────────────────────────────

test("quiz map: not in the first 3 hours after the booking is seen, then once, as a text with her private link", async () => {
  const w = world();
  const first = await seenAtT0(w);
  assert.equal(first.skipped.waiting, 1);

  const early = await run(w, T0 + 3 * HOUR - MIN);
  assert.equal(early.sent, 0);
  assert.equal(early.skipped.waiting, 1);

  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const r = await run(w, now);
  assert.equal(r.sent, 1);
  assert.equal(r.failed, 0);
  assert.deepEqual(r.items, [{ who: "…0001", action: "sent quiz map", detail: "via text" }]);
  assert.equal(w.sent.length, 1);
  const token = "A".repeat(43);
  assert.equal(w.sent[0].to, PHONE);
  assert.equal(w.sent[0].text, MESSAGES.quiz("Test", "Friday, 18 December", "11:00 am", mapUrl(token)));
  assert.deepEqual(w.logged, [{ phone: `91${PHONE}`, text: w.sent[0].text }]);

  const rec = await findMap(w.d1.db, token, now);
  assert.equal(rec?.version, "quiz");
  assert.equal(rec?.slotAt, SLOT);
  const pk = await phoneKeyOf(PHONE);
  const m = mapsFor(await readBookingMaps(w.d1.db, [pk]), pk, SLOT);
  assert.equal(m.quiz?.sentAt, now);

  const again = await run(w, now + HOUR);
  assert.equal(again.sent, 0);
  assert.equal(again.skipped.already_sent, 1);
  assert.equal(w.sent.length, 1);
});

test("quiz map: only while the call is at least 3 hours away", async () => {
  const lateRows = [["", "Test Lead", PHONE, "", "Booked", "17 Dec 2026 3:00 PM", "15:00"]];
  const w = world();
  await run(w, T0 - 3 * HOUR, { rows: lateRows }); // seen 08:00 IST... outside hours is fine for noting
  w.inbox = openWindow(T0);
  // 17 Dec 10:00 IST, the call at 15:00 IST: 5 hours away, seen 3 hours ago.
  assert.equal((await run(w, T0, { rows: lateRows })).sent, 1);

  const w2 = world();
  await run(w2, T0 - 2 * HOUR, { rows: lateRows });
  w2.inbox = openWindow(T0 + 2 * HOUR + MIN);
  // 12:01 IST, the call at 15:00: under 3 hours.
  const r = await run(w2, T0 + 2 * HOUR + MIN, { rows: lateRows });
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.too_close_for_quiz, 1);
});

// ── The report map ──────────────────────────────────────────────────────────

test("report map: a verified report sends at once (no 3-hour wait), and says 'updated' after a quiz map", async () => {
  const w = world();
  const pk = await phoneKeyOf(PHONE);
  w.markers.set(pk, verified());
  w.inbox = openWindow(T0);
  const r = await run(w, T0);
  assert.equal(r.sent, 1);
  assert.equal(w.sent[0].text, MESSAGES.report("Test", "Friday, 18 December", "11:00 am", mapUrl("A".repeat(43))));
  assert.equal((await findMap(w.d1.db, "A".repeat(43), T0))?.version, "report");
  assert.equal((await run(w, T0 + HOUR)).skipped.already_sent, 1, "once");

  const w2 = world();
  await seenAtT0(w2);
  w2.inbox = openWindow(T0 + 3 * HOUR);
  assert.equal((await run(w2, T0 + 3 * HOUR)).sent, 1, "quiz map first");
  w2.markers.set(pk, verified());
  const up = await run(w2, T0 + 5 * HOUR);
  assert.equal(up.sent, 1);
  assert.deepEqual(up.items, [{ who: "…0001", action: "sent updated map", detail: "via text" }]);
  assert.equal(w2.sent[1].text, MESSAGES.updated("Test", mapUrl("B".repeat(43))));
  assert.ok(await findMap(w2.d1.db, "A".repeat(43), T0 + 5 * HOUR), "the quiz link still opens");
});

test("report map: only while the call is at least an hour away", async () => {
  const pk = await phoneKeyOf(PHONE);
  const w = world();
  w.markers.set(pk, verified());
  w.inbox = openWindow(SLOT - HOUR);
  assert.equal((await run(w, SLOT - HOUR)).sent, 1);

  const w2 = world();
  w2.markers.set(pk, verified());
  w2.inbox = openWindow(SLOT - 59 * MIN);
  const r = await run(w2, SLOT - 59 * MIN);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.too_close, 1);
});

// ── Never ───────────────────────────────────────────────────────────────────

test("a cancelled booking gets nothing; the booked one beside it does", async () => {
  const rows = [booked(PHONE, "Test Lead", "Cancelled"), booked("9999900002", "Test Lead Two")];
  const w = world();
  await seenAtT0(w, rows);
  w.inbox = [...openWindow(T0 + 3 * HOUR), ...openWindow(T0 + 3 * HOUR, "9999900002")];
  const r = await run(w, T0 + 3 * HOUR, { rows });
  assert.equal(r.skipped.cancelled, 1);
  assert.equal(r.sent, 1);
  assert.deepEqual(w.sent.map((s) => s.to), ["9999900002"]);
});

test("STOP: a number that opted out gets nothing; the same booking without STOP does", async () => {
  const w = world();
  await seenAtT0(w);
  w.inbox = openWindow(T0 + 3 * HOUR);
  const stopped = await run(w, T0 + 3 * HOUR, { optedOut: [PHONE] });
  assert.equal(stopped.sent, 0);
  assert.equal(stopped.skipped.opted_out, 1);
  assert.equal((await run(w, T0 + 3 * HOUR)).sent, 1);
});

test("the blocker_map switch: off sends nothing, owner reaches only his test identity, on reaches her", async () => {
  const rows = [booked(), booked(OWNER_PHONE, "Test Owner")];
  const w = world({ mode: "off" });
  await seenAtT0(w, rows);
  const now = T0 + 3 * HOUR;
  w.inbox = [...openWindow(now), ...openWindow(now, OWNER_PHONE)];

  const off = await run(w, now, { rows });
  assert.equal(off.sent, 0);
  assert.equal(off.skipped.mode, 2);

  w.mode = "owner";
  const owner = await run(w, now, { rows });
  assert.equal(owner.sent, 1);
  assert.equal(owner.skipped.mode, 1);
  assert.deepEqual(w.sent.map((s) => s.to), [OWNER_PHONE]);

  w.mode = "on";
  const on = await run(w, now, { rows });
  assert.equal(on.sent, 1, "her booking was seen at T0 even while the switch left her out");
  assert.deepEqual(w.sent.map((s) => s.to), [OWNER_PHONE, PHONE]);
});

test("sending hours: nothing outside 09:00 to 21:00 IST, and the map goes in the morning", async () => {
  const w = world();
  // Seen at 21:30 IST the night before.
  const night = Date.parse("2026-12-16T16:00:00Z");
  await run(w, night);
  const late = Date.parse("2026-12-16T20:30:00Z"); // 02:00 IST
  const r = await run(w, late);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.outside_hours, 1);
  const nine = Date.parse("2026-12-17T03:30:00Z"); // 09:00 IST
  w.inbox = openWindow(nine);
  assert.equal((await run(w, nine)).sent, 1);
});

test("Cal.com unreadable: no map at all and no D1 read; readable, the same booking gets hers", async () => {
  const w = world();
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const reads = w.d1.reads();
  const r = await run(w, now, { cal: null });
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.cal_unavailable, 1);
  assert.equal(w.d1.reads(), reads, "nothing read when Cal.com is not known");
  assert.equal((await run(w, now)).sent, 1);
});

test("a move or cancel the sheet missed: no Cal.com booking at the sheet's slot, no map; at the slot, the map", async () => {
  const w = world();
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const moved = await run(w, now, { cal: new Map([[PHONE, [SLOT + 24 * HOUR]]]) });
  assert.equal(moved.sent, 0);
  assert.equal(moved.skipped.not_live_on_cal, 1, "she moved it: the old day and time are never sent");
  const cancelled = await run(w, now, { cal: new Map([["9999900002", [SLOT]]]) });
  assert.equal(cancelled.sent, 0);
  assert.equal(cancelled.skipped.not_live_on_cal, 1, "she cancelled: someone else's booking does not count");
  assert.equal(w.sent.length, 0);

  const drift = await run(w, now, { cal: new Map([[PHONE, [SLOT + 4 * MIN]]]) });
  assert.equal(drift.sent, 1, "the same slot, a few minutes of drift");
  assert.equal(w.sent[0].text, MESSAGES.quiz("Test", "Friday, 18 December", "11:00 am", mapUrl("A".repeat(43))));
});

test("which version: ONE report read for every woman in the run, none for a report map already taken", async () => {
  const rows = [booked(), booked("9999900002", "Test Lead Two"), booked("9999900003", "Test Lead Three")];
  const pk2 = await phoneKeyOf("9999900002");
  const w = world();
  w.markers.set(pk2, verified());
  w.inbox = [...openWindow(T0), ...openWindow(T0, "9999900002"), ...openWindow(T0, "9999900003")];
  const r = await run(w, T0, { rows });
  assert.equal(r.sent, 1, "the report map now; the two quiz maps wait 3 hours");
  assert.equal(r.skipped.waiting, 2);
  assert.equal(w.reportReads.length, 1);
  assert.deepEqual(new Set(w.reportReads[0]), new Set(await Promise.all(["9999900001", "9999900002", "9999900003"].map(phoneKeyOf))));

  w.reportReads = [];
  await run(w, T0 + 3 * HOUR, { rows });
  assert.equal(w.reportReads.length, 1);
  assert.ok(!w.reportReads[0].includes(pk2), "her report map went: not asked again");
});

test("a failed report read sends nothing this run, then the next poll does", async () => {
  const w = world();
  w.inbox = openWindow(T0);
  w.markers.set(await phoneKeyOf(PHONE), verified());
  const broken: BlockerMapDeps = { ...deps(w), verifiedReports: async () => { throw new Error("D1 down"); } };
  const r = await runBlockerMapJobs(ctx(w, T0), broken);
  assert.equal(r.error, "D1 down");
  assert.equal(r.sent, 0);
  assert.equal(w.sent.length, 0);
  assert.equal((await run(w, T0 + 5 * MIN)).sent, 1);
});

// ── How it reaches her ──────────────────────────────────────────────────────

test("window shut and the template not approved: nothing sent, nothing claimed; approved: the UTILITY template", async () => {
  const w = world();
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  const shut = await run(w, now);
  assert.equal(shut.sent, 0);
  assert.equal(shut.skipped.window_closed, 1);
  assert.equal(w.sent.length, 0);

  w.flags = { precall_map_template_approved: true };
  const r = await run(w, now + MIN);
  assert.equal(r.sent, 1);
  assert.deepEqual(r.items, [{ who: "…0001", action: "sent quiz map", detail: "via template" }]);
  assert.deepEqual(w.sent, [{ kind: "template", to: PHONE, first: "Test", token: "A".repeat(43) }]);
  assert.deepEqual(w.logged, [], "a template is copied to the inbox by lib/whatsapp itself");
  assert.ok(await findMap(w.d1.db, "A".repeat(43), now));
});

test("an unreadable inbox counts as a shut window", async () => {
  const w = world({ inbox: new Error("Sheets down") });
  await seenAtT0(w);
  const r = await run(w, T0 + 3 * HOUR);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.window_closed, 1);
  assert.equal(r.error, undefined);
});

// ── Once ────────────────────────────────────────────────────────────────────

test("two polls at once send one map", async () => {
  const w = world();
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const [a, b] = await Promise.all([run(w, now), run(w, now)]);
  assert.equal(a.sent + b.sent, 1);
  assert.equal(w.sent.length, 1);
});

test("out of send budget: nothing sent, nothing claimed, the next poll sends it", async () => {
  const w = world();
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const r = await run(w, now, { budget: 0 });
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.budget, 1);
  assert.equal((await run(w, now + 5 * MIN)).sent, 1);
});

test("Meta said no: the claim is freed and the next poll sends with a new link", async () => {
  const w = world({ reply: () => ({ sent: false, error: "131026: Message undeliverable" }) });
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  const r = await run(w, now);
  assert.equal(r.failed, 1);
  assert.equal(await findMap(w.d1.db, "A".repeat(43), now), null, "the failed link opens nothing");

  w.reply = () => ({ sent: true, messageId: "wamid.TEST" });
  assert.equal((await run(w, now + 5 * MIN)).sent, 1);
  assert.ok(await findMap(w.d1.db, "B".repeat(43), now));
});

test("her window closed between the read and the send: the claim is freed", async () => {
  const w = world({ reply: () => ({ sent: false, error: "Her 24-hour reply window has closed: send a template instead." }) });
  await seenAtT0(w);
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  assert.equal((await run(w, now)).failed, 1);
  w.reply = () => ({ sent: true, messageId: "wamid.TEST" });
  assert.equal((await run(w, now + 5 * MIN)).sent, 1);
});

test("an unknown outcome keeps the claim, so the map never goes twice", async () => {
  for (const reply of [
    (): WhatsAppResult => ({ sent: false, error: "fetch failed" }),
    (): WhatsAppResult => {
      throw new Error("socket hang up");
    },
  ]) {
    const w = world({ reply });
    await seenAtT0(w);
    const now = T0 + 3 * HOUR;
    w.inbox = openWindow(now);
    const r = await run(w, now);
    assert.equal(r.failed, 1);
    assert.equal(r.error, undefined);
    w.reply = () => ({ sent: true, messageId: "wamid.TEST" });
    const next = await run(w, now + 5 * MIN);
    assert.equal(next.sent, 0);
    assert.equal(next.skipped.already_sent, 1);
  }
});

// ── Dry run, no database, errors ────────────────────────────────────────────

test("dry run: lists who would get which map and how, sends nothing, writes nothing", async () => {
  const pk2 = await phoneKeyOf("9999900002");
  const rows = [booked(), booked("9999900002", "Test Lead Two"), booked("9999900003", "Test Lead Three", "Cancelled")];
  const w = world();
  await seenAtT0(w, rows);
  w.markers.set(pk2, verified());
  const now = T0 + 3 * HOUR;
  w.inbox = openWindow(now);
  w.flags = { precall_map_template_approved: true };
  const writes = w.d1.writes();

  const r = await run(w, now, { rows, dryRun: true });
  assert.deepEqual(r.items, [
    { who: "…0001", action: "send quiz map", detail: "via text" },
    { who: "…0002", action: "send report map", detail: "via template" },
  ]);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.cancelled, 1);
  assert.equal(w.sent.length, 0);
  assert.equal(w.d1.writes(), writes);
  assert.ok(!JSON.stringify(r).includes("Test Lead"), "no names in the result");
  assert.ok(!JSON.stringify(r).includes(PHONE), "no full phone in the result");
});

test("dry run never notes a booking as seen", async () => {
  const w = world();
  w.inbox = openWindow(T0);
  const r = await run(w, T0, { dryRun: true });
  assert.equal(r.skipped.waiting, 1);
  assert.equal(w.d1.writes(), 0);
});

test("no database: nothing is sent", async () => {
  const w = world();
  w.inbox = openWindow(T0);
  w.markers.set(await phoneKeyOf(PHONE), verified());
  const r = await run(w, T0, { noDb: true });
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.no_ledger, 1);
  assert.equal(w.sent.length, 0);
});

test("no bookings ahead: an empty result without touching D1", async () => {
  const w = world();
  const r = await run(w, T0, { rows: [["", "Test Lead", PHONE, "", "", "", ""]] });
  assert.deepEqual(r, { job: "blocker-map", items: [], sent: 0, failed: 0, skipped: {} });
  assert.equal(w.d1.reads() + w.d1.writes(), 0);
});

test("the job never throws: a failure becomes result.error", async () => {
  const w = world();
  const broken: BlockerMapDeps = { ...deps(w), readModes: async () => { throw new Error("D1 down"); } };
  const r = await runBlockerMapJobs(ctx(w, T0), broken);
  assert.equal(r.error, "D1 down");
  assert.equal(r.sent, 0);
});

test("his do-not-message list: no map to her; unreadable, the map waits and then goes", async () => {
  const w = world();
  await seenAtT0(w);
  w.inbox = openWindow(T0 + 3 * HOUR);
  const off = await run(w, T0 + 3 * HOUR, { messagesOff: [PHONE] });
  assert.deepEqual([off.sent, off.skipped.messages_off, off.skipped.opted_out], [0, 1, undefined]);
  const unread = await run(w, T0 + 3 * HOUR, { messagesOff: null });
  assert.deepEqual([unread.sent, unread.skipped.messages_off_unreadable], [0, 1]);
  assert.equal((await run(w, T0 + 3 * HOUR)).sent, 1);
});

test("no place left before her call (lib/message-limit): no map and no claim; a place left on a later poll: it goes", async () => {
  const w = world({ inbox: openWindow(T0 + 4 * HOUR) });
  await seenAtT0(w);
  const at = T0 + 4 * HOUR;
  const held = await runBlockerMapJobs({ ...ctx(w, at), hasRoom: async (who) => who.startMs !== SLOT }, deps(w));
  assert.deepEqual([held.sent, held.skipped.message_limit, w.sent.length], [0, 1, 0]);
  const sent = await runBlockerMapJobs({ ...ctx(w, at), hasRoom: async () => true }, deps(w));
  assert.deepEqual([sent.sent, w.sent.length], [1, 1]);
});
