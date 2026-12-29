/**
 * lib/waiting-nudge.ts — SERVER ONLY. "She has not joined" (WA-02): while he
 * sits on a call she has not joined, one tap on Today sends her a message
 * with the Google Meet link and two buttons, and her tap on either button
 * comes back to him.
 *
 * THE SEND (runWaitingNudge, POST /api/admin/waiting-nudge). It is his tap,
 * never a timer: the system cannot see who has joined a Meet, so a timed
 * version would message women already on the call. Nothing in the poll
 * (app/api/cron/payment-reminder) or lib/jobs sends it, and a test holds that;
 * the 10-minute message (lib/show-up) carries the link before the call
 * instead. It goes only when all of these hold, checked in this order:
 *   1. the switch waiting_nudge (lib/send-modes) is not off. It starts at
 *      "owner": only his own test identities;
 *   2. Cal.com returns the booking by its uid, and it is a live free call
 *      (not cancelled, not moved away);
 *   3. now is between the slot's start and 30 minutes after it;
 *   4. the switch covers her, and the number is not his own alert number;
 *   5. she has not replied STOP (lib/wa-optout; while the template is not on
 *      the Utility list, an unreadable opt-out list also refuses);
 *   6. the booking has a Google Meet link;
 *      (WA-10) while the template is not on the Utility list, a number with a
 *      #131049 block in the last 24 hours is held: no send, no claim;
 *   7. the once-only claim is won (D1 booking_claims, uid = the booking uid,
 *      kind "waiting"). A second tap, or a second isolate, sends nothing.
 * A send Meta refuses frees the claim; an unknown outcome keeps it.
 *
 * HER TAP (runWaitingReplies, the WhatsApp webhook, in after()):
 *   "Joining in 5 minutes"  nothing is sent to her; he gets an alert.
 *   "I need a new time"     she gets one line with a link to pick a new time,
 *                           and he gets an alert.
 * Only for a delivery whose signature was verified, only while the switch is
 * not off, and once per tapped message (kind "waiting_reply"). With the
 * switch at "owner", only a tap on a message this file sent, or from one of
 * his test identities, is handled.
 *
 * The message text carries a first name and a link. Nothing about her health.
 * Logs carry the last four digits and an outcome.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { MATCH_COLUMNS, SHEET_NAME, colLetter, type SheetsClient } from "./lead-sheet.ts";
import type { D1Database } from "./ledger.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";
import {
  claimKind,
  isLiveFreeCall,
  MAX_MESSAGE_AGE_HOURS,
  MAX_PER_REQUEST,
  normaliseUpcoming,
  releaseKind,
  type RawCalBooking,
  type UpcomingBooking,
} from "./precall-story.ts";
import { firstNameOf, isGoogleMeetUrl, phoneKey, type SendOutcome } from "./reminder-plan.ts";
import { modeCovers, type Modes, type SendMode } from "./send-modes.ts";
import { sendDidNotGo, showUpSendKind } from "./show-up.ts";
import { CAP_HOLD_HINT, isCappedNow } from "./wa-cap.ts";
import { isStopInbound, optOutBlocks } from "./wa-optout.ts";
import { MESSAGES_OFF_HINT } from "./messages-off.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";

// ── Names and words ──────────────────────────────────────────────────────────

/** Utility, English. TWO body parameters: first name, Google Meet link. Two quick-reply buttons. */
export const WAITING_TEMPLATE = "call_waiting_v1";
/** The two buttons, exactly as submitted to Meta. */
export const WAITING_JOINING_BUTTON = "Joining in 5 minutes";
export const WAITING_NEW_TIME_BUTTON = "I need a new time";

/** booking_claims kinds: this booking was nudged (uid = booking uid) ... */
export const WAITING_KIND = "waiting";
/** ... the message that carried the nudge (uid = the id Meta gave OUR message) ... */
export const WAITING_MESSAGE_KIND = "waiting_msg";
/** ... and her tap on one of its buttons was handled (uid = her message id). */
export const WAITING_REPLY_KIND = "waiting_reply";

const MIN = 60_000;
/** The tap works from the slot's start until this long after it. */
export const WAITING_WINDOW_MS = 30 * MIN;

/** Where "I need a new time" sends her when her lead id is known: the booking page, filled in for her. */
export const SESSION_BOOKED_BASE = "https://www.swapnilumbarkarfitness.in/session-booked?leadId=";

export function newTimeLink(leadId: string | null | undefined, fallback: string): string {
  const id = String(leadId ?? "").trim();
  return id ? `${SESSION_BOOKED_BASE}${encodeURIComponent(id)}` : fallback;
}

/** The one line she gets back for "I need a new time". The page asks for the call fee when she has none. */
export function newTimeReplyText(link: string): string {
  return `No problem. Pick a new time here, and if the page asks for ${CALL_FEE_TEXT} first, pay that and then pick: ${link}`;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const labelKey = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// ── Cal.com: one booking by its uid ──────────────────────────────────────────

type FetchLike = (
  url: string,
  init: { signal: AbortSignal; cache: "no-store"; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A Cal.com booking uid is a plain token; anything else never reaches a URL. */
export function isBookingUid(uid: string | null | undefined): boolean {
  return /^[A-Za-z0-9_-]{6,100}$/.test(String(uid ?? "").trim());
}

/**
 * One booking from Cal.com v2 by uid, with the headers and the parser
 * lib/precall-story uses for the list. "not_found": Cal.com has no such
 * booking. Null: it could not be read (no key, an error, a timeout, a shape
 * we do not know), and nothing is sent. Never throws.
 */
export async function readCalBookingByUid(opts: {
  apiKey: string | undefined;
  uid: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<UpcomingBooking | "not_found" | null> {
  const apiKey = String(opts.apiKey ?? "").trim();
  const uid = String(opts.uid ?? "").trim();
  if (!apiKey || !isBookingUid(uid)) return null;
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  try {
    const res = await fetchImpl(`https://api.cal.com/v2/bookings/${uid}`, {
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
    if (res.status === 404) return "not_found";
    if (!res.ok) {
      console.warn(`[waiting-nudge] Cal.com booking read: HTTP ${res.status}`);
      return null;
    }
    const json = (await res.json()) as { data?: unknown } | null;
    const data = json?.data;
    const raw = Array.isArray(data) ? data[0] : data;
    const booking = normaliseUpcoming((raw ?? null) as RawCalBooking | null);
    // A different booking than the one asked for is never used.
    if (!booking || booking.uid !== uid) {
      console.warn("[waiting-nudge] Cal.com booking read: unexpected response shape");
      return null;
    }
    return booking;
  } catch (err) {
    console.warn("[waiting-nudge] Cal.com booking read failed:", err instanceof Error ? err.name : String(err));
    return null;
  }
}

// ── The send: the decision (pure) ────────────────────────────────────────────

export type WaitingRefusal =
  | "bad_uid"
  /** The switch is off, or could not be read. */
  | "switch_off"
  | "cal_unavailable"
  | "not_found"
  /** Cancelled, moved away, or not the free call. */
  | "not_live"
  | "before_start"
  | "too_late"
  | "no_phone"
  /** The caller named a number, and the booking has another one. */
  | "phone_mismatch"
  /** The switch is "owner" and she is not one of his test identities. */
  | "not_covered"
  /** His own alert number, not as one of his test identities. */
  | "owner_number"
  | "opted_out"
  /** She is on his do-not-message list (lib/messages-off). */
  | "messages_off"
  /** The opt-out list could not be read and the template is not on the Utility list yet. */
  | "optout_unknown"
  | "no_meet_link"
  /** A #131049 block in the last 24 hours and the template is marketing (lib/wa-cap). */
  | "capped"
  | "no_ledger"
  | "already_sent"
  /** Meta has not approved the template, or its parameters do not fit. */
  | "template_not_ready"
  | "send_failed";

export type WaitingDecision =
  | { send: true; phone: string; params: string[] }
  | { send: false; reason: WaitingRefusal };

/**
 * PURE. May the nudge go for this booking now? Everything that needs no
 * claim: the slot window, the booking's state, the switch, the opt-out, the
 * link. `optedOut` null means the list could not be read.
 */
export function decideWaitingNudge(input: {
  booking: UpcomingBooking | "not_found" | null;
  now: number;
  mode: SendMode | null | undefined;
  optedOut: boolean | null;
  ownerAlertPhone?: string;
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[];
}): WaitingDecision {
  const no = (reason: WaitingRefusal): WaitingDecision => ({ send: false, reason });
  const { booking, now, mode } = input;
  if (mode !== "on" && mode !== "owner") return no("switch_off");
  if (booking === null) return no("cal_unavailable");
  if (booking === "not_found") return no("not_found");
  if (!isLiveFreeCall(booking)) return no("not_live");
  if (now < booking.startMs) return no("before_start");
  if (now > booking.startMs + WAITING_WINDOW_MS) return no("too_late");
  const key = booking.phones[0] ?? "";
  if (!key) return no("no_phone");
  const who = { name: booking.name, email: booking.email, phone: key };
  if (!modeCovers(mode, who, input.ownerEmails)) return no("not_covered");
  const ownerKey = phoneKey(input.ownerAlertPhone ?? "");
  if (ownerKey && ownerKey === key && !isOwnerTestIdentity(who, input.ownerEmails)) return no("owner_number");
  const kind = showUpSendKind(WAITING_TEMPLATE);
  if (input.optedOut === true && optOutBlocks(kind)) return no("opted_out");
  if (input.optedOut === null && kind === "marketing") return no("optout_unknown");
  if (!isGoogleMeetUrl(booking.meetUrl)) return no("no_meet_link");
  return { send: true, phone: key, params: [firstNameOf(booking.name), String(booking.meetUrl).trim()] };
}

/** What the route answers for each refusal: a status and one plain line for him. */
export const WAITING_REFUSALS: Readonly<Record<WaitingRefusal, { status: number; hint: string }>> = {
  bad_uid: { status: 400, hint: "This call has no booking id, so the message cannot be sent from here." },
  switch_off: { status: 409, hint: "The switch for this message is off (Automation, She has not joined)." },
  cal_unavailable: { status: 502, hint: "Cal.com did not answer, so nothing was sent. Try once more, or message her yourself." },
  not_found: { status: 409, hint: "Cal.com does not have this booking." },
  not_live: { status: 409, hint: "This booking was cancelled or moved." },
  before_start: { status: 409, hint: "Her call has not started yet." },
  too_late: { status: 409, hint: "More than 30 minutes have passed since her slot started." },
  no_phone: { status: 409, hint: "This booking has no WhatsApp number." },
  phone_mismatch: { status: 409, hint: "This booking has another of her numbers, so nothing was sent. Send it from your website." },
  not_covered: { status: 409, hint: "The switch is on Only me, and this is not one of your test bookings." },
  owner_number: { status: 409, hint: "This booking carries your own alert number." },
  opted_out: { status: 409, hint: "She replied STOP, so no message goes to her." },
  messages_off: { status: 409, hint: MESSAGES_OFF_HINT },
  optout_unknown: { status: 409, hint: "The STOP list could not be read, so nothing was sent. Try once more." },
  no_meet_link: { status: 409, hint: "This booking has no Google Meet link. Send her the link yourself." },
  capped: { status: 409, hint: CAP_HOLD_HINT },
  no_ledger: { status: 502, hint: "The message could not be recorded, so it was not sent. Try once more." },
  already_sent: { status: 409, hint: "This message already went for this call." },
  template_not_ready: { status: 409, hint: "WhatsApp has not approved the template call_waiting_v1 yet." },
  send_failed: { status: 502, hint: "WhatsApp did not accept the message. Message her yourself." },
};

// ── The send: running it (I/O injected) ──────────────────────────────────────

export type WaitingNudgeDeps = {
  /** The number the caller means. When given, the booking's number must be the same (last 10 digits). */
  phone?: string;
  /** lib/send-modes readModes: never throws, unreadable reads as off. */
  readModes: () => Promise<Modes>;
  readBooking: (uid: string) => Promise<UpcomingBooking | "not_found" | null>;
  isOptedOut: (phone: string) => Promise<boolean | null>;
  /** His do-not-message list (lib/messages-off): true gets nothing. null: it could not be read. */
  isMessagesOff: (phone: string) => Promise<boolean | null>;
  /** lib/wa-cap isCappedNow by default: unknown is "not held". Tests inject a fake. */
  isCapped?: (phone: string) => Promise<boolean>;
  db: () => Promise<D1Database | null>;
  send: (to: string, template: string, params: string[]) => Promise<SendOutcome>;
  isConfigError: (error: string | undefined) => boolean;
  ownerAlertPhone?: () => string;
  ownerEmails?: string[];
  now?: () => number;
  log?: (line: string) => void;
};

export type WaitingNudgeResult = { ok: true } | { ok: false; reason: WaitingRefusal };

/**
 * His tap: decide, claim once for the booking, send. Cal.com is not called
 * while the switch is off. Never throws.
 */
export async function runWaitingNudge(bookingUid: string, deps: WaitingNudgeDeps): Promise<WaitingNudgeResult> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const uid = String(bookingUid ?? "").trim();
  const refuse = (reason: WaitingRefusal, phone4 = ""): WaitingNudgeResult => {
    log(`[waiting-nudge] ${phone4 ? `***${phone4} ` : ""}not sent: ${reason}`);
    return { ok: false, reason };
  };
  try {
    if (!isBookingUid(uid)) return refuse("bad_uid");
    const mode = (await deps.readModes()).waiting_nudge;
    if (mode !== "on" && mode !== "owner") return refuse("switch_off");

    const booking = await deps.readBooking(uid).catch(() => null);
    const key = booking && booking !== "not_found" ? (booking.phones[0] ?? "") : "";
    const phone4 = key.slice(-4);
    if (deps.phone !== undefined && key && phoneKey(deps.phone) !== key) return refuse("phone_mismatch", phone4);
    const now = (deps.now ?? Date.now)();
    const decision = decideWaitingNudge({
      booking,
      now,
      mode,
      optedOut: key ? await deps.isOptedOut(key).catch(() => null) : false,
      ownerAlertPhone: deps.ownerAlertPhone?.() ?? "",
      ownerEmails: deps.ownerEmails,
    });
    if (!decision.send) return refuse(decision.reason, phone4);
    if ((await deps.isMessagesOff(decision.phone).catch(() => null)) === true) return refuse("messages_off", phone4);

    // The 24-hour hold after Meta's per-user limit (WA-10): only while the
    // template counts as marketing. Nothing is claimed, so a later tap works.
    if (showUpSendKind(WAITING_TEMPLATE) === "marketing" && (await (deps.isCapped ?? isCappedNow)(decision.phone).catch(() => false))) {
      return refuse("capped", phone4);
    }

    const db = await deps.db().catch(() => null);
    const claim = await claimKind(db, uid, WAITING_KIND, now);
    if (claim === "duplicate") return refuse("already_sent", phone4);
    if (claim !== "claimed") return refuse("no_ledger", phone4);

    const r = await deps.send(decision.phone, WAITING_TEMPLATE, decision.params).catch(
      (e): SendOutcome => ({ sent: false, error: errText(e) }),
    );
    if (!r.sent) {
      if (sendDidNotGo(r)) await releaseKind(db, uid, WAITING_KIND);
      return refuse(deps.isConfigError(r.error) ? "template_not_ready" : "send_failed", phone4);
    }
    // Remember which message this was, so her tap on it is recognised.
    if (r.messageId) await claimKind(db, r.messageId, WAITING_MESSAGE_KIND, now);
    log(`[waiting-nudge] ***${phone4} sent`);
    return { ok: true };
  } catch (err) {
    console.error("[waiting-nudge] threw (swallowed):", errText(err));
    return { ok: false, reason: "send_failed" };
  }
}

// ── Her tap on one of the two buttons ────────────────────────────────────────

export type WaitingAnswer = "joining" | "new_time";

/** Which of the two buttons this message is a tap of, or null. Typed text never counts. */
export function waitingAnswerOf(m: WaInbound | null | undefined): WaitingAnswer | null {
  if (!m || (!m.button && !m.interactive)) return null;
  const labels = [m.button?.text, m.button?.payload, m.interactive?.button_reply?.title, m.interactive?.button_reply?.id].map(labelKey);
  if (labels.includes(labelKey(WAITING_JOINING_BUTTON))) return "joining";
  if (labels.includes(labelKey(WAITING_NEW_TIME_BUTTON))) return "new_time";
  return null;
}

export type WaitingTap = {
  /** Digits as Meta sent them (91XXXXXXXXXX), used to reply. */
  phone: string;
  answer: WaitingAnswer;
  /** Her WhatsApp profile name ("" when none). Never logged. */
  name: string;
  /** Her message id, the once-only key. */
  messageId: string;
  /** context.id: OUR message she tapped on ("" when absent). */
  contextId: string;
  /** Meta's timestamp in SECONDS, or null when absent. */
  timestampS: number | null;
  message: WaInbound;
};

const digitsOf = (s: unknown) => String(s ?? "").replace(/\D/g, "");

/** Every tap of the two buttons in one delivery, once per message id, in order. Never throws. */
export function waitingTapsOf(body: WaWebhook | null | undefined): WaitingTap[] {
  const out: WaitingTap[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(body?.entry) ? body!.entry : []) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const value = c?.value;
      const contacts = Array.isArray(value?.contacts) ? value!.contacts : [];
      for (const m of Array.isArray(value?.messages) ? value!.messages : []) {
        const answer = m && typeof m === "object" ? waitingAnswerOf(m) : null;
        if (!answer) continue;
        const phone = digitsOf(m.from);
        if (!phoneKey(phone)) continue;
        const messageId = String(m.id ?? "").trim();
        if (messageId) {
          if (seen.has(messageId)) continue;
          seen.add(messageId);
        }
        const ts = Number(m.timestamp);
        out.push({
          phone,
          answer,
          name: String(contacts.find((x) => digitsOf(x?.wa_id) === phone)?.profile?.name ?? ""),
          messageId,
          contextId: String(m.context?.id ?? "").trim(),
          timestampS: Number.isFinite(ts) && ts > 0 ? ts : null,
          message: m,
        });
      }
    }
  }
  return out;
}

export type WaitingReplyDeps = {
  /** lib/send-modes readModes: never throws, unreadable reads as off. */
  readModes: () => Promise<Modes>;
  db: () => Promise<D1Database | null>;
  isOptedOut: (phone: string) => Promise<boolean | null>;
  /** His do-not-message list (lib/messages-off): true gets nothing. null: it could not be read. */
  isMessagesOff: (phone: string) => Promise<boolean | null>;
  /** Her lead id from her Leads row, found by phone; "" when none. May throw. */
  leadIdFor: (phone: string) => Promise<string>;
  /** lib/whatsapp DECODE_PAGE_URL: the link when no lead id is known. */
  fallbackLink: string;
  sendText: (to: string, text: string) => Promise<SendOutcome>;
  /** Mirror of what we sent, for the Messages tab. */
  appendMessage: (m: { ts: string; phone: string; direction: "out"; text: string; messageId: string; name: string; read: boolean }) => Promise<unknown>;
  /** Tell the owner (lib/owner-alert), behind its own switch. A throw is swallowed. */
  alertOwner: (reason: "joining_5m" | "reschedule_asked", tap: WaitingTap) => Promise<unknown>;
  ownerEmails?: string[];
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type WaitingReplyResult =
  | "alerted"
  | "sent_link"
  | "send_failed"
  | "switch_off"
  | "untrusted"
  | "stop_message"
  | "window_closed"
  | "not_covered"
  | "opted_out"
  /** She is on his do-not-message list: he is told of her tap, no reply goes. */
  | "messages_off"
  | "no_ledger"
  | "already_handled"
  | "over_cap";

export type WaitingReplyOutcome = { phone4: string; answer: WaitingAnswer; result: WaitingReplyResult };

/**
 * For each tap of the two buttons in one webhook delivery: check, claim once
 * for the tapped message, tell the owner, and for "I need a new time" send her
 * the one line with a link. Never throws.
 */
export async function runWaitingReplies(
  taps: WaitingTap[],
  ctx: { trusted: boolean },
  deps: WaitingReplyDeps,
): Promise<WaitingReplyOutcome[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const out: WaitingReplyOutcome[] = [];
  if (!taps.length) return out;
  const now = (deps.now ?? Date.now)();
  const all = (result: WaitingReplyResult) =>
    taps.map((t) => ({ phone4: t.phone.slice(-4), answer: t.answer, result }));
  if (!ctx.trusted) return all("untrusted");

  let mode: SendMode = "off";
  try {
    mode = (await deps.readModes()).waiting_nudge;
  } catch {
    mode = "off";
  }
  if (mode !== "on" && mode !== "owner") return all("switch_off");

  let dbRead: Promise<D1Database | null> | null = null;
  const db = () => (dbRead ??= deps.db().catch(() => null));

  for (const [i, tap] of taps.entries()) {
    const phone4 = tap.phone.slice(-4);
    const note = (result: WaitingReplyResult) => {
      out.push({ phone4, answer: tap.answer, result });
      log(`[waiting-reply] ***${phone4} ${tap.answer} ${result}`);
    };
    try {
      if (i >= MAX_PER_REQUEST) {
        note("over_cap");
        continue;
      }
      if (isStopInbound(tap.message ?? {})) {
        note("stop_message");
        continue;
      }
      if (tap.timestampS !== null && now - tap.timestampS * 1000 > MAX_MESSAGE_AGE_HOURS * 3600_000) {
        note("window_closed");
        continue;
      }
      const ledger = await db();
      if (!ledger) {
        note("no_ledger");
        continue;
      }
      // "owner": one of his test identities, or a tap on a message this file sent.
      if (!modeCovers(mode, { name: tap.name, phone: tap.phone }, deps.ownerEmails) && !(await sentByUs(ledger, tap.contextId))) {
        note("not_covered");
        continue;
      }
      // The free-form line is a booking message (lib/wa-optout): never to a
      // number that replied STOP. The owner's alert still goes.
      const optedOut = tap.answer === "new_time" ? await deps.isOptedOut(tap.phone).catch(() => null) : false;

      const claim = await claimKind(ledger, tap.messageId, WAITING_REPLY_KIND, now);
      if (claim === "duplicate") {
        note("already_handled");
        continue;
      }
      if (claim !== "claimed") {
        note("no_ledger");
        continue;
      }
      await deps
        .alertOwner(tap.answer === "joining" ? "joining_5m" : "reschedule_asked", tap)
        .catch((e) => error(`[waiting-reply] ***${phone4} owner alert threw (swallowed): ${errText(e)}`));
      if (tap.answer === "joining") {
        note("alerted");
        continue;
      }
      if (optedOut === true && optOutBlocks("booking")) {
        note("opted_out");
        continue;
      }
      if ((await deps.isMessagesOff(tap.phone).catch(() => null)) === true) {
        note("messages_off");
        continue;
      }
      const leadId = await deps.leadIdFor(tap.phone).catch(() => "");
      const text = newTimeReplyText(newTimeLink(leadId, deps.fallbackLink));
      const r = await deps.sendText(tap.phone, text).catch((e): SendOutcome => ({ sent: false, error: errText(e) }));
      if (!r.sent) {
        error(`[waiting-reply] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        // The claim is kept: he already has the alert, and a redelivery must not alert him twice.
        note("send_failed");
        continue;
      }
      note("sent_link");
      try {
        await deps.appendMessage({
          ts: new Date(now).toISOString(),
          phone: tap.phone,
          direction: "out",
          text: `[new time reply] ${text}`,
          messageId: r.messageId ?? "",
          name: "",
          read: true,
        });
      } catch (err) {
        error(`[waiting-reply] ***${phone4} sent, but the Messages tab mirror failed: ${errText(err)}`);
      }
    } catch (err) {
      error(`[waiting-reply] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}

/** Did this file send the message she tapped on? False when unknown. */
async function sentByUs(db: D1Database, contextId: string): Promise<boolean> {
  if (!contextId) return false;
  try {
    const row = await db
      .prepare("SELECT 1 AS found FROM booking_claims WHERE uid = ?1 AND kind = ?2")
      .bind(contextId, WAITING_MESSAGE_KIND)
      .first<{ found: number }>();
    return !!row;
  } catch {
    return false;
  }
}

// ── Her lead id, for the link ────────────────────────────────────────────────

/**
 * Her lead id: the Lead ID cell of the newest Leads row that carries her
 * number and has one, as the poll picks it (lib/show-up planNoShowRebooks).
 * Two narrow columns are read, never the whole sheet. "" when there is no such
 * row. May throw (the caller falls back).
 */
export async function leadIdByPhone(
  open: () => Promise<{ sheets: SheetsClient; sheetId: string }>,
  phone: string,
): Promise<string> {
  const want = phoneKey(phone);
  if (!want) return "";
  const { sheets, sheetId } = await open();
  const idLetter = colLetter(MATCH_COLUMNS.leadId);
  const phoneLetter = colLetter(MATCH_COLUMNS.phone);
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: [`${SHEET_NAME}!${idLetter}:${idLetter}`, `${SHEET_NAME}!${phoneLetter}:${phoneLetter}`],
    majorDimension: "COLUMNS",
  });
  const column = (i: number) => ((res.data.valueRanges?.[i]?.values?.[0] as unknown[] | undefined) ?? []).map((v) => String(v ?? ""));
  const leadIds = column(0);
  const phones = column(1);
  // Newest first, and never the header row.
  for (let i = phones.length - 1; i >= 1; i--) {
    const leadId = String(leadIds[i] ?? "").trim();
    if (leadId && phoneKey(phones[i]) === want) return leadId;
  }
  return "";
}
