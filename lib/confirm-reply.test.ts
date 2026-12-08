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
  CAL_BOOKING_PAGE,
  CONFIRM_REPLY_CLAIM_KIND,
  NO_BOOKING_TEXT,
  REPORT_AI_LINE,
  REPORT_ANSWER_CLAIM_KIND,
  REPORT_ANSWER_TEXT,
  REPORT_BUTTONS,
  calDownText,
  confirmTapsOf,
  currentBookingOf,
  firstTapText,
  istClockTime,
  laterTapText,
  reportAckText,
  reportAnswerOf,
  reportAnswerTapsOf,
  runConfirmReplies,
  runReportAck,
  runReportAnswers,
  soonText,
  whenLines,
  type ConfirmReplyCtx,
  type ConfirmReplyDeps,
  type ReportAckDeps,
  type WebhookTap,
} from "./confirm-reply.ts";
import {
  MAX_PER_REQUEST,
  PRECALL_CLAIMS_DDL,
  STORY_CAPTION,
  STORY_CLAIM_KIND,
  STORY_VIDEO_URL,
  type StorySendResult,
  type UpcomingBooking,
} from "./precall-story.ts";
import { readFlowState, recordMessage, markReportAsked, claimStory as claimLeadStory } from "./wa-flow-state.ts";
import {
  BOOKING_V3_CONFIRM_BUTTON,
  BOOKING_V3_RESCHEDULE_BUTTON,
  RESCHEDULED_NO_MEET_LINK,
  WHATSAPP_BUTTON_TITLE_MAX,
  WHATSAPP_INTERACTIVE_BODY_MAX,
  sendWhatsAppButtons,
  type ReplyButton,
} from "./whatsapp.ts";
import { processWebhook, type WaInbound, type WaWebhook, type WebhookDeps, type ReportSavedInput } from "./wa-webhook.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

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
  const calls = { cal: 0, optout: 0 };
  const deps: ConfirmReplyDeps = {
    readBookings: async () => {
      calls.cal++;
      return over.bookings === undefined ? [booking()] : over.bookings;
    },
    isOptedOut: async () => {
      calls.optout++;
      return false;
    },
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
      "I may use a private AI tool to read the numbers.",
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
    NO_BOOKING_TEXT,
    "I cannot see a booked call on this number right now.\n\n📅 You can pick a time that suits you here:\nhttps://cal.com/swapnilumbarkarfitness/60min",
  );
  assert.equal(CAL_BOOKING_PAGE, "https://cal.com/swapnilumbarkarfitness/60min");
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
  assert.deepEqual(
    REPORT_BUTTONS.map((b) => b.title),
    ["Yes, I will send it", "No report yet", "Only an old one"],
  );
  assert.equal(istClockTime(Date.parse("2026-12-10T12:30:00Z")), "6:00 pm IST");
  assert.equal(istClockTime(Date.parse("2026-12-10T06:35:00Z")), "12:05 pm IST");
  assert.equal(istClockTime(Date.parse("2026-12-09T18:40:00Z")), "12:10 am IST");
});

test("the report request says once that a private AI tool may read the numbers, and no other reply says it", () => {
  const LINE = "I may use a private AI tool to read the numbers.";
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
    NO_BOOKING_TEXT,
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
    NO_BOOKING_TEXT,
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
    NO_BOOKING_TEXT,
    soonText("6:00 pm IST", MEET),
    calDownText("Priya"),
    ...Object.values(REPORT_ANSWER_TEXT),
    reportAckText("Priya"),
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
    assert.deepEqual(h.sent, [{ kind: "text", to: HER, body: NO_BOOKING_TEXT }]);
  }
  assert.equal((await readFlowState(opened.db, HER))?.reportAskedAt ?? null, null);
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
const ACK = { mode: "on" as const, storyMode: "on" as const, trusted: true };

test("report: 'Got it' once a day however many pages; the first report may bring the story", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = ackHarness(opened.db);
  const first = await runReportAck(saved(), ACK, h.deps);
  assert.equal(first.result, "sent_ack");
  assert.equal(first.received, "won");
  assert.equal(first.story, "sent_video");
  assert.deepEqual(h.sent.map((s) => s.kind), ["text", "video"], "the thank-you, then the story");
  assert.equal(h.sent[0].body, reportAckText("Priya"));
  assert.match(h.sent[0].body, /^Got it, thank you Priya 😊\n\n📄 I have your report now\. I will go through it properly/);
  assert.match(h.mirrored[0], /^out\|919990000001\|\[report ack\] Got it, thank you Priya 😊\n/);

  const page2 = await runReportAck(saved({ messageId: "wamid.img2", kind: "document" }), ACK, h.deps);
  assert.equal(page2.result, "ack_taken");
  assert.equal(page2.received, "taken");
  assert.equal(page2.story, undefined);
  assert.equal(h.sent.length, 2);

  const tomorrow = ackHarness(opened.db, { now: () => NOW + 25 * HOUR });
  const next = await runReportAck(saved({ messageId: "wamid.img3", timestampS: Math.floor((NOW + 25 * HOUR - MIN) / 1000) }), ACK, tomorrow.deps);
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
  const r = await runReportAck(saved(), ACK, h.deps);
  assert.equal(r.result, "sent_ack");
  assert.equal(r.story, "lead_already_sent");
  assert.deepEqual(h.sent.map((s) => s.kind), ["text"]);
  assert.deepEqual(opened.claims(STORY_CLAIM_KIND), [], "the booking marker is given back");

  const none = ackHarness(null);
  const quiet = await runReportAck(saved(), ACK, none.deps);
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
  const image = { from: HER, id: "wamid.I", timestamp: "1796032800", type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg" } };
  const doc = { from: HER, id: "wamid.D", timestamp: "1796032800", type: "document", document: { id: "MEDIA2", filename: "tsh.pdf" } };
  const audio = { from: HER, id: "wamid.A", timestamp: "1796032800", type: "audio", audio: { id: "MEDIA3" } };
  await processWebhook(delivery([image, doc, audio] as WaInbound[]), deps(true), { trusted: true });
  await run();
  assert.deepEqual(seen, [
    { phone: HER, name: "Meera Profile", messageId: "wamid.I", kind: "image", timestampS: 1796032800 },
    { phone: HER, name: "Meera Profile", messageId: "wamid.D", kind: "document", timestampS: 1796032800 },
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
    ["const confirms = confirmTapsOf(body);", "await runConfirmReplies(confirms, { mode: v3Mode, storyMode, trusted: gate.trusted }, {"],
    ["const answers = reportAnswerTapsOf(body);", "await runReportAnswers(answers, { mode: v3Mode, trusted: gate.trusted }, {"],
  ]) {
    const at = ROUTE.indexOf(extract);
    const afterCall = ROUTE.indexOf("after(async () => {", at);
    const call = ROUTE.indexOf(run, afterCall);
    assert.ok(gate > 0 && at > gate && afterCall > at && call > afterCall, `gate → extract → after() → run: ${run}`);
  }
  assert.doesNotMatch(ROUTE, /\n\s*run(ConfirmReplies|ReportAnswers|ReportAck)\(/, "never a bare promise");
  assert.ok(ROUTE.indexOf("await processWebhook(") < gate, "her tap is stored first");
  // The story path leaves covered women to this flow.
  assert.match(ROUTE, /await runPrecallStory\(inbounds, \{ mode: storyMode, trusted: gate\.trusted, v3Mode \}/);
  // The report thanks is passed to processWebhook (whose after() runs it) only when the switch is not off.
  assert.match(ROUTE, /const reportAckMode = waTemplatesV3Mode\(\);/);
  assert.match(ROUTE, /\.\.\.\(reportAckMode !== "off"\s*\?\s*\{ afterReportSaved: \(saved\) => runReportAck\(saved, reportAckCtx, reportAckDeps\) \}\s*:\s*\{\}\)/);
  assert.match(ROUTE, /storyMode: precallStoryMode\(process\.env\[PRECALL_STORY_ENV\]\),\n\s*trusted: gate\.trusted,/);
  assert.match(ROUTE, /sendButtons: sendWhatsAppButtons/);
  // Still one Cal.com read per request, shared by every path.
  assert.equal(ROUTE.split("readUpcomingCalBookings({").length - 1, 1);
  // Five reply paths and the owner's reply alert (lib/owner-alert) share it.
  assert.equal(ROUTE.split("readBookings: readUpcoming").length - 1, 6);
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
