/**
 * The automatic confirm_reminder_v1 (lib/jobs/confirm-reminder.ts), every
 * rule both ways. Cal.com, the Messages tab and WhatsApp are fakes; the
 * booking claims run on SQLite in memory. Every person is made up.
 */
import { test } from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import {
  planConfirmReminders,
  runConfirmReminderJobs,
  CONFIRM_REMINDER_KIND,
  CONFIRM_REMINDER_TEMPLATE,
  type ConfirmReminderDeps,
  type MessageLine,
} from "./confirm-reminder.ts";
import type { JobCtx } from "./types.ts";
import { defaultFlags } from "../automation-flags.ts";
import { defaultModes, type SendMode } from "../send-modes.ts";
import { claimKind, releaseKind, type UpcomingBooking } from "../precall-story.ts";
import type { SendOutcome } from "../reminder-plan.ts";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import type { D1Database } from "../ledger.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-12T06:00:00Z"); // 11:30 IST
const NIGHT = Date.parse("2026-12-12T17:00:00Z"); // 22:30 IST
const PHONE = "9999900001";
const OWNER_PHONE = "9999900009";
const iso = (t: number) => new Date(t).toISOString();

const booking = (o: Partial<UpcomingBooking> = {}): UpcomingBooking => ({
  uid: "bk_test_1",
  startMs: NOW + 30 * HOUR,
  status: "accepted",
  eventSlug: "60min",
  phones: [PHONE],
  name: "Test Lead",
  email: "",
  rescheduledFromUid: "",
  createdMs: NOW - 3 * HOUR,
  ...o,
});

const line = (o: Partial<MessageLine>): MessageLine => ({ ts: iso(NOW - HOUR), phone: `91${PHONE}`, direction: "in", text: "", ...o });

function setup(o: {
  bookings?: UpcomingBooking[] | null;
  messages?: MessageLine[] | null;
  flag?: boolean;
  mode?: SendMode;
  send?: (phone: string, params: string[]) => Promise<SendOutcome>;
  db?: D1Database | null;
  budget?: number;
  now?: number;
  dryRun?: boolean;
  optedOut?: string[];
  messagesOff?: string[] | null;
} = {}) {
  const store = sqliteD1();
  const db = o.db === undefined ? store.db : o.db;
  const sends: { phone: string; params: string[] }[] = [];
  const reads = { bookings: 0, messages: 0 };
  let budget = o.budget ?? 8;
  const deps: ConfirmReminderDeps = {
    readFlags: async () => ({ ...defaultFlags(), confirm_reminder_template_approved: o.flag ?? true }),
    readModes: async () => ({ ...defaultModes(), confirm_reminder_auto: o.mode ?? "on" }),
    readBookings: async () => { reads.bookings++; return o.bookings === undefined ? [booking()] : o.bookings; },
    readMessages: async () => { reads.messages++; return o.messages === undefined ? [] : o.messages; },
    claim: claimKind,
    release: releaseKind,
    send: async (phone, params) => {
      sends.push({ phone, params });
      return o.send ? o.send(phone, params) : { sent: true, messageId: "wamid.T" };
    },
    isConfigError: (e) => /132001|number of parameters/i.test(e ?? ""),
    ownerEmails: ["owner@example.com"],
  };
  const ctx: JobCtx = {
    now: o.now ?? NOW,
    dryRun: o.dryRun ?? false,
    takeSend: () => budget-- > 0,
    db: async () => db,
    sheet: { header: [], rows: [] },
    optedOut: stopListOf(o.optedOut ?? []),
    messagesOff: o.messagesOff === null ? null : new Set(o.messagesOff ?? []),
  };
  const claims = () => {
    if (!db) return [];
    try {
      return (store.sql.prepare("SELECT uid, kind FROM booking_claims").all() as { uid: string; kind: string }[]).map((r) => `${r.uid}:${r.kind}`);
    } catch {
      return []; // the table is made by the first claim
    }
  };
  return { deps, ctx, sends, reads, claims, run: () => runConfirmReminderJobs(ctx, deps) };
}

test("a booking two hours old, not confirmed, call more than six hours away: one reminder, claimed first", async () => {
  const s = setup();
  const r = await s.run();
  assert.equal(r.job, "confirm-reminder");
  assert.equal(r.sent, 1);
  assert.equal(s.sends.length, 1);
  assert.equal(s.sends[0].phone, PHONE);
  assert.deepEqual(s.sends[0].params, ["Test", "Sunday, 13 December 2026 at 05:30 pm"]);
  assert.deepEqual(s.claims(), [`bk_test_1:${CONFIRM_REMINDER_KIND}`]);
  assert.equal(r.error, undefined);
});

test("once per booking: the next run finds the claim and sends nothing", async () => {
  const s = setup();
  await s.run();
  const again = await s.run();
  assert.equal(again.sent, 0);
  assert.equal(s.sends.length, 1);
  assert.equal(again.skipped.alreadyClaimed, 1);
});

test("his tap claimed the booking first: the job does not send", async () => {
  const s = setup();
  await claimKind(await s.ctx.db(), "bk_test_1", CONFIRM_REMINDER_KIND, NOW - HOUR);
  const r = await s.run();
  assert.equal(r.sent, 0);
  assert.equal(s.sends.length, 0);
});

test("confirmed: a line from her after the booking stops it; one from before does not", async () => {
  const after = setup({ messages: [line({ ts: iso(NOW - HOUR), text: "[tapped: Confirm my call]" })] });
  assert.equal((await after.run()).sent, 0);
  assert.equal(after.sends.length, 0);

  const before = setup({ messages: [line({ ts: iso(NOW - 5 * HOUR), text: "hello" })] });
  assert.equal((await before.run()).sent, 1);
});

test("already reminded: his reminder or a message he typed after the booking stops it; an automatic one does not", async () => {
  const tap = setup({ messages: [line({ direction: "out", text: `[${CONFIRM_REMINDER_TEMPLATE}] Test, Sunday` })] });
  const r = await tap.run();
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.alreadyReminded, 1);

  const typed = setup({ messages: [line({ direction: "out", text: "See you tomorrow" })] });
  assert.equal((await typed.run()).sent, 0);

  const auto = setup({ messages: [line({ direction: "out", text: "[booking_confirmed_free_v4] Test" })] });
  assert.equal((await auto.run()).sent, 1);
});

test("too new, or the call too close: nothing; just inside both limits: sent", async () => {
  assert.equal((await setup({ bookings: [booking({ createdMs: NOW - 1.9 * HOUR })] }).run()).sent, 0);
  assert.equal((await setup({ bookings: [booking({ startMs: NOW + 6 * HOUR })] }).run()).sent, 0);
  assert.equal((await setup({ bookings: [booking({ createdMs: NOW - 2 * HOUR, startMs: NOW + 6.1 * HOUR })] }).run()).sent, 1);
});

test("a cancelled booking, another event, or no booking time: nothing", async () => {
  const p = planConfirmReminders({
    bookings: [
      booking({ uid: "a", status: "cancelled" }),
      booking({ uid: "b", eventSlug: "paid-plan", phones: ["9999900002"] }),
      booking({ uid: "c", createdMs: undefined, phones: ["9999900003"] }),
    ],
    messages: [],
    now: NOW,
    optedOut: new Set(),
    messagesOff: new Set(),
    covers: () => true,
  });
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.skipped, { notLive: 2, noBookingTime: 1 });
});

test("two calls for one woman: one reminder, for the earlier call", async () => {
  const s = setup({
    bookings: [booking({ uid: "later", startMs: NOW + 50 * HOUR }), booking({ uid: "earlier", startMs: NOW + 20 * HOUR })],
  });
  const r = await s.run();
  assert.equal(r.sent, 1);
  assert.deepEqual(s.claims(), [`earlier:${CONFIRM_REMINDER_KIND}`]);
});

test("STOP: nothing to her", async () => {
  const s = setup({ optedOut: [PHONE] });
  const r = await s.run();
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.optedOut, 1);
});

test("mode owner: only his own test identities; off: nothing is even read", async () => {
  const owner = setup({
    mode: "owner",
    bookings: [booking(), booking({ uid: "bk_owner", phones: [OWNER_PHONE], name: "Test Owner", email: "owner@example.com" })],
  });
  const r = await owner.run();
  assert.equal(r.sent, 1);
  assert.equal(owner.sends[0].phone, OWNER_PHONE);
  assert.equal(r.skipped.modeOff, 1);

  const off = setup({ mode: "off" });
  assert.equal((await off.run()).sent, 0);
  assert.deepEqual(off.reads, { bookings: 0, messages: 0 });
});

test("template switch off: nothing is read or sent", async () => {
  const s = setup({ flag: false });
  assert.equal((await s.run()).sent, 0);
  assert.deepEqual(s.reads, { bookings: 0, messages: 0 });
});

test("outside sending hours: nothing is read or sent", async () => {
  const s = setup({ now: NIGHT, bookings: [booking({ createdMs: NIGHT - 3 * HOUR, startMs: NIGHT + 30 * HOUR })] });
  assert.equal((await s.run()).sent, 0);
  assert.deepEqual(s.reads, { bookings: 0, messages: 0 });
});

test("Cal.com or the Messages tab unreadable: nothing sent", async () => {
  const cal = setup({ bookings: null });
  assert.equal((await cal.run()).sent, 0);
  assert.equal(cal.reads.messages, 0);
  const msgs = setup({ messages: null });
  assert.equal((await msgs.run()).sent, 0);
  assert.equal(msgs.sends.length, 0);
});

test("dry run: listed, not claimed, not sent", async () => {
  const s = setup({ dryRun: true });
  const r = await s.run();
  assert.equal(r.sent, 0);
  assert.equal(s.sends.length, 0);
  assert.deepEqual(s.claims(), []);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].who, "…0001");
  assert.match(r.items[0].action, /would send confirm_reminder_v1/);
});

test("out of send budget: nothing claimed, nothing sent", async () => {
  const s = setup({ budget: 0 });
  const r = await s.run();
  assert.equal(r.sent, 0);
  assert.deepEqual(s.claims(), []);
});

test("no ledger to claim in: nothing sent", async () => {
  const s = setup({ db: null });
  const r = await s.run();
  assert.equal(r.sent, 0);
  assert.equal(s.sends.length, 0);
  assert.equal(r.skipped.noLedger, 1);
});

test("template refused: claim freed and the job stops for this run", async () => {
  const s = setup({
    bookings: [booking({ uid: "a" }), booking({ uid: "b", phones: ["9999900002"] })],
    send: async () => ({ sent: false, error: "132001: Template name does not exist" }),
  });
  const r = await s.run();
  assert.equal(r.failed, 1);
  assert.equal(s.sends.length, 1, "the second is not tried");
  assert.deepEqual(s.claims(), [], "freed, so it can go once the template is fixed");
});

test("an unknown outcome keeps the claim: it must never go twice", async () => {
  const s = setup({ send: async () => ({ sent: false, error: "The operation was aborted due to timeout" }) });
  const r = await s.run();
  assert.equal(r.failed, 1);
  assert.deepEqual(s.claims(), [`bk_test_1:${CONFIRM_REMINDER_KIND}`]);
});

test("a server error with no code of Meta's own keeps the claim too", async () => {
  const s = setup({ send: async () => ({ sent: false, error: "500: unknown" }) });
  await s.run();
  assert.equal(s.claims().length, 1);
});

test("a dependency that throws is reported, never thrown", async () => {
  const s = setup();
  s.deps.readBookings = async () => { throw new Error("boom"); };
  const r = await s.run();
  assert.equal(r.error, "boom");
  assert.equal(r.sent, 0);
});

test("his do-not-message list: nothing to her, no claim, no send slot; unreadable, nobody gets one", async () => {
  const s = setup({ messagesOff: [PHONE], budget: 1, bookings: [booking(), booking({ uid: "bk_other", phones: ["9999900002"] })] });
  const r = await s.run();
  assert.deepEqual([r.sent, r.skipped.messagesOff, r.skipped.optedOut], [1, 1, undefined]);
  assert.deepEqual(s.sends.map((x) => x.phone), ["9999900002"]);
  assert.deepEqual(s.claims(), [`bk_other:${CONFIRM_REMINDER_KIND}`]);
  const unread = setup({ messagesOff: null });
  assert.equal((await unread.run()).sent, 0);
  assert.deepEqual(unread.claims(), []);
});

test("no place left before her call (lib/message-limit): not sent, not claimed, no budget; a place left: sent", async () => {
  const full = setup({ budget: 1 });
  full.ctx.hasRoom = async (who) => {
    assert.deepEqual([who.phone, who.startMs], [PHONE, NOW + 30 * HOUR]);
    return false;
  };
  const r = await full.run();
  assert.deepEqual([r.sent, r.skipped.messageLimit, full.sends.length, full.claims().length], [0, 1, 0, 0]);
  assert.equal(full.ctx.takeSend(), true, "the send is still in the budget");
  const free = setup();
  free.ctx.hasRoom = async () => true;
  assert.equal((await free.run()).sent, 1);
});
