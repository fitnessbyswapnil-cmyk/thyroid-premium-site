/**
 * The 24-hour hold after a #131049 block (lib/wa-cap, WA-10) on the four
 * show-up sends of WA-02: morning-of, 10 minutes before, the no-show rebook
 * (lib/show-up, run in the poll) and the waiting nudge (lib/waiting-nudge,
 * his tap on Today).
 *
 * Every rule is run both ways: a capped number is held for each of the four,
 * an uncapped one is sent, and a template on the Utility list is never held.
 * Nothing here reaches Meta, WhatsApp, Google or Cal.com: wa_status and the
 * claims table are SQLite in memory, the senders are fakes, and every name and
 * number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRECALL_CLAIMS_DDL, normaliseUpcoming, type UpcomingBooking } from "./precall-story.ts";
import type { CallReminderCandidate } from "./reminder-plan.ts";
import { allModesOff } from "./send-modes.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import {
  MORNING_OF_KIND,
  NOSHOW_REBOOK_KIND,
  SHOW_UP_STAGES,
  STARTING_10M_KIND,
  settleShowUpCap,
  showUpMarketingPhones,
  showUpSendKind,
  showUpSends,
  type ShowUpRun,
  type ShowUpSend,
  type ShowUpStage,
} from "./show-up.ts";
import { CAP_HOLD_HINT, isCappedNow, readCapHold } from "./wa-cap.ts";
import { MARKETING_CAP_CODE } from "./wa-delivery.ts";
import { UTILITY_TEMPLATES } from "./wa-optout.ts";
import { recordStatuses } from "./wa-status.ts";
import { WAITING_KIND, WAITING_REFUSALS, WAITING_TEMPLATE, runWaitingNudge } from "./waiting-nudge.ts";
import { isTemplateConfigError } from "./whatsapp.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const HOUR = 3_600_000;
const START = Date.parse("2026-12-10T13:30:00Z");
const NOW = START + 5 * 60_000;
const CAPPED = "9000000001";
const FREE = "9000000002";
const UID = "booking-uid-0001";
const MEET = "https://meet.google.com/abc-defg-hij";

/** wa_status with a #131049 for CAPPED two hours before NOW. */
async function blocked() {
  const o = sqliteD1({ schema: [src("migrations/0009_wa_status.sql")] });
  await recordStatuses(
    [{ messageId: "wamid.cap", status: "failed", timestamp: String(Math.floor((NOW - 2 * HOUR) / 1000)), errorCode: MARKETING_CAP_CODE, phone: `91${CAPPED}` }],
    { db: async () => o.db, now: () => NOW - 2 * HOUR },
  );
  return o;
}

/** Run the template as if it were on the Utility list, then put the list back. */
async function asUtility<T>(template: string, work: () => Promise<T>): Promise<T> {
  const had = UTILITY_TEMPLATES.has(template);
  (UTILITY_TEMPLATES as Set<string>).add(template);
  try {
    return await work();
  } finally {
    if (!had) (UTILITY_TEMPLATES as Set<string>).delete(template);
  }
}

/** Run with the three show-up templates off the Utility list (as if Meta moved them to Marketing), then put the list back. */
async function asMarketing(work: () => Promise<void>): Promise<void> {
  const names = Object.values(SHOW_UP_STAGES).map((s) => s.template);
  names.forEach((t) => (UTILITY_TEMPLATES as Set<string>).delete(t));
  try {
    await work();
  } finally {
    names.forEach((t) => (UTILITY_TEMPLATES as Set<string>).add(t));
  }
}

// ── The poll: morning-of, 10 minutes before, no-show rebook ──────────────────

const zero = () => ({ toSend: 0, modeOff: 0, ownerNumber: 0, alreadySent: 0, optedOut: 0, held: 0, capHeld: 0 });
const sendOf = (stage: ShowUpStage, phone: string, row: number): ShowUpSend => ({
  stage, uid: `uid-${stage}-${row}`, phone, name: "Asha", rowNumber: row, sessionAt: START, template: SHOW_UP_STAGES[stage].template, params: ["Asha"],
});
function runOf(): ShowUpRun {
  const call = [] as CallReminderCandidate[];
  const run = {
    call24: call, call1: call,
    starting10m: [sendOf("starting_10m", CAPPED, 2), sendOf("starting_10m", FREE, 3)],
    morningOf: [sendOf("morning_of", CAPPED, 4), sendOf("morning_of", FREE, 5)],
    noShow: [sendOf("noshow_rebook", CAPPED, 6), sendOf("noshow_rebook", FREE, 7)],
    summary: {
      modes: null, freshBooking: 0, late1h: 0,
      starting10m: { ...zero(), noUid: 0, noMeetLink: 0 },
      morningOf: { ...zero(), noUid: 0, freshBooking: 0 },
      noShow: { ...zero(), marks: null, notDue: 0, outsideHours: 0, noBooking: 0, notLive: 0, rebooked: 0, noLeadId: 0, testIdentity: 0 },
    },
  };
  return run as unknown as ShowUpRun;
}
const phones = (list: ShowUpSend[]) => list.map((s) => s.phone);
const STAGES: ShowUpStage[] = ["starting_10m", "morning_of", "noshow_rebook"];

test("the three show-up templates are booking messages on the Utility list, and marketing off it", async () => {
  for (const stage of STAGES) assert.equal(showUpSendKind(SHOW_UP_STAGES[stage].template), "booking");
  await asMarketing(async () => {
    for (const stage of STAGES) assert.equal(showUpSendKind(SHOW_UP_STAGES[stage].template), "marketing");
  });
});

test("poll: off the Utility list, a capped number is held for each of the three, an uncapped one is sent", () => asMarketing(async () => {
  const o = await blocked();
  const run = runOf();
  const hold = await readCapHold(showUpMarketingPhones(run), { db: async () => o.db, now: () => NOW });
  assert.deepEqual([...hold], [CAPPED]);
  settleShowUpCap(run, hold);
  assert.deepEqual(phones(run.starting10m), [FREE]);
  assert.deepEqual(phones(run.morningOf), [FREE]);
  assert.deepEqual(phones(run.noShow), [FREE]);
  assert.deepEqual([run.summary.starting10m.capHeld, run.summary.morningOf.capHeld, run.summary.noShow.capHeld], [1, 1, 1]);
  assert.deepEqual([run.summary.starting10m.toSend, run.summary.morningOf.toSend, run.summary.noShow.toSend], [1, 1, 1]);
  assert.equal(showUpSends(run).length, 3);
  // Dedup ids and claim kinds are untouched: a held send leaves the same uid free for a later run.
  assert.deepEqual([STARTING_10M_KIND, MORNING_OF_KIND, NOSHOW_REBOOK_KIND], ["starting_10m", "morning_of", "noshow_rebook"]);
}));

test("poll: nobody capped, or the hold unreadable, holds nobody", async () => {
  const none = sqliteD1({ schema: [src("migrations/0009_wa_status.sql")] });
  const clean = runOf();
  settleShowUpCap(clean, await readCapHold(showUpMarketingPhones(clean), { db: async () => none.db, now: () => NOW }));
  assert.equal(showUpSends(clean).length, 6);
  const broken = sqliteD1({ schema: [src("migrations/0009_wa_status.sql")], failReads: true });
  const unread = runOf();
  settleShowUpCap(unread, await readCapHold(showUpMarketingPhones(unread), { db: async () => broken.db, now: () => NOW }));
  assert.equal(showUpSends(unread).length, 6);
  const noDb = runOf();
  settleShowUpCap(noDb, await readCapHold(showUpMarketingPhones(noDb), { db: async () => null, now: () => NOW }));
  assert.equal(showUpSends(noDb).length, 6);
});

test("poll: a stage whose template is on the Utility list is never held", () => asMarketing(async () => {
  const o = await blocked();
  for (const stage of STAGES) {
    await asUtility(SHOW_UP_STAGES[stage].template, async () => {
      const run = runOf();
      const hold = await readCapHold(showUpMarketingPhones(run), { db: async () => o.db, now: () => NOW });
      settleShowUpCap(run, hold);
      const list = stage === "starting_10m" ? run.starting10m : stage === "morning_of" ? run.morningOf : run.noShow;
      assert.deepEqual(phones(list), [CAPPED, FREE], `${stage} is utility`);
      assert.equal(showUpSends(run).length, 4, "the other two stages are still held");
    });
  }
  // All three utility: nothing to ask about, nothing held.
  const all = STAGES.map((s) => SHOW_UP_STAGES[s].template);
  all.forEach((t) => (UTILITY_TEMPLATES as Set<string>).add(t));
  try {
    const run = runOf();
    assert.deepEqual(showUpMarketingPhones(run), []);
    settleShowUpCap(run, new Set([CAPPED]));
    assert.equal(showUpSends(run).length, 6);
  } finally {
    all.forEach((t) => (UTILITY_TEMPLATES as Set<string>).delete(t));
  }
}));

test("poll: the route asks for the hold once, covers the show-up numbers, and settles before the first send", () => {
  const route = src("app/api/cron/payment-reminder/route.ts");
  assert.equal(route.match(/await readCapHold\(/g)?.length, 1, "ONE read");
  // The day 7 and day 30 messages (lib/timing-followup) are handed a reader, used only when one is due.
  assert.equal(route.match(/readCapHold\(/g)?.length, 2);
  assert.match(route, /capHold: \(phones\) => readCapHold\(phones, /);
  assert.match(route, /\.concat\(showUpMarketingPhones\(showUp\)\)/);
  assert.match(route, /settleShowUpCap\(showUp, capHold\);/);
  assert.ok(route.indexOf("settleShowUpCap(showUp, capHold)") < route.indexOf("await sendShowUp(showUp.starting10m)"));
  assert.ok(route.includes("settleShowUpOptOut(showUp, optedOut, "));
  assert.ok(route.indexOf("settleShowUpOptOut(showUp, optedOut, ") < route.indexOf("settleShowUpCap(showUp, capHold)"));
});

// ── The waiting nudge ────────────────────────────────────────────────────────

const booking = normaliseUpcoming({
  uid: UID,
  status: "accepted",
  start: new Date(START).toISOString(),
  eventType: { slug: "60min" },
  attendees: [{ name: "Asha Demo", email: "lead@example.com", phoneNumber: `+91${CAPPED}` }],
  location: MEET,
}) as UpcomingBooking;
const bookingFor = (phone: string) => ({ ...booking, phones: [phone] }) as UpcomingBooking;

function world(phone: string, wa: { db: import("./ledger.ts").D1Database } | null, opts: { isCapped?: (p: string) => Promise<boolean> } = {}) {
  const claims = sqliteD1({ schema: PRECALL_CLAIMS_DDL });
  const sends: string[] = [];
  const deps = {
    readModes: async () => ({ ...allModesOff(), waiting_nudge: "on" as const }),
    readBooking: async () => bookingFor(phone),
    isOptedOut: async () => false,
    isMessagesOff: async () => false,
    isCapped: opts.isCapped ?? (wa ? (p: string) => isCappedNow(p, { db: async () => wa.db, now: () => NOW }) : undefined),
    db: async () => claims.db,
    send: async (to: string) => {
      sends.push(to);
      return { sent: true, messageId: "wamid.our-nudge" };
    },
    isConfigError: isTemplateConfigError,
    now: () => NOW,
    log: () => {},
  };
  const claimed = () => (claims.sql.prepare("SELECT uid, kind FROM booking_claims").all() as { uid: string; kind: string }[]).map((r) => r.kind);
  return { deps, sends, claimed };
}

test("waiting nudge: a capped number is held, nothing is sent or claimed, and the tap can say why", async () => {
  const o = await blocked();
  const w = world(CAPPED, o);
  assert.equal(showUpSendKind(WAITING_TEMPLATE), "marketing");
  assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: false, reason: "capped" });
  assert.deepEqual(w.sends, []);
  assert.deepEqual(w.claimed(), []);
  assert.deepEqual(WAITING_REFUSALS.capped, { status: 409, hint: CAP_HOLD_HINT });
  assert.match(WAITING_REFUSALS.capped.hint, /marketing message/);
});

test("waiting nudge: an uncapped number is sent, once", async () => {
  const o = await blocked();
  const w = world(FREE, o);
  assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: true });
  assert.deepEqual(w.sends, [FREE]);
  assert.deepEqual(w.claimed(), [WAITING_KIND, "waiting_msg"]);
});

test("waiting nudge: the hold being unreadable, or throwing, sends as before; a utility template is never held", async () => {
  const broken = sqliteD1({ schema: [src("migrations/0009_wa_status.sql")], failReads: true });
  const unread = world(CAPPED, broken);
  assert.deepEqual(await runWaitingNudge(UID, unread.deps), { ok: true });
  const throws = world(CAPPED, null, { isCapped: async () => { throw new Error("boom"); } });
  assert.deepEqual(await runWaitingNudge(UID, throws.deps), { ok: true });

  const o = await blocked();
  await asUtility(WAITING_TEMPLATE, async () => {
    const w = world(CAPPED, o);
    let asked = 0;
    w.deps.isCapped = async (p) => {
      asked++;
      return isCappedNow(p, { db: async () => o.db, now: () => NOW });
    };
    assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: true });
    assert.deepEqual(w.sends, [CAPPED]);
    assert.equal(asked, 0, "not even asked");
  });
});

test("waiting nudge: the route's own default is the lib's isCappedNow, and no Meta event is added", () => {
  const lib = src("lib/waiting-nudge.ts");
  assert.match(lib, /\(deps\.isCapped \?\? isCappedNow\)\(decision\.phone\)/);
  assert.ok(lib.indexOf('refuse("capped", phone4)') < lib.indexOf("claimKind(db, uid, WAITING_KIND"));
  assert.doesNotMatch(lib + src("lib/show-up.ts"), /fbq|capi|sendMetaEvent|trackEvent/i);
});
