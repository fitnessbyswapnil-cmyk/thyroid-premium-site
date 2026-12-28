/**
 * lib/confirm-reply.ts: the replies to "Confirm my call", to the report
 * question's buttons, and to her report file, for the women WA_TEMPLATES_V3
 * covers. Run against node:sqlite as D1 (booking_claims and wa_flow_state are
 * created lazily, as in production), with every send, Cal.com read and
 * opt-out read injected. No network, fake identities only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONFIRM_REPLY_CLAIM_KIND,
  LINK_LOOKUP_MS,
  PHOTO_CHECK_TEXT,
  REPORT_AI_LINE,
  REPORT_ANSWER_CLAIM_KIND,
  REPORT_ANSWER_TEXT,
  REPORT_BUTTONS,
  calDownText,
  confirmTapsOf,
  currentBookingOf,
  firstTapText,
  isTypedConfirm,
  istClockTime,
  laterTapText,
  noBookingText,
  partnerAnswerTapsOf,
  reportAckText,
  reportAnswerOf,
  reportAnswerTapsOf,
  runConfirmReplies,
  runPartnerAnswers,
  runReportAck,
  runReportAnswers,
  soonText,
  whenLines,
  type ConfirmReplyCtx,
  type ConfirmReplyDeps,
  type PartnerAnswerDeps,
  type ReportAckDeps,
  type WebhookTap,
} from "./confirm-reply.ts";
import {
  MAX_PER_REQUEST,
  PRECALL_CLAIMS_DDL,
  STORY_CAPTION,
  STORY_CLAIM_KIND,
  STORY_VIDEO_URL,
  claimKind,
  type StorySendResult,
  type UpcomingBooking,
} from "./precall-story.ts";
import { readFlowState, recordMessage, recordReportAnswer, markReportAsked, claimStory as claimLeadStory } from "./wa-flow-state.ts";
import {
  BOOKING_V3_CONFIRM_BUTTON,
  BOOKING_V3_RESCHEDULE_BUTTON,
  DECODE_PAGE_URL,
  RESCHEDULED_NO_MEET_LINK,
  WHATSAPP_BUTTON_TITLE_MAX,
  WHATSAPP_INTERACTIVE_BODY_MAX,
  planCancelledMessage,
  sendWhatsAppButtons,
  type ReplyButton,
} from "./whatsapp.ts";
import { processWebhook, type WaInbound, type WaWebhook, type WebhookDeps, type ReportSavedInput } from "./wa-webhook.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { CONFIRM_TEXT_MARKER, confirmCallWhatsAppHref } from "./business-whatsapp.ts";
import { allModesOff, defaultModes, type Modes } from "./send-modes.ts";
import { SESSION_BOOKED_BASE, leadIdByPhone, newTimeLink, newTimeReplyText } from "./waiting-nudge.ts";
import { resultButtonReply } from "./welcome-plan.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import {
  DECIDES_SHARED_KIND,
  PARTNER_ANSWER_CLAIM_KIND,
  PARTNER_ANSWER_TEXT,
  PARTNER_ASK_KIND,
  PARTNER_ASK_TEXT,
  PARTNER_BUTTONS,
  type PartnerAnswer,
  type PartnerWrite,
} from "./partner-ask.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-07T10:00:00Z"); // 3:30 pm IST
const MIN = 60_000;
const HOUR = 60 * MIN;
const HER = "919990000001";
const OTHER = "919990000002";
const OWNER = "917987880954"; // BUILT_IN_OWNER_PHONES in lib/owner-filter
const SLOT_OLD = Date.parse("2026-12-09T13:30:00Z"); // Wed 7:00 pm IST
const SLOT_NEW = Date.parse("2026-12-10T12:30:00Z"); // Thu 6:00 pm IST
const WHEN_OLD = "Wednesday, 9 December 2026 at 07:00 pm IST";
const WHEN_NEW = "Thursday, 10 December 2026 at 06:00 pm IST";
const MEET = "https://meet.google.com/abc-defg-hij";
const MEET2 = "https://meet.google.com/xyz-wxyz-xyz";
/** Her own booking page, as the route finds it from her number. */
const HER_LINK = `${SESSION_BOOKED_BASE}dq_test_1`;

function booking(over: Partial<UpcomingBooking> = {}): UpcomingBooking {
  return {
    uid: "bk_1",
    startMs: SLOT_OLD,
    status: "accepted",
    eventSlug: "60min",
    phones: ["9990000001"],
    name: "Priya Testname",
    email: "priya@example.com",
    rescheduledFromUid: "",
    meetUrl: MEET,
    ...over,
  };
}

function tapMsg(over: Partial<WaInbound> = {}): WaInbound {
  return {
    from: HER,
    id: "wamid.tap1",
    timestamp: String(Math.floor((NOW - MIN) / 1000)),
    type: "button",
    button: { text: BOOKING_V3_CONFIRM_BUTTON, payload: BOOKING_V3_CONFIRM_BUTTON },
    context: { from: "917978460386", id: "wamid.conf1" },
    ...over,
  };
}

const delivery = (messages: WaInbound[], name = "Meera Profile"): WaWebhook => ({
  entry: [{ changes: [{ value: { contacts: [{ profile: { name }, wa_id: String(messages[0]?.from ?? HER) }], messages } }] }],
});
const tapsFrom = (...messages: WaInbound[]): WebhookTap[] => confirmTapsOf(delivery(messages));

// ── node:sqlite as D1 (empty: every table is created lazily) ─────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  // booking_claims up front only so claims() can read it before any claim;
  // the code under test still creates it (and wa_flow_state) lazily.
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
      .prepare(kind ? "SELECT uid, kind FROM booking_claims WHERE kind = ?" : "SELECT uid, kind FROM booking_claims")
      .all(...(kind ? [kind] : []))
      .map(plain);
  return { db, sqlite, claims };
}

// ── Harness ──────────────────────────────────────────────────────────────────

type Sent = { kind: "text" | "buttons" | "video"; to: string; body: string; buttons?: ReplyButton[] };

function harness(
  db: D1Database | null,
  over: Partial<ConfirmReplyDeps> & { bookings?: UpcomingBooking[] | null; text?: StorySendResult; buttons?: StorySendResult } = {},
) {
  const sent: Sent[] = [];
  const mirrored: string[] = [];
  const calls = { cal: 0, optout: 0, link: 0 };
  const deps: ConfirmReplyDeps = {
    readBookings: async () => {
      calls.cal++;
      return over.bookings === undefined ? [booking()] : over.bookings;
    },
    isOptedOut: async () => {
      calls.optout++;
      return false;
    },
    isMessagesOff: async () => false,
    db: async () => db,
    sendText: async (to, text) => {
      sent.push({ kind: "text", to, body: text });
      return over.text ?? { sent: true, messageId: `wamid.out${sent.length}` };
    },
    sendButtons: async (to, body, buttons) => {
      sent.push({ kind: "buttons", to, body, buttons });
      return over.buttons ?? { sent: true, messageId: `wamid.out${sent.length}` };
    },
    sendVideo: async (to, link) => {
      sent.push({ kind: "video", to, body: link });
      return { sent: true, messageId: "wamid.video" };
    },
    bookLink: async () => {
      calls.link++;
      return HER_LINK;
    },
    appendMessage: async (m) => {
      mirrored.push(`${m.direction}|${m.phone}|${m.text}`);
    },
    now: () => NOW,
    log: () => {},
    error: () => {},
    ...over,
  };
  return { deps, sent, mirrored, calls };
}

const ON: ConfirmReplyCtx = { mode: "on", storyMode: "on", trusted: true };
const results = (o: { result: string }[]) => o.map((x) => x.result);

/** Our booking_confirmed_free_v3 wamid.conf1 spoke about bk_1 at SLOT_OLD. */
async function mapConfirmation(db: D1Database, uid = "bk_1", startMs: number | null = SLOT_OLD, messageId = "wamid.conf1") {
  assert.equal(await recordMessage(db, { messageId, uid, kind: "confirm", startMs, at: NOW - 48 * HOUR }), true);
}

// ── The words ────────────────────────────────────────────────────────────────

test("the replies, word for word", () => {
  assert.equal(
    firstTapText("Priya", "Friday, 11 December 2026 at 07:00 pm IST", MEET),
    "Thank you, Priya 😊\n\n" +
      "✅ *Your call is confirmed*\n" +
      "📅 Friday, 11 December 2026\n" +
      "⏰ 7:00 pm IST\n" +
      `🔗 Google Meet: ${MEET}\n\n` +
      "One quick question before we talk:\n" +
      "📄 Do you have a recent thyroid blood report (TSH, T3, T4)?\n\n" +
      "When you send your report, our software reads the values so I can prepare your map before the call.",
  );
  assert.equal(
    laterTapText("Priya", WHEN_OLD, MEET, false),
    `You are all set, Priya ✅\n\n📅 Wednesday, 9 December 2026\n⏰ 7:00 pm IST\n🔗 Google Meet: ${MEET}\n\nSee you on the call 🙂`,
  );
  assert.equal(
    laterTapText("Priya", WHEN_NEW, MEET, true),
    "You are all set, Priya ✅\n\n" +
      "Your call was moved. Here is the new time:\n" +
      `📅 Thursday, 10 December 2026\n⏰ 6:00 pm IST\n🔗 Google Meet: ${MEET}\n\nSee you on the call 🙂`,
  );
  assert.equal(
    noBookingText(HER_LINK),
    "I cannot see a booked call on this number right now.\n\n📅 You can pick a time that suits you here:\nhttps://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_test_1",
  );
  assert.equal(DECODE_PAGE_URL, "https://www.swapnilumbarkarfitness.in/decode");
  assert.equal(soonText("7:00 pm IST", MEET), `⏰ Our call starts at 7:00 pm IST.\n\n🔗 Join here when it is time:\n${MEET}`);
  assert.equal(calDownText("Priya"), "Thank you, Priya 😊\n\n✅ Your call is confirmed.\n🔗 Your Google Meet link is in your Cal.com email.");
  assert.deepEqual(REPORT_ANSWER_TEXT, {
    yes: "Perfect 👍\n\n📄 Send a clear photo or the PDF right here, any time before our call.",
    no: "No problem at all 🙂\n\nCome to the call anyway. If you get tested before then (TSH, T3, T4), just send the report here.",
    old: "Send the old one anyway 📄\n\nIt still shows me where you started.",
  });
  assert.equal(
    reportAckText("Priya"),
    "Got it, thank you Priya 😊\n\n📄 I have your report now. I will go through it properly before our call, so we can spend our time on what matters for you.",
  );
  assert.equal(PHOTO_CHECK_TEXT, "Got it, I will check this.");
  assert.deepEqual(
    REPORT_BUTTONS.map((b) => b.title),
    ["Yes, I will send it", "No report yet", "Only an old one"],
  );
  assert.equal(istClockTime(Date.parse("2026-12-10T12:30:00Z")), "6:00 pm IST");
  assert.equal(istClockTime(Date.parse("2026-12-10T06:35:00Z")), "12:05 pm IST");
  assert.equal(istClockTime(Date.parse("2026-12-09T18:40:00Z")), "12:10 am IST");
});

test("the report request says once that our software reads the values, and no other reply says it", () => {
  const LINE = "When you send your report, our software reads the values so I can prepare your map before the call.";
  assert.equal(REPORT_AI_LINE, LINE);
  for (const [first, meet] of [["Priya", MEET], ["there", ""], ["", RESCHEDULED_NO_MEET_LINK]] as const) {
    const t = firstTapText(first, WHEN_OLD, meet);
    assert.equal(t.split(LINE).length - 1, 1, "exactly once");
    assert.ok(t.endsWith(`(TSH, T3, T4)?\n\n${LINE}`), "after the question, as its own line");
    assert.ok(t.length <= WHATSAPP_INTERACTIVE_BODY_MAX, "still fits a button message body");
  }
  // Only where the report is first asked for.
  const others = [
    laterTapText("Priya", WHEN_NEW, MEET, true),
    noBookingText(HER_LINK),
    soonText("6:00 pm IST", MEET),
    calDownText("Priya"),
    ...Object.values(REPORT_ANSWER_TEXT),
    reportAckText("Priya"),
  ];
  for (const t of others) assert.doesNotMatch(t, /\bAI\b/, t);
});

test("whenLines: split on the LAST ' at ' into a date and a time line, the hour's leading zero dropped", () => {
  assert.equal(whenLines("Friday, 11 December 2026 at 07:00 pm IST"), "📅 Friday, 11 December 2026\n⏰ 7:00 pm IST");
  assert.equal(whenLines("Thursday, 10 December 2026 at 11:30 am IST"), "📅 Thursday, 10 December 2026\n⏰ 11:30 am IST", "two-digit hour kept");
  assert.equal(whenLines("Meet at the gym at 09:05 am IST"), "📅 Meet at the gym\n⏰ 9:05 am IST", "the last ' at ' wins");
  assert.equal(whenLines("Friday, 11 December 2026"), "📅 Friday, 11 December 2026", "no ' at ': one date line");
  assert.equal(whenLines("  tomorrow evening  "), "📅 tomorrow evening");
});

test("report received reads first person: he will go through it, never 'Swapnil will'", () => {
  for (const name of ["Priya", "", "there"]) {
    const t = reportAckText(name);
    assert.match(t, /I will go through it/);
    assert.doesNotMatch(t, /Swapnil will/i);
  }
});

test("at most one smiley face in any reply", () => {
  const all = [
    firstTapText("Priya", WHEN_OLD, MEET),
    laterTapText("Priya", WHEN_NEW, MEET, true),
    noBookingText(HER_LINK),
    soonText("6:00 pm IST", MEET),
    calDownText("Priya"),
    ...Object.values(REPORT_ANSWER_TEXT),
    reportAckText("Priya"),
  ];
  for (const t of all) assert.ok((t.match(/🙂|😊/gu) ?? []).length <= 1, t);
});

test("every reply follows the wording rules: no dashes, no banned words, no price; button titles fit", () => {
  const all = [
    firstTapText("Priya", WHEN_OLD, MEET),
    laterTapText("Priya", WHEN_NEW, MEET, true),
    laterTapText("Priya", WHEN_NEW, RESCHEDULED_NO_MEET_LINK, false),
    noBookingText(HER_LINK),
    soonText("6:00 pm IST", MEET),
    calDownText("Priya"),
    ...Object.values(REPORT_ANSWER_TEXT),
    reportAckText("Priya"),
    PHOTO_CHECK_TEXT,
    ...REPORT_BUTTONS.map((b) => b.title),
  ];
  for (const t of all) {
    assert.doesNotMatch(t, /[–—]/, `no en or em dash: ${t}`);
    assert.doesNotMatch(t, /\b(unlock\w*|elevat\w*|transform\w*|journey\w*|weigh\w*)\b/i, t);
    assert.doesNotMatch(t, /₹|\brs\.?\s?\d|rupee|30,?000|\bprice\b|\bfee\b/i, t);
  }
  for (const b of REPORT_BUTTONS) assert.ok(b.title.length <= WHATSAPP_BUTTON_TITLE_MAX, b.title);
  assert.equal(new Set(REPORT_BUTTONS.map((b) => b.id)).size, REPORT_BUTTONS.length);
});

// ── Her booking (pure) ───────────────────────────────────────────────────────

test("current booking: the mapped uid when live, else her soonest not-past one; never a past one", () => {
  const sooner = booking({ uid: "bk_A", startMs: NOW + 5 * HOUR });
  const later = booking({ uid: "bk_B", startMs: SLOT_NEW });
  const mappedB = { messageId: "m", uid: "bk_B", kind: "confirm" as const, startMs: SLOT_NEW, at: NOW };
  assert.equal(currentBookingOf([sooner, later], HER, mappedB, NOW).booking?.uid, "bk_B", "the tapped message's booking");
  assert.equal(currentBookingOf([sooner, later], HER, mappedB, NOW).moved, false);
  assert.equal(currentBookingOf([later, sooner], HER, null, NOW).booking?.uid, "bk_A", "no mapping: the soonest");
  const past = booking({ uid: "bk_P", startMs: NOW - 2 * HOUR });
  const mappedPast = { ...mappedB, uid: "bk_P", startMs: NOW - 2 * HOUR };
  assert.equal(currentBookingOf([past], HER, mappedPast, NOW).booking, null, "a past booking is never hers now");
  assert.equal(currentBookingOf([past, later], HER, mappedPast, NOW).booking?.uid, "bk_B");
  assert.equal(currentBookingOf([past, later], HER, mappedPast, NOW).moved, true);
  const justStarted = booking({ uid: "bk_S", startMs: NOW - 59 * MIN });
  assert.equal(currentBookingOf([justStarted], HER, null, NOW).booking?.uid, "bk_S", "started under 60 minutes ago still counts");
  for (const b of [booking({ phones: ["9990000002"] }), booking({ status: "cancelled" }), booking({ eventSlug: "paid-90" }), booking({ startMs: NaN })]) {
    assert.equal(currentBookingOf([b], HER, null, NOW).booking, null, JSON.stringify(b));
  }
});

// ── 1. "Confirm my call" ─────────────────────────────────────────────────────

test("taps: every Confirm tap, once per message id, with her profile name and the tapped message id", () => {
  const taps = confirmTapsOf(
    delivery([
      tapMsg(),
      tapMsg(), // the same message twice in one delivery
      tapMsg({ id: "wamid.tap2", context: undefined }),
      tapMsg({ id: "wamid.tap3", button: { text: BOOKING_V3_RESCHEDULE_BUTTON, payload: BOOKING_V3_RESCHEDULE_BUTTON } }),
      { from: HER, id: "wamid.txt", type: "text", text: { body: "Confirm my call" } },
      { from: HER, id: "wamid.int", type: "interactive", interactive: { button_reply: { id: "x", title: BOOKING_V3_CONFIRM_BUTTON } } },
    ]),
  );
  assert.deepEqual(taps.map((t) => t.messageId), ["wamid.tap1", "wamid.tap2", "wamid.int"]);
  assert.deepEqual(taps.map((t) => t.contextId), ["wamid.conf1", "", ""]);
  assert.equal(taps[0].name, "Meera Profile");
  assert.deepEqual(confirmTapsOf(null), []);
  assert.deepEqual(confirmTapsOf({ entry: [{ changes: [{ value: { messages: [{}] } }] }] } as WaWebhook), []);
});

test("first tap: B with the report question and three buttons, then the story; the question is asked once", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await mapConfirmation(opened.db);
  const h = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ON, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].uid, "bk_1");
  assert.equal(out[0].story, "sent_video");
  assert.equal(h.sent.length, 2);
  assert.deepEqual(h.sent[0], {
    kind: "buttons",
    to: HER,
    body: firstTapText("Priya", WHEN_OLD, MEET),
    buttons: [
      { id: "report_yes", title: "Yes, I will send it" },
      { id: "report_no", title: "No report yet" },
      { id: "report_old", title: "Only an old one" },
    ],
  });
  assert.deepEqual(h.sent[1], { kind: "video", to: HER, body: STORY_VIDEO_URL });
  assert.equal(h.calls.cal, 1, "one Cal.com read for the reply and the story");
  assert.match(h.mirrored[0], /^out\|919990000001\|\[confirm reply\] Thank you, Priya 😊\n\n✅ \*Your call is confirmed\*\n📅 Wednesday/);
  assert.match(h.mirrored[0], /\[buttons\] Yes, I will send it \| No report yet \| Only an old one$/);
  assert.equal(h.mirrored[1], `out|${HER}|[precall story video] ${STORY_CAPTION}`);
  const state = await readFlowState(opened.db, HER);
  assert.equal(state?.reportAskedAt, NOW);
  assert.equal(state?.storyAt, NOW, "the per-lead story stamp");
  assert.deepEqual(opened.claims(STORY_CLAIM_KIND), [{ uid: "bk_1", kind: STORY_CLAIM_KIND }]);

  // A later tap (another message id): C, no question, no story.
  const again = await runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.tap2" })), ON, h.deps);
  assert.deepEqual(results(again), ["sent_again"]);
  assert.equal(again[0].story, undefined);
  assert.equal(h.sent.length, 3);
  assert.deepEqual(h.sent[2], { kind: "text", to: HER, body: laterTapText("Priya", WHEN_OLD, MEET, false) });
});

test("the bug: rescheduled, then a tap on the OLD confirmation still gets a reply about the NEW slot", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await mapConfirmation(opened.db); // wamid.conf1 → bk_1 at SLOT_OLD
  // bk_1 had the story under the old rules; Cal.com now lists only bk_2.
  opened.sqlite.prepare("INSERT INTO booking_claims (uid, kind, at) VALUES (?, ?, ?)").run("bk_1", STORY_CLAIM_KIND, NOW - 24 * HOUR);
  const moved = [booking({ uid: "bk_2", startMs: SLOT_NEW, rescheduledFromUid: "bk_1", meetUrl: MEET2 })];

  // Her first tap ever: B, with the new time. The story already went for this chain.
  const first = harness(opened.db, { bookings: moved });
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ON, first.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].uid, "bk_2");
  assert.equal(out[0].story, "already_sent");
  assert.deepEqual(first.sent.map((s) => s.kind), ["buttons"]);
  assert.equal(first.sent[0].body, firstTapText("Priya", WHEN_NEW, MEET2));

  // A later tap on that same old message: C, saying the call was moved.
  const later = harness(opened.db, { bookings: moved });
  const again = await runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.tap2" })), ON, later.deps);
  assert.deepEqual(results(again), ["sent_moved"]);
  assert.equal(again[0].uid, "bk_2");
  assert.deepEqual(later.sent, [{ kind: "text", to: HER, body: laterTapText("Priya", WHEN_NEW, MEET2, true) }]);
  assert.match(later.sent[0].body, /^You are all set, Priya ✅\n\nYour call was moved\. Here is the new time:\n📅 Thursday, 10 December 2026\n⏰ 6:00 pm IST\n/);
});

test("mapped uid still live: that booking, not a sooner one; a tap on the rescheduled message is not 'moved'", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await markReportAsked(opened.db, HER, NOW - HOUR); // not her first tap
  await mapConfirmation(opened.db, "bk_B", SLOT_NEW, "wamid.resched");
  const h = harness(opened.db, {
    bookings: [booking({ uid: "bk_A", startMs: NOW + 5 * HOUR }), booking({ uid: "bk_B", startMs: SLOT_NEW, meetUrl: MEET2 })],
  });
  const out = await runConfirmReplies(tapsFrom(tapMsg({ context: { id: "wamid.resched" } })), ON, h.deps);
  assert.deepEqual(results(out), ["sent_again"]);
  assert.equal(out[0].uid, "bk_B");
  assert.equal(h.sent[0].body, laterTapText("Priya", WHEN_NEW, MEET2, false));
});

test("no mapping (unknown or missing context id): her soonest live booking ahead; no Meet link says where it is", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await markReportAsked(opened.db, HER, NOW - HOUR);
  const h = harness(opened.db, {
    bookings: [
      booking({ uid: "bk_past", startMs: NOW - 3 * HOUR }),
      booking({ uid: "bk_other", phones: ["9990000002"], startMs: NOW + 2 * HOUR }),
      booking({ uid: "bk_late", startMs: SLOT_NEW }),
      booking({ uid: "bk_soonest", startMs: SLOT_OLD, meetUrl: undefined }),
    ],
  });
  const out = await runConfirmReplies(tapsFrom(tapMsg({ context: { id: "wamid.unknown" } }), tapMsg({ id: "wamid.tap2", context: undefined })), ON, h.deps);
  assert.deepEqual(results(out), ["sent_again", "sent_again"]);
  assert.deepEqual(out.map((o) => o.uid), ["bk_soonest", "bk_soonest"]);
  assert.equal(h.sent[0].body, laterTapText("Priya", WHEN_OLD, "in your Cal.com email", false));
  assert.equal(h.calls.cal, 1, "one Cal.com read for the whole delivery");
});

test("no live upcoming booking for her number: D, and the question is not spent", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  for (const bookings of [[], [booking({ phones: ["9990000002"] })], [booking({ startMs: NOW - 61 * MIN })], [booking({ status: "cancelled" })]]) {
    const h = harness(opened.db, { bookings });
    const out = await runConfirmReplies(tapsFrom(tapMsg({ id: `wamid.d${Math.random()}` })), ON, h.deps);
    assert.deepEqual(results(out), ["sent_no_booking"], JSON.stringify(bookings));
    assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: noBookingText(HER_LINK) }]);
  }
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null);
});

// ── D's link: her own booking page, or /decode ──────────────────────────────

/** A Leads tab of two columns, header row included, as leadIdByPhone reads it. */
const leadsTab = (ids: string[], phones: string[]) => async () => ({
  sheets: {
    spreadsheets: { values: { batchGet: async () => ({ data: { valueRanges: [{ values: [ids] }, { values: [phones] }] } }) } },
  } as unknown as SheetsClient,
  sheetId: "sheet-id",
});
/** The route's bookLink, over a made-up Leads tab. */
const linkFrom = (open: Parameters<typeof leadIdByPhone>[0]) => async (phone: string) =>
  newTimeLink(await leadIdByPhone(open, phone), DECODE_PAGE_URL);

test("no live booking: her own booking page when her lead id is known, /decode when her number has none", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const phones = ["Phone", "9990000002", "9990000001"];
  const cases: [string, string[], string][] = [
    ["known", ["Lead ID", "dq_other", "dq_hers"], `${SESSION_BOOKED_BASE}dq_hers`],
    ["her row has no id", ["Lead ID", "dq_other", ""], DECODE_PAGE_URL],
  ];
  for (const [name, ids, link] of cases) {
    const h = harness(opened.db, { bookings: [], bookLink: linkFrom(leadsTab(ids, phones)) });
    const out = await runConfirmReplies(tapsFrom(tapMsg({ id: `wamid.link.${name}` })), ON, h.deps);
    assert.deepEqual(results(out), ["sent_no_booking"], name);
    assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: noBookingText(link) }], name);
    assert.deepEqual(h.mirrored, [`out|${HER}|[confirm reply] ${noBookingText(link)}`], name);
  }
});

test("no live booking and the lookup throws, at once or later: the reply still goes, with /decode", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const failures: [string, ConfirmReplyDeps["bookLink"]][] = [
    ["rejects", linkFrom(async () => { throw new Error("Sheets down"); })],
    ["throws", () => { throw new Error("not wired"); }],
  ];
  for (const [name, bookLink] of failures) {
    const h = harness(opened.db, { bookings: [], bookLink });
    const out = await runConfirmReplies(tapsFrom(tapMsg({ id: `wamid.fail.${name}` })), ON, h.deps);
    assert.deepEqual(results(out), ["sent_no_booking"], name);
    assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: noBookingText(DECODE_PAGE_URL) }], name);
  }
});

test("no live booking and the lookup never answers: the reply goes after LINK_LOOKUP_MS, with /decode", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(null, { bookings: [], bookLink: () => new Promise<string>(() => {}) });
  const run = runConfirmReplies(tapsFrom(tapMsg()), ON, h.deps);
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await settle();
  t.mock.timers.tick(LINK_LOOKUP_MS - 1);
  await settle();
  assert.deepEqual(h.sent, [], "still waiting");
  t.mock.timers.tick(1);
  assert.deepEqual(results(await run), ["sent_no_booking"]);
  assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: noBookingText(DECODE_PAGE_URL) }]);
  assert.ok(LINK_LOOKUP_MS <= 5_000);
});

test("a woman with a live booking, or with Cal.com unreadable, never waits for a link lookup", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  for (const bookings of [[booking()], [booking({ startMs: NOW + 10 * MIN })], null]) {
    const h = harness(opened.db, { bookings });
    await runConfirmReplies(tapsFrom(tapMsg({ id: `wamid.nolink${Math.random()}` })), ON, h.deps);
    assert.equal(h.sent.length > 0, true);
    assert.equal(h.calls.link, 0);
  }
});

test("no text we write carries a Cal.com page to book on: the bare link lives in one constant, for the template's button", () => {
  const cancelled = (bookLink?: string) => planCancelledMessage({ fullName: "Priya", sessionWhen: WHEN_OLD, bookLink })!.text;
  const texts = [HER_LINK, DECODE_PAGE_URL].flatMap((link) => [
    noBookingText(link),
    cancelled(link),
    newTimeReplyText(link),
    resultButtonReply("book", link),
  ]);
  texts.push(
    cancelled(),
    resultButtonReply("question", ""),
    firstTapText("Priya", WHEN_OLD, MEET),
    laterTapText("Priya", WHEN_NEW, MEET, true),
    soonText("6:00 pm IST", ""),
    calDownText("Priya"),
    ...Object.values(REPORT_ANSWER_TEXT),
    reportAckText("Priya"),
  );
  for (const text of texts) {
    assert.doesNotMatch(text, /cal\.com\//i, text);
    assert.doesNotMatch(text, /[–—]/, text);
  }
  // Comments aside, the code names the page once: where the constant is set.
  const code = [
    "lib/confirm-reply.ts",
    "lib/whatsapp.ts",
    "lib/waiting-nudge.ts",
    "lib/welcome-plan.ts",
    "lib/booking-state.ts",
    "lib/booking-state-sheet.ts",
    "app/api/whatsapp-webhook/route.ts",
  ]
    .map((f) => src(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))
    .join("\n");
  assert.equal(code.split("cal.com/swapnil").length - 1, 1);
  assert.equal(code.split("FREE_CALL_BOOKING_URL").length - 1, 1);
});

test("her call starts within 30 minutes or started under 60 minutes ago: E with the time and the link", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const cases: [number, string][] = [
    [NOW + 20 * MIN, "3:50 pm IST"],
    [NOW + 30 * MIN, "4:00 pm IST"],
    [NOW - 30 * MIN, "3:00 pm IST"],
  ];
  for (const [startMs, time] of cases) {
    const h = harness(opened.db, { bookings: [booking({ startMs })] });
    const out = await runConfirmReplies(tapsFrom(tapMsg({ id: `wamid.e${startMs}` })), ON, h.deps);
    assert.deepEqual(results(out), ["sent_soon"]);
    assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: `⏰ Our call starts at ${time}.\n\n🔗 Join here when it is time:\n${MEET}` }]);
  }
  const notYet = harness(opened.db, { bookings: [booking({ startMs: NOW + 31 * MIN })] });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.e31" })), ON, notYet.deps)), ["sent_first"]);
  assert.deepEqual(notYet.sent.map((s) => s.kind), ["buttons", "video"], "31 minutes ahead: B, and the story (its own floor is 15 minutes)");
  assert.equal(soonText(istClockTime(NOW + 20 * MIN), RESCHEDULED_NO_MEET_LINK), "⏰ Our call starts at 3:50 pm IST.\n\n🔗 Your Google Meet link is in your Cal.com email.");
});

test("Cal.com unreadable: F with her WhatsApp first name; no question, no story", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { bookings: null });
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ON, h.deps);
  assert.deepEqual(results(out), ["sent_cal_down"]);
  assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: "Thank you, Meera 😊\n\n✅ Your call is confirmed.\n🔗 Your Google Meet link is in your Cal.com email." }]);
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null);
});

test("no ledger: C, never B (the question could be asked twice), and no story", async () => {
  const h = harness(null);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ON, h.deps);
  assert.deepEqual(results(out), ["sent_again"]);
  assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: laterTapText("Priya", WHEN_OLD, MEET, false) }]);
  const broken = harness({
    prepare: () => {
      throw new Error("D1 down");
    },
    batch: async () => {
      throw new Error("D1 down");
    },
  } as unknown as D1Database);
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ON, broken.deps)), ["sent_again"]);
});

test("double delivery: one tap never gets two replies, in turn or at the same moment", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const taps = tapsFrom(tapMsg());
  assert.deepEqual(results(await runConfirmReplies(taps, ON, h.deps)), ["sent_first"]);
  assert.deepEqual(results(await runConfirmReplies(taps, ON, h.deps)), ["already_replied"]);
  assert.equal(h.sent.filter((s) => s.kind !== "video").length, 1);
  assert.deepEqual(opened.claims(CONFIRM_REPLY_CLAIM_KIND), [{ uid: "wamid.tap1", kind: CONFIRM_REPLY_CLAIM_KIND }]);

  const both = await Promise.all([
    runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.tap9" })), ON, h.deps),
    runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.tap9" })), ON, h.deps),
  ]);
  assert.deepEqual(both.flatMap(results).sort(), ["already_replied", "sent_again"]);
});

test("a send that fails frees the tap's marker; Meta refusing the buttons still answers her once, as text", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await markReportAsked(opened.db, HER, NOW - HOUR);
  const failed = harness(opened.db, { text: { sent: false, error: "500: boom" } });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ON, failed.deps)), ["send_failed"]);
  assert.deepEqual(opened.claims(CONFIRM_REPLY_CLAIM_KIND), [], "a redelivery may try again");
  assert.equal(failed.mirrored.length, 0, "nothing mirrored that did not go");

  const fresh = await openDb();
  if (!fresh) return;
  const refused = harness(fresh.db, { buttons: { sent: false, rejected: true, error: "131009: bad parameter" } });
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ON, refused.deps);
  assert.deepEqual(results(out), ["sent_first_as_text"]);
  assert.deepEqual(refused.sent.slice(0, 2).map((s) => s.kind), ["buttons", "text"]);
  assert.equal(refused.sent[1].body, laterTapText("Priya", WHEN_OLD, MEET, false));
  // The question never reached her, so it is not counted as asked.
  assert.equal((await readFlowState(fresh.db, HER))?.reportAskedAt ?? null, null, "asked again on her next tap");
});

test("who: off, untrusted, stale, typed text, a reschedule tap and an opted-out number get nothing", async () => {
  const h = harness(null, {
    readBookings: async () => assert.fail("no Cal.com read"),
  });
  const tap = tapsFrom(tapMsg());
  assert.deepEqual(results(await runConfirmReplies(tap, { ...ON, mode: "off" }, h.deps)), ["switch_off"]);
  assert.deepEqual(results(await runConfirmReplies(tap, { ...ON, trusted: false }, h.deps)), ["untrusted"]);
  const stale = tapsFrom(tapMsg({ timestamp: String(Math.floor((NOW - 30 * HOUR) / 1000)) }));
  assert.deepEqual(results(await runConfirmReplies(stale, ON, h.deps)), ["window_closed"]);
  const typed = [{ ...tap[0], message: { from: HER, type: "text", text: { body: "Confirm my call" } } }];
  assert.deepEqual(results(await runConfirmReplies(typed, ON, h.deps)), ["not_confirm_tap"]);
  const reschedule = [{ ...tap[0], message: tapMsg({ button: { text: BOOKING_V3_RESCHEDULE_BUTTON, payload: BOOKING_V3_RESCHEDULE_BUTTON } }) }];
  assert.deepEqual(results(await runConfirmReplies(reschedule, ON, h.deps)), ["not_confirm_tap"], "runRescheduleReplies answers that one");
  const optedOut = harness(null, { isOptedOut: async () => true, readBookings: async () => assert.fail("no Cal.com read") });
  assert.deepEqual(results(await runConfirmReplies(tap, ON, optedOut.deps)), ["opted_out"]);
  assert.equal(h.sent.length + optedOut.sent.length, 0);
  // An unreadable opt-out list still answers a booking question.
  const unknown = harness(null, { isOptedOut: async () => null });
  assert.deepEqual(results(await runConfirmReplies(tap, ON, unknown.deps)), ["sent_again"]);
});

test("owner mode: a client is not covered (no reply, no claim); his test phone is", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const her = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), { ...ON, mode: "owner" }, her.deps);
  assert.deepEqual(results(out), ["not_covered"]);
  assert.equal(her.sent.length, 0);
  assert.deepEqual(opened.claims(), []);
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null);

  const him = harness(opened.db, { bookings: [booking({ phones: ["7987880954"], name: "Test Lead" })] });
  const mine = await runConfirmReplies(tapsFrom(tapMsg({ from: OWNER })), { ...ON, mode: "owner" }, him.deps);
  assert.deepEqual(results(mine), ["sent_first"]);
  assert.equal(him.sent[0].to, OWNER);
  assert.match(him.sent[0].body, /^Thank you, Test 😊\n/);
});

test("story switch off: B still goes, the story does not", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), { ...ON, storyMode: "off" }, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.deepEqual(h.sent.map((s) => s.kind), ["buttons"]);
});

test("at most MAX_PER_REQUEST taps are answered in one delivery", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const many = Array.from({ length: MAX_PER_REQUEST + 2 }, (_, i) => tapMsg({ id: `wamid.cap${i}` }));
  const out = await runConfirmReplies(tapsFrom(...many), ON, h.deps);
  assert.equal(out.filter((o) => o.result === "over_cap").length, 2);
});

// ── 2. The report question's buttons ─────────────────────────────────────────

const answerMsg = (id: string, buttonId: string, over: Partial<WaInbound> = {}): WaInbound => ({
  from: HER,
  id,
  timestamp: String(Math.floor((NOW - MIN) / 1000)),
  type: "interactive",
  interactive: { button_reply: { id: buttonId, title: REPORT_BUTTONS.find((b) => b.id === buttonId)?.title ?? "x" } },
  context: { id: "wamid.out1" },
  ...over,
});
const answersFrom = (...m: WaInbound[]) => reportAnswerTapsOf(delivery(m));

test("an answer is an interactive button_reply with one of our ids; a template button or typed text is not", () => {
  assert.equal(reportAnswerOf(answerMsg("a", "report_yes")), "yes");
  assert.equal(reportAnswerOf(answerMsg("a", "report_no")), "no");
  assert.equal(reportAnswerOf(answerMsg("a", "report_old")), "old");
  assert.equal(reportAnswerOf({ type: "button", button: { text: "Yes, I will send it", payload: "report_yes" } }), null);
  assert.equal(reportAnswerOf({ type: "text", text: { body: "report_yes" } }), null);
  assert.equal(reportAnswerOf(answerMsg("a", "something_else")), null);
  assert.deepEqual(answersFrom(answerMsg("a", "report_yes"), tapMsg()).map((t) => t.messageId), ["a"]);
});

test("answers: each gets its line once; a double tap or a redelivery sends nothing; a changed answer replies", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { readBookings: async () => assert.fail("'on' covers her without a Cal.com read") });
  const run = (m: WaInbound) => runReportAnswers(answersFrom(m), { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(results(await run(answerMsg("a1", "report_yes"))), ["sent_yes"]);
  assert.deepEqual(results(await run(answerMsg("a1", "report_yes"))), ["already_replied"], "the same message delivered again");
  assert.deepEqual(results(await run(answerMsg("a2", "report_yes"))), ["same_answer"], "a double tap");
  assert.deepEqual(results(await run(answerMsg("a3", "report_no"))), ["sent_no"]);
  assert.deepEqual(results(await run(answerMsg("a4", "report_old"))), ["sent_old"]);
  assert.deepEqual(
    h.sent.map((s) => s.body),
    [REPORT_ANSWER_TEXT.yes, REPORT_ANSWER_TEXT.no, REPORT_ANSWER_TEXT.old],
  );
  assert.equal((await readFlowState(opened.db, HER))?.reportAnswer, "old");
  assert.deepEqual(opened.claims(REPORT_ANSWER_CLAIM_KIND).length, 4);
  assert.match(h.mirrored[0], /^out\|919990000001\|\[report answer reply\] Perfect 👍\n/);
});

test("answers: no ledger still replies once; off, untrusted, stale and a client in owner mode get nothing", async () => {
  const h = harness(null);
  assert.deepEqual(results(await runReportAnswers(answersFrom(answerMsg("a1", "report_no")), { mode: "on", trusted: true }, h.deps)), ["sent_no"]);
  assert.deepEqual(h.sent.map((s) => s.body), [REPORT_ANSWER_TEXT.no]);
  const quiet = harness(null);
  const a = answersFrom(answerMsg("a1", "report_yes"));
  assert.deepEqual(results(await runReportAnswers(a, { mode: "off", trusted: true }, quiet.deps)), ["switch_off"]);
  assert.deepEqual(results(await runReportAnswers(a, { mode: "on", trusted: false }, quiet.deps)), ["untrusted"]);
  const stale = answersFrom(answerMsg("a1", "report_yes", { timestamp: String(Math.floor((NOW - 30 * HOUR) / 1000)) }));
  assert.deepEqual(results(await runReportAnswers(stale, { mode: "on", trusted: true }, quiet.deps)), ["window_closed"]);
  assert.deepEqual(results(await runReportAnswers(a, { mode: "owner", trusted: true }, quiet.deps)), ["not_covered"]);
  assert.equal(quiet.sent.length, 0);
});

// ── 3. Her report file ───────────────────────────────────────────────────────

function ackHarness(db: D1Database | null, over: Partial<ReportAckDeps> & { bookings?: UpcomingBooking[] | null } = {}) {
  const h = harness(db, over);
  const deps: ReportAckDeps = h.deps;
  return { ...h, deps };
}
const saved = (over: Partial<ReportSavedInput> = {}): ReportSavedInput => ({
  phone: HER,
  name: "Meera Profile",
  messageId: "wamid.img1",
  kind: "image",
  timestampS: Math.floor((NOW - MIN) / 1000),
  ...over,
});
/** The same file with her words on it, so it is surely her report. */
const report = (over: Partial<ReportSavedInput> = {}): ReportSavedInput => saved({ caption: "My TSH report", ...over });
const ACK = { mode: "on" as const, storyMode: "on" as const, trusted: true };

test("report: 'Got it' once a day however many pages; the first report may bring the story", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db);
  const first = await runReportAck(report(), ACK, h.deps);
  assert.equal(first.result, "sent_ack");
  assert.equal(first.kind, "report");
  assert.equal(first.received, "won");
  assert.equal(first.story, "sent_video");
  assert.deepEqual(h.sent.map((s) => s.kind), ["text", "video"], "the thank-you, then the story");
  assert.equal(h.sent[0].body, reportAckText("Priya"));
  assert.match(h.sent[0].body, /^Got it, thank you Priya 😊\n\n📄 I have your report now\. I will go through it properly/);
  assert.match(h.mirrored[0], /^out\|919990000001\|\[report ack\] Got it, thank you Priya 😊\n/);

  const page2 = await runReportAck(report({ messageId: "wamid.img2", kind: "document" }), ACK, h.deps);
  assert.equal(page2.result, "ack_taken");
  assert.equal(page2.received, "taken");
  assert.equal(page2.story, undefined);
  assert.equal(h.sent.length, 2);

  const tomorrow = ackHarness(opened.db, { now: () => NOW + 25 * HOUR });
  const next = await runReportAck(report({ messageId: "wamid.img3", timestampS: Math.floor((NOW + 25 * HOUR - MIN) / 1000) }), ACK, tomorrow.deps);
  assert.equal(next.result, "sent_ack");
  assert.deepEqual(tomorrow.sent.map((s) => s.kind), ["text"], "no second story");
  const state = await readFlowState(opened.db, HER);
  assert.equal(state?.reportReceivedAt, NOW, "the first report's stamp is kept");
});

test("report: the story never twice for a lead (already sent after B); no ledger means no thanks at all", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  assert.equal(await claimLeadStory(opened.db, HER, NOW - HOUR), "won");
  const h = ackHarness(opened.db, { bookings: [booking({ uid: "bk_new" })] });
  const r = await runReportAck(report(), ACK, h.deps);
  assert.equal(r.result, "sent_ack");
  assert.equal(r.story, "lead_already_sent");
  assert.deepEqual(h.sent.map((s) => s.kind), ["text"]);
  assert.deepEqual(opened.claims(STORY_CLAIM_KIND), [], "the booking marker is given back");

  const none = ackHarness(null);
  const quiet = await runReportAck(report(), ACK, none.deps);
  assert.equal(quiet.result, "ack_unclaimed");
  assert.equal(none.sent.length, 0);
});

test("report: off, untrusted, stale, opted out and a client in owner mode get no thanks", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db);
  assert.equal((await runReportAck(saved(), { ...ACK, mode: "off" }, h.deps)).result, "switch_off");
  assert.equal((await runReportAck(saved(), { ...ACK, trusted: false }, h.deps)).result, "untrusted");
  assert.equal((await runReportAck(saved({ timestampS: Math.floor((NOW - 30 * HOUR) / 1000) }), ACK, h.deps)).result, "window_closed");
  assert.equal((await runReportAck(saved(), { ...ACK, mode: "owner" }, h.deps)).result, "not_covered");
  assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt ?? null, null, "an uncovered woman's report is not stamped");
  const out = ackHarness(opened.db, { isOptedOut: async () => true });
  assert.equal((await runReportAck(saved(), ACK, out.deps)).result, "opted_out");
  assert.equal(h.sent.length + out.sent.length, 0);
});

// What the file is (lib/photo-kind) decides the words.

/** She tapped a report answer at `at`, for a booking made at `createdMs`. */
async function answered(db: D1Database, at: number, answer: "yes" | "old" = "yes") {
  assert.equal(await recordReportAnswer(db, HER, answer, at), "won");
}
const PAST_CALL = [booking({ startMs: NOW - 3 * HOUR, createdMs: NOW - 48 * HOUR })];
const CALL_AHEAD = [booking({ createdMs: NOW - 2 * HOUR })];

test("photo: a payment screenshot after the call gets only 'I will check this', and is not her report", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db, { bookings: PAST_CALL });
  const r = await runReportAck(saved({ caption: "report ke 500 rupaye bhej diye" }), ACK, h.deps);
  assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "payment", undefined, undefined]);
  assert.deepEqual(h.sent.map((s) => [s.kind, s.to, s.body]), [["text", HER, PHOTO_CHECK_TEXT]]);
  assert.deepEqual(h.mirrored, [`out|919990000001|[photo ack] ${PHOTO_CHECK_TEXT}`]);
  assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt ?? null, null);
});

test("photo: a bare photo after the call gets only 'I will check this', and is not her report", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await answered(opened.db, NOW - 24 * HOUR);
  // Cal.com has no call of hers, a past one, or one that started 10 minutes ago.
  for (const bookings of [[], PAST_CALL, [booking({ startMs: NOW - 10 * MIN, createdMs: NOW - 48 * HOUR })]]) {
    opened.sqlite.exec("UPDATE wa_flow_state SET report_acked_at = NULL");
    const h = ackHarness(opened.db, { bookings });
    const r = await runReportAck(saved(), ACK, h.deps);
    assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "unsure", undefined, undefined]);
    assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
    assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, null);
  }
});

test("photo: Cal.com cannot be read: 'I will check this', and a photo we cannot place still counts as received; a payment does not", async (t) => {
  for (const [caption, kind, received] of [[undefined, "unsure", "won"], ["payment done", "payment", undefined]] as const) {
    for (const over of [{ bookings: null }, { readBookings: async () => { throw new Error("Cal.com down"); } }]) {
      const opened = await openDb();
      if (!opened) return t.skip("node:sqlite unavailable");
      await answered(opened.db, NOW - HOUR);
      const h = ackHarness(opened.db, over);
      const r = await runReportAck(saved({ caption }), ACK, h.deps);
      assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", kind, received, undefined]);
      assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
      assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, received ? NOW : null);
    }
  }
});

test("photo: a caption about something else, or a report still to come, gets only 'I will check this' even after her yes, and she is still asked for her report", async (t) => {
  for (const caption of ["aaj ka lunch", "report kal bhejungi", "thyroid ki goli", "Report nai hai, ye meri dawai hai"]) {
    for (const bookings of [CALL_AHEAD, null]) {
      const opened = await openDb();
      if (!opened) return t.skip("node:sqlite unavailable");
      await answered(opened.db, NOW - HOUR);
      const h = ackHarness(opened.db, { bookings });
      const r = await runReportAck(saved({ caption }), ACK, h.deps);
      assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "unsure", undefined, undefined], caption);
      assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
      assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, null, caption);
    }
  }
});

test("photo: a bare first photo is noted; her report with words on it later still brings the story, once", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db, { bookings: CALL_AHEAD });
  const bareOne = await runReportAck(saved(), ACK, h.deps);
  assert.deepEqual([bareOne.result, bareOne.kind, bareOne.received, bareOne.story], ["sent_ack", "unsure", "won", undefined]);
  const named = await runReportAck(report({ messageId: "wamid.img2" }), ACK, h.deps);
  assert.deepEqual([named.result, named.kind, named.received, named.story], ["ack_taken", "report", "taken", "sent_video"]);
  const again = await runReportAck(report({ messageId: "wamid.img3" }), ACK, h.deps);
  assert.deepEqual([again.result, again.kind, again.received, again.story], ["ack_taken", "report", "taken", undefined]);
  assert.deepEqual(h.sent.map((s) => s.kind), ["text", "video"], "one short line, one story");
});

test("photo: 'Please check sir' on it is the same as no caption", async (t) => {
  for (const [yes, kind, text] of [[true, "report", reportAckText("Priya")], [false, "unsure", PHOTO_CHECK_TEXT]] as const) {
    const opened = await openDb();
    if (!opened) return t.skip("node:sqlite unavailable");
    if (yes) await answered(opened.db, NOW - HOUR);
    const h = ackHarness(opened.db, { bookings: CALL_AHEAD });
    const r = await runReportAck(saved({ caption: "Please check sir 🙏" }), ACK, h.deps);
    assert.deepEqual([r.kind, r.received], [kind, "won"]);
    assert.equal(h.sent[0].body, text);
  }
});

test("photo: a bare photo after she tapped yes, with her call ahead, is her report: the thank-you, then the story", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await answered(opened.db, NOW - HOUR);
  const h = ackHarness(opened.db, { bookings: CALL_AHEAD });
  const r = await runReportAck(saved(), ACK, h.deps);
  assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "report", "won", "sent_video"]);
  assert.deepEqual(h.sent.map((s) => s.kind), ["text", "video"]);
  assert.equal(h.sent[0].body, reportAckText("Priya"));

  // A second bare photo the next day: a report is in already, so we cannot tell what this one is.
  const at = NOW + 25 * HOUR;
  const next = ackHarness(opened.db, { bookings: CALL_AHEAD, now: () => at });
  const r2 = await runReportAck(saved({ messageId: "wamid.img2", timestampS: Math.floor((at - MIN) / 1000) }), ACK, next.deps);
  assert.deepEqual([r2.result, r2.kind, r2.received, r2.story], ["sent_ack", "unsure", "taken", undefined]);
  assert.deepEqual(next.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
  assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, NOW, "the first report's stamp is kept");
});

test("photo: her yes is older than this booking: 'I will check this', no story, but it counts as received so she is not reminded", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await answered(opened.db, NOW - 3 * HOUR);
  const h = ackHarness(opened.db, { bookings: CALL_AHEAD });
  const r = await runReportAck(saved(), ACK, h.deps);
  assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "unsure", "won", undefined]);
  assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
  assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, NOW);
});

test("photo: a PDF named like a lab report is her report, whatever else we know", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db);
  const r = await runReportAck(saved({ kind: "document", caption: "", filename: "TSH_report-2026.pdf" }), ACK, h.deps);
  assert.deepEqual([r.result, r.kind, r.received], ["sent_ack", "report", "won"]);
  assert.equal(h.sent[0].body, reportAckText("Priya"));
});

test("photo: a payment caption wins even when she tapped yes and her call is ahead; the report after it still counts", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await answered(opened.db, NOW - HOUR);
  const h = ackHarness(opened.db, { bookings: CALL_AHEAD });
  const pay = await runReportAck(saved({ caption: "Rs 500 paid" }), ACK, h.deps);
  assert.deepEqual([pay.result, pay.kind, pay.received, pay.story], ["sent_ack", "payment", undefined, undefined]);
  assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
  assert.equal((await readFlowState(opened.db, HER))?.reportReceivedAt, null, "she is still asked for her report");

  // One reply a day covers every kind of file; her report is still noted.
  const rep = await runReportAck(report({ messageId: "wamid.img2" }), ACK, h.deps);
  assert.deepEqual([rep.result, rep.kind, rep.received], ["ack_taken", "report", "won"]);
  assert.deepEqual(h.sent.filter((s) => s.kind === "text").length, 1);
});

test("photo: one 'I will check this' a day, however many she sends; no ledger sends nothing", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db, { bookings: [] });
  const run = (id: string, caption?: string) => runReportAck(saved({ messageId: id, caption }), ACK, h.deps);
  assert.equal((await run("p1", "payment done")).result, "sent_ack");
  assert.equal((await run("p2", "payment done")).result, "ack_taken");
  assert.equal((await run("p3")).result, "ack_taken");
  assert.equal(h.sent.length, 1);
  assert.equal(h.mirrored.length, 1);

  const none = ackHarness(null, { bookings: CALL_AHEAD });
  const quiet = await runReportAck(saved(), ACK, none.deps);
  assert.deepEqual([quiet.result, quiet.kind], ["ack_unclaimed", "unsure"]);
  assert.equal(none.sent.length, 0);
});

test("photo: her stored answers cannot be read: 'I will check this', and it still counts as received", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await answered(opened.db, NOW - HOUR);
  const unreadable = {
    ...opened.db,
    prepare: (sql: string) => {
      if (/^SELECT \* FROM wa_flow_state/.test(sql)) throw new Error("D1 down");
      return opened.db.prepare(sql);
    },
  } as D1Database;
  const h = ackHarness(unreadable, { bookings: CALL_AHEAD });
  const r = await runReportAck(saved(), ACK, h.deps);
  assert.deepEqual([r.result, r.kind, r.received, r.story], ["sent_ack", "unsure", "won", undefined]);
  assert.deepEqual(h.sent.map((s) => s.body), [PHOTO_CHECK_TEXT]);
});

test("photo: a woman who replied STOP, or is on his do-not-message list, gets nothing for any file", async (t) => {
  for (const [why, off] of [
    ["opted_out", { isOptedOut: async () => true }],
    ["messages_off", { isMessagesOff: async () => true }],
  ] as const) {
    for (const caption of ["payment done", "My TSH report", undefined]) {
      const opened = await openDb();
      if (!opened) return t.skip("node:sqlite unavailable");
      const h = ackHarness(opened.db, { bookings: CALL_AHEAD, ...off });
      assert.equal((await runReportAck(saved({ caption }), ACK, h.deps)).result, why);
      assert.deepEqual([h.sent, h.mirrored], [[], []]);
      assert.equal((await readFlowState(opened.db, HER))?.reportAckedAt ?? null, null, "the day's reply is not used up");
    }
  }
});

test("photo: a log line may say the kind, never her caption or the file name", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const lines: string[] = [];
  const h = ackHarness(opened.db, {
    text: { sent: false, error: "131000" },
    log: (l: string) => lines.push(l),
    error: (l: string) => lines.push(l),
  } as Partial<ReportAckDeps>);
  await runReportAck(saved({ caption: "payment for Meera", filename: "Meera_upi.pdf" }), ACK, h.deps);
  assert.ok(lines.includes("[report-ack] ***0001 send_failed kind=payment"), lines.join("\n"));
  assert.doesNotMatch(lines.join("\n"), /Meera|upi|payment for/i);
});

test("the webhook hands a SAVED photo or document to afterReportSaved, in the same after(); nothing else", async () => {
  const seen: ReportSavedInput[] = [];
  const queue: (() => Promise<void>)[] = [];
  const deps = (saved: boolean): WebhookDeps => ({
    appendMessage: async () => {},
    recordStatuses: async (items) => items.length,
    recordOptOut: async () => true,
    saveReport: async () => (saved ? { saved: true, created: false } : { saved: false, reason: "not_a_lead" }),
    afterReportSaved: async (r) => {
      seen.push(r);
    },
    after: (w) => {
      queue.push(w);
    },
    log: () => {},
    error: () => {},
  });
  const run = async () => {
    for (const w of queue.splice(0)) await w();
  };
  const image = { from: HER, id: "wamid.I", timestamp: "1796032800", type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg", caption: "payment done" } };
  const doc = { from: HER, id: "wamid.D", timestamp: "1796032800", type: "document", document: { id: "MEDIA2", filename: "tsh.pdf" } };
  const audio = { from: HER, id: "wamid.A", timestamp: "1796032800", type: "audio", audio: { id: "MEDIA3" } };
  await processWebhook(delivery([image, doc, audio] as WaInbound[]), deps(true), { trusted: true });
  await run();
  assert.deepEqual(seen, [
    { phone: HER, name: "Meera Profile", messageId: "wamid.I", kind: "image", timestampS: 1796032800, caption: "payment done", filename: "" },
    { phone: HER, name: "Meera Profile", messageId: "wamid.D", kind: "document", timestampS: 1796032800, caption: "", filename: "tsh.pdf" },
  ]);
  seen.length = 0;
  await processWebhook(delivery([image] as WaInbound[]), deps(false), { trusted: true });
  await run();
  assert.deepEqual(seen, [], "not saved (not a funnel lead): no reply");
  // A hook that throws never breaks the webhook.
  const throwing = { ...deps(true), afterReportSaved: async () => assert.fail("boom") };
  await processWebhook(delivery([image] as WaInbound[]), throwing, { trusted: true });
  await run();
});

// ── The sender ───────────────────────────────────────────────────────────────

type Call = { url: string; body: Record<string, unknown> };

async function withMeta(answer: () => Response, run: (calls: Call[]) => Promise<void>, env: Record<string, string | undefined> = { WHATSAPP_TOKEN: "tok", WHATSAPP_PHONE_NUMBER_ID: "PNID" }) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  const calls: Call[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("https://graph.facebook.com/")) throw new Error(`no network in tests: ${u}`);
    calls.push({ url: u, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return answer();
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
  }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const BUTTONS = REPORT_BUTTONS.map(({ id, title }) => ({ id, title }));

test("sendWhatsAppButtons: one Graph call, an interactive button message with up to three replies", async () => {
  await withMeta(
    () => json({ messages: [{ id: "wamid.b" }] }),
    async (calls) => {
      const r = await sendWhatsAppButtons("9990000001", "  Body text  ", BUTTONS);
      assert.deepEqual(r, { sent: true, messageId: "wamid.b" });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, "https://graph.facebook.com/v21.0/PNID/messages");
      assert.deepEqual(calls[0].body, {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: HER,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "Body text" },
          action: {
            buttons: [
              { type: "reply", reply: { id: "report_yes", title: "Yes, I will send it" } },
              { type: "reply", reply: { id: "report_no", title: "No report yet" } },
              { type: "reply", reply: { id: "report_old", title: "Only an old one" } },
            ],
          },
        },
      });
    },
  );
});

test("sendWhatsAppButtons: bad buttons, no body or no config attempt nothing; a refusal is reported as such", async () => {
  await withMeta(
    () => json({ error: { code: 131047, message: "Re-engagement message" } }, 400),
    async (calls) => {
      const four = [...BUTTONS, { id: "x", title: "Four" }];
      assert.deepEqual(await sendWhatsAppButtons(HER, "Body", four), { sent: false, skipped: "invalid_buttons" });
      assert.deepEqual(await sendWhatsAppButtons(HER, "Body", []), { sent: false, skipped: "invalid_buttons" });
      assert.deepEqual(await sendWhatsAppButtons(HER, "Body", [{ id: "a", title: "x".repeat(21) }]), { sent: false, skipped: "invalid_buttons" });
      assert.deepEqual(await sendWhatsAppButtons(HER, "Body", [{ id: "a", title: "Same" }, { id: "b", title: "Same" }]), { sent: false, skipped: "invalid_buttons" });
      assert.deepEqual(await sendWhatsAppButtons(HER, "  ", BUTTONS), { sent: false, skipped: "empty_message" });
      assert.deepEqual(await sendWhatsAppButtons("123", "Body", BUTTONS), { sent: false, skipped: "invalid_phone" });
      assert.equal(calls.length, 0);
      const r = await sendWhatsAppButtons(HER, "Body", BUTTONS);
      assert.equal(r.sent, false);
      assert.equal(r.rejected, true);
      assert.equal(r.windowClosed, true);
    },
  );
  await withMeta(
    () => json({}),
    async (calls) => {
      assert.deepEqual(await sendWhatsAppButtons(HER, "Body", BUTTONS), { sent: false, skipped: "whatsapp_not_configured" });
      assert.equal(calls.length, 0);
    },
    { WHATSAPP_TOKEN: undefined, WHATSAPP_PHONE_NUMBER_ID: undefined },
  );
});

// ── The route, read as source ────────────────────────────────────────────────

const ROUTE = src("app/api/whatsapp-webhook/route.ts");

test("route: the Confirm reply and the report answers run only in after(), only when WA_TEMPLATES_V3 is not off", () => {
  const gate = ROUTE.indexOf('if (v3Mode !== "off")');
  for (const [extract, run] of [
    ["const confirms = confirmTapsOf(body);", "await runConfirmReplies(confirms, { mode: v3Mode, storyMode, trusted: gate.trusted, modes: sendModes }, {"],
    ["const answers = reportAnswerTapsOf(body);", "await runReportAnswers(answers, { mode: v3Mode, trusted: gate.trusted }, {"],
    ["const partnerAnswers = partnerAnswerTapsOf(body);", "await runPartnerAnswers(partnerAnswers, { mode: v3Mode, trusted: gate.trusted, modes: sendModes }, {"],
  ]) {
    const at = ROUTE.indexOf(extract);
    const afterCall = ROUTE.indexOf("after(async () => {", at);
    const call = ROUTE.indexOf(run, afterCall);
    assert.ok(gate > 0 && at > gate && afterCall > at && call > afterCall, `gate → extract → after() → run: ${run}`);
  }
  assert.doesNotMatch(ROUTE, /\n\s*run(ConfirmReplies|ReportAnswers|ReportAck|PartnerAnswers)\(/, "never a bare promise");
  assert.ok(ROUTE.indexOf("await processWebhook(") < gate, "her tap is stored first");
  // The story path leaves covered women to this flow.
  assert.match(ROUTE, /await runPrecallStory\(inbounds, \{ mode: storyMode, trusted: gate\.trusted, v3Mode \}/);
  // The report thanks is passed to processWebhook (whose after() runs it) only when the switch is not off.
  assert.match(ROUTE, /const reportAckMode = waTemplatesV3Mode\(\);/);
  assert.match(ROUTE, /\.\.\.\(reportAckMode !== "off"\s*\?\s*\{ afterReportSaved: \(saved\) => runReportAck\(saved, reportAckCtx, reportAckDeps\) \}\s*:\s*\{\}\)/);
  assert.match(ROUTE, /storyMode: precallStoryMode\(process\.env\[PRECALL_STORY_ENV\]\),\n\s*trusted: gate\.trusted,/);
  assert.match(ROUTE, /sendButtons: sendWhatsAppButtons/);
  // The Confirm reply and the result reply find her booking page the same way.
  assert.equal(
    ROUTE.split("bookLink: async (phone) => newTimeLink(await leadIdByPhone(getSheetsClient, phone), DECODE_PAGE_URL),").length - 1,
    2,
  );
  // Still one Cal.com read per request, shared by every path.
  assert.equal(ROUTE.split("readUpcomingCalBookings({").length - 1, 1);
  // Six reply paths and the owner's reply alert (lib/owner-alert) share it.
  assert.equal(ROUTE.split("readBookings: readUpcoming").length - 1, 7);
  // The two switches (lib/send-modes) are read at most once per request, lazily.
  assert.match(ROUTE, /let modesRead: Promise<Modes> \| null = null;\n\s*const sendModes = \(\) => \(modesRead \?\?= readModes\(\)\);/);
  assert.equal(ROUTE.split("readModes(").length - 1, 1, "one read site");
  assert.match(ROUTE, /writePartnerOnCall: \(phone, answer\) => writePartnerOnCall\(getSheetsClient, phone, answer\)/);
  assert.match(ROUTE, /return NextResponse\.json\(\{ ok: true \}\);\n\}\s*$/);
});

test("no name and no Meet link never read oddly", () => {
  const CALDOWN = "Thank you 😊\n\n✅ Your call is confirmed.\n🔗 Your Google Meet link is in your Cal.com email.";
  assert.equal(calDownText("there"), CALDOWN);
  assert.equal(calDownText(""), CALDOWN);
  assert.equal(
    reportAckText("there"),
    "Got it, thank you 😊\n\n📄 I have your report now. I will go through it properly before our call, so we can spend our time on what matters for you.",
  );
  assert.match(firstTapText("there", "Wednesday, 9 December 2026 at 06:00 pm IST", "https://meet.google.com/abc-defg-hij"), /^Thank you 😊\n\n✅ \*Your call is confirmed\*\n/);
  assert.match(laterTapText("", "Thursday, 10 December 2026 at 11:00 am IST", "x", true), /^You are all set ✅\n\nYour call was moved\./);
  const NO_LINK = "🔗 Your Google Meet link is in your Cal.com email.";
  for (const meet of ["", "  ", RESCHEDULED_NO_MEET_LINK]) {
    assert.ok(firstTapText("Priya", "Wednesday, 9 December 2026 at 06:00 pm IST", meet).includes(`⏰ 6:00 pm IST\n${NO_LINK}\n\n`), JSON.stringify(meet));
    assert.ok(laterTapText("Priya", "Wednesday, 9 December 2026 at 06:00 pm IST", meet, false).includes(`\n${NO_LINK}\n\n`), JSON.stringify(meet));
  }
  assert.equal(soonText("6:00 pm IST", ""), `⏰ Our call starts at 6:00 pm IST.\n\n${NO_LINK}`);
  assert.equal(soonText("6:00 pm IST", "in your Cal.com email"), `⏰ Our call starts at 6:00 pm IST.\n\n${NO_LINK}`);
  assert.equal(
    soonText("6:00 pm IST", "https://meet.google.com/abc-defg-hij"),
    "⏰ Our call starts at 6:00 pm IST.\n\n🔗 Join here when it is time:\nhttps://meet.google.com/abc-defg-hij",
  );
});

test("a tap from her Leads row number resolves the booking that holds her other number", () => {
  // The confirmation also goes to her row's number; she taps it there.
  const theirs = booking({ uid: "bk_row", startMs: SLOT_NEW, phones: ["9990000002"] });
  const mapped = { messageId: "m_row", uid: "bk_row", kind: "confirm" as const, startMs: SLOT_NEW, at: NOW };
  const r = currentBookingOf([theirs], HER, mapped, NOW);
  assert.equal(r.booking?.uid, "bk_row", "our own message's booking, whichever number it holds");
  assert.equal(r.moved, false);
  // Without the mapping a stranger's booking is never hers.
  assert.equal(currentBookingOf([theirs], HER, null, NOW).booking, null);
  // A cancelled or past mapped booking is not used.
  assert.equal(currentBookingOf([booking({ uid: "bk_row", phones: ["9990000002"], status: "cancelled" })], HER, mapped, NOW).booking, null);
});

test("answers: a reply that did not go gives back the tap and the answer, so her next tap is answered", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const down = harness(opened.db, { text: { sent: false, rejected: true, error: "131000: boom" } });
  const run = (h: ReturnType<typeof harness>, m: WaInbound) => runReportAnswers(answersFrom(m), { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(results(await run(down, answerMsg("f1", "report_yes"))), ["send_failed"]);
  assert.equal((await readFlowState(opened.db, HER))?.reportAnswer ?? null, null, "the answer is not kept");
  assert.deepEqual(opened.claims(REPORT_ANSWER_CLAIM_KIND), [], "the tap's marker is given back");
  const up = harness(opened.db);
  assert.deepEqual(results(await run(up, answerMsg("f2", "report_yes"))), ["sent_yes"], "the same answer, tapped again, is answered");
  assert.deepEqual(results(await run(up, answerMsg("f1", "report_yes"))), ["same_answer"], "and a late redelivery of the first tap sends nothing");
  assert.equal(up.sent.length, 1);
});

// ── 4. The booked page's typed sentence (switch confirm_text, BK-01) ─────────

/** The two switches as the route hands them over: one counted read. */
function modesOf(over: Partial<Modes> = {}) {
  let reads = 0;
  const read = async (): Promise<Modes> => {
    reads++;
    return { ...allModesOff(), ...over };
  };
  return Object.assign(read, { reads: () => reads });
}
const withModes = (over: Partial<Modes>, base: ConfirmReplyCtx = ON): ConfirmReplyCtx => ({ ...base, modes: modesOf(over) });
const readsOf = (ctx: { modes?: unknown }) => (ctx.modes as ReturnType<typeof modesOf>).reads();

/** Exactly what the "Confirm on WhatsApp" button pre-types. */
const SENTENCE = decodeURIComponent(confirmCallWhatsAppHref("Priya Testname", "Wednesday, 9 December 2026", "7:00 pm", "").split("?text=")[1]);

const typedMsg = (over: Partial<WaInbound> = {}): WaInbound => ({
  from: HER,
  id: "wamid.typed1",
  timestamp: String(Math.floor((NOW - MIN) / 1000)),
  type: "text",
  text: { body: SENTENCE },
  ...over,
});

test("typed sentence: plain text carrying the page's marker counts as a confirmation; nothing else typed does", () => {
  assert.ok(SENTENCE.includes(CONFIRM_TEXT_MARKER));
  assert.equal(isTypedConfirm(typedMsg()), true);
  assert.equal(isTypedConfirm(typedMsg({ text: { body: `${SENTENCE} See you then.` } })), true, "she added a line");
  assert.equal(isTypedConfirm(typedMsg({ text: { body: "Confirm my call" } })), false, "the button's label, typed");
  assert.equal(isTypedConfirm(typedMsg({ text: { body: "I booked my call" } })), false);
  assert.equal(isTypedConfirm(typedMsg({ text: { body: "" } })), false);
  assert.equal(isTypedConfirm(typedMsg({ type: "image" })), false, "only a text message");
  assert.equal(isTypedConfirm(tapMsg({ button: { text: SENTENCE, payload: SENTENCE } })), false, "a button is never the typed sentence");
  assert.equal(isTypedConfirm({ type: "interactive", interactive: { button_reply: { id: "x", title: SENTENCE } } }), false);
  assert.equal(isTypedConfirm(null), false);

  const taps = tapsFrom(typedMsg(), typedMsg(), typedMsg({ id: "wamid.typed2", text: { body: "hi" } }), tapMsg());
  assert.deepEqual(taps.map((t) => t.messageId), ["wamid.typed1", "wamid.tap1"], "once per message id, beside a real tap");
  assert.equal(taps[0].contextId, "", "a typed message quotes none of ours");
});

test("confirm_text OFF: a typed sentence gets no reply, no claim and no Cal.com read", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { readBookings: async () => assert.fail("no Cal.com read"), isOptedOut: async () => assert.fail("no opt-out read") });
  const typed = tapsFrom(typedMsg());
  // Switched off, not handed over at all, and unreadable: all three are off.
  const unreadable: ConfirmReplyCtx = { ...ON, modes: async () => { throw new Error("D1 down"); } };
  for (const ctx of [withModes({ confirm_text: "off" }), ON, unreadable]) {
    assert.deepEqual(results(await runConfirmReplies(typed, ctx, h.deps)), ["text_switch_off"]);
  }
  assert.equal(h.sent.length, 0);
  assert.equal(h.mirrored.length, 0);
  assert.deepEqual(opened.claims(), [], "nothing claimed, so turning the switch on later can still answer a redelivery");
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null, "the report question is not spent");
});

test("confirm_text ON: a typed sentence gets exactly ONE reply, the one a tap gets; the same message delivered again gets none", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const ctx = withModes({ confirm_text: "on" });
  const out = await runConfirmReplies(tapsFrom(typedMsg()), ctx, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].uid, "bk_1");
  assert.equal(out[0].story, "sent_video", "the same story rule as a tap");
  assert.equal(out[0].partner, "no_marker");
  assert.deepEqual(h.sent[0], {
    kind: "buttons",
    to: HER,
    body: firstTapText("Priya", WHEN_OLD, MEET),
    buttons: REPORT_BUTTONS.map(({ id, title }) => ({ id, title })),
  });
  assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "video"]);
  assert.deepEqual(opened.claims(CONFIRM_REPLY_CLAIM_KIND), [{ uid: "wamid.typed1", kind: CONFIRM_REPLY_CLAIM_KIND }], "the same claim per message id");

  // Meta delivers the same message again, in turn and at the same moment.
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(typedMsg()), ctx, h.deps)), ["already_replied"]);
  const both = await Promise.all([
    runConfirmReplies(tapsFrom(typedMsg()), withModes({ confirm_text: "on" }), h.deps),
    runConfirmReplies(tapsFrom(typedMsg()), withModes({ confirm_text: "on" }), h.deps),
  ]);
  assert.deepEqual(both.flatMap(results), ["already_replied", "already_replied"]);
  assert.equal(h.sent.filter((s) => s.kind !== "video").length, 1, "one reply in all");

  // She sends it again later (a new message id): the later reply, no second question.
  const again = await runConfirmReplies(tapsFrom(typedMsg({ id: "wamid.typed2" })), ctx, h.deps);
  assert.deepEqual(results(again), ["sent_again"]);
  assert.equal(h.sent.at(-1)?.body, laterTapText("Priya", WHEN_OLD, MEET, false));
  const one = withModes({ confirm_text: "on" });
  await runConfirmReplies(tapsFrom(typedMsg({ id: "wamid.typed3" }), typedMsg({ id: "wamid.typed4" })), one, h.deps);
  assert.equal(readsOf(one), 1, "the switches are read once per delivery, however many sentences it holds");
});

test("confirm_text ON, no live booking: the designed no-booking line, once", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { bookings: [] });
  const ctx = withModes({ confirm_text: "on" });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(typedMsg()), ctx, h.deps)), ["sent_no_booking"]);
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(typedMsg()), ctx, h.deps)), ["already_replied"]);
  assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: noBookingText(HER_LINK) }]);
});

test("confirm_text as shipped (only me): a client's typed sentence gets nothing; his own test number gets the reply", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  assert.equal(defaultModes().confirm_text, "owner", "this is the shipped setting");
  const ctx = () => withModes({ confirm_text: defaultModes().confirm_text });
  const her = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(typedMsg()), ctx(), her.deps);
  assert.deepEqual(results(out), ["text_not_covered"]);
  assert.equal(her.sent.length, 0);
  assert.deepEqual(opened.claims(), []);
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null);
  // No booking for her number either: still nothing, not even the no-booking line.
  const stranger = harness(opened.db, { bookings: [] });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(typedMsg()), ctx(), stranger.deps)), ["text_not_covered"]);
  assert.equal(stranger.sent.length, 0);

  const him = harness(opened.db, { bookings: [booking({ phones: [OWNER.slice(-10)], name: "Test Lead" })] });
  const mine = await runConfirmReplies(tapsFrom(typedMsg({ from: OWNER })), ctx(), him.deps);
  assert.deepEqual(results(mine), ["sent_first"]);
  assert.equal(him.sent[0].to, OWNER);
  assert.equal(him.sent.filter((s) => s.kind !== "video").length, 1);
});

test("a Confirm BUTTON tap is answered the same whatever confirm_text says, and never reads the switch", async (t) => {
  for (const mode of ["off", "owner", "on"] as const) {
    const opened = await openDb();
    if (!opened) return t.skip("node:sqlite unavailable");
    await mapConfirmation(opened.db);
    const h = harness(opened.db);
    const ctx = withModes({ confirm_text: mode });
    const out = await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps);
    assert.deepEqual(results(out), ["sent_first"], mode);
    assert.equal(h.sent[0].body, firstTapText("Priya", WHEN_OLD, MEET), mode);
    assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "video"], mode);
    assert.equal(readsOf(ctx), 0, `${mode}: a tap with no marker needs no switch`);
    assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps)), ["already_replied"], mode);
  }
});

test("typed sentence, who: WA_TEMPLATES_V3 off or not covering her, untrusted, stale and opted out get nothing, as for a tap", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const on = () => withModes({ confirm_text: "on" });
  const h = harness(opened.db);
  const typed = tapsFrom(typedMsg());
  assert.deepEqual(results(await runConfirmReplies(typed, { ...on(), mode: "off" }, h.deps)), ["switch_off"]);
  assert.deepEqual(results(await runConfirmReplies(typed, { ...on(), trusted: false }, h.deps)), ["untrusted"]);
  const stale = tapsFrom(typedMsg({ timestamp: String(Math.floor((NOW - 30 * HOUR) / 1000)) }));
  assert.deepEqual(results(await runConfirmReplies(stale, on(), h.deps)), ["window_closed"]);
  assert.deepEqual(results(await runConfirmReplies(typed, { ...on(), mode: "owner" }, h.deps)), ["not_covered"]);
  const optedOut = harness(opened.db, { isOptedOut: async () => true });
  assert.deepEqual(results(await runConfirmReplies(typed, on(), optedOut.deps)), ["opted_out"]);
  assert.equal(h.sent.length + optedOut.sent.length, 0);
  assert.deepEqual(opened.claims(), []);
});

// ── 5. The partner question (switch partner_ask, WA-08) ──────────────────────

const PARTNER_SENT_BUTTONS = [
  { id: "partner_yes", title: "They will join" },
  { id: "partner_no", title: "Only me" },
];
const markShared = (db: D1Database, uid = "bk_1") => claimKind(db, uid, DECIDES_SHARED_KIND, NOW - HOUR);
const partnerSends = (h: { sent: Sent[] }) => h.sent.filter((s) => s.body === PARTNER_ASK_TEXT);

test("partner ask, marker ABSENT: no question, and the switch is not even read", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const ctx = withModes({ partner_ask: "on" });
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].partner, "no_marker");
  assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "video"]);
  assert.equal(partnerSends(h).length, 0);
  assert.deepEqual(opened.claims(PARTNER_ASK_KIND), []);
  assert.equal(readsOf(ctx), 0);
});

test("partner ask, marker present and the switch ON: exactly ONE question, after the reply and before the story; none on a second Confirm", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  assert.equal(await markShared(opened.db), "claimed");
  const h = harness(opened.db);
  const ctx = withModes({ partner_ask: "on" });
  const out = await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].partner, "sent");
  assert.equal(out[0].story, "sent_video");
  assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "buttons", "video"]);
  assert.deepEqual(h.sent[1], { kind: "buttons", to: HER, body: PARTNER_ASK_TEXT, buttons: PARTNER_SENT_BUTTONS });
  assert.deepEqual(PARTNER_BUTTONS.map(({ id, title }) => ({ id, title })), PARTNER_SENT_BUTTONS);
  assert.equal(h.mirrored[1], `out|${HER}|[partner ask] ${PARTNER_ASK_TEXT}\n[buttons] They will join | Only me`);
  assert.deepEqual(opened.claims(PARTNER_ASK_KIND), [{ uid: "bk_1", kind: PARTNER_ASK_KIND }], "once per booking, by its uid");
  assert.equal(readsOf(ctx), 1);

  // The same tap delivered again, then a second Confirm tap: no second question.
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps)), ["already_replied"]);
  const again = await runConfirmReplies(tapsFrom(tapMsg({ id: "wamid.tap2" })), ctx, h.deps);
  assert.deepEqual(results(again), ["sent_again"]);
  assert.equal(again[0].partner, undefined);
  assert.equal(partnerSends(h).length, 1);
});

test("partner ask is once per booking even when another first reply comes (the booking was already asked)", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await markShared(opened.db);
  await claimKind(opened.db, "bk_1", PARTNER_ASK_KIND, NOW - HOUR);
  const h = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "on" }), h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].partner, "already_asked");
  assert.equal(partnerSends(h).length, 0);
});

test("partner ask, the switch OFF: no question and nothing claimed, so turning it on later still asks", async (t) => {
  const unreadable: ConfirmReplyCtx = { ...ON, modes: async () => { throw new Error("D1 down"); } };
  for (const ctx of [withModes({ partner_ask: "off" }), ON, unreadable]) {
    const opened = await openDb();
    if (!opened) return t.skip("node:sqlite unavailable");
    await markShared(opened.db);
    const h = harness(opened.db);
    const out = await runConfirmReplies(tapsFrom(tapMsg()), ctx, h.deps);
    assert.deepEqual(results(out), ["sent_first"], "her reply is untouched");
    assert.equal(out[0].partner, "switch_off");
    assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "video"]);
    assert.equal(partnerSends(h).length, 0);
    assert.deepEqual(opened.claims(PARTNER_ASK_KIND), []);
  }
});

test("partner ask as shipped (only me): a client is not asked; his own test number is", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  assert.equal(defaultModes().partner_ask, "owner", "this is the shipped setting");
  await markShared(opened.db);
  await markShared(opened.db, "bk_own");
  const her = harness(opened.db);
  const out = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "owner" }), her.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].partner, "not_covered");
  assert.equal(partnerSends(her).length, 0);
  assert.deepEqual(opened.claims(PARTNER_ASK_KIND), []);

  const him = harness(opened.db, { bookings: [booking({ uid: "bk_own", phones: [OWNER.slice(-10)], name: "Test Lead" })] });
  const mine = await runConfirmReplies(tapsFrom(tapMsg({ from: OWNER, id: "wamid.own1", context: undefined })), withModes({ partner_ask: "owner" }), him.deps);
  assert.deepEqual(results(mine), ["sent_first"]);
  assert.equal(mine[0].partner, "sent");
  assert.deepEqual(partnerSends(him).map((s) => s.to), [OWNER]);
  assert.deepEqual(opened.claims(PARTNER_ASK_KIND), [{ uid: "bk_own", kind: PARTNER_ASK_KIND }]);
});

test("partner ask: a refused send frees the booking; a timeout keeps it asked; an unreadable marker asks nobody", async (t) => {
  const failing = (result: StorySendResult) => {
    const asked: string[] = [];
    const sendButtons: ConfirmReplyDeps["sendButtons"] = async (_to, body) => {
      if (body !== PARTNER_ASK_TEXT) return { sent: true, messageId: "wamid.b" };
      asked.push(body);
      return result;
    };
    return { asked, sendButtons };
  };

  const refusedDb = await openDb();
  if (!refusedDb) return t.skip("node:sqlite unavailable");
  await markShared(refusedDb.db);
  const refused = failing({ sent: false, rejected: true, error: "131009: bad parameter" });
  const a = harness(refusedDb.db, { sendButtons: refused.sendButtons });
  const first = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "on" }), a.deps);
  assert.deepEqual(results(first), ["sent_first"], "her reply stands");
  assert.equal(first[0].partner, "send_failed");
  assert.equal(refused.asked.length, 1);
  assert.deepEqual(refusedDb.claims(PARTNER_ASK_KIND), [], "given back");
  assert.ok(!a.mirrored.some((m) => m.includes("[partner ask]")), "nothing mirrored that did not go");

  const timeoutDb = await openDb();
  if (!timeoutDb) return;
  await markShared(timeoutDb.db);
  const timedOut = failing({ sent: false, error: "The operation was aborted due to timeout" });
  const b = harness(timeoutDb.db, { sendButtons: timedOut.sendButtons });
  const second = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "on" }), b.deps);
  assert.equal(second[0].partner, "send_unknown");
  assert.deepEqual(timeoutDb.claims(PARTNER_ASK_KIND), [{ uid: "bk_1", kind: PARTNER_ASK_KIND }], "Meta may have delivered it");

  // The marker cannot be read: this optional question is not sent.
  const blindDb = await openDb();
  if (!blindDb) return;
  await markShared(blindDb.db);
  const blind = {
    ...blindDb.db,
    prepare: (sql: string) => {
      if (/SELECT 1 AS found FROM booking_claims/.test(sql)) throw new Error("D1_ERROR: boom");
      return blindDb.db.prepare(sql);
    },
  } as unknown as D1Database;
  const original = console.error;
  console.error = () => {};
  try {
    const c = harness(blind);
    const third = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "on" }), c.deps);
    assert.deepEqual(results(third), ["sent_first"]);
    assert.equal(third[0].partner, "marker_unknown");
    assert.equal(partnerSends(c).length, 0);
  } finally {
    console.error = original;
  }

  // Meta refused the report buttons: the plain reply goes and the question waits for her next tap.
  const plainDb = await openDb();
  if (!plainDb) return;
  await markShared(plainDb.db);
  const d = harness(plainDb.db, { buttons: { sent: false, rejected: true, error: "131009: bad parameter" } });
  const fourth = await runConfirmReplies(tapsFrom(tapMsg()), withModes({ partner_ask: "on" }), d.deps);
  assert.deepEqual(results(fourth), ["sent_first_as_text"]);
  assert.equal(fourth[0].partner, undefined);
  assert.equal(partnerSends(d).length, 0);
  assert.deepEqual(plainDb.claims(PARTNER_ASK_KIND), []);
});

test("partner ask takes a place in MAX_PER_REQUEST: a delivery already full of taps does not add it", async (t) => {
  const full = await openDb();
  if (!full) return t.skip("node:sqlite unavailable");
  await markShared(full.db);
  const a = harness(full.db);
  const many = Array.from({ length: MAX_PER_REQUEST }, (_, i) => tapMsg({ id: `wamid.full${i}` }));
  const out = await runConfirmReplies(tapsFrom(...many), withModes({ partner_ask: "on" }), a.deps);
  assert.equal(out[0].result, "sent_first");
  assert.equal(out[0].partner, "over_cap");
  assert.equal(partnerSends(a).length, 0);
  assert.deepEqual(full.claims(PARTNER_ASK_KIND), [], "not spent: it can go after a later first reply");

  const room = await openDb();
  if (!room) return;
  await markShared(room.db);
  const b = harness(room.db);
  const fewer = Array.from({ length: MAX_PER_REQUEST - 1 }, (_, i) => tapMsg({ id: `wamid.room${i}` }));
  const out2 = await runConfirmReplies(tapsFrom(...fewer), withModes({ partner_ask: "on" }), b.deps);
  assert.equal(out2[0].partner, "sent");
  assert.equal(partnerSends(b).length, 1);
});

test("both switches on: the typed sentence gets the reply, the question and the story, with one read of the switches", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  await markShared(opened.db);
  const h = harness(opened.db);
  const ctx = withModes({ confirm_text: "on", partner_ask: "on" });
  const out = await runConfirmReplies(tapsFrom(typedMsg()), ctx, h.deps);
  assert.deepEqual(results(out), ["sent_first"]);
  assert.equal(out[0].partner, "sent");
  assert.deepEqual(h.sent.map((s) => s.kind), ["buttons", "buttons", "video"]);
  assert.equal(readsOf(ctx), 1);
  assert.equal(h.calls.cal, 1, "still one Cal.com read");
});

// ── 6. Her answer to the partner question ────────────────────────────────────

const partnerMsg = (id: string, buttonId: string, over: Partial<WaInbound> = {}): WaInbound => ({
  from: HER,
  id,
  timestamp: String(Math.floor((NOW - MIN) / 1000)),
  type: "interactive",
  interactive: { button_reply: { id: buttonId, title: PARTNER_BUTTONS.find((b) => b.id === buttonId)?.title ?? "x" } },
  context: { id: "wamid.out2" },
  ...over,
});
const partnerTaps = (...m: WaInbound[]) => partnerAnswerTapsOf(delivery(m));

type FakeWrite = PartnerWrite | (() => Promise<PartnerWrite>);

function answerHarness(db: D1Database | null, over: Parameters<typeof harness>[1] = {}, write: FakeWrite = "written") {
  const h = harness(db, over);
  const writes: { phone: string; answer: PartnerAnswer }[] = [];
  const deps: PartnerAnswerDeps = {
    ...h.deps,
    writePartnerOnCall: async (phone, answer) => {
      writes.push({ phone, answer });
      return typeof write === "function" ? write() : write;
    },
  };
  return { ...h, deps, writes };
}
type AnswerCtx = Parameters<typeof runPartnerAnswers>[1];
const answerCtx = (over: Partial<Modes> = { partner_ask: "on" }, mode: AnswerCtx["mode"] = "on", trusted = true): AnswerCtx => ({
  mode,
  trusted,
  modes: modesOf(over),
});

test("partner taps: only an interactive reply with one of our two ids; the route's other paths never take it", () => {
  const taps = partnerTaps(
    partnerMsg("p1", "partner_yes"),
    partnerMsg("p1", "partner_yes"),
    partnerMsg("p2", "partner_no"),
    partnerMsg("p3", "partner_maybe"),
    answerMsg("a1", "report_yes"),
    tapMsg(),
    typedMsg(),
    { from: HER, id: "wamid.t", type: "text", text: { body: "They will join" } },
  );
  assert.deepEqual(taps.map((t) => t.messageId), ["p1", "p2"]);
  assert.deepEqual(answersFrom(partnerMsg("p1", "partner_yes")), [], "not a report answer");
  assert.deepEqual(tapsFrom(partnerMsg("p1", "partner_yes")), [], "not a Confirm");
});

test("answers: partner_yes writes yes, partner_no writes no; each gets its one line, once per tapped message", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = answerHarness(opened.db, { readBookings: async () => assert.fail("'on' covers her without a Cal.com read") });
  const run = (m: WaInbound) => runPartnerAnswers(partnerTaps(m), answerCtx(), h.deps);
  assert.deepEqual(await run(partnerMsg("p1", "partner_yes")), [{ phone4: "0001", answer: "yes", write: "written", result: "sent_yes" }]);
  assert.deepEqual(h.writes, [{ phone: HER, answer: "yes" }]);
  assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: "Thank you. I will keep the last 15 minutes for them." }]);
  // The same message delivered again: no second write, no second line.
  assert.deepEqual((await run(partnerMsg("p1", "partner_yes"))).map((o) => o.result), ["already_replied"]);
  assert.equal(h.writes.length, 1);
  assert.equal(h.sent.length, 1);
  // She changes her mind with the other button.
  assert.deepEqual(await run(partnerMsg("p2", "partner_no")), [{ phone4: "0001", answer: "no", write: "written", result: "sent_no" }]);
  assert.deepEqual(h.writes[1], { phone: HER, answer: "no" });
  assert.deepEqual(h.sent[1], { kind: "text", to: HER, body: "No problem. See you on the call." });
  assert.deepEqual(h.sent.map((s) => s.body), [PARTNER_ANSWER_TEXT.yes, PARTNER_ANSWER_TEXT.no]);
  assert.deepEqual(h.mirrored, [
    `out|${HER}|[partner answer reply] ${PARTNER_ANSWER_TEXT.yes}`,
    `out|${HER}|[partner answer reply] ${PARTNER_ANSWER_TEXT.no}`,
  ]);
  assert.equal(opened.claims(PARTNER_ANSWER_CLAIM_KIND).length, 2);
});

test("answers: an untrusted delivery, an unknown id, a stale tap, either switch off and an opted-out number write NOTHING and send nothing", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const quiet = answerHarness(opened.db, { readBookings: async () => assert.fail("no Cal.com read") });
  const yes = partnerTaps(partnerMsg("p1", "partner_yes"));
  const res = async (taps: WebhookTap[], ctx: AnswerCtx) => (await runPartnerAnswers(taps, ctx, quiet.deps)).map((o) => o.result);

  assert.deepEqual(await res(yes, answerCtx({ partner_ask: "on" }, "on", false)), ["untrusted"]);
  // An id that is not ours never reaches the handler from the route, and is refused if it does.
  assert.deepEqual(partnerTaps(partnerMsg("p9", "partner_maybe")), []);
  assert.deepEqual(await res([{ ...yes[0], message: partnerMsg("p9", "partner_maybe") }], answerCtx()), ["not_partner_answer"]);
  assert.deepEqual(await res([{ ...yes[0], message: answerMsg("p9", "report_yes") }], answerCtx()), ["not_partner_answer"]);
  const stale = partnerTaps(partnerMsg("p1", "partner_yes", { timestamp: String(Math.floor((NOW - 30 * HOUR) / 1000)) }));
  assert.deepEqual(await res(stale, answerCtx()), ["window_closed"]);
  assert.deepEqual(await res(yes, answerCtx({ partner_ask: "on" }, "off")), ["switch_off"], "WA_TEMPLATES_V3 off");
  assert.deepEqual(await res(yes, answerCtx({ partner_ask: "off" })), ["switch_off"], "partner_ask off");
  assert.deepEqual(await res(yes, { mode: "on", trusted: true }), ["switch_off"], "no switches handed over");
  const optedOut = answerHarness(opened.db, { isOptedOut: async () => true });
  assert.deepEqual((await runPartnerAnswers(yes, answerCtx(), optedOut.deps)).map((o) => o.result), ["opted_out"]);

  assert.deepEqual(quiet.writes, []);
  assert.deepEqual(optedOut.writes, []);
  assert.equal(quiet.sent.length + optedOut.sent.length, 0);
  assert.deepEqual(opened.claims(), [], "nothing claimed either");
});

test("answers as shipped (only me): a client's tap writes nothing; his own test number is written and answered", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const her = answerHarness(opened.db);
  const out = await runPartnerAnswers(partnerTaps(partnerMsg("p1", "partner_yes")), answerCtx({ partner_ask: "owner" }), her.deps);
  assert.deepEqual(out.map((o) => o.result), ["not_covered"]);
  assert.deepEqual(her.writes, []);
  assert.equal(her.sent.length, 0);
  // WA_TEMPLATES_V3 at only-me is the same wall, whatever partner_ask says.
  const v3 = await runPartnerAnswers(partnerTaps(partnerMsg("p1", "partner_yes")), answerCtx({ partner_ask: "on" }, "owner"), her.deps);
  assert.deepEqual(v3.map((o) => o.result), ["not_covered"]);
  assert.deepEqual(her.writes, []);
  assert.deepEqual(opened.claims(), []);

  const him = answerHarness(opened.db, { readBookings: async () => assert.fail("his number alone covers him") });
  const mine = await runPartnerAnswers(partnerTaps(partnerMsg("p2", "partner_no", { from: OWNER })), answerCtx({ partner_ask: "owner" }, "owner"), him.deps);
  assert.deepEqual(mine.map((o) => o.result), ["sent_no"]);
  assert.deepEqual(him.writes, [{ phone: OWNER, answer: "no" }]);
  assert.deepEqual(him.sent.map((s) => s.to), [OWNER]);
});

test("answers: a sheet problem never costs her the line; a line that did not go frees the tap for a redelivery", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const problems: [FakeWrite, PartnerWrite][] = [
    ["error", "error"],
    ["no_row", "no_row"],
    ["no_column", "no_column"],
    [async () => { throw new Error("Sheets down"); }, "error"],
  ];
  for (const [i, [write, shown]] of problems.entries()) {
    const h = answerHarness(opened.db, {}, write);
    const out = await runPartnerAnswers(partnerTaps(partnerMsg(`s${i}`, "partner_yes")), answerCtx(), h.deps);
    assert.equal(out[0].result, "sent_yes");
    assert.equal(out[0].write, shown);
    assert.equal(h.sent.length, 1);
  }

  const down = answerHarness(opened.db, { text: { sent: false, rejected: true, error: "131000: boom" } });
  const failed = await runPartnerAnswers(partnerTaps(partnerMsg("f1", "partner_no")), answerCtx(), down.deps);
  assert.deepEqual(failed.map((o) => o.result), ["send_failed"]);
  assert.ok(!opened.claims(PARTNER_ANSWER_CLAIM_KIND).some((c) => c?.uid === "f1"), "the tap's marker is given back");
  assert.equal(down.mirrored.length, 0);
  const up = answerHarness(opened.db);
  assert.deepEqual((await runPartnerAnswers(partnerTaps(partnerMsg("f1", "partner_no")), answerCtx(), up.deps)).map((o) => o.result), ["sent_no"]);
});

test("answers: no ledger still notes and answers; more than MAX_PER_REQUEST taps wait", async () => {
  const h = answerHarness(null);
  const out = await runPartnerAnswers(partnerTaps(partnerMsg("n1", "partner_yes")), answerCtx(), h.deps);
  assert.deepEqual(out.map((o) => o.result), ["sent_yes"]);
  assert.deepEqual(h.writes, [{ phone: HER, answer: "yes" }]);

  const many = Array.from({ length: MAX_PER_REQUEST + 2 }, (_, i) => partnerMsg(`cap${i}`, "partner_yes"));
  const capped = await runPartnerAnswers(partnerTaps(...many), answerCtx(), answerHarness(null).deps);
  assert.equal(capped.filter((o) => o.result === "over_cap").length, 2);
});

test("answers: an answer with no line set is noted on her row and sends nothing (the owner may choose that)", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const lines = PARTNER_ANSWER_TEXT as Record<PartnerAnswer, string>;
  const saved = lines.no;
  lines.no = "";
  try {
    const h = answerHarness(opened.db);
    const out = await runPartnerAnswers(partnerTaps(partnerMsg("q1", "partner_no")), answerCtx(), h.deps);
    assert.deepEqual(out, [{ phone4: "0001", answer: "no", write: "written", result: "recorded" }]);
    assert.deepEqual(h.writes, [{ phone: HER, answer: "no" }]);
    assert.equal(h.sent.length, 0);
    assert.deepEqual((await runPartnerAnswers(partnerTaps(partnerMsg("q1", "partner_no")), answerCtx(), h.deps)).map((o) => o.result), ["already_replied"]);
    assert.equal(h.writes.length, 1);
  } finally {
    lines.no = saved;
  }
});

test("neither new path reaches Meta's Conversions API or adds a template", () => {
  const lib = src("lib/confirm-reply.ts");
  assert.doesNotMatch(lib, /from\s+"\.\/(server-tracking|meta-[\w-]+|capi[\w-]*)\.ts"/);
  assert.doesNotMatch(lib, /sendWhatsAppTemplate|sendTemplate\(/, "free-form replies only: her own message opened the window");
  assert.match(lib, /askPartnerOnce\(tap, plan\.booking, ledger, modes, deps, now\)/);
});

test("the reading notice is recorded only when the message carrying the reading sentence went", async (t) => {
  const notices = (sqlite: { prepare(sql: string): { all(...a: unknown[]): unknown[] } }) => {
    try {
      return sqlite.prepare("SELECT phone_key FROM report_read_notices").all().length;
    } catch {
      return 0; // table not created: nothing recorded
    }
  };
  const sent = await openDb();
  if (!sent) return t.skip("node:sqlite unavailable");
  await mapConfirmation(sent.db);
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ON, harness(sent.db).deps)), ["sent_first"]);
  assert.equal(notices(sent.sqlite), 1, "B with the sentence went: notice recorded");

  const refused = await openDb();
  if (!refused) return;
  const h = harness(refused.db, { buttons: { sent: false, rejected: true, error: "131009: bad parameter" } });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ON, h.deps)), ["sent_first_as_text"]);
  assert.equal(notices(refused.sqlite), 0, "the plain reply carries no sentence: no notice");
});

// ── His do-not-message list ──────────────────────────────────────────────────

test("a number on his do-not-message list gets no reply to a Confirm tap, an answer or a report; what she answered is still kept", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const off = { isMessagesOff: async () => true };

  const confirm = harness(opened.db, { ...off, readBookings: async () => assert.fail("no Cal.com read") });
  assert.deepEqual(results(await runConfirmReplies(tapsFrom(tapMsg()), ON, confirm.deps)), ["messages_off"]);
  assert.deepEqual(opened.claims(), [], "no reply is claimed");

  const report = harness(opened.db, off);
  assert.deepEqual(results(await runReportAnswers(answersFrom(answerMsg("a1", "report_yes")), { mode: "on", trusted: true }, report.deps)), ["messages_off"]);
  assert.equal((await readFlowState(opened.db, HER))?.reportAnswer, "yes");

  const partner = answerHarness(opened.db, off);
  assert.deepEqual((await runPartnerAnswers(partnerTaps(partnerMsg("p1", "partner_yes")), answerCtx(), partner.deps)).map((o) => [o.write, o.result]), [["written", "messages_off"]]);
  assert.deepEqual(partner.writes, [{ phone: HER, answer: "yes" }]);

  const ack = ackHarness(opened.db, off);
  assert.equal((await runReportAck(saved(), ACK, ack.deps)).result, "messages_off");
  assert.ok((await readFlowState(opened.db, HER))?.reportReceivedAt, "her report still counts as received");

  for (const h of [confirm, report, partner, ack]) assert.deepEqual([h.sent, h.mirrored], [[], []]);
});
