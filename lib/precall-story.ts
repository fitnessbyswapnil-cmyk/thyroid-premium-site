/**
 * lib/precall-story.ts — Kshama's client story, sent ONCE before her free
 * call, when a woman with an upcoming booking writes to us on WhatsApp.
 *
 * WHY (owner approved 7-Dec-2026, Aakash Varma's framework): proof before the
 * sales call, so she arrives already believing. Her own message opens Meta's
 * free 24-hour customer-service window, so a free-form video can reach her
 * with no template and no approval. A template is never used for this.
 *
 * THE SWITCH: PRECALL_STORY_AUTOSEND (a Worker secret, read on every request)
 *   unset / anything else  OFF, the default. The webhook registers no work at
 *                          all: no Cal.com read, no D1, no send. The owner
 *                          turned auto-replies off on purpose; this stays off
 *                          until he switches it on.
 *   "on"                   every woman with an upcoming free call, except his
 *                          own test identities (lib/owner-filter).
 *   "owner"                ONLY his own test identities (his test phones and
 *                          emails), so he can watch it arrive on his own phone
 *                          before any client gets it.
 *   The value must be exactly "on" or "owner" (lower case, no spaces).
 *   Turn on:   npx wrangler secret put PRECALL_STORY_AUTOSEND   (then type: on)
 *   Turn off:  npx wrangler secret delete PRECALL_STORY_AUTOSEND
 *   Both apply from the next request, no deploy.
 *
 * WHO GETS IT (decidePrecallStory, pure, checked in this order)
 *   1. The webhook request is trusted (signature valid, or no secret set yet),
 *      as for STOP and ReportReceived: a forged POST must not trigger a send.
 *   2. It is a real message from her (not a reaction or a system notice), it
 *      is not a STOP, and it is under MAX_MESSAGE_AGE_HOURS old: Meta retries
 *      a webhook for days, and a late copy may arrive after her window shut.
 *   3. She is not on the opt-out list (lib/wa-optout). An unreadable list
 *      means no send: this message is optional, so unknown is no.
 *   4. Cal.com has a live booking of the free call (event "60min", or no
 *      event named) under her WhatsApp number, matched by calBookingPhoneKeys
 *      exactly as the call reminders match her, starting more than
 *      MIN_LEAD_MINUTES from now. Never at or after the call time. Cal.com
 *      unreadable means no send.
 *   5. She is not his test identity ("on"), or she is ("owner").
 *   6. This booking, or the booking it was rescheduled from, has not had it.
 *
 * ONCE PER BOOKING. The marker is a row (uid = her Cal.com booking uid,
 *   kind = "precall_story") in D1 booking_claims, the table the booking
 *   confirmation already claims "confirm" in (migrations/0008, PRIMARY KEY
 *   (uid, kind)). No new table and no migration: the table is live, and it
 *   is also created lazily here. The booking uid already belongs to one
 *   booker's phone, so (uid, kind) is "per phone + booking". The INSERT OR
 *   IGNORE is atomic, so two messages arriving together send one video.
 *   No ledger (the Vercel rollback copy, next dev) or a D1 error means NO
 *   send: without the marker it could go out on every message she sends.
 *   A send Meta refuses releases the marker, so her next message tries
 *   again; a timeout keeps it (Meta may have delivered), so she never gets
 *   it twice.
 *   Why not a Leads sheet column: finding her row means reading A1:DZ of the
 *   whole sheet (thousands of rows by 93 columns) on every inbound message,
 *   which alone can spend the 10 ms CPU budget. D1 is one keyed row.
 *
 * WHY CAL.COM FOR "HAS AN UPCOMING CALL". The sheet's Session Date can lag a
 *   cancel or a reschedule (CallReminderCalGate in lib/reminder-plan). Cal.com
 *   is the source of truth, and its upcoming list is short (a few bookings,
 *   a few KB of JSON), read once per webhook request and shared by every
 *   sender in it. fetchCalBookingState (app/api/admin/_lib) is not reused: it
 *   also reads the cancelled page and drops the booking uid this needs.
 *
 * THE MESSAGE. PRECALL_STORY (one block: id, video link, size, words) sent as
 *   a WhatsApp video with STORY_CAPTION. The file is STORY_VIDEO_BYTES
 *   (5.6 MB, curl -sI on 7-Dec-2026), under WhatsApp's 16 MB video limit. If
 *   Meta refuses the video outright, the same words go as text with the link.
 *   No price, no medical claim, no em dash. The send is mirrored into her
 *   thread in the Messages tab.
 *
 * QUICK-REPLY TAPS (WA_TEMPLATES_V3, lib/whatsapp). booking_confirmed_free_v4
 *   carries two buttons. "I need to reschedule" never gets the story (she is
 *   about to move the call); it gets one free-form reply with her Cal.com
 *   reschedule link instead, from runRescheduleReplies at the bottom of this
 *   file. "Confirm my call" depends on whether the switch covers her:
 *
 * WOMEN WA_TEMPLATES_V3 COVERS (waTemplatesV3For: "on" everyone, "owner" his
 *   test identities). runPrecallStory never sends them the story, whatever
 *   they write ("v3_flow"): typed text never triggers it. It goes only from
 *   lib/confirm-reply, through sendPrecallStoryOnce: after the reply to her
 *   FIRST "Confirm my call" tap (the one that asks the report question), or
 *   after the thank-you for her FIRST report file. The six steps above still
 *   apply (PRECALL_STORY_AUTOSEND included), the booking marker too, and on
 *   top of them lib/wa-flow-state claimStory, ONCE PER LEAD (her phone) for
 *   30 days, so a booking rescheduled twice still gets one story.
 *   Women the switch does not cover keep everything above exactly as it was:
 *   any message from her, a Confirm tap included, can get it.
 *
 * COST per request while ON: one Cal.com read; per sender, two D1 reads
 *   (opt-out, marker), one D1 write, one Graph send and one Messages-tab
 *   append. At most MAX_PER_REQUEST senders per webhook request.
 *
 * LOGS: the last four digits, the booking uid and a reason. Never her name,
 *   never her words.
 */
import { isOwnerTestIdentity } from "./owner-filter.ts";
import {
  CAL_FREE_CALL_EVENT_SLUG,
  CAL_SAME_SLOT_TOLERANCE_MS,
  calBookingPhoneKeys,
  isGoogleMeetUrl,
  phoneKey,
} from "./reminder-plan.ts";
import { isStopInbound, optOutBlocks } from "./wa-optout.ts";
import {
  BOOKING_V3_CONFIRM_BUTTON,
  BOOKING_V3_RESCHEDULE_BUTTON,
  waTemplatesV3For,
  type WaTemplatesV3Mode,
} from "./whatsapp.ts";
// This file's own claimStory is the per-BOOKING marker; this one is per LEAD.
import { claimStory as claimLeadStory, releaseStoryStamp } from "./wa-flow-state.ts";
import type { D1Database } from "./ledger.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";

// ── The switch ───────────────────────────────────────────────────────────────

export const PRECALL_STORY_ENV = "PRECALL_STORY_AUTOSEND";

export type PrecallStoryMode = "off" | "on" | "owner";

/** Exactly "on" or "owner"; everything else, including unset, is off. */
export function precallStoryMode(raw: string | null | undefined): PrecallStoryMode {
  if (raw === "on") return "on";
  if (raw === "owner") return "owner";
  return "off";
}

// ── The message ──────────────────────────────────────────────────────────────
//
// TO SEND A DIFFERENT STORY, change PRECALL_STORY and nothing else: every
// constant below is derived from it. Rules for the words: the coach's voice,
// no em or en dash, no price, no medical claim, caption at most 1024
// characters, ending "- Swapnil" (lib/precall-story.test.ts holds them, and
// pins the current file name, so update that one line with a new story).
// A new video must be MP4 (H.264 + AAC) under WHATSAPP_VIDEO_MAX_BYTES; read
// its size with `curl -sI <url>` and put it in videoBytes. The once-per-booking
// marker (STORY_CLAIM_KIND) does not change with the story: a woman who had
// one story for this booking does not get a second.

export const PRECALL_STORY = {
  /** Which story this is (never sent to her). Change it with the video. */
  id: "kshama-handa-2-weeks",
  /** Kshama's story, as /decode plays it (app/components/VideoTestimonial.tsx). */
  videoUrl: "https://media.swapnilumbarkarfitness.in/videos/kshama-handa-2-weeks.mp4",
  /** content-length on 7-Dec-2026. A new cut is a new file name (immutable cache). */
  videoBytes: 5_586_518,
  /** First paragraph of the caption. The text fallback puts the link on its own line right after it. */
  opening: "Before our call, watch Kshama's story. It is 90 seconds.",
  /** The rest of the caption, sign-off included. Owner's words, 7-Dec-2026. */
  rest:
    "She is 55, and half her thyroid was removed. Nothing she tried had worked.\n\n" +
    'In her first 15 days with me: 1.5 kg down and 3 inches off her waist. In her words: "Already people are noticing the change."\n\n' +
    "Watch it, and bring your own questions to our call.\n\n" +
    "- Swapnil",
} as const;

/** WhatsApp Cloud API limit for a video message. */
export const WHATSAPP_VIDEO_MAX_BYTES = 16 * 1024 * 1024;
/** WhatsApp Cloud API limit for a media caption. */
export const WHATSAPP_CAPTION_MAX_CHARS = 1024;

export const STORY_VIDEO_URL: string = PRECALL_STORY.videoUrl;
export const STORY_VIDEO_BYTES: number = PRECALL_STORY.videoBytes;
export const STORY_CAPTION = `${PRECALL_STORY.opening}\n\n${PRECALL_STORY.rest}`;
/** Only when Meta refuses the video itself: the same words, the link after the first paragraph. */
export const STORY_TEXT_FALLBACK = `${PRECALL_STORY.opening}\n${PRECALL_STORY.videoUrl}\n\n${PRECALL_STORY.rest}`;

// ── Rules ────────────────────────────────────────────────────────────────────

/** Her call must start more than this far ahead: minutes before, she is joining, not watching. */
export const MIN_LEAD_MINUTES = 15;
/** Her window is 24 hours from her message; a copy older than this is a late Meta retry. */
export const MAX_MESSAGE_AGE_HOURS = 23;
/** Distinct senders handled per webhook request (D1 and subrequest budget). */
export const MAX_PER_REQUEST = 3;
/** The booking_claims kind for this message. */
export const STORY_CLAIM_KIND = "precall_story";

/** Inbound types that are not her writing to us. */
const NOT_HER_MESSAGE: ReadonlySet<string> = new Set(["reaction", "system", "unsupported", "unknown", "request_welcome"]);
const CANCELLED_STATUSES: ReadonlySet<string> = new Set(["cancelled", "canceled", "rejected"]);
const LIVE_STATUSES: ReadonlySet<string> = new Set(["", "accepted", "upcoming", "confirmed", "pending"]);

// ── Inbound ──────────────────────────────────────────────────────────────────

export type PrecallInbound = {
  /** Digits as Meta sent them (91XXXXXXXXXX), used to reply. */
  phone: string;
  type: string;
  /** Meta's timestamp in SECONDS, or null when absent. */
  timestampS: number | null;
  message: WaInbound;
};

const digitsOf = (s: unknown) => String(s ?? "").replace(/\D/g, "");

/**
 * Her messages in one webhook delivery, one per sender (the latest), in the
 * order they came. Never throws.
 */
export function precallInboundsOf(body: WaWebhook | null | undefined): PrecallInbound[] {
  const byKey = new Map<string, PrecallInbound>();
  const entries = Array.isArray(body?.entry) ? body!.entry : [];
  for (const e of entries) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const messages = c?.value?.messages;
      for (const m of Array.isArray(messages) ? messages : []) {
        const phone = digitsOf(m?.from);
        const key = phoneKey(phone);
        if (!key) continue;
        const ts = Number(m?.timestamp);
        const item: PrecallInbound = {
          phone,
          type: String(m?.type ?? ""),
          timestampS: Number.isFinite(ts) && ts > 0 ? ts : null,
          message: m,
        };
        const prev = byKey.get(key);
        if (!prev || (item.timestampS ?? 0) >= (prev.timestampS ?? 0)) byKey.set(key, item);
      }
    }
  }
  return [...byKey.values()];
}

// ── Cal.com ──────────────────────────────────────────────────────────────────

export type UpcomingBooking = {
  uid: string;
  /** Epoch ms; NaN when Cal.com sent no readable start. */
  startMs: number;
  /** Lower case. */
  status: string;
  /** "" when Cal.com did not name the event. */
  eventSlug: string;
  /** phoneKey() of every phone the booker gave (never a guest's). */
  phones: string[];
  name: string;
  email: string;
  /** The booking this one replaced, when Cal.com says so. */
  rescheduledFromUid: string;
  /** Its Google Meet link, only when Cal.com gave one (isGoogleMeetUrl). */
  meetUrl?: string;
  /** When she made the booking (epoch ms), only when Cal.com said so (lib/show-up isFreshBooking). */
  createdMs?: number;
};

export type RawCalBooking = {
  uid?: string;
  status?: string;
  start?: string;
  startTime?: string;
  eventType?: { slug?: string };
  attendees?: { name?: string; email?: string; phoneNumber?: string }[];
  responses?: Record<string, unknown>;
  bookingFieldsResponses?: Record<string, unknown>;
  rescheduledFromUid?: string;
  fromReschedule?: string;
  // When the booking was made, read as lib/cal-bookings reads it.
  createdAt?: string;
  created_at?: string;
  // Where Cal.com puts the video link, read the way app/api/admin/_lib.ts
  // extractMeetingUrl reads it (v2 meetingUrl/location, v1 references and
  // metadata.videoCallUrl).
  location?: string;
  meetingUrl?: string;
  metadata?: { videoCallUrl?: string } | null;
  references?: { meetingUrl?: string }[];
};

/** The booking's Google Meet link, or "". Only a meet.google.com link counts. */
export function meetUrlOf(b: RawCalBooking | null | undefined): string {
  if (!b) return "";
  const refs = Array.isArray(b.references) ? b.references : [];
  const candidates = [b.location, b.meetingUrl, b.metadata?.videoCallUrl, ...refs.map((r) => r?.meetingUrl)];
  for (const c of candidates) if (isGoogleMeetUrl(c)) return String(c).trim();
  return "";
}

export function normaliseUpcoming(b: RawCalBooking | null | undefined): UpcomingBooking | null {
  const uid = String(b?.uid ?? "").trim();
  if (!b || !uid) return null;
  const a = b.attendees?.[0] ?? {};
  const fields = { ...(b.responses ?? {}), ...(b.bookingFieldsResponses ?? {}) } as Record<string, unknown>;
  const text = (v: unknown) =>
    typeof v === "string"
      ? v.trim()
      : v && typeof v === "object" && typeof (v as { value?: unknown }).value === "string"
        ? String((v as { value: string }).value).trim()
        : "";
  const meetUrl = meetUrlOf(b);
  const createdMs = new Date(b.createdAt ?? b.created_at ?? "").getTime();
  return {
    uid,
    startMs: new Date(b.start ?? b.startTime ?? "").getTime(),
    status: String(b.status ?? "").toLowerCase(),
    eventSlug: String(b.eventType?.slug ?? ""),
    phones: calBookingPhoneKeys(b),
    name: String(a.name ?? "") || text(fields.name),
    email: (String(a.email ?? "") || text(fields.email)).toLowerCase(),
    rescheduledFromUid: String(b.rescheduledFromUid ?? b.fromReschedule ?? "").trim(),
    ...(meetUrl ? { meetUrl } : {}),
    ...(Number.isFinite(createdMs) ? { createdMs } : {}),
  };
}

/**
 * The Meet link of HER booking at THIS slot, for call_reminder_1h_v3
 * (WA_TEMPLATES_V3). Matched by her phone and the slot instant (within
 * CAL_SAME_SLOT_TOLERANCE_MS, as the call-reminder gate matches), live
 * bookings of the free call only. "" when Cal.com could not be read (null),
 * when no booking matches, or when the match has no Meet link: the caller then
 * sends today's call_reminder_1h. Never another woman's link.
 */
export function meetUrlFor(bookings: readonly UpcomingBooking[] | null, phone: string, sessionAt: number): string {
  const key = phoneKey(phone);
  if (!bookings || !key || !Number.isFinite(sessionAt)) return "";
  const match = bookings.find(
    (b) =>
      b.phones.includes(key) &&
      !CANCELLED_STATUSES.has(b.status) &&
      LIVE_STATUSES.has(b.status) &&
      (b.eventSlug === "" || b.eventSlug === CAL_FREE_CALL_EVENT_SLUG) &&
      Number.isFinite(b.startMs) &&
      Math.abs(b.startMs - sessionAt) <= CAL_SAME_SLOT_TOLERANCE_MS &&
      !!b.meetUrl,
  );
  return match?.meetUrl ?? "";
}

type FetchLike = (
  url: string,
  init: { signal: AbortSignal; cache: "no-store"; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Cal.com's upcoming bookings (v2, status=upcoming, one page of 100), or null
 * when they cannot be read: no key, an error, a timeout, a shape we do not
 * know. Null means no send. Never throws.
 */
export async function readUpcomingCalBookings(opts: {
  apiKey: string | undefined;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<UpcomingBooking[] | null> {
  const apiKey = String(opts.apiKey ?? "").trim();
  if (!apiKey) return null;
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  try {
    const res = await fetchImpl("https://api.cal.com/v2/bookings?status=upcoming&take=100", {
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "cal-api-version": "2024-08-13",
        // Cal.com sits behind Cloudflare, which has refused some non-browser
        // clients (lib/cal-bookings.ts).
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      console.warn(`[precall-story] Cal.com upcoming read: HTTP ${res.status}`);
      return null;
    }
    const json = (await res.json()) as { data?: unknown } | null;
    const data = json?.data as unknown[] | { bookings?: unknown } | undefined;
    const list = Array.isArray(data)
      ? data
      : Array.isArray((data as { bookings?: unknown } | undefined)?.bookings)
        ? ((data as { bookings: unknown[] }).bookings)
        : null;
    if (!list) {
      console.warn("[precall-story] Cal.com upcoming read: unexpected response shape");
      return null;
    }
    return list.map((b) => normaliseUpcoming(b as RawCalBooking)).filter((b): b is UpcomingBooking => b !== null);
  } catch (err) {
    console.warn("[precall-story] Cal.com upcoming read failed:", err instanceof Error ? err.name : String(err));
    return null;
  }
}

// ── The decision (pure) ──────────────────────────────────────────────────────

export type PrecallSkip =
  | "switch_off"
  | "untrusted"
  | "no_phone"
  | "not_her_message"
  | "stop_message"
  | "window_closed"
  | "optout_unknown"
  | "opted_out"
  /** She is on his do-not-message list (lib/messages-off). */
  | "messages_off"
  | "cal_unavailable"
  | "no_booking"
  | "call_too_close"
  | "test_identity"
  | "not_owner_test"
  | "marker_unknown"
  | "already_sent"
  | "reschedule_tap"
  /** WA_TEMPLATES_V3 covers her: lib/confirm-reply decides when her story goes. */
  | "v3_flow"
  /** Once per lead (lib/wa-flow-state claimStory): she already had it in this reschedule chain. */
  | "lead_already_sent";

export type PrecallDecision = { send: true; booking: UpcomingBooking } | { send: false; reason: PrecallSkip };

/** Steps 1 and 2 of the header, which need no lookup. Null = carry on. */
export function inboundSkip(
  mode: PrecallStoryMode,
  trusted: boolean,
  inbound: PrecallInbound,
  now: number,
): PrecallSkip | null {
  if (mode === "off") return "switch_off";
  if (!trusted) return "untrusted";
  if (!phoneKey(inbound.phone)) return "no_phone";
  if (NOT_HER_MESSAGE.has(inbound.type.toLowerCase())) return "not_her_message";
  if (isStopInbound(inbound.message ?? {})) return "stop_message";
  // She is moving the call (WA_TEMPLATES_V3): runRescheduleReplies answers her.
  if (quickReplyOf(inbound.message) === "reschedule") return "reschedule_tap";
  if (inbound.timestampS !== null && now - inbound.timestampS * 1000 > MAX_MESSAGE_AGE_HOURS * 3600_000) return "window_closed";
  return null;
}

/**
 * Her live bookings of the free call (any start), matched by the phone she
 * booked with, as the call reminders match her. Past ones included: callers
 * decide how far back counts.
 */
/** A live (not cancelled) free-call booking with a readable start, whoever booked it. */
export function isLiveFreeCall(b: UpcomingBooking): boolean {
  return (
    !CANCELLED_STATUSES.has(b.status) &&
    LIVE_STATUSES.has(b.status) &&
    (b.eventSlug === "" || b.eventSlug === CAL_FREE_CALL_EVENT_SLUG) &&
    Number.isFinite(b.startMs)
  );
}

export function liveFreeCallsOf(bookings: readonly UpcomingBooking[], phone: string): UpcomingBooking[] {
  const key = phoneKey(phone);
  if (!key) return [];
  return bookings.filter((b) => b.phones.includes(key) && isLiveFreeCall(b));
}

/** Her soonest live free-call booking far enough ahead, or why there is none. */
export function pickBooking(
  bookings: readonly UpcomingBooking[],
  phone: string,
  now: number,
  minLeadMinutes: number = MIN_LEAD_MINUTES,
): { booking: UpcomingBooking } | { skip: "no_booking" | "call_too_close" } {
  const hers = liveFreeCallsOf(bookings, phone);
  const ahead = hers.filter((b) => b.startMs - now > minLeadMinutes * 60000).sort((a, b) => a.startMs - b.startMs);
  if (ahead.length) return { booking: ahead[0] };
  return { skip: hers.length ? "call_too_close" : "no_booking" };
}

export type PrecallDecisionInput = {
  mode: PrecallStoryMode;
  trusted: boolean;
  inbound: PrecallInbound;
  /** null = the opt-out list could not be read. */
  optedOut: boolean | null;
  /** null = Cal.com could not be read. */
  bookings: readonly UpcomingBooking[] | null;
  /** Booking uids that already had the story. null = the marker could not be read. */
  sentUids: ReadonlySet<string> | null;
  now: number;
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[];
};

/** Should this message get Kshama's story? The header's six steps, in order. */
export function decidePrecallStory(input: PrecallDecisionInput): PrecallDecision {
  const early = inboundSkip(input.mode, input.trusted, input.inbound, input.now);
  if (early) return { send: false, reason: early };

  if (input.optedOut === null) return { send: false, reason: "optout_unknown" };
  if (input.optedOut) return { send: false, reason: "opted_out" };

  if (input.bookings === null) return { send: false, reason: "cal_unavailable" };
  const picked = pickBooking(input.bookings, input.inbound.phone, input.now);
  if ("skip" in picked) return { send: false, reason: picked.skip };
  const booking = picked.booking;

  const isTest = isOwnerTestIdentity({ name: booking.name, email: booking.email, phone: input.inbound.phone }, input.ownerEmails);
  if (input.mode === "on" && isTest) return { send: false, reason: "test_identity" };
  if (input.mode === "owner" && !isTest) return { send: false, reason: "not_owner_test" };

  if (input.sentUids === null) return { send: false, reason: "marker_unknown" };
  if (input.sentUids.has(booking.uid) || (booking.rescheduledFromUid && input.sentUids.has(booking.rescheduledFromUid))) {
    return { send: false, reason: "already_sent" };
  }
  return { send: true, booking };
}

// ── The marker (D1 booking_claims) ───────────────────────────────────────────

/**
 * The booking_claims table, word for word as migrations/0008 and
 * lib/booking-state's BOOKING_CLAIMS_DDL (a test holds the three together).
 */
export const PRECALL_CLAIMS_DDL = [
  `CREATE TABLE IF NOT EXISTS booking_claims (
    uid   TEXT NOT NULL,
    kind  TEXT NOT NULL,
    at    INTEGER NOT NULL,
    PRIMARY KEY (uid, kind)
  )`,
];

const D1_TIMEOUT_MS = 2000;
const readyDbs = new WeakSet<D1Database>();

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function ensureTable(db: D1Database): Promise<void> {
  if (readyDbs.has(db)) return;
  await within(D1_TIMEOUT_MS, db.batch(PRECALL_CLAIMS_DDL.map((sql) => db.prepare(sql))));
  readyDbs.add(db);
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Which of these booking uids already had the story. Null when unknown. Never throws. */
export async function readSentUids(db: D1Database | null, uids: string[]): Promise<Set<string> | null> {
  if (!db) return null;
  const list = [...new Set(uids.map((u) => String(u ?? "").trim()).filter(Boolean))].slice(0, 10);
  if (!list.length) return new Set();
  try {
    await ensureTable(db);
    const placeholders = list.map((_, i) => `?${i + 2}`).join(", ");
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(`SELECT uid FROM booking_claims WHERE kind = ?1 AND uid IN (${placeholders})`)
        .bind(STORY_CLAIM_KIND, ...list)
        .all<{ uid: string }>(),
    );
    return new Set((r?.results ?? []).map((row) => String(row.uid)));
  } catch (err) {
    console.error("[precall-story] marker read failed (no send):", errText(err));
    return null;
  }
}

/** claimed = send; duplicate = it already went; unclaimed = no ledger or no answer: do not send. Never throws. */
export async function claimStory(db: D1Database | null, uid: string, at: number): Promise<"claimed" | "duplicate" | "unclaimed"> {
  return claimKind(db, uid, STORY_CLAIM_KIND, at);
}

/**
 * One row (uid, kind) in booking_claims, atomically: the once-only marker the
 * webhook replies share (the uid is a booking uid, or the id of the inbound
 * message being answered). Never throws.
 */
export async function claimKind(db: D1Database | null, uid: string, kind: string, at: number): Promise<"claimed" | "duplicate" | "unclaimed"> {
  if (!db || !uid) return "unclaimed";
  try {
    await ensureTable(db);
    const r = await within(
      D1_TIMEOUT_MS,
      db.prepare("INSERT OR IGNORE INTO booking_claims (uid, kind, at) VALUES (?1, ?2, ?3)").bind(uid, kind, at).run(),
    );
    const changes = r?.meta?.changes;
    if (changes === 1) return "claimed";
    if (changes === 0) return "duplicate";
    return "unclaimed";
  } catch (err) {
    console.error("[precall-story] marker write failed (no send):", errText(err));
    return "unclaimed";
  }
}

/** Meta refused the send: free the marker so her next message tries again. Never throws. */
export async function releaseStory(db: D1Database | null, uid: string): Promise<boolean> {
  return releaseKind(db, uid, STORY_CLAIM_KIND);
}

/**
 * Free a claimKind row (the send it guarded did not go). With `at`, only the
 * row that was claimed with that same `at`. Never throws.
 */
export async function releaseKind(db: D1Database | null, uid: string, kind: string, at?: number): Promise<boolean> {
  if (!db || !uid) return false;
  try {
    await within(
      D1_TIMEOUT_MS,
      db.prepare("DELETE FROM booking_claims WHERE uid = ?1 AND kind = ?2 AND at = COALESCE(?3, at)").bind(uid, kind, at ?? null).run(),
    );
    return true;
  } catch (err) {
    console.error("[precall-story] marker release failed:", errText(err));
    return false;
  }
}

// ── Running it (I/O injected) ────────────────────────────────────────────────

export type StorySendResult = {
  sent: boolean;
  skipped?: string;
  messageId?: string;
  error?: string;
  windowClosed?: boolean;
  /** Meta itself answered with an error: nothing was delivered. */
  rejected?: boolean;
};

export type PrecallStoryDeps = {
  readBookings: () => Promise<UpcomingBooking[] | null>;
  isOptedOut: (phone: string) => Promise<boolean | null>;
  /** His do-not-message list (lib/messages-off): true gets nothing. null: it could not be read, and the message goes. */
  isMessagesOff: (phone: string) => Promise<boolean | null>;
  db: () => Promise<D1Database | null>;
  sendVideo: (to: string, link: string, caption: string) => Promise<StorySendResult>;
  sendText: (to: string, text: string) => Promise<StorySendResult>;
  appendMessage: (m: {
    ts: string;
    phone: string;
    direction: "in" | "out";
    text: string;
    messageId: string;
    name: string;
    read?: boolean;
  }) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type PrecallOutcome = {
  phone4: string;
  uid?: string;
  result: "sent_video" | "sent_text" | "send_failed" | "send_unknown" | PrecallSkip | "over_cap";
};

/** Does WA_TEMPLATES_V3 cover her? Her booking's name and email when known, her phone always. */
export function v3CoversHer(mode: WaTemplatesV3Mode | undefined, phone: string, booking: UpcomingBooking | null): boolean {
  if (!mode || mode === "off") return false;
  return waTemplatesV3For(mode, { name: booking?.name ?? "", email: booking?.email ?? "", phone });
}

/**
 * The part after "she should get it": the booking marker (this booking or the
 * one it was rescheduled from), with perLead the once-per-lead claim of
 * lib/wa-flow-state too, then the send, its fallback and the mirror. Never throws.
 */
async function deliverStory(
  base: Omit<PrecallDecisionInput, "bookings" | "sentUids">,
  booking: UpcomingBooking,
  ledger: D1Database | null,
  perLead: boolean,
  deps: PrecallStoryDeps,
): Promise<PrecallOutcome["result"]> {
  const error = deps.error ?? ((l: string) => console.error(l));
  const { inbound, now } = base;
  const phone4 = inbound.phone.slice(-4);
  const decision = decidePrecallStory({
    ...base,
    bookings: [booking],
    sentUids: await readSentUids(ledger, [booking.uid, booking.rescheduledFromUid]),
  });
  if (!decision.send) return decision.reason;

  const claim = await claimStory(ledger, booking.uid, now);
  if (claim !== "claimed") return claim === "duplicate" ? "already_sent" : "marker_unknown";
  if (perLead) {
    // Once per lead across a reschedule chain. Taken or unknown: give the
    // booking marker back, nothing went.
    const lead = await claimLeadStory(ledger, inbound.phone, now);
    if (lead !== "won") {
      await releaseStory(ledger, booking.uid);
      return lead === "taken" ? "lead_already_sent" : "marker_unknown";
    }
  }

  let sentAs: "video" | "text" | null = null;
  let messageId = "";
  let unknown = false;
  const video = await deps.sendVideo(inbound.phone, STORY_VIDEO_URL, STORY_CAPTION).catch(
    (e): StorySendResult => ({ sent: false, error: errText(e) }),
  );
  if (!video.sent) error(`[precall-story] ***${phone4} video not sent: ${video.skipped ?? video.error ?? "unknown"}`);
  if (video.sent) {
    sentAs = "video";
    messageId = video.messageId ?? "";
  } else if (video.rejected && !video.windowClosed) {
    // Meta refused the video itself: the same words, as text with the link.
    const text = await deps.sendText(inbound.phone, STORY_TEXT_FALLBACK).catch(
      (e): StorySendResult => ({ sent: false, error: errText(e) }),
    );
    if (text.sent) {
      sentAs = "text";
      messageId = text.messageId ?? "";
    } else if (!text.rejected && !text.skipped) {
      unknown = true;
    }
    if (!text.sent) error(`[precall-story] ***${phone4} text fallback not sent: ${text.skipped ?? text.error ?? "unknown"}`);
  } else if (!video.skipped && !video.rejected) {
    // A timeout or a network error: Meta may have delivered it.
    unknown = true;
  }

  if (!sentAs) {
    // Refused or never attempted: free the booking marker (and the per-lead
    // stamp) for her next turn. Unknown: keep both, so she can never get it twice.
    if (!unknown) {
      await releaseStory(ledger, booking.uid);
      if (perLead) await releaseStoryStamp(ledger, inbound.phone, now);
    }
    return unknown ? "send_unknown" : "send_failed";
  }

  try {
    await deps.appendMessage({
      ts: new Date(now).toISOString(),
      phone: inbound.phone,
      direction: "out",
      text: sentAs === "video" ? `[precall story video] ${STORY_CAPTION}` : `[precall story link] ${STORY_TEXT_FALLBACK}`,
      messageId,
      name: "",
      read: true,
    });
  } catch (err) {
    error(`[precall-story] ***${phone4} sent, but the Messages tab mirror failed: ${errText(err)}`);
  }
  return sentAs === "video" ? "sent_video" : "sent_text";
}

/**
 * For each sender in one webhook delivery: decide, claim, send, mirror.
 * Lookups happen only for a message that passed the free checks, and Cal.com
 * is read at most once. A woman WA_TEMPLATES_V3 covers (ctx.v3Mode) is left
 * to lib/confirm-reply ("v3_flow"). Never throws.
 */
export async function runPrecallStory(
  inbounds: PrecallInbound[],
  ctx: { mode: PrecallStoryMode; trusted: boolean; v3Mode?: WaTemplatesV3Mode },
  deps: PrecallStoryDeps,
): Promise<PrecallOutcome[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const out: PrecallOutcome[] = [];
  if (ctx.mode === "off") return inbounds.map((i) => ({ phone4: i.phone.slice(-4), result: "switch_off" as const }));

  let bookingsRead: Promise<UpcomingBooking[] | null> | null = null;
  const bookings = () => (bookingsRead ??= deps.readBookings().catch(() => null));
  let dbRead: Promise<D1Database | null> | null = null;
  const db = () => (dbRead ??= deps.db().catch(() => null));

  for (const [i, inbound] of inbounds.entries()) {
    const phone4 = inbound.phone.slice(-4);
    const note = (o: PrecallOutcome) => {
      out.push(o);
      log(`[precall-story] ***${phone4} ${o.result}${o.uid ? ` uid=${o.uid}` : ""}`);
    };
    try {
      if (i >= MAX_PER_REQUEST) {
        note({ phone4, result: "over_cap" });
        continue;
      }
      const early = inboundSkip(ctx.mode, ctx.trusted, inbound, now);
      if (early) {
        note({ phone4, result: early });
        continue;
      }
      // Covered by her phone alone ("on" covers everyone): no lookup at all.
      if (v3CoversHer(ctx.v3Mode, inbound.phone, null)) {
        note({ phone4, result: "v3_flow" });
        continue;
      }
      if ((await deps.isMessagesOff(inbound.phone).catch(() => null)) === true) {
        note({ phone4, result: "messages_off" });
        continue;
      }
      const optedOut = await deps.isOptedOut(inbound.phone).catch(() => null);
      const base = { mode: ctx.mode, trusted: ctx.trusted, inbound, optedOut, now };
      // Everything except the marker first: the marker is read only for a
      // woman who would otherwise get it.
      const pre = decidePrecallStory({
        ...base,
        bookings: optedOut === false ? await bookings() : [],
        sentUids: new Set(),
      });
      if (!pre.send) {
        note({ phone4, result: pre.reason });
        continue;
      }
      // Covered by her booking's name or email ("owner" mode).
      if (v3CoversHer(ctx.v3Mode, inbound.phone, pre.booking)) {
        note({ phone4, uid: pre.booking.uid, result: "v3_flow" });
        continue;
      }
      const result = await deliverStory(base, pre.booking, await db(), false, deps);
      note({ phone4, uid: pre.booking.uid, result });
    } catch (err) {
      error(`[precall-story] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}

/**
 * The story for a woman WA_TEMPLATES_V3 covers, called by lib/confirm-reply
 * right after the reply to her first "Confirm my call" tap, or after the
 * thank-you for her first report file. The same six steps and booking marker
 * as runPrecallStory, plus once per LEAD (lib/wa-flow-state claimStory).
 * The caller passes its own cached Cal.com read, ledger and opt-out answer in
 * deps. Never throws.
 */
export async function sendPrecallStoryOnce(
  inbound: PrecallInbound,
  ctx: { mode: PrecallStoryMode; trusted: boolean },
  deps: PrecallStoryDeps,
): Promise<PrecallOutcome> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const phone4 = inbound.phone.slice(-4);
  const done = (o: PrecallOutcome): PrecallOutcome => {
    log(`[precall-story] ***${phone4} ${o.result}${o.uid ? ` uid=${o.uid}` : ""} (v3)`);
    return o;
  };
  try {
    const early = inboundSkip(ctx.mode, ctx.trusted, inbound, now);
    if (early) return done({ phone4, result: early });
    if ((await deps.isMessagesOff(inbound.phone).catch(() => null)) === true) return done({ phone4, result: "messages_off" });
    const optedOut = await deps.isOptedOut(inbound.phone).catch(() => null);
    const base = { mode: ctx.mode, trusted: ctx.trusted, inbound, optedOut, now };
    const pre = decidePrecallStory({
      ...base,
      bookings: optedOut === false ? await deps.readBookings().catch(() => null) : [],
      sentUids: new Set(),
    });
    if (!pre.send) return done({ phone4, result: pre.reason });
    const ledger = await deps.db().catch(() => null);
    return done({ phone4, uid: pre.booking.uid, result: await deliverStory(base, pre.booking, ledger, true, deps) });
  } catch (err) {
    error(`[precall-story] ***${phone4} threw (swallowed): ${errText(err)}`);
    return { phone4, result: "send_failed" };
  }
}

// ── Quick-reply taps on booking_confirmed_free_v4 (WA_TEMPLATES_V3) ──────────
//
// The template's two buttons are quick replies. A tap arrives as an inbound
// message of type "button" whose text (and payload, since we set none at send
// time) is the button's label. "interactive" button replies are read too.
//
//   Confirm my call       Stored like any message (lib/wa-webhook) and opens
//                         her 24-hour window. While WA_TEMPLATES_V3 covers
//                         her, lib/confirm-reply answers every tap once (and
//                         sends the story after the first); otherwise it
//                         reaches runPrecallStory above, gated by
//                         PRECALL_STORY_AUTOSEND as before.
//   I need to reschedule  One free-form reply (her tap opened the window), in
//                         after(), only while WA_TEMPLATES_V3 covers her:
//                         her Cal.com reschedule link when Cal.com shows her
//                         booking, else a short line asking for a better time.
//                         Never the story. Once per tapped message (D1
//                         booking_claims, uid = the message id, kind
//                         RESCHEDULE_CLAIM_KIND), so a repeated webhook
//                         delivery does not answer twice.

export type QuickReply = "confirm" | "reschedule";

const labelKey = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Which v3 button this message is a tap of, or null. Typed text never counts. */
export function quickReplyOf(m: WaInbound | null | undefined): QuickReply | null {
  if (!m) return null;
  const labels = [m.button?.text, m.button?.payload, m.interactive?.button_reply?.title, m.interactive?.button_reply?.id].map(labelKey);
  if (labels.includes(labelKey(BOOKING_V3_RESCHEDULE_BUTTON))) return "reschedule";
  if (labels.includes(labelKey(BOOKING_V3_CONFIRM_BUTTON))) return "confirm";
  return null;
}

/** Every "I need to reschedule" tap in one delivery, the latest per sender. Never throws. */
export function rescheduleTapsOf(body: WaWebhook | null | undefined): PrecallInbound[] {
  const byKey = new Map<string, PrecallInbound>();
  const entries = Array.isArray(body?.entry) ? body!.entry : [];
  for (const e of entries) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const messages = c?.value?.messages;
      for (const m of Array.isArray(messages) ? messages : []) {
        if (quickReplyOf(m) !== "reschedule") continue;
        const phone = digitsOf(m?.from);
        const key = phoneKey(phone);
        if (!key) continue;
        const ts = Number(m?.timestamp);
        const item: PrecallInbound = {
          phone,
          type: String(m?.type ?? ""),
          timestampS: Number.isFinite(ts) && ts > 0 ? ts : null,
          message: m,
        };
        const prev = byKey.get(key);
        if (!prev || (item.timestampS ?? 0) >= (prev.timestampS ?? 0)) byKey.set(key, item);
      }
    }
  }
  return [...byKey.values()];
}

/** The booking_claims kind for the reschedule reply (uid = the tapped message id). */
export const RESCHEDULE_CLAIM_KIND = "reschedule_reply";

/**
 * Cal.com's own reschedule page for a booking, the link in her Cal.com
 * confirmation email ("Need to make a change? Reschedule"). Built from the
 * booking uid; "" for a uid that is not a plain token.
 */
export const CAL_RESCHEDULE_BASE = "https://cal.com/reschedule/";
export function calRescheduleLink(uid: string | null | undefined): string {
  const u = String(uid ?? "").trim();
  return /^[A-Za-z0-9_-]{6,100}$/.test(u) ? `${CAL_RESCHEDULE_BASE}${u}` : "";
}

/** The two replies. No em dash, no price, simple English. */
export function rescheduleReplyText(link: string): string {
  return link
    ? `No problem 🙂\n\n📅 You can pick a new time for our call here:\n${link}\n\nSwapnil`
    : "No problem 🙂\n\nPlease reply here with a day and time that suits you better, and I will move our call.\n\nSwapnil";
}

export type RescheduleSkip =
  | "switch_off"
  | "untrusted"
  | "no_phone"
  | "not_reschedule_tap"
  | "stop_message"
  | "window_closed"
  | "opted_out"
  /** She is on his do-not-message list: he is told of her tap, no reply goes. */
  | "messages_off"
  | "not_owner_test"
  | "already_replied";

export type RescheduleDecision =
  | { send: true; text: string; booking: UpcomingBooking | null }
  | { send: false; reason: RescheduleSkip };

export type RescheduleDecisionInput = {
  mode: WaTemplatesV3Mode;
  trusted: boolean;
  inbound: PrecallInbound;
  /** null = the opt-out list could not be read: a booking message still goes. */
  optedOut: boolean | null;
  /** null = Cal.com could not be read: the reply asks for a better time instead. */
  bookings: readonly UpcomingBooking[] | null;
  now: number;
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[];
};

/** The checks that need no lookup. Null = carry on. */
export function rescheduleEarlySkip(
  mode: WaTemplatesV3Mode,
  trusted: boolean,
  inbound: PrecallInbound,
  now: number,
): RescheduleSkip | null {
  if (mode === "off") return "switch_off";
  if (!trusted) return "untrusted";
  if (!phoneKey(inbound.phone)) return "no_phone";
  if (quickReplyOf(inbound.message) !== "reschedule") return "not_reschedule_tap";
  if (isStopInbound(inbound.message ?? {})) return "stop_message";
  if (inbound.timestampS !== null && now - inbound.timestampS * 1000 > MAX_MESSAGE_AGE_HOURS * 3600_000) return "window_closed";
  return null;
}

/** PURE. Should this tap get a reply, and which words? */
export function decideRescheduleReply(input: RescheduleDecisionInput): RescheduleDecision {
  const early = rescheduleEarlySkip(input.mode, input.trusted, input.inbound, input.now);
  if (early) return { send: false, reason: early };
  // A booking message (lib/wa-optout): withheld from a woman who replied STOP
  // while OPTED_OUT_GETS_BOOKING_MESSAGES is false; an unreadable list sends.
  if (input.optedOut === true && optOutBlocks("booking")) return { send: false, reason: "opted_out" };

  // Her soonest live free call still ahead (any distance: she may move a call
  // that starts soon). None, or Cal.com unreadable: no link, ask for a time.
  const picked = input.bookings ? pickBooking(input.bookings, input.inbound.phone, input.now, 0) : null;
  const booking = picked && "booking" in picked ? picked.booking : null;

  const who = { name: booking?.name ?? "", email: booking?.email ?? "", phone: input.inbound.phone };
  if (!waTemplatesV3For(input.mode, who, input.ownerEmails)) return { send: false, reason: "not_owner_test" };

  return { send: true, booking, text: rescheduleReplyText(calRescheduleLink(booking?.uid)) };
}

export type RescheduleDeps = {
  readBookings: () => Promise<UpcomingBooking[] | null>;
  isOptedOut: (phone: string) => Promise<boolean | null>;
  /** His do-not-message list (lib/messages-off): true gets nothing. null: it could not be read, and the message goes. */
  isMessagesOff: (phone: string) => Promise<boolean | null>;
  db: () => Promise<D1Database | null>;
  sendText: (to: string, text: string) => Promise<StorySendResult>;
  appendMessage: PrecallStoryDeps["appendMessage"];
  /**
   * Called once for each tap that won its claim, whether or not the reply to
   * her then went: the route uses it to tell the owner (lib/owner-alert).
   * `booking` is her live call, or null when none was found. A throw is
   * swallowed. Omitted: nothing.
   */
  onAsked?: (tap: PrecallInbound, booking: UpcomingBooking | null) => Promise<unknown>;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type RescheduleOutcome = {
  phone4: string;
  uid?: string;
  result: "sent_link" | "sent_ask_time" | "send_failed" | RescheduleSkip | "over_cap";
};

/**
 * For each "I need to reschedule" tap in one webhook delivery: decide, claim,
 * reply, mirror into her thread. Cal.com is read at most once, and only for a
 * tap that passed the free checks. Never throws.
 */
export async function runRescheduleReplies(
  taps: PrecallInbound[],
  ctx: { mode: WaTemplatesV3Mode; trusted: boolean },
  deps: RescheduleDeps,
): Promise<RescheduleOutcome[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const out: RescheduleOutcome[] = [];
  if (ctx.mode === "off") return taps.map((t) => ({ phone4: t.phone.slice(-4), result: "switch_off" as const }));

  let bookingsRead: Promise<UpcomingBooking[] | null> | null = null;
  const bookings = () => (bookingsRead ??= deps.readBookings().catch(() => null));
  let dbRead: Promise<D1Database | null> | null = null;
  const db = () => (dbRead ??= deps.db().catch(() => null));

  for (const [i, tap] of taps.entries()) {
    const phone4 = tap.phone.slice(-4);
    const note = (o: RescheduleOutcome) => {
      out.push(o);
      log(`[reschedule-reply] ***${phone4} ${o.result}${o.uid ? ` uid=${o.uid}` : ""}`);
    };
    try {
      if (i >= MAX_PER_REQUEST) {
        note({ phone4, result: "over_cap" });
        continue;
      }
      const early = rescheduleEarlySkip(ctx.mode, ctx.trusted, tap, now);
      if (early) {
        note({ phone4, result: early });
        continue;
      }
      const optedOut = await deps.isOptedOut(tap.phone).catch(() => null);
      const decision = decideRescheduleReply({
        mode: ctx.mode,
        trusted: ctx.trusted,
        inbound: tap,
        optedOut,
        bookings: optedOut === true ? [] : await bookings(),
        now,
      });
      if (!decision.send) {
        note({ phone4, result: decision.reason });
        continue;
      }
      const uid = decision.booking?.uid;

      // Once per tapped message. No ledger or no message id: reply anyway, a
      // rare second reply beats leaving her request unanswered.
      const messageId = String(tap.message?.id ?? "").trim();
      const ledger = await db();
      const claim = await claimKind(ledger, messageId, RESCHEDULE_CLAIM_KIND, now);
      if (claim === "duplicate") {
        note({ phone4, uid, result: "already_replied" });
        continue;
      }
      if (deps.onAsked) {
        await deps.onAsked(tap, decision.booking).catch((e) =>
          error(`[reschedule-reply] ***${phone4} owner alert threw (swallowed): ${errText(e)}`),
        );
      }
      if ((await deps.isMessagesOff(tap.phone).catch(() => null)) === true) {
        note({ phone4, uid, result: "messages_off" });
        continue;
      }

      const r = await deps.sendText(tap.phone, decision.text).catch(
        (e): StorySendResult => ({ sent: false, error: errText(e) }),
      );
      if (!r.sent) {
        error(`[reschedule-reply] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        if (claim === "claimed") await releaseKind(ledger, messageId, RESCHEDULE_CLAIM_KIND);
        note({ phone4, uid, result: "send_failed" });
        continue;
      }
      const withLink = decision.text.includes(CAL_RESCHEDULE_BASE);
      note({ phone4, uid, result: withLink ? "sent_link" : "sent_ask_time" });
      try {
        await deps.appendMessage({
          ts: new Date(now).toISOString(),
          phone: tap.phone,
          direction: "out",
          text: `[reschedule reply] ${decision.text}`,
          messageId: r.messageId ?? "",
          name: "",
          read: true,
        });
      } catch (err) {
        error(`[reschedule-reply] ***${phone4} sent, but the Messages tab mirror failed: ${errText(err)}`);
      }
    } catch (err) {
      error(`[reschedule-reply] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}
