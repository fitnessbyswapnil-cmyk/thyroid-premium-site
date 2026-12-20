/**
 * The pre-call client story (lib/precall-story.ts): Kshama's video, once per
 * booking, to a woman with an upcoming free call who writes to us. Off unless
 * PRECALL_STORY_AUTOSEND is exactly "on" (or "owner"). These tests pin the
 * decision, the once-only marker in D1 booking_claims, the send and its
 * fallbacks, the Cal.com read, and the route's hook point.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN_OWNER_PHONES } from "./owner-filter.ts";
import {
  MAX_PER_REQUEST,
  MIN_LEAD_MINUTES,
  PRECALL_CLAIMS_DDL,
  STORY_CAPTION,
  STORY_CLAIM_KIND,
  STORY_TEXT_FALLBACK,
  STORY_VIDEO_BYTES,
  STORY_VIDEO_URL,
  WHATSAPP_VIDEO_MAX_BYTES,
  claimStory,
  decidePrecallStory,
  normaliseUpcoming,
  precallInboundsOf,
  precallStoryMode,
  readSentUids,
  readUpcomingCalBookings,
  runPrecallStory,
  sendPrecallStoryOnce,
  type PrecallDecisionInput,
  type PrecallInbound,
  type PrecallStoryDeps,
  type StorySendResult,
  type UpcomingBooking,
} from "./precall-story.ts";
import { BOOKING_CLAIMS_DDL } from "./booking-state.ts";
import { sendWhatsAppVideo } from "./whatsapp.ts";
import { readFlowState } from "./wa-flow-state.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-07T10:00:00Z");
const HOUR = 3600_000;
const HER = "919876543210";
// The owner's own number is read from the one place that holds it
// (lib/owner-filter), never written again in a test.
const [OWNER_TEN] = BUILT_IN_OWNER_PHONES;
const OWNER = `91${OWNER_TEN}`;

function inbound(over: Partial<PrecallInbound> = {}): PrecallInbound {
  return {
    phone: HER,
    type: "text",
    timestampS: Math.floor((NOW - 60_000) / 1000),
    message: { from: HER, type: "text", text: { body: "Hi, I booked a call for tomorrow" } },
    ...over,
  };
}

function booking(over: Partial<UpcomingBooking> = {}): UpcomingBooking {
  return {
    uid: "bk_1",
    startMs: NOW + 26 * HOUR,
    status: "accepted",
    eventSlug: "60min",
    phones: ["9876543210"],
    name: "Priya Sharma",
    email: "priya@example.com",
    rescheduledFromUid: "",
    ...over,
  };
}

function input(over: Partial<PrecallDecisionInput> = {}): PrecallDecisionInput {
  return {
    mode: "on",
    trusted: true,
    inbound: inbound(),
    optedOut: false,
    bookings: [booking()],
    sentUids: new Set(),
    now: NOW,
    ownerEmails: ["owner@example.com"],
    ...over,
  };
}

const reason = (i: PrecallDecisionInput) => {
  const d = decidePrecallStory(i);
  return d.send ? "send" : d.reason;
};

// ── The switch ───────────────────────────────────────────────────────────────

test("the switch is on only for exactly \"on\" (and \"owner\" for his own tests); anything else is off", () => {
  assert.equal(precallStoryMode("on"), "on");
  assert.equal(precallStoryMode("owner"), "owner");
  for (const v of [undefined, null, "", "off", "ON", "On", " on", "on ", "true", "1", "yes", "Owner"]) {
    assert.equal(precallStoryMode(v), "off", `${JSON.stringify(v)} must be off`);
  }
});

// ── The decision (pure) ──────────────────────────────────────────────────────

test("switch off: no send, whatever else is true", () => {
  assert.equal(reason(input({ mode: "off" })), "switch_off");
});

test("happy path: a woman with an upcoming free call who writes to us gets it", () => {
  const d = decidePrecallStory(input());
  assert.equal(d.send, true);
  assert.equal(d.send && d.booking.uid, "bk_1");
});

test("no booking: none at all, someone else's, a cancelled one, or another event type", () => {
  assert.equal(reason(input({ bookings: [] })), "no_booking");
  assert.equal(reason(input({ bookings: [booking({ phones: ["9000000001"] })] })), "no_booking");
  assert.equal(reason(input({ bookings: [booking({ status: "cancelled" })] })), "no_booking");
  assert.equal(reason(input({ bookings: [booking({ status: "rejected" })] })), "no_booking");
  assert.equal(reason(input({ bookings: [booking({ eventSlug: "coaching-checkin" })] })), "no_booking");
  // An event Cal.com did not name is treated like the free call (as the reminders do).
  assert.equal(reason(input({ bookings: [booking({ eventSlug: "" })] })), "send");
  assert.equal(reason(input({ bookings: [booking({ phones: [] })] })), "no_booking");
});

test("past call: never at or after the call time, nor in the last minutes before it", () => {
  assert.equal(reason(input({ bookings: [booking({ startMs: NOW - HOUR })] })), "call_too_close");
  assert.equal(reason(input({ bookings: [booking({ startMs: NOW })] })), "call_too_close");
  assert.equal(reason(input({ bookings: [booking({ startMs: NOW + (MIN_LEAD_MINUTES - 1) * 60000 })] })), "call_too_close");
  assert.equal(reason(input({ bookings: [booking({ startMs: NOW + (MIN_LEAD_MINUTES + 1) * 60000 })] })), "send");
  assert.equal(reason(input({ bookings: [booking({ startMs: Number.NaN })] })), "no_booking");
});

test("two live bookings: the soonest one is the one marked", () => {
  const d = decidePrecallStory(input({ bookings: [booking({ uid: "later", startMs: NOW + 72 * HOUR }), booking({ uid: "sooner" })] }));
  assert.equal(d.send && d.booking.uid, "sooner");
});

test("opted out: no send; an unreadable opt-out list is no send too", () => {
  assert.equal(reason(input({ optedOut: true })), "opted_out");
  assert.equal(reason(input({ optedOut: null })), "optout_unknown");
});

test("already sent: this booking, or the booking it was rescheduled from, had it", () => {
  assert.equal(reason(input({ sentUids: new Set(["bk_1"]) })), "already_sent");
  assert.equal(reason(input({ bookings: [booking({ uid: "bk_2", rescheduledFromUid: "bk_1" })], sentUids: new Set(["bk_1"]) })), "already_sent");
  assert.equal(reason(input({ sentUids: new Set(["someone_else"]) })), "send");
  assert.equal(reason(input({ sentUids: null })), "marker_unknown");
});

test("only a trusted request, only her real message, never a STOP, never a late Meta retry", () => {
  assert.equal(reason(input({ trusted: false })), "untrusted");
  assert.equal(reason(input({ inbound: inbound({ type: "reaction" }) })), "not_her_message");
  assert.equal(reason(input({ inbound: inbound({ type: "system" }) })), "not_her_message");
  assert.equal(reason(input({ inbound: inbound({ message: { type: "text", text: { body: "STOP" } } }) })), "stop_message");
  assert.equal(reason(input({ inbound: inbound({ type: "button", message: { type: "button", button: { text: "Stop promotions" } } }) })), "stop_message");
  assert.equal(reason(input({ inbound: inbound({ timestampS: Math.floor((NOW - 30 * HOUR) / 1000) }) })), "window_closed");
  assert.equal(reason(input({ inbound: inbound({ timestampS: null }) })), "send");
  assert.equal(reason(input({ inbound: inbound({ phone: "12345" }) })), "no_phone");
  // A tap, a photo of her report, a voice note: all her writing to us.
  for (const type of ["button", "interactive", "image", "document", "audio", "sticker"]) {
    assert.equal(reason(input({ inbound: inbound({ type, message: { type } }) })), "send", type);
  }
});

test("Cal.com unreadable: no send", () => {
  assert.equal(reason(input({ bookings: null })), "cal_unavailable");
});

test("test identities: skipped when on; in owner mode ONLY they get it", () => {
  const ownerInbound = inbound({ phone: OWNER, message: { from: OWNER, type: "text", text: { body: "test" } } });
  const ownerBooking = booking({ phones: [OWNER_TEN], name: "Test Lead", email: "x@example.com" });
  assert.equal(reason(input({ inbound: ownerInbound, bookings: [ownerBooking] })), "test_identity");
  assert.equal(reason(input({ bookings: [booking({ email: "owner@example.com" })] })), "test_identity");
  assert.equal(reason(input({ bookings: [booking({ name: "Swapnil U" })] })), "test_identity");
  assert.equal(reason(input({ mode: "owner" })), "not_owner_test");
  assert.equal(reason(input({ mode: "owner", inbound: ownerInbound, bookings: [ownerBooking] })), "send");
});

// ── Inbound extraction ───────────────────────────────────────────────────────

test("one entry per sender per delivery, the latest message, statuses ignored", () => {
  const list = precallInboundsOf({
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [{ id: "s1", status: "read", recipient_id: "919000000001" }],
              messages: [
                { from: HER, id: "a", type: "text", timestamp: "100", text: { body: "one" } },
                { from: "9876543210", id: "b", type: "image", timestamp: "200", image: { id: "m" } },
                { from: "919000000002", id: "c", type: "text", timestamp: "150" },
                { from: "", id: "d", type: "text" },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(list.length, 2);
  assert.equal(list[0].type, "image");
  assert.equal(list[0].timestampS, 200);
  assert.equal(list[1].phone, "919000000002");
  assert.deepEqual(precallInboundsOf({}), []);
  assert.deepEqual(precallInboundsOf(null), []);
});

// ── D1 on node:sqlite, the way lib/booking-state.test.ts does it ────────────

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
  sqlite.exec(src("migrations/0008_booking_claims.sql"));
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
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
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite };
}

const claimCount = (sqlite: SqliteDb) => Number((sqlite.prepare("SELECT COUNT(*) AS n FROM booking_claims").get() as { n: number }).n);

type Sent = { kind: "video" | "text"; to: string; body: string; caption?: string };

function harness(db: D1Database | null, over: Partial<PrecallStoryDeps> & { video?: StorySendResult; text?: StorySendResult } = {}) {
  const sent: Sent[] = [];
  const mirrored: string[] = [];
  const calls = { cal: 0, optout: 0 };
  const deps: PrecallStoryDeps = {
    readBookings: async () => {
      calls.cal++;
      return [booking()];
    },
    isOptedOut: async () => {
      calls.optout++;
      return false;
    },
    isMessagesOff: async () => false,
    db: async () => db,
    sendVideo: async (to, link, caption) => {
      sent.push({ kind: "video", to, body: link, caption });
      return over.video ?? { sent: true, messageId: "wamid.v" };
    },
    sendText: async (to, text) => {
      sent.push({ kind: "text", to, body: text });
      return over.text ?? { sent: true, messageId: "wamid.t" };
    },
    appendMessage: async (m) => {
      mirrored.push(`${m.direction}|${m.phone}|${m.text}|${m.messageId}`);
    },
    now: () => NOW,
    log: () => {},
    error: () => {},
    ...over,
  };
  return { deps, sent, mirrored, calls };
}

test("happy path end to end: sent once per booking, however many times she writes", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const first = await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(first.map((o) => o.result), ["sent_video"]);
  const second = await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(second.map((o) => o.result), ["already_sent"]);
  assert.equal(h.sent.length, 1, "one video, ever, for this booking");
  assert.deepEqual(h.sent[0], { kind: "video", to: HER, body: STORY_VIDEO_URL, caption: STORY_CAPTION });
  const rows = opened.sqlite.prepare("SELECT uid, kind, at FROM booking_claims").all().map(plain);
  assert.deepEqual(rows, [{ uid: "bk_1", kind: STORY_CLAIM_KIND, at: NOW }]);
  assert.equal(h.mirrored.length, 1, "her thread shows what went out");
  assert.match(h.mirrored[0], /^out\|919876543210\|\[precall story video\] Before our call/);
  // A new booking after that one (a later uid) is its own booking.
  const later = harness(opened.db, { readBookings: async () => [booking({ uid: "bk_9" })] });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, later.deps)).map((o) => o.result), ["sent_video"]);
  // A reschedule of the first one is not.
  const moved = harness(opened.db, { readBookings: async () => [booking({ uid: "bk_r", rescheduledFromUid: "bk_1" })] });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, moved.deps)).map((o) => o.result), ["already_sent"]);
  assert.equal(moved.sent.length, 0);
});

test("the booking confirmation's own claim on the same booking does not count as the story", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  opened.sqlite.prepare("INSERT INTO booking_claims (uid, kind, at) VALUES (?, 'confirm', ?)").run("bk_1", NOW);
  const h = harness(opened.db);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["sent_video"]);
});

test("switch off: no lookup of any kind, no send", async () => {
  const boom = async (): Promise<never> => {
    throw new Error("must not be called");
  };
  const deps: PrecallStoryDeps = {
    readBookings: boom,
    isOptedOut: boom,
    isMessagesOff: boom,
    db: boom,
    sendVideo: boom,
    sendText: boom,
    appendMessage: boom,
    log: () => {},
    error: () => {},
  };
  const out = await runPrecallStory([inbound()], { mode: "off", trusted: true }, deps);
  assert.deepEqual(out.map((o) => o.result), ["switch_off"]);
});

test("a message that fails the free checks costs no lookup", async () => {
  const h = harness(null);
  const out = await runPrecallStory(
    [inbound({ type: "reaction" }), inbound({ phone: "919000000003", message: { type: "text", text: { body: "stop" } } })],
    { mode: "on", trusted: true },
    h.deps,
  );
  assert.deepEqual(out.map((o) => o.result), ["not_her_message", "stop_message"]);
  assert.deepEqual(h.calls, { cal: 0, optout: 0 });
  const untrusted = harness(null);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: false }, untrusted.deps)).map((o) => o.result), ["untrusted"]);
  assert.deepEqual(untrusted.calls, { cal: 0, optout: 0 });
});

test("opted out: Cal.com is not even read; Cal.com is read once for the whole delivery", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { isOptedOut: async (p) => p === HER });
  const out = await runPrecallStory(
    [inbound(), inbound({ phone: "919000000004", message: { type: "text" } }), inbound({ phone: "919000000005", message: { type: "text" } })],
    { mode: "on", trusted: true },
    h.deps,
  );
  assert.deepEqual(out.map((o) => o.result), ["opted_out", "no_booking", "no_booking"]);
  assert.equal(h.calls.cal, 1);
  assert.equal(h.sent.length, 0);
});

test("no ledger (the Vercel copy, next dev) or a broken one: no send, because once-only cannot be kept", async () => {
  const h = harness(null);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["marker_unknown"]);
  assert.equal(h.sent.length, 0);
  const broken: D1Database = {
    prepare: () => {
      throw new Error("D1 down");
    },
    batch: async () => {
      throw new Error("D1 down");
    },
  };
  const b = harness(broken);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, b.deps)).map((o) => o.result), ["marker_unknown"]);
  assert.equal(b.sent.length, 0);
  assert.equal(await readSentUids(null, ["x"]), null);
  assert.equal(await claimStory(null, "x", NOW), "unclaimed");
});

test("Meta refuses the video: the same words go as text with the link", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { video: { sent: false, rejected: true, error: "131053: media download error" } });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["sent_text"]);
  assert.deepEqual(h.sent.map((s) => s.kind), ["video", "text"]);
  assert.equal(h.sent[1].body, STORY_TEXT_FALLBACK);
  assert.ok(STORY_TEXT_FALLBACK.includes(STORY_VIDEO_URL));
  assert.match(h.mirrored[0], /\[precall story link\]/);
});

test("refused outright: the marker is freed, so her next message tries again", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { video: { sent: false, rejected: true, error: "x" }, text: { sent: false, rejected: true, error: "y" } });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["send_failed"]);
  assert.equal(claimCount(opened.sqlite), 0);
  const again = harness(opened.db);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, again.deps)).map((o) => o.result), ["sent_video"]);
});

test("window shut or WhatsApp not configured: no text fallback, marker freed", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const shut = harness(opened.db, { video: { sent: false, rejected: true, windowClosed: true, error: "closed" } });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, shut.deps)).map((o) => o.result), ["send_failed"]);
  assert.deepEqual(shut.sent.map((s) => s.kind), ["video"]);
  const off = harness(opened.db, { video: { sent: false, skipped: "whatsapp_not_configured" } });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, off.deps)).map((o) => o.result), ["send_failed"]);
  assert.deepEqual(off.sent.map((s) => s.kind), ["video"]);
  assert.equal(claimCount(opened.sqlite), 0);
});

test("a timeout keeps the marker: Meta may have delivered it, and twice is worse than once", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { video: { sent: false, error: "The operation was aborted due to timeout" } });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["send_unknown"]);
  const again = harness(opened.db);
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, again.deps)).map((o) => o.result), ["already_sent"]);
  assert.equal(again.sent.length, 0);
});

test("a mirror failure never turns a sent story into a failure", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, {
    appendMessage: async () => {
      throw new Error("Sheets down");
    },
  });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["sent_video"]);
});

test("at most MAX_PER_REQUEST senders are handled in one delivery", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const many = Array.from({ length: MAX_PER_REQUEST + 2 }, (_, i) => inbound({ phone: `91900000001${i}`, message: { type: "text" } }));
  const h = harness(opened.db);
  const out = await runPrecallStory(many, { mode: "on", trusted: true }, h.deps);
  assert.equal(out.filter((o) => o.result === "over_cap").length, 2);
});

test("the once-only marker uses booking_claims exactly as migrations/0008 and lib/booking-state define it", () => {
  const norm = (s: string) =>
    s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*([(),;])\s*/g, "$1").trim().replace(/;$/, "");
  assert.equal(norm(PRECALL_CLAIMS_DDL.join(";")), norm(BOOKING_CLAIMS_DDL.join(";")));
  assert.equal(norm(PRECALL_CLAIMS_DDL.join(";")), norm(src("migrations/0008_booking_claims.sql")));
  assert.notEqual(STORY_CLAIM_KIND, "confirm");
});

// ── Women WA_TEMPLATES_V3 covers (lib/confirm-reply decides when) ────────────

const confirmTap = (from = HER): PrecallInbound =>
  inbound({
    phone: from,
    type: "button",
    message: { from, id: "wamid.tap", type: "button", button: { text: "Confirm my call", payload: "Confirm my call" } },
  });

test("covered women: the story never goes from runPrecallStory, not on typed text, not on a tap, with no lookup when the phone decides", async () => {
  const boom = async (): Promise<never> => {
    throw new Error("must not be called");
  };
  const h = harness(null, { readBookings: boom, isOptedOut: boom, db: boom });
  for (const m of [inbound(), confirmTap(), inbound({ type: "image", message: { from: HER, type: "image", image: { id: "M1" } } })]) {
    const out = await runPrecallStory([m], { mode: "on", trusted: true, v3Mode: "on" }, h.deps);
    assert.deepEqual(out.map((o) => o.result), ["v3_flow"], m.type);
  }
  // "owner": his test phone is covered by the phone alone.
  const his = await runPrecallStory([inbound({ phone: OWNER, message: { from: OWNER, type: "text", text: { body: "hi" } } })], { mode: "owner", trusted: true, v3Mode: "owner" }, h.deps);
  assert.deepEqual(his.map((o) => o.result), ["v3_flow"]);
  assert.equal(h.sent.length, 0);
});

test("covered by her booking's name ('owner' mode): left to lib/confirm-reply, after the booking is known", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { readBookings: async () => [booking({ name: "Swapnil Testbooking" })] });
  // Both switches on "owner": his test booking passes the story's own owner
  // check, and WA_TEMPLATES_V3 covers it by the name.
  const out = await runPrecallStory([inbound()], { mode: "owner", trusted: true, v3Mode: "owner" }, h.deps);
  assert.deepEqual(out.map((o) => o.result), ["v3_flow"]);
  // The same booking with the v3 switch off still gets today's story.
  const today = await runPrecallStory([inbound()], { mode: "owner", trusted: true, v3Mode: "off" }, h.deps);
  assert.deepEqual(today.map((o) => o.result), ["sent_video"]);
  assert.equal(h.sent.length, 1, "only the v3-off run sent");
  assert.equal(claimCount(opened.sqlite), 1);
});

test("women the switch does not cover: the story is exactly as before (any message, once per booking)", async (t) => {
  for (const v3Mode of [undefined, "off", "owner"] as const) {
    const opened = await openDb();
    if (!opened) return t.skip("node:sqlite unavailable");
    const h = harness(opened.db);
    const first = await runPrecallStory([inbound()], { mode: "on", trusted: true, v3Mode }, h.deps);
    assert.deepEqual(first.map((o) => o.result), ["sent_video"], String(v3Mode));
    const tap = await runPrecallStory([confirmTap()], { mode: "on", trusted: true, v3Mode }, h.deps);
    assert.deepEqual(tap.map((o) => o.result), ["already_sent"], String(v3Mode));
    // A new booking (not a reschedule) is its own booking for them, as before.
    const later = harness(opened.db, { readBookings: async () => [booking({ uid: "bk_9" })] });
    assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true, v3Mode }, later.deps)).map((o) => o.result), ["sent_video"]);
  }
});

test("sendPrecallStoryOnce: once per LEAD across bookings; the booking marker is given back when the lead already had it", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db);
  const first = await sendPrecallStoryOnce(confirmTap(), { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(first, { phone4: "3210", uid: "bk_1", result: "sent_video" });
  assert.equal(h.sent.length, 1);
  assert.equal((await readFlowState(opened.db, HER))?.storyAt, NOW);

  // Rescheduled into bk_r: the booking marker already says no.
  const moved = harness(opened.db, { readBookings: async () => [booking({ uid: "bk_r", rescheduledFromUid: "bk_1" })] });
  assert.equal((await sendPrecallStoryOnce(confirmTap(), { mode: "on", trusted: true }, moved.deps)).result, "already_sent");
  // A brand-new booking uid with no link to bk_1: the per-lead claim says no.
  const fresh = harness(opened.db, { readBookings: async () => [booking({ uid: "bk_9" })] });
  assert.equal((await sendPrecallStoryOnce(confirmTap(), { mode: "on", trusted: true }, fresh.deps)).result, "lead_already_sent");
  assert.equal(moved.sent.length + fresh.sent.length, 0);
  const rows = opened.sqlite.prepare("SELECT uid FROM booking_claims WHERE kind = ?").all(STORY_CLAIM_KIND).map(plain);
  assert.deepEqual(rows, [{ uid: "bk_1" }], "bk_9's marker was released");

  // Same rules as before otherwise: the story switch, the 15-minute floor, no ledger.
  assert.equal((await sendPrecallStoryOnce(confirmTap(), { mode: "off", trusted: true }, h.deps)).result, "switch_off");
  const close = harness(opened.db, { readBookings: async () => [booking({ startMs: NOW + 10 * 60_000 })] });
  assert.equal((await sendPrecallStoryOnce(confirmTap(), { mode: "on", trusted: true }, close.deps)).result, "call_too_close");
  assert.equal((await sendPrecallStoryOnce(confirmTap(), { mode: "on", trusted: true }, harness(null).deps)).result, "marker_unknown");
});

// ── The message ──────────────────────────────────────────────────────────────

test("the words: coach's voice, no em or en dash, no price, no medical claim; the video fits WhatsApp", () => {
  for (const s of [STORY_CAPTION, STORY_TEXT_FALLBACK]) {
    assert.doesNotMatch(s, /[—–]/, "no em or en dash");
    assert.doesNotMatch(s, /₹|rs\.?\s*\d|\brupees?\b|\d{2},?\d{3}|price|fee/i, "no price");
    assert.doesNotMatch(s, /\bcure|reverse|guarantee|medicine|medication|tablet|dose/i, "no medical claim");
    assert.match(s, /- Swapnil$/);
  }
  assert.ok(STORY_CAPTION.length <= 1024, "WhatsApp caption limit");
  assert.match(STORY_VIDEO_URL, /^https:\/\/media\.swapnilumbarkarfitness\.in\/videos\/kshama-handa-2-weeks\.mp4$/);
  assert.ok(STORY_VIDEO_BYTES < WHATSAPP_VIDEO_MAX_BYTES, "under the 16 MB video limit, so it goes as a video");
});

// ── Cal.com ──────────────────────────────────────────────────────────────────

test("Cal.com: upcoming bookings normalised with uid, start, event and her phone; any failure is null", async () => {
  assert.equal(await readUpcomingCalBookings({ apiKey: undefined, fetchImpl: async () => assert.fail("no key, no fetch") }), null);
  const urls: string[] = [];
  const ok = await readUpcomingCalBookings({
    apiKey: "k",
    fetchImpl: async (url, init) => {
      urls.push(url);
      assert.equal(init.headers.Authorization, "Bearer k");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              uid: "u1",
              status: "accepted",
              start: "2026-12-08T13:30:00.000Z",
              eventType: { slug: "60min" },
              attendees: [{ name: "Priya", email: "P@Example.com", phoneNumber: "+91 98765 43210" }],
              bookingFieldsResponses: { attendeePhoneNumber: "+919876543210" },
              rescheduledFromUid: "u0",
            },
            { status: "accepted" },
          ],
        }),
      };
    },
  });
  assert.match(urls[0], /^https:\/\/api\.cal\.com\/v2\/bookings\?status=upcoming&take=100$/);
  assert.deepEqual(ok, [
    {
      uid: "u1",
      startMs: Date.parse("2026-12-08T13:30:00.000Z"),
      status: "accepted",
      eventSlug: "60min",
      phones: ["9876543210"],
      name: "Priya",
      email: "p@example.com",
      rescheduledFromUid: "u0",
    },
  ]);
  const bad = async (r: { ok: boolean; status: number; json(): Promise<unknown> }) =>
    readUpcomingCalBookings({ apiKey: "k", fetchImpl: async () => r });
  assert.equal(await bad({ ok: false, status: 500, json: async () => ({}) }), null);
  assert.equal(await bad({ ok: true, status: 200, json: async () => ({ data: { nope: 1 } }) }), null);
  assert.equal(await readUpcomingCalBookings({ apiKey: "k", fetchImpl: async () => Promise.reject(new Error("net")) }), null);
  assert.deepEqual(await bad({ ok: true, status: 200, json: async () => ({ data: { bookings: [] } }) }), []);
  assert.equal(normaliseUpcoming(null), null);
});

// ── The send ─────────────────────────────────────────────────────────────────

type Call = { url: string; init: RequestInit };

async function withMeta(answer: () => Response, run: (calls: Call[]) => Promise<void>, env: Record<string, string | undefined> = { WHATSAPP_TOKEN: "tok", WHATSAPP_PHONE_NUMBER_ID: "PNID" }) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  const calls: Call[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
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

test("sendWhatsAppVideo: one Graph call, a video by link with its caption", async () => {
  await withMeta(
    () => json({ messages: [{ id: "wamid.9" }] }),
    async (calls) => {
      const r = await sendWhatsAppVideo("98765 43210", STORY_VIDEO_URL, STORY_CAPTION);
      assert.deepEqual(r, { sent: true, messageId: "wamid.9" });
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /\/PNID\/messages$/);
      const body = JSON.parse(String(calls[0].init.body));
      assert.deepEqual(body, {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: "919876543210",
        type: "video",
        video: { link: STORY_VIDEO_URL, caption: STORY_CAPTION },
      });
    },
  );
});

test("sendWhatsAppVideo: a shut window and a refusal are reported as such; nothing is attempted unconfigured", async () => {
  await withMeta(
    () => json({ error: { code: 131047, message: "Re-engagement message" } }, 400),
    async () => {
      const r = await sendWhatsAppVideo(HER, STORY_VIDEO_URL, "x");
      assert.equal(r.sent, false);
      assert.equal(r.windowClosed, true);
      assert.equal(r.rejected, true);
    },
  );
  await withMeta(
    () => json({ error: { code: 131053, message: "Media upload error" } }, 400),
    async () => {
      const r = await sendWhatsAppVideo(HER, STORY_VIDEO_URL, "x");
      assert.equal(r.rejected, true);
      assert.equal(r.windowClosed, undefined);
      assert.match(r.error ?? "", /131053/);
    },
  );
  await withMeta(
    () => json({}),
    async (calls) => {
      assert.deepEqual(await sendWhatsAppVideo(HER, STORY_VIDEO_URL, "x"), { sent: false, skipped: "whatsapp_not_configured" });
      assert.equal(calls.length, 0);
    },
    { WHATSAPP_TOKEN: undefined, WHATSAPP_PHONE_NUMBER_ID: undefined },
  );
  await withMeta(
    () => json({}),
    async (calls) => {
      assert.deepEqual(await sendWhatsAppVideo(HER, "http://insecure.example/v.mp4", "x"), { sent: false, skipped: "invalid_link" });
      assert.equal(calls.length, 0);
    },
  );
});

// ── The route ────────────────────────────────────────────────────────────────

const ROUTE = src("app/api/whatsapp-webhook/route.ts");

test("the route reads the switch, and registers the story only through after() and only when it is not off", () => {
  const mode = ROUTE.indexOf("precallStoryMode(process.env.PRECALL_STORY_AUTOSEND)");
  const gate = ROUTE.indexOf('if (storyMode !== "off")', mode);
  const afterCall = ROUTE.indexOf("after(async () => {", gate);
  const run = ROUTE.indexOf("await runPrecallStory(", afterCall);
  assert.ok(mode > 0 && gate > mode && afterCall > gate && run > afterCall, "switch → gate → after() → run");
  // After processWebhook, so her message and any STOP are stored first.
  assert.ok(ROUTE.indexOf("await processWebhook(") < mode);
  // Every result is awaited inside after(), never a bare promise.
  assert.doesNotMatch(ROUTE, /\n\s*runPrecallStory\(/);
  assert.match(ROUTE, /trusted: gate\.trusted \}, \{/);
  // It is told the WA_TEMPLATES_V3 switch, read before it, so it leaves the
  // women the switch covers to lib/confirm-reply.
  const v3 = ROUTE.indexOf("const v3Mode = waTemplatesV3Mode(process.env.WA_TEMPLATES_V3);");
  assert.ok(v3 > ROUTE.indexOf("await processWebhook(") && v3 < mode);
  assert.match(ROUTE, /await runPrecallStory\(inbounds, \{ mode: storyMode, trusted: gate\.trusted, v3Mode \}, \{/);
  // The 200 contract is unchanged.
  assert.match(ROUTE, /return NextResponse\.json\(\{ ok: true \}\);\n\}\s*$/);
});

test("on his do-not-message list: no story, no claim, and Cal.com is not read", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = harness(opened.db, { isMessagesOff: async (p) => p === HER });
  assert.deepEqual((await runPrecallStory([inbound()], { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["messages_off"]);
  assert.deepEqual([h.calls.cal, h.sent.length, claimCount(opened.sqlite)], [0, 0, 0]);
});
