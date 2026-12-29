/**
 * "She has not joined" (lib/waiting-nudge.ts; WA-02): his tap on Today, and
 * her tap on one of the message's two buttons. No test here reaches Meta,
 * WhatsApp, Google or Cal.com: the Cal.com read, the sends, the Sheets client
 * and the switches are fakes, D1 is node:sqlite, and every name, number and
 * address is made up.
 *
 * The switch is tested both ways (off: nothing is sent and nothing is
 * claimed; on: exactly one, once per booking, never twice across taps).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { MATCH_COLUMNS, SHEET_NAME, colLetter, type SheetsClient } from "./lead-sheet.ts";
import { WAITING_BUTTON_TO_MIN } from "./next-action.ts";
import { ALERT_REASONS, alertText } from "./owner-alert.ts";
import { normaliseUpcoming, PRECALL_CLAIMS_DDL, type UpcomingBooking } from "./precall-story.ts";
import type { SendOutcome } from "./reminder-plan.ts";
import { allModesOff, MODE_DEFAULTS, type Modes, type SendMode } from "./send-modes.ts";
import { showUpSendKind } from "./show-up.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";
import { isTemplateConfigError } from "./whatsapp.ts";
import {
  decideWaitingNudge,
  isBookingUid,
  leadIdByPhone,
  newTimeLink,
  newTimeReplyText,
  readCalBookingByUid,
  runWaitingNudge,
  runWaitingReplies,
  SESSION_BOOKED_BASE,
  waitingAnswerOf,
  waitingTapsOf,
  WAITING_JOINING_BUTTON,
  WAITING_KIND,
  WAITING_MESSAGE_KIND,
  WAITING_NEW_TIME_BUTTON,
  WAITING_REFUSALS,
  WAITING_REPLY_KIND,
  WAITING_TEMPLATE,
  WAITING_WINDOW_MS,
  type WaitingRefusal,
  type WaitingTap,
} from "./waiting-nudge.ts";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const MIN = 60_000;
const START = Date.parse("2026-12-10T13:30:00Z"); // 19:00 IST
const UID = "booking-uid-0001";
const PHONE = "9000000001";
const MEET = "https://meet.google.com/abc-defg-hij";
const OWNER_EMAILS = ["owner-test@example.com"];
const FALLBACK = "https://example.com/book";

const rawBooking = (o: { uid?: string; status?: string; meet?: boolean; email?: string; phone?: string; slug?: string } = {}) => ({
  uid: o.uid ?? UID,
  status: o.status ?? "accepted",
  start: new Date(START).toISOString(),
  eventType: { slug: o.slug ?? "60min" },
  attendees: [{ name: "Asha Demo", email: o.email ?? "lead@example.com", phoneNumber: `+91${o.phone ?? PHONE}` }],
  ...(o.meet === false ? {} : { location: MEET }),
});
const booking = (o: Parameters<typeof rawBooking>[0] = {}) => normaliseUpcoming(rawBooking(o)) as UpcomingBooking;

const modesOf = (mode: SendMode): Modes => ({ ...allModesOff(), waiting_nudge: mode });

// ── node:sqlite as D1 ────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier)) as { DatabaseSync: new (path: string) => SqliteDb };
  const sqlite = new mod.DatabaseSync(":memory:");
  for (const sql of PRECALL_CLAIMS_DDL) sqlite.exec(sql);
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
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
      .prepare(kind ? "SELECT uid, kind FROM booking_claims WHERE kind = ? ORDER BY uid" : "SELECT uid, kind FROM booking_claims ORDER BY kind, uid")
      .all(...(kind ? [kind] : []))
      .map(plain) as { uid: string; kind: string }[];
  return { db, claims };
}

// ── Names and words ──────────────────────────────────────────────────────────

test("the template, its two buttons, the switch and the one line she gets back", () => {
  assert.equal(WAITING_TEMPLATE, "call_waiting_v1");
  assert.equal(WAITING_JOINING_BUTTON, "Joining in 5 minutes");
  assert.equal(WAITING_NEW_TIME_BUTTON, "I need a new time");
  assert.equal(MODE_DEFAULTS.waiting_nudge, "owner");
  // The page may ask for the call fee first: the line is true whether it does or not.
  assert.equal(
    newTimeReplyText("https://example.com/x"),
    "No problem. Pick a new time here, and if the page asks for ₹199 first, pay that and then pick: https://example.com/x",
  );
  assert.doesNotMatch(newTimeReplyText("x"), /\n/, "one line");
  assert.equal(SESSION_BOOKED_BASE, "https://www.swapnilumbarkarfitness.in/session-booked?leadId=");
  assert.equal(newTimeLink("lead-id-1", FALLBACK), `${SESSION_BOOKED_BASE}lead-id-1`);
  assert.equal(newTimeLink("a b&c", FALLBACK), `${SESSION_BOOKED_BASE}a%20b%26c`);
  assert.equal(newTimeLink("", FALLBACK), FALLBACK);
  assert.equal(newTimeLink(null, FALLBACK), FALLBACK);
});

test("the Today button closes when the send's own window does", () => {
  assert.equal(WAITING_BUTTON_TO_MIN * MIN, WAITING_WINDOW_MS);
  assert.equal(WAITING_WINDOW_MS, 30 * MIN);
});

test("the owner has an alert for her 'Joining in 5 minutes' tap", () => {
  assert.ok((ALERT_REASONS as readonly string[]).includes("joining_5m"));
  assert.equal(alertText("joining_5m", "Asha Demo"), "She is joining in 5 minutes (Asha)");
});

test("every refusal has a status and a plain line; a booking with no Meet link is a 409 that says so", () => {
  for (const [reason, r] of Object.entries(WAITING_REFUSALS)) {
    assert.ok(r.status >= 400 && r.status < 600, reason);
    assert.ok(r.hint.length > 10, reason);
  }
  assert.equal(WAITING_REFUSALS.no_meet_link.status, 409);
  assert.match(WAITING_REFUSALS.no_meet_link.hint, /no Google Meet link/);
});

// ── The decision (pure) ──────────────────────────────────────────────────────

const decide = (o: Partial<Parameters<typeof decideWaitingNudge>[0]> = {}) =>
  decideWaitingNudge({ booking: booking(), now: START + 5 * MIN, mode: "on", optedOut: false, ownerEmails: OWNER_EMAILS, ...o });
const reasonOf = (d: ReturnType<typeof decideWaitingNudge>) => (d.send ? "send" : d.reason);

test("decideWaitingNudge: from the slot's start to 30 minutes after it, and only then", () => {
  assert.equal(reasonOf(decide({ now: START - MIN })), "before_start");
  assert.equal(reasonOf(decide({ now: START })), "send");
  assert.equal(reasonOf(decide({ now: START + 30 * MIN })), "send");
  assert.equal(reasonOf(decide({ now: START + 31 * MIN })), "too_late");
  const d = decide();
  assert.ok(d.send);
  assert.deepEqual(d.send && d.params, ["Asha", MEET]);
  assert.equal(d.send && d.phone, PHONE);
});

test("decideWaitingNudge: every other reason it does not go", () => {
  assert.equal(reasonOf(decide({ mode: "off" })), "switch_off");
  assert.equal(reasonOf(decide({ mode: null })), "switch_off");
  assert.equal(reasonOf(decide({ booking: null })), "cal_unavailable");
  assert.equal(reasonOf(decide({ booking: "not_found" })), "not_found");
  assert.equal(reasonOf(decide({ booking: booking({ status: "cancelled" }) })), "not_live");
  assert.equal(reasonOf(decide({ booking: booking({ slug: "another-event" }) })), "not_live");
  assert.equal(reasonOf(decide({ booking: booking({ meet: false }) })), "no_meet_link");
  assert.equal(reasonOf(decide({ booking: { ...booking(), phones: [] } })), "no_phone");
  // Only-me: a lead is not covered, his own test booking is.
  assert.equal(reasonOf(decide({ mode: "owner" })), "not_covered");
  assert.equal(reasonOf(decide({ mode: "owner", booking: booking({ email: OWNER_EMAILS[0] }) })), "send");
  // His alert number is never messaged as a lead.
  assert.equal(reasonOf(decide({ ownerAlertPhone: `91${PHONE}` })), "owner_number");
  assert.equal(reasonOf(decide({ ownerAlertPhone: "919000000009" })), "send");
  // STOP.
  assert.equal(reasonOf(decide({ optedOut: true })), "opted_out");
  // An unreadable STOP list refuses while the template is not on the Utility list.
  assert.equal(reasonOf(decide({ optedOut: null })), showUpSendKind(WAITING_TEMPLATE) === "marketing" ? "optout_unknown" : "send");
});

// ── His tap ──────────────────────────────────────────────────────────────────

function nudgeWorld(o: { mode?: SendMode; booking?: UpcomingBooking | "not_found" | null; now?: number; optedOut?: boolean | null; messagesOff?: boolean | null; outcome?: () => SendOutcome; db: D1Database | null; ownerAlertPhone?: string }) {
  const calls = { cal: 0, sends: [] as { to: string; template: string; params: string[] }[], optOut: 0 };
  const deps = {
    readModes: async () => modesOf(o.mode ?? "on"),
    readBooking: async () => {
      calls.cal++;
      return o.booking === undefined ? booking() : o.booking;
    },
    isOptedOut: async () => {
      calls.optOut++;
      return o.optedOut ?? false;
    },
    isMessagesOff: async () => o.messagesOff ?? false,
    db: async () => o.db,
    send: async (to: string, template: string, params: string[]) => {
      calls.sends.push({ to, template, params });
      return (o.outcome ?? (() => ({ sent: true, messageId: "wamid.our-nudge" })))();
    },
    isConfigError: isTemplateConfigError,
    ownerAlertPhone: () => o.ownerAlertPhone ?? "",
    ownerEmails: OWNER_EMAILS,
    now: () => o.now ?? START + 5 * MIN,
    log: () => {},
  };
  return { calls, deps };
}

test("waiting_nudge OFF: nothing is sent, nothing is claimed, and Cal.com is not even asked", async () => {
  const d = await openDb();
  const w = nudgeWorld({ mode: "off", db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: false, reason: "switch_off" });
  assert.equal(w.calls.cal, 0);
  assert.equal(w.calls.sends.length, 0);
  assert.deepEqual(d.claims(), []);
});

test("waiting_nudge ON: his tap sends exactly one, with her first name and the Meet link; a second tap sends nothing", async () => {
  const d = await openDb();
  const w = nudgeWorld({ db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: true });
  assert.deepEqual(w.calls.sends, [{ to: PHONE, template: "call_waiting_v1", params: ["Asha", MEET] }]);
  assert.equal(w.calls.cal, 1);
  assert.deepEqual(d.claims(), [
    { uid: UID, kind: WAITING_KIND },
    { uid: "wamid.our-nudge", kind: WAITING_MESSAGE_KIND },
  ]);
  assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: false, reason: "already_sent" });
  assert.equal(w.calls.sends.length, 1);
});

test("with a phone: it goes only when the booking's number is that one, and a mismatch claims nothing", async () => {
  const d = await openDb();
  for (const phone of ["9000000002", "", "null"]) {
    const w = nudgeWorld({ db: d.db });
    assert.deepEqual(await runWaitingNudge(UID, { ...w.deps, phone }), { ok: false, reason: "phone_mismatch" }, phone);
    assert.equal(w.calls.sends.length, 0);
  }
  assert.deepEqual(d.claims(), []);
  const w = nudgeWorld({ db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, { ...w.deps, phone: `+91 ${PHONE}` }), { ok: true });
  assert.equal(w.calls.sends.length, 1);
  assert.match(src("app/api/admin/waiting-nudge/route.ts"), /body\?\.phone === undefined \? \{\} : \{ phone: String\(body\.phone\) \}/, "no phone in the body: none is asked for");
});

test("two taps at the same moment: one message", async () => {
  const d = await openDb();
  const w = nudgeWorld({ db: d.db });
  const results = await Promise.all([runWaitingNudge(UID, w.deps), runWaitingNudge(UID, w.deps)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(w.calls.sends.length, 1);
});

test("waiting_nudge on only-me: a lead's booking is refused and nothing is claimed; his own test booking goes", async () => {
  const d = await openDb();
  const lead = nudgeWorld({ mode: "owner", db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, lead.deps), { ok: false, reason: "not_covered" });
  assert.equal(lead.calls.sends.length, 0);
  assert.deepEqual(d.claims(), []);
  const his = nudgeWorld({ mode: "owner", db: d.db, booking: booking({ email: OWNER_EMAILS[0] }) });
  assert.deepEqual(await runWaitingNudge(UID, his.deps), { ok: true });
  assert.equal(his.calls.sends.length, 1);
});

test("his tap is refused before the slot, 31 minutes after it, for a cancelled booking, for STOP, and with no Meet link", async () => {
  const d = await openDb();
  const cases: [Parameters<typeof nudgeWorld>[0], WaitingRefusal][] = [
    [{ db: d.db, now: START - MIN }, "before_start"],
    [{ db: d.db, now: START + 31 * MIN }, "too_late"],
    [{ db: d.db, booking: booking({ status: "cancelled" }) }, "not_live"],
    [{ db: d.db, booking: "not_found" }, "not_found"],
    [{ db: d.db, booking: null }, "cal_unavailable"],
    [{ db: d.db, optedOut: true }, "opted_out"],
    [{ db: d.db, messagesOff: true }, "messages_off"],
    [{ db: d.db, booking: booking({ meet: false }) }, "no_meet_link"],
    [{ db: d.db, ownerAlertPhone: `91${PHONE}` }, "owner_number"],
    [{ db: null }, "no_ledger"],
  ];
  for (const [world, reason] of cases) {
    const w = nudgeWorld(world);
    assert.deepEqual(await runWaitingNudge(UID, w.deps), { ok: false, reason }, reason);
    assert.equal(w.calls.sends.length, 0, reason);
  }
  assert.deepEqual(d.claims(), []);
  // A uid that is not a plain token never reaches Cal.com.
  const bad = nudgeWorld({ db: d.db });
  assert.deepEqual(await runWaitingNudge("../bookings?x=1", bad.deps), { ok: false, reason: "bad_uid" });
  assert.deepEqual(await runWaitingNudge("", bad.deps), { ok: false, reason: "bad_uid" });
  assert.equal(bad.calls.cal, 0);
});

test("a template Meta has not approved: he is told, the claim is freed, and a later tap can send", async () => {
  const d = await openDb();
  const refused = nudgeWorld({ db: d.db, outcome: () => ({ sent: false, error: "132001: Template name does not exist in the translation" }) });
  assert.deepEqual(await runWaitingNudge(UID, refused.deps), { ok: false, reason: "template_not_ready" });
  assert.deepEqual(d.claims(), []);
  const ok = nudgeWorld({ db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, ok.deps), { ok: true });
});

test("a send whose outcome is unknown keeps the claim, so a second tap cannot send it twice", async () => {
  const d = await openDb();
  const unknown = nudgeWorld({
    db: d.db,
    outcome: () => {
      throw new Error("The operation was aborted due to timeout");
    },
  });
  assert.deepEqual(await runWaitingNudge(UID, unknown.deps), { ok: false, reason: "send_failed" });
  assert.deepEqual(d.claims(), [{ uid: UID, kind: WAITING_KIND }]);
  const again = nudgeWorld({ db: d.db });
  assert.deepEqual(await runWaitingNudge(UID, again.deps), { ok: false, reason: "already_sent" });
  assert.equal(again.calls.sends.length, 0);
});

// ── Cal.com: one booking by uid (a fake fetch) ───────────────────────────────

test("readCalBookingByUid: one GET by uid; 404 is not_found; anything unexpected is null", async () => {
  const urls: string[] = [];
  const fetchOf = (status: number, body: unknown) => async (url: string) => {
    urls.push(url);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  const read = (status: number, body: unknown, uid = UID, apiKey: string | undefined = "made-up-key") =>
    readCalBookingByUid({ apiKey, uid, fetchImpl: fetchOf(status, body) });

  const found = (b: UpcomingBooking | "not_found" | null) => (b && b !== "not_found" ? b : null);
  const one = found(await read(200, { status: "success", data: rawBooking() }));
  assert.equal(one?.uid, UID);
  assert.equal(one?.meetUrl, MEET);
  assert.deepEqual(urls, [`https://api.cal.com/v2/bookings/${UID}`]);
  assert.equal(found(await read(200, { data: [rawBooking()] }))?.uid, UID);

  assert.equal(await read(404, {}), "not_found");
  assert.equal(await read(500, {}), null);
  assert.equal(await read(200, { data: rawBooking({ uid: "booking-uid-other" }) }), null, "another booking is never used");
  assert.equal(await read(200, { data: null }), null);
  assert.equal(await read(200, null), null);

  // No key, or a uid that is not a plain token: no request at all.
  const before = urls.length;
  assert.equal(await read(200, { data: rawBooking() }, UID, ""), null);
  assert.equal(await read(200, { data: rawBooking() }, "a/b?c"), null);
  assert.equal(urls.length, before);
  // A fetch that throws is swallowed.
  assert.equal(
    await readCalBookingByUid({
      apiKey: "made-up-key",
      uid: UID,
      fetchImpl: async () => {
        throw new Error("made-up network failure");
      },
    }),
    null,
  );
  assert.equal(isBookingUid("abcDEF_123-x"), true);
  assert.equal(isBookingUid("abc"), false);
  assert.equal(isBookingUid("has space"), false);
});

// ── Her tap ──────────────────────────────────────────────────────────────────

const NOW = START + 10 * MIN;
const tapMessage = (label: string, o: Partial<WaInbound> = {}): WaInbound => ({
  from: `91${PHONE}`,
  id: "wamid.her-tap-1",
  timestamp: String(Math.floor((NOW - MIN) / 1000)),
  type: "button",
  context: { id: "wamid.our-nudge" },
  button: { text: label, payload: label },
  ...o,
});
const delivery = (...messages: WaInbound[]): WaWebhook => ({
  entry: [{ changes: [{ value: { contacts: [{ wa_id: `91${PHONE}`, profile: { name: "Asha Demo" } }], messages } }] }],
});

test("waitingAnswerOf: only a tap of one of the two buttons, never typed text", () => {
  assert.equal(waitingAnswerOf(tapMessage("Joining in 5 minutes")), "joining");
  assert.equal(waitingAnswerOf(tapMessage("  joining in 5  MINUTES ")), "joining");
  assert.equal(waitingAnswerOf(tapMessage("I need a new time")), "new_time");
  assert.equal(waitingAnswerOf({ type: "interactive", interactive: { button_reply: { id: "x", title: "I need a new time" } } }), "new_time");
  assert.equal(waitingAnswerOf(tapMessage("Confirm my call")), null);
  assert.equal(waitingAnswerOf({ type: "text", text: { body: "I need a new time" } }), null);
  assert.equal(waitingAnswerOf(null), null);
});

test("waitingTapsOf: each tap once per message id, with the message it was tapped on", () => {
  const taps = waitingTapsOf(delivery(tapMessage("I need a new time"), tapMessage("I need a new time"), { type: "text", from: `91${PHONE}`, text: { body: "hello" } }));
  assert.equal(taps.length, 1);
  assert.equal(taps[0].phone, `91${PHONE}`);
  assert.equal(taps[0].answer, "new_time");
  assert.equal(taps[0].name, "Asha Demo");
  assert.equal(taps[0].messageId, "wamid.her-tap-1");
  assert.equal(taps[0].contextId, "wamid.our-nudge");
  assert.deepEqual(waitingTapsOf(null), []);
  assert.deepEqual(waitingTapsOf({}), []);
});

function replyWorld(o: { mode?: SendMode; db: D1Database | null; optedOut?: boolean | null; messagesOff?: boolean | null; leadId?: string | Error; outcome?: () => SendOutcome }) {
  const seen = { alerts: [] as string[], texts: [] as { to: string; text: string }[], mirrored: [] as string[] };
  const deps = {
    readModes: async () => modesOf(o.mode ?? "on"),
    db: async () => o.db,
    isOptedOut: async () => o.optedOut ?? false,
    isMessagesOff: async () => o.messagesOff ?? false,
    leadIdFor: async () => {
      if (o.leadId instanceof Error) throw o.leadId;
      return o.leadId ?? "lead-id-1";
    },
    fallbackLink: FALLBACK,
    sendText: async (to: string, text: string) => {
      seen.texts.push({ to, text });
      return (o.outcome ?? (() => ({ sent: true, messageId: "wamid.our-reply" })))();
    },
    appendMessage: async (m: { text: string }) => {
      seen.mirrored.push(m.text);
    },
    alertOwner: async (reason: "joining_5m" | "reschedule_asked", _tap: WaitingTap) => {
      seen.alerts.push(reason);
    },
    ownerEmails: OWNER_EMAILS,
    now: () => NOW,
    log: () => {},
    error: () => {},
  };
  return { seen, deps };
}
const tapsOf = (label: string, o: Partial<WaInbound> = {}) => waitingTapsOf(delivery(tapMessage(label, o)));
const resultsOf = (out: { result: string }[]) => out.map((x) => x.result);

test("her tap, switch OFF: nothing is sent to her, he is not alerted, nothing is claimed", async () => {
  const d = await openDb();
  const w = replyWorld({ mode: "off", db: d.db });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, w.deps)), ["switch_off"]);
  assert.deepEqual(w.seen, { alerts: [], texts: [], mirrored: [] });
  assert.deepEqual(d.claims(), []);
});

test("her tap, switch ON, 'I need a new time': one line with her link, one alert to him, once per tap", async () => {
  const d = await openDb();
  const w = replyWorld({ db: d.db });
  const taps = tapsOf("I need a new time");
  assert.deepEqual(resultsOf(await runWaitingReplies(taps, { trusted: true }, w.deps)), ["sent_link"]);
  assert.deepEqual(w.seen.texts, [{ to: `91${PHONE}`, text: newTimeReplyText(`${SESSION_BOOKED_BASE}lead-id-1`) }]);
  assert.deepEqual(w.seen.alerts, ["reschedule_asked"]);
  assert.deepEqual(w.seen.mirrored, [`[new time reply] ${newTimeReplyText(`${SESSION_BOOKED_BASE}lead-id-1`)}`]);
  assert.deepEqual(d.claims(), [{ uid: "wamid.her-tap-1", kind: WAITING_REPLY_KIND }]);
  // Meta delivers the same tap again: nothing more.
  assert.deepEqual(resultsOf(await runWaitingReplies(taps, { trusted: true }, w.deps)), ["already_handled"]);
  assert.equal(w.seen.texts.length, 1);
  assert.equal(w.seen.alerts.length, 1);
});

test("her tap, 'Joining in 5 minutes': he is alerted and nothing is sent to her", async () => {
  const d = await openDb();
  const w = replyWorld({ db: d.db });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("Joining in 5 minutes"), { trusted: true }, w.deps)), ["alerted"]);
  assert.deepEqual(w.seen.alerts, ["joining_5m"]);
  assert.deepEqual(w.seen.texts, []);
});

test("her tap: no lead id known, or the Sheets read fails, and she gets the fallback link", async () => {
  for (const leadId of ["", new Error("made-up sheets failure")]) {
    const d = await openDb();
    const w = replyWorld({ db: d.db, leadId });
    await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, w.deps);
    assert.deepEqual(w.seen.texts.map((t) => t.text), [newTimeReplyText(FALLBACK)]);
  }
});

test("her tap: an unverified delivery does nothing at all", async () => {
  const d = await openDb();
  const w = replyWorld({ db: d.db });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: false }, w.deps)), ["untrusted"]);
  assert.deepEqual(w.seen, { alerts: [], texts: [], mirrored: [] });
  assert.deepEqual(d.claims(), []);
});

test("her tap: a number that replied STOP gets no line back; he still hears she wants a new time", async () => {
  const d = await openDb();
  const w = replyWorld({ db: d.db, optedOut: true });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, w.deps)), ["opted_out"]);
  assert.deepEqual(w.seen.texts, []);
  assert.deepEqual(w.seen.alerts, ["reschedule_asked"]);
});

test("her tap on only-me: handled only for a message this file sent, or for his own test identity", async () => {
  const d = await openDb();
  const stranger = replyWorld({ mode: "owner", db: d.db });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, stranger.deps)), ["not_covered"]);
  assert.deepEqual(stranger.seen, { alerts: [], texts: [], mirrored: [] });
  assert.deepEqual(d.claims(), []);
  // The message she tapped on is one his tap sent (lib/waiting-nudge remembers its id).
  const sent = nudgeWorld({ mode: "owner", db: d.db, booking: booking({ email: OWNER_EMAILS[0] }) });
  assert.deepEqual(await runWaitingNudge(UID, sent.deps), { ok: true });
  const known = replyWorld({ mode: "owner", db: d.db });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, known.deps)), ["sent_link"]);
  assert.equal(known.seen.texts.length, 1);
});

test("her tap: an old delivery, no ledger, or a failed send never sends twice", async () => {
  const d = await openDb();
  const old = replyWorld({ db: d.db });
  const stale = tapsOf("I need a new time", { timestamp: String(Math.floor((NOW - 24 * 60 * MIN) / 1000)) });
  assert.deepEqual(resultsOf(await runWaitingReplies(stale, { trusted: true }, old.deps)), ["window_closed"]);
  const none = replyWorld({ db: null });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, none.deps)), ["no_ledger"]);
  assert.deepEqual(none.seen.texts, []);
  // WhatsApp refuses the line: the claim stays, so a redelivery does not alert him again.
  const failing = replyWorld({ db: d.db, outcome: () => ({ sent: false, error: "131047: Re-engagement message" }) });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, failing.deps)), ["send_failed"]);
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, failing.deps)), ["already_handled"]);
  assert.equal(failing.seen.alerts.length, 1);
  assert.equal(failing.seen.texts.length, 1);
});

// ── Her lead id, from a fake Sheets client ───────────────────────────────────

test("leadIdByPhone: two narrow columns, the newest row with her number, never the header", async () => {
  const asked: unknown[] = [];
  const sheetsOf = (leadIds: string[], phones: string[]) =>
    ({
      spreadsheets: {
        values: {
          batchGet: async (req: unknown) => {
            asked.push(req);
            return { data: { valueRanges: [{ values: [leadIds] }, { values: [phones] }] } };
          },
        },
      },
    }) as unknown as SheetsClient;
  const open = (leadIds: string[], phones: string[]) => async () => ({ sheets: sheetsOf(leadIds, phones), sheetId: "made-up-sheet" });
  const ids = ["Lead ID", "lead-id-old", "lead-id-other", "lead-id-new"];
  const phones = ["Phone", PHONE, "9000000002", `+91 ${PHONE}`];
  assert.equal(await leadIdByPhone(open(ids, phones), `91${PHONE}`), "lead-id-new");
  assert.equal(await leadIdByPhone(open(ids, phones), "9000000002"), "lead-id-other");
  assert.equal(await leadIdByPhone(open(ids, phones), "9000000009"), "");
  assert.equal(await leadIdByPhone(open([PHONE], [PHONE]), PHONE), "", "the header row is never a match");
  assert.equal(await leadIdByPhone(open([...ids, " "], [...phones, PHONE]), PHONE), "lead-id-new", "a row of hers with no id is passed over");
  const id = colLetter(MATCH_COLUMNS.leadId);
  const ph = colLetter(MATCH_COLUMNS.phone);
  assert.deepEqual(asked[0], { spreadsheetId: "made-up-sheet", ranges: [`${SHEET_NAME}!${id}:${id}`, `${SHEET_NAME}!${ph}:${ph}`], majorDimension: "COLUMNS" });
  // No usable number: Sheets is not opened.
  let opened = 0;
  assert.equal(
    await leadIdByPhone(async () => {
      opened++;
      return { sheets: sheetsOf([], []), sheetId: "x" };
    }, ""),
    "",
  );
  assert.equal(opened, 0);
});

// ── The two routes (source) ──────────────────────────────────────────────────

test("the admin route checks the admin key before anything else and answers a refusal with its line", () => {
  const route = src("app/api/admin/waiting-nudge/route.ts");
  const post = route.indexOf("export async function POST");
  const key = route.indexOf("if (!checkAdminKey(req)) return NextResponse.json({ error: \"unauthorized\" }, { status: 401 });", post);
  assert.ok(key > post && key < route.indexOf("req.json()", post));
  assert.ok(key < route.indexOf("runWaitingNudge(", post));
  assert.match(route, /NextResponse\.json\(\{ ok: false, reason: r\.reason, hint: refusal\.hint \}, \{ status: refusal\.status \}\)/);
  assert.doesNotMatch(route, /revalidate/);
});

test("the webhook handles her tap after the response, and only for a verified delivery", () => {
  const hook = src("app/api/whatsapp-webhook/route.ts");
  assert.match(hook, /const waitingTaps = gate\.trusted \? waitingTapsOf\(body\) : \[\];/);
  const taps = hook.indexOf("const waitingTaps = ");
  const after = hook.indexOf("after(async () => {", taps);
  const run = hook.indexOf("await runWaitingReplies(waitingTaps, { trusted: gate.trusted }, {", taps);
  assert.ok(taps > 0 && after > taps && run > after, "runWaitingReplies runs inside after()");
  // No lead id: /decode, never the bare Cal.com page.
  assert.match(hook.slice(run, hook.indexOf("});", run)), /fallbackLink: DECODE_PAGE_URL,/);
});

// ── Never automatic ──────────────────────────────────────────────────────────

test("never sent by a timer: the poll and every job leave the waiting nudge alone", async () => {
  const { readdirSync } = await import("node:fs");
  const jobs = readdirSync(new URL("../lib/jobs/", import.meta.url))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => `lib/jobs/${f}`);
  for (const path of ["app/api/cron/payment-reminder/route.ts", "lib/show-up.ts", ...jobs]) {
    const code = src(path);
    assert.doesNotMatch(code, /from "[^"]*waiting-nudge|runWaitingNudge|WAITING_TEMPLATE|"call_waiting_v1"|\/api\/admin\/waiting-nudge/, path);
  }
  // His tap is the one way in.
  assert.match(src("app/api/admin/waiting-nudge/route.ts"), /const r = await runWaitingNudge\(uid, \{/);
});

test("her tap: a number on his do-not-message list gets no line back; he still hears she wants a new time", async () => {
  const d = await openDb();
  const w = replyWorld({ db: d.db, messagesOff: true });
  assert.deepEqual(resultsOf(await runWaitingReplies(tapsOf("I need a new time"), { trusted: true }, w.deps)), ["messages_off"]);
  assert.deepEqual([w.seen.texts, w.seen.alerts], [[], ["reschedule_asked"]]);
});
