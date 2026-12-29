/**
 * lib/owner-alert.ts — SERVER ONLY. Short alerts to the coach's OWN WhatsApp
 * number when something needs him: a booked lead wrote, an ideal client
 * booked, a call was cancelled or moved, she asked to reschedule, her call's
 * hour is over (did she join?), she tapped "Joining in 5 minutes", no open
 * time suits her, or the call fee could not be read or an order for it made.
 *
 * WHO IT CAN REACH: one number, the one in the env var OWNER_ALERT_PHONE. It
 * is the only recipient this file ever passes to a sender. No lead, client or
 * visitor is ever messaged from here. With the variable unset, nothing sends.
 *
 * WHAT AN ALERT SAYS: a reason from a fixed list, her FIRST name (first word,
 * letters only, at most 20 characters) and, for some reasons, the time of her
 * call. Never her message, her phone, her email, an answer or a score: the
 * function that builds the text (alertText) is not handed any of them.
 *
 * WHEN IT SENDS (sendOwnerAlert), in this order, and anything else is a no:
 *   1. OWNER_ALERT_PHONE is set to a usable number.
 *   2. The alert is not about that same number (he can never alert himself
 *      into a loop).
 *   3. The switch owner_alerts (lib/send-modes) covers the person: "on" for
 *      anyone, "owner" only for his own test identities, "off" for nobody.
 *      The switch starts off, and an unreadable switch is off.
 *   4. The once-only claim is won (D1 booking_claims, kind "owner_alert"): the
 *      inbound message id for a reply, "<booking uid>:<reason>" for a booking
 *      event. No ledger, no send.
 *   5. For a reply: at most one alert per woman per 30-minute block.
 *   6. Fewer than DAILY_ALERT_CAP alerts have gone today (IST).
 * A send Meta refuses frees the claim, so the next delivery can try again.
 *
 * The message is the template OWNER_ALERT_TEMPLATE with one body parameter.
 * It is not mirrored into the Messages tab (logToInbox false).
 *
 * LOGS: the reason and the outcome. Never a name, a number or her words.
 * NEVER THROWS.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { isConfirmSentence } from "./business-whatsapp.ts";
import { hashKey } from "./journey-store.ts";
import { istDayKey } from "./ist-day.ts";
import { isOwnerPhone, isOwnerTestIdentity } from "./owner-filter.ts";
import { phoneKey } from "./reminder-plan.ts";
import { modeCovers, readModes, type Modes } from "./send-modes.ts";
import { isStopInbound } from "./wa-optout.ts";
import { sendWhatsAppTemplate, toWhatsAppNumber, type WhatsAppResult } from "./whatsapp.ts";
import {
  claimKind,
  isLiveFreeCall,
  liveFreeCallsOf,
  normaliseUpcoming,
  quickReplyOf,
  releaseKind,
  type RawCalBooking,
  type UpcomingBooking,
} from "./precall-story.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";

// ── Names the owner submits to Meta ──────────────────────────────────────────

/** English, ONE body parameter, approved as "Alert: {{1}}. Open inbox." (Meta filed it as Marketing, 9-Dec). Also carries the nightly summary (lib/owner-summary). */
export const OWNER_ALERT_TEMPLATE = "owner_alert_v1";

/** The env var that holds his personal WhatsApp number. Its value is never logged or returned. */
export const OWNER_ALERT_PHONE_ENV = "OWNER_ALERT_PHONE";

/** The booking_claims kind every alert claims under. */
export const OWNER_ALERT_CLAIM_KIND = "owner_alert";
/** At most this many alerts in one Indian day. */
export const DAILY_ALERT_CAP = 30;
/** One "reply" alert per woman per block of this length. */
export const REPLY_QUIET_MS = 30 * 60_000;
/** Senders handled per webhook request (D1 and outside-call budget). */
export const MAX_REPLY_ALERTS_PER_REQUEST = 3;
/** "Did she join?" goes when her call started between these many minutes ago: after its 60 minutes, not during them. */
export const JOIN_CHECK_MIN_MINUTES = 65;
export const JOIN_CHECK_MAX_MINUTES = 95;
/** At most this many "Did she join?" alerts in one run of the poll. */
export const MAX_JOIN_ALERTS_PER_RUN = 2;

/**
 * His number as the Cloud API wants it (91 + ten digits), or "" when the
 * variable is unset or is not a usable number. "" means: send nothing.
 */
export function ownerAlertPhone(raw: string | null | undefined = process.env[OWNER_ALERT_PHONE_ENV]): string {
  const to = toWhatsAppNumber(String(raw ?? "").trim());
  return to.length >= 12 ? to : "";
}

/** "set" or "unset", for the admin screen. Never the number. */
export function ownerAlertPhoneStatus(raw: string | null | undefined = process.env[OWNER_ALERT_PHONE_ENV]): "set" | "unset" {
  return ownerAlertPhone(raw) ? "set" : "unset";
}

// ── The words ────────────────────────────────────────────────────────────────

export const ALERT_REASONS = [
  "reply",
  "ideal_booked",
  "cancelled",
  "reschedule_asked",
  "moved",
  "delete_request",
  "did_she_join",
  "joining_5m",
  // The call fee (lib/fee-state.ts FeeAlert, and her tap on the calendar).
  "fee_db_unreadable",
  "fee_sheet_unreadable",
  "fee_order_failed",
  "no_time_suits",
] as const;
export type AlertReason = (typeof ALERT_REASONS)[number];

const NO_NAME = "a lead";
const FIRST_NAME_MAX = 20;

/**
 * Her first name for an alert: the first word, letters only, at most 20
 * characters. Anything else she typed into a name field (digits, an address,
 * a link) is dropped. Nothing left, or an email address typed where the name
 * goes: "a lead".
 */
export function alertFirstName(name: string | null | undefined): string {
  const firstWord = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  if (firstWord.includes("@")) return NO_NAME;
  const letters = firstWord.replace(/[^\p{L}\p{M}]/gu, "").slice(0, FIRST_NAME_MAX);
  return letters || NO_NAME;
}

/** A template parameter is one line of plain text: Meta refuses line breaks, tabs and long runs of spaces. */
const oneLine = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * {{1}} of the alert template, from the fixed list. `first` is cut to a first
 * name here, whatever the caller passed; `when` is a time this file made
 * (alertWhen / alertTime). No other input exists, so her words, her phone and
 * her email cannot reach the text.
 */
export function alertText(reason: AlertReason, first: string | null | undefined, when?: string | null): string {
  const name = alertFirstName(first);
  const at = oneLine(when ?? "");
  switch (reason) {
    case "reply":
      return `Reply from a booked lead (${name})`;
    case "ideal_booked":
      return at ? `Ideal client booked for ${at}` : "Ideal client booked";
    case "cancelled":
      return at ? `Call cancelled (${name}, ${at})` : `Call cancelled (${name})`;
    case "reschedule_asked":
      return `Reschedule asked (${name})`;
    case "moved":
      return at ? `Call moved to ${at} (${name})` : `Call moved (${name})`;
    case "delete_request":
      return `Delete request (${name})`;
    case "did_she_join":
      return at ? `Did she join? ${name}, ${at}. Mark it on Today` : `Did she join? ${name}. Mark it on Today`;
    // Her tap on the "She has not joined" message (lib/waiting-nudge).
    case "joining_5m":
      return `She is joining in 5 minutes (${name})`;
    case "fee_db_unreadable":
    case "fee_sheet_unreadable":
      return `The ${CALL_FEE_TEXT} fee could not be read. She was asked to try again`;
    case "fee_order_failed":
      return `A ${CALL_FEE_TEXT} order could not be made. She was asked to try again`;
    case "no_time_suits":
      return `No time suits her (${name})`;
  }
}

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const istDay = (ms: number) => Math.floor((ms + IST_OFFSET_MS) / DAY_MS);

/** "7 pm", "7:30 pm": the slot's clock time in India. "" for an unreadable instant. */
export function alertTime(startMs: number | null | undefined): string {
  if (typeof startMs !== "number" || !Number.isFinite(startMs)) return "";
  const d = new Date(startMs + IST_OFFSET_MS);
  const h = d.getUTCHours();
  const min = d.getUTCMinutes();
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/**
 * The slot for an alert. Today (IST) and `alwaysDay` false: "7 pm". Another
 * day: "Fri 7 pm". A week or more away, where a weekday alone is unclear:
 * "Fri 18 Dec 7 pm".
 */
export function alertWhen(startMs: number | null | undefined, now: number, alwaysDay = false): string {
  const time = alertTime(startMs);
  if (!time || typeof startMs !== "number") return "";
  const apart = istDay(startMs) - istDay(now);
  if (apart === 0 && !alwaysDay) return time;
  const d = new Date(startMs + IST_OFFSET_MS);
  const day = WEEKDAY[d.getUTCDay()];
  return Math.abs(apart) >= 7 ? `${day} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]} ${time}` : `${day} ${time}`;
}

/** Which form of the time each reason prints. */
function whenFor(reason: AlertReason, startMs: number | null | undefined, now: number): string {
  if (reason === "ideal_booked") return alertWhen(startMs, now, false);
  if (reason === "cancelled" || reason === "moved") return alertWhen(startMs, now, true);
  if (reason === "did_she_join") return alertTime(startMs);
  return "";
}

// ── Sending one alert ────────────────────────────────────────────────────────

export type AlertWho = { name?: string; email?: string; phone?: string };

export type AlertOpts = {
  /** The once-only key: the inbound message id, or "<booking uid>:<reason>". */
  dedupeKey: string;
  /** Her slot, for the reasons that print a time. */
  startMs?: number | null;
  /** True for a reply: also hold to one alert per woman per 30-minute block. */
  quiet?: boolean;
  /** The switches, when the caller already read them (saves one D1 read). */
  modes?: Modes;
};

export type AlertDeps = {
  /** Omit to read OWNER_ALERT_PHONE. */
  ownerPhone?: () => string;
  /** Omit to read lib/send-modes from the worker's database. */
  modes?: () => Promise<Modes>;
  /** Omit to use the worker's database. */
  db?: () => Promise<D1Database | null>;
  /** Omit to send the template with lib/whatsapp, not mirrored into the Messages tab. */
  send?: (to: string, template: string, params: string[]) => Promise<WhatsAppResult>;
  now?: () => number;
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[];
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type AlertOutcome =
  | "sent"
  /** OWNER_ALERT_PHONE unset, or the switch is off or unreadable. */
  | "off"
  /** The alert would be about his own alert number. */
  | "from_owner"
  /** The switch is "owner" and this is not one of his test identities. */
  | "not_covered"
  | "no_key"
  /** No ledger, or it did not answer: nothing can be claimed, so nothing is sent. */
  | "no_ledger"
  | "duplicate"
  | "quiet"
  | "capped"
  | "send_failed";

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const D1_TIMEOUT_MS = 2000;
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const settingsReady = new WeakSet<D1Database>();

/** The settings key of one Indian day's alert counter. */
export const alertCounterKey = (now: number): string => `alerts:${istDayKey(now)}`;

/**
 * Count one more alert for today, unless the day is already at the cap. ONE
 * statement, so two isolates cannot both take the last place. "unknown" (the
 * ledger threw or did not answer) sends nothing.
 */
export async function takeDailyAlertSlot(db: D1Database, now: number): Promise<"ok" | "capped" | "unknown"> {
  try {
    if (!settingsReady.has(db)) {
      await within(D1_TIMEOUT_MS, db.prepare(SETTINGS_TABLE_SQL).run());
      settingsReady.add(db);
    }
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?1, '1', ?2)
           ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(settings.value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at
           WHERE CAST(settings.value AS INTEGER) < ?3`,
        )
        .bind(alertCounterKey(now), now, DAILY_ALERT_CAP)
        .run(),
    );
    const changes = r?.meta?.changes;
    if (changes === 1) return "ok";
    if (changes === 0) return "capped";
    return "unknown";
  } catch (err) {
    console.error("[owner-alert] daily counter failed (no send):", errText(err));
    return "unknown";
  }
}

/** The quiet-period key for a reply: her hashed number and the 30-minute block. Never the number itself. */
export async function replyQuietKey(phone: string, now: number): Promise<string> {
  const key = phoneKey(phone);
  if (!key) return "";
  return `${await hashKey(`p:${key}`)}:reply:${Math.floor(now / REPLY_QUIET_MS)}`;
}

/**
 * Send ONE alert to OWNER_ALERT_PHONE, if every rule in the header says yes.
 * `who` is the woman the alert is about; only her first name is used in the
 * text, and her identity decides whether the "owner" mode covers her. Never
 * throws.
 */
export async function sendOwnerAlert(
  reason: AlertReason,
  who: AlertWho | null | undefined,
  opts: AlertOpts,
  deps: AlertDeps = {},
): Promise<AlertOutcome> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const done = (outcome: AlertOutcome): AlertOutcome => {
    log(`[owner-alert] reason=${reason} outcome=${outcome}`);
    return outcome;
  };
  try {
    const to = (deps.ownerPhone ?? ownerAlertPhone)();
    if (!to) return done("off");
    const about = who ?? {};
    const herKey = phoneKey(String(about.phone ?? ""));
    if (herKey && herKey === phoneKey(to)) return done("from_owner");

    const modes = opts.modes ?? (await (deps.modes ?? (() => readModes()))());
    const mode = modes?.owner_alerts ?? "off";
    if (mode === "off") return done("off");
    if (!modeCovers(mode, about, deps.ownerEmails)) return done("not_covered");

    const dedupeKey = String(opts.dedupeKey ?? "").trim();
    if (!dedupeKey) return done("no_key");
    const db = await (deps.db ?? getLedgerDb)().catch(() => null);
    if (!db) return done("no_ledger");

    const now = (deps.now ?? Date.now)();
    const claim = await claimKind(db, dedupeKey, OWNER_ALERT_CLAIM_KIND, now);
    if (claim === "duplicate") return done("duplicate");
    if (claim !== "claimed") return done("no_ledger");
    const claimed = [dedupeKey];
    const release = async () => {
      for (const key of claimed) await releaseKind(db, key, OWNER_ALERT_CLAIM_KIND);
    };

    if (opts.quiet) {
      const quietKey = await replyQuietKey(String(about.phone ?? ""), now);
      if (quietKey) {
        const quiet = await claimKind(db, quietKey, OWNER_ALERT_CLAIM_KIND, now);
        // The message's own claim is kept: a redelivery of it stays silent.
        if (quiet === "duplicate") return done("quiet");
        if (quiet !== "claimed") {
          await release();
          return done("no_ledger");
        }
        claimed.push(quietKey);
      }
    }

    const slot = await takeDailyAlertSlot(db, now);
    if (slot === "capped") {
      // Claims are kept: the cap is a ceiling for the day, not a queue.
      error(`[owner-alert] daily cap of ${DAILY_ALERT_CAP} reached: reason=${reason} not sent`);
      return done("capped");
    }
    if (slot !== "ok") {
      await release();
      return done("no_ledger");
    }

    const text = alertText(reason, about.name, whenFor(reason, opts.startMs, now));
    const send =
      deps.send ??
      ((recipient: string, template: string, params: string[]) =>
        sendWhatsAppTemplate(recipient, template, params, undefined, undefined, false));
    const r = await send(to, OWNER_ALERT_TEMPLATE, [text]).catch(
      (e): WhatsAppResult => ({ sent: false, error: errText(e) }),
    );
    if (!r.sent) {
      error(`[owner-alert] reason=${reason} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
      await release();
      return done("send_failed");
    }
    return done("sent");
  } catch (err) {
    error(`[owner-alert] reason=${reason} threw (swallowed): ${errText(err)}`);
    return "send_failed";
  }
}

// ── A reply from a booked lead (the WhatsApp webhook) ────────────────────────

/** What she can send that counts as writing to him. A tap, a reaction or a system notice does not. */
const REPLY_TYPES: ReadonlySet<string> = new Set(["text", "image", "document", "audio", "video", "sticker"]);
/** Words that are a command to the system, not a note for him. STOP is lib/wa-optout's. */
const COMMAND_WORDS: ReadonlySet<string> = new Set(["start", "delete", "delete my data"]);

const isCommandWord = (text: string | undefined) =>
  COMMAND_WORDS.has(String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!]+$/, ""));

export type ReplyCandidate = { phone: string; messageId: string };

/**
 * PURE. The messages in one delivery that could earn a "reply" alert, one per
 * sender (her first eligible one): typed text or media, not a button tap, not
 * STOP / START / DELETE, not the booked page's confirm sentence
 * (lib/business-whatsapp isConfirmSentence), and not from his alert number or
 * one of his own test phones. Whether she has a booking is decided later, by
 * runOwnerAlerts.
 */
export function replyAlertCandidatesOf(body: WaWebhook | null | undefined, ownerPhone: string): ReplyCandidate[] {
  const ownerKey = phoneKey(ownerPhone);
  const bySender = new Map<string, ReplyCandidate>();
  for (const e of Array.isArray(body?.entry) ? body!.entry : []) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const messages = c?.value?.messages;
      for (const m of (Array.isArray(messages) ? messages : []) as WaInbound[]) {
        const phone = String(m?.from ?? "").replace(/\D/g, "");
        const key = phoneKey(phone);
        if (!key || bySender.has(key)) continue;
        if (ownerKey && key === ownerKey) continue;
        if (isOwnerPhone(key)) continue;
        if (!REPLY_TYPES.has(String(m?.type ?? "").toLowerCase())) continue;
        if (m.button || m.interactive || quickReplyOf(m)) continue;
        if (isStopInbound(m) || isCommandWord(m.text?.body)) continue;
        // The booked page's pre-typed sentence is a confirmation, not a note for him.
        if (isConfirmSentence(m.text?.body)) continue;
        bySender.set(key, { phone, messageId: String(m.id ?? "").trim() });
      }
    }
  }
  return [...bySender.values()];
}

/** How long after her slot started a booking still counts as "her call" for a reply. */
const REPLY_BOOKING_GRACE_MS = 2 * 3_600_000;

/** PURE. Her soonest live free call that is ahead, or started within the last two hours. */
export function liveBookingFor(bookings: readonly UpcomingBooking[], phone: string, now: number): UpcomingBooking | null {
  const hers = liveFreeCallsOf(bookings, phone)
    .filter((b) => b.startMs >= now - REPLY_BOOKING_GRACE_MS)
    .sort((a, b) => a.startMs - b.startMs);
  return hers[0] ?? null;
}

export type ReplyAlertDeps = {
  /** The request's one shared Cal.com read. null: could not be read. */
  readBookings: () => Promise<UpcomingBooking[] | null>;
  /** Omit to use sendOwnerAlert. */
  alert?: (reason: AlertReason, who: AlertWho, opts: AlertOpts) => Promise<AlertOutcome>;
  ownerPhone?: () => string;
  modes?: () => Promise<Modes>;
  now?: () => number;
};

export type ReplyAlertOutcome = {
  result: AlertOutcome | "untrusted" | "cal_unavailable" | "no_booking" | "over_cap";
};

/**
 * For one webhook delivery: alert him once for each booked woman who wrote.
 * Nothing is read (no switch, no Cal.com) unless the delivery is trusted, his
 * number is set and at least one message could qualify; Cal.com is read only
 * while the switch is not off. Never throws.
 */
export async function runOwnerAlerts(
  body: WaWebhook | null | undefined,
  ctx: { trusted: boolean },
  deps: ReplyAlertDeps,
): Promise<ReplyAlertOutcome[]> {
  try {
    if (!ctx.trusted) return [{ result: "untrusted" }];
    const ownerPhone = (deps.ownerPhone ?? ownerAlertPhone)();
    if (!ownerPhone) return [{ result: "off" }];
    const candidates = replyAlertCandidatesOf(body, ownerPhone);
    if (!candidates.length) return [];

    const modes = await (deps.modes ?? (() => readModes()))();
    if (modes.owner_alerts === "off") return candidates.map(() => ({ result: "off" as const }));

    const bookings = await deps.readBookings().catch(() => null);
    if (!bookings) return candidates.map(() => ({ result: "cal_unavailable" as const }));

    const now = (deps.now ?? Date.now)();
    const alert =
      deps.alert ??
      ((reason: AlertReason, who: AlertWho, opts: AlertOpts) =>
        sendOwnerAlert(reason, who, opts, { ownerPhone: () => ownerPhone, now: () => now }));
    const out: ReplyAlertOutcome[] = [];
    let handled = 0;
    for (const c of candidates) {
      const booking = liveBookingFor(bookings, c.phone, now);
      if (!booking) {
        out.push({ result: "no_booking" });
        continue;
      }
      if (handled >= MAX_REPLY_ALERTS_PER_REQUEST) {
        out.push({ result: "over_cap" });
        continue;
      }
      handled++;
      const who = { name: booking.name, email: booking.email, phone: c.phone };
      out.push({ result: await alert("reply", who, { dedupeKey: c.messageId, quiet: true, modes }) });
    }
    return out;
  } catch (err) {
    console.error("[owner-alert] reply alerts threw (swallowed):", errText(err));
    return [];
  }
}

// ── "Did she join?" (the five-minute poll) ───────────────────────────────────

/** How far back startedCallsOf looks: to the end of the join window. */
const STARTED_LOOKBACK_MS = JOIN_CHECK_MAX_MINUTES * 60_000;

/**
 * PURE. From raw Cal.com bookings, the ones whose slot started within the
 * last JOIN_CHECK_MAX_MINUTES, once per booking uid. The poll already holds
 * these lists, so this costs no read.
 */
export function startedCallsOf(raw: readonly unknown[] | null | undefined, now: number): UpcomingBooking[] {
  const byUid = new Map<string, UpcomingBooking>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const b = normaliseUpcoming(item as RawCalBooking);
    if (!b || byUid.has(b.uid)) continue;
    if (!Number.isFinite(b.startMs) || b.startMs > now || b.startMs < now - STARTED_LOOKBACK_MS) continue;
    byUid.set(b.uid, b);
  }
  return [...byUid.values()];
}

/**
 * PURE. The live free calls that started JOIN_CHECK_MIN_MINUTES to
 * JOIN_CHECK_MAX_MINUTES ago and are not one of his own test bookings: each
 * gets one "Did she join?" alert.
 */
export function joinChecksDue(
  started: readonly UpcomingBooking[] | null | undefined,
  now: number,
  ownerEmails?: string[],
): UpcomingBooking[] {
  const seen = new Set<string>();
  return (started ?? []).filter((b) => {
    if (seen.has(b.uid) || !isLiveFreeCall(b)) return false;
    const minutesAgo = (now - b.startMs) / 60_000;
    if (minutesAgo < JOIN_CHECK_MIN_MINUTES || minutesAgo > JOIN_CHECK_MAX_MINUTES) return false;
    if (isOwnerTestIdentity({ name: b.name, email: b.email }, ownerEmails) || b.phones.some((p) => isOwnerPhone(p))) return false;
    seen.add(b.uid);
    return true;
  });
}

export type JoinAlertDeps = {
  alert?: (reason: AlertReason, who: AlertWho, opts: AlertOpts) => Promise<AlertOutcome>;
  ownerPhone?: () => string;
  modes?: () => Promise<Modes>;
  now?: () => number;
  /** The poll's send budget: false means "not this run", and the next run asks again. */
  takeSend?: () => boolean;
  ownerEmails?: string[];
};

/**
 * One "Did she join?" per due call, once per booking uid. Nothing is read
 * (not even the switch) when no call is due or his number is unset. Never
 * throws. Returns counts only.
 */
export async function runJoinAlerts(
  started: readonly UpcomingBooking[] | null | undefined,
  deps: JoinAlertDeps = {},
): Promise<{ due: number; sent: number }> {
  try {
    const now = (deps.now ?? Date.now)();
    const due = joinChecksDue(started, now, deps.ownerEmails);
    if (!due.length) return { due: 0, sent: 0 };
    const ownerPhone = (deps.ownerPhone ?? ownerAlertPhone)();
    if (!ownerPhone) return { due: due.length, sent: 0 };
    const modes = await (deps.modes ?? (() => readModes()))();
    if (modes.owner_alerts === "off") return { due: due.length, sent: 0 };
    const alert =
      deps.alert ??
      ((reason: AlertReason, who: AlertWho, opts: AlertOpts) =>
        sendOwnerAlert(reason, who, opts, { ownerPhone: () => ownerPhone, now: () => now, ownerEmails: deps.ownerEmails }));
    let sent = 0;
    for (const b of due.slice(0, MAX_JOIN_ALERTS_PER_RUN)) {
      if (deps.takeSend && !deps.takeSend()) break;
      const outcome = await alert(
        "did_she_join",
        { name: b.name, email: b.email, phone: b.phones[0] ?? "" },
        { dedupeKey: `${b.uid}:did_she_join`, startMs: b.startMs, modes },
      );
      if (outcome === "sent") sent++;
    }
    return { due: due.length, sent };
  } catch (err) {
    console.error("[owner-alert] join alerts threw (swallowed):", errText(err));
    return { due: 0, sent: 0 };
  }
}

/** The once-only key of a booking event's alert. */
export const bookingAlertKey = (uid: string, reason: AlertReason): string => {
  const u = String(uid ?? "").trim();
  return u ? `${u}:${reason}` : "";
};
