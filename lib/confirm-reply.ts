/**
 * lib/confirm-reply.ts: the free-form replies of the booking flow on
 * WhatsApp, for the women WA_TEMPLATES_V3 covers (waTemplatesV3For: "on"
 * everyone, "owner" his test identities). Built 7-Dec-2026.
 *
 * THE BUG IT FIXES. A lead booked, rescheduled, then tapped "Confirm my call"
 * on the OLD booking_confirmed_free_v3. Nothing replied: a Confirm tap only
 * ever triggered the pre-call story, the story's booking pick landed on an
 * older booking that already had it ("already_sent"), and nothing else
 * answered. Now every tap gets exactly one reply of its own.
 *
 * THREE INBOUND PATHS, each in after() from the webhook route:
 *
 * 1. "Confirm my call" (runConfirmReplies). Her booking: the tapped message's
 *    context.id → lib/wa-flow-state lookupMessage → the booking uid and slot
 *    that message spoke about. Current booking = that uid if it is still live
 *    and not past; else her soonest live free call that has not started, or
 *    started under STARTED_GRACE_MINUTES ago. Never a past booking.
 *      Cal.com unreadable            F  confirmed, link is in the Cal.com email
 *      no current booking            D  no call on this number, booking link
 *      starts in <= SOON_MINUTES, or
 *        started < 60 min ago         E  starts at <time>, join link
 *      first tap (markReportAsked won)
 *                                     B  confirmed + Meet link + report
 *                                        question with three buttons, then the
 *                                        pre-call story (lib/precall-story
 *                                        sendPrecallStoryOnce)
 *      any later tap, or no ledger    C  all set + Meet link; "Your call was
 *                                        moved. Here is the new time:" when the
 *                                        tapped message spoke about another slot
 *    B is the only reply that asks; with no ledger (markReportAsked
 *    "unclaimed") she gets C, so she is never asked twice. If Meta refuses the
 *    button message itself, she gets C as plain text instead of nothing.
 *
 * 2. The report question's buttons (runReportAnswers). A tap comes back as
 *    type "interactive", interactive.button_reply.id = one of REPORT_BUTTONS.
 *    recordReportAnswer stores it; she gets the matching line only when it
 *    returns "won" (or "unclaimed", no ledger). The same answer twice sends
 *    nothing.
 *
 * 3. Her report file (runReportAck, from lib/wa-webhook once the Drive save
 *    said saved). markReportReceived, then "Got it" when claimReportAck wins
 *    (at most once a day; no ledger sends nothing). After her FIRST report the
 *    pre-call story may follow, by the same rules as after B.
 *
 * ONCE ONLY. Meta can deliver the same inbound message twice. Paths 1 and 2
 *   claim the inbound message id in D1 booking_claims (CONFIRM_REPLY_CLAIM_KIND,
 *   REPORT_ANSWER_CLAIM_KIND) before replying; a duplicate is not answered.
 *   With no ledger at all the reply still goes (a rare second reply beats
 *   leaving her tap unanswered). Path 3 is held by its own daily claim.
 *
 * WHO. Only women the switch covers: her booking's name and email when Cal.com
 *   shows one, her phone always. Everyone else keeps today's behaviour: no
 *   reply here, and a Confirm tap reaches the pre-call story as before.
 *   A booking message for the opt-out list (lib/wa-optout): withheld from a
 *   woman who replied STOP while OPTED_OUT_GETS_BOOKING_MESSAGES is false; an
 *   unreadable list sends.
 *
 * COST per webhook request: at most one Cal.com read (the route shares one),
 *   a handful of keyed D1 statements per tap, one Graph send per reply. At most
 *   MAX_PER_REQUEST taps per path per request.
 *
 * LOGS: the last four digits, the booking uid and the result. Never her name,
 *   never her words. Every reply is mirrored into her thread (Messages tab).
 */
import { confirmationWhen } from "./booking-state.ts";
import { CAL_SAME_SLOT_TOLERANCE_MS, phoneKey } from "./reminder-plan.ts";
import { optOutBlocks } from "./wa-optout.ts";
import {
  RESCHEDULED_NO_MEET_LINK,
  firstNameOf,
  v3SessionWhen,
  type ReplyButton,
  type WaTemplatesV3Mode,
} from "./whatsapp.ts";
import {
  MAX_MESSAGE_AGE_HOURS,
  MAX_PER_REQUEST,
  claimKind,
  isLiveFreeCall,
  liveFreeCallsOf,
  quickReplyOf,
  releaseKind,
  sendPrecallStoryOnce,
  v3CoversHer,
  type PrecallInbound,
  type PrecallOutcome,
  type PrecallStoryDeps,
  type PrecallStoryMode,
  type StorySendResult,
  type UpcomingBooking,
} from "./precall-story.ts";
import {
  claimReportAck,
  lookupMessage,
  markReportAsked,
  releaseReportAnswer,
  releaseReportAsked,
  markReportReceived,
  recordReportAnswer,
  type MappedMessage,
  type ReportAnswer,
} from "./wa-flow-state.ts";
import type { D1Database } from "./ledger.ts";
import type { ReportSavedInput, WaInbound, WaWebhook } from "./wa-webhook.ts";

// ── Rules ────────────────────────────────────────────────────────────────────

/** booking_claims kind for "this Confirm tap was answered" (uid = her message id). */
export const CONFIRM_REPLY_CLAIM_KIND = "confirm_reply";
/** booking_claims kind for "this report-answer tap was handled" (uid = her message id). */
export const REPORT_ANSWER_CLAIM_KIND = "report_answer";
/** The free call's Cal.com page, for a woman with no booking on this number. */
export const CAL_BOOKING_PAGE = "https://cal.com/swapnilumbarkarfitness/60min";
/** Her call starts this soon or sooner: send the join link, not the question. */
export const SOON_MINUTES = 30;
/** A call that started less than this ago still counts as hers (she may be late). */
export const STARTED_GRACE_MINUTES = 60;

const MINUTE = 60_000;
const IST_OFFSET_MS = (5 * 60 + 30) * MINUTE;

/** The report question's three buttons (titles at most 20 characters). */
export const REPORT_BUTTONS: readonly (ReplyButton & { answer: ReportAnswer })[] = [
  { id: "report_yes", title: "Yes, I will send it", answer: "yes" },
  { id: "report_no", title: "No report yet", answer: "no" },
  { id: "report_old", title: "Only an old one", answer: "old" },
];

// ── The words (no em or en dash, no price, simple English) ──────────────────

/** Her first name, or "" when there is none (firstNameOf's "there" reads wrong after "Thank you,"). */
function realName(first: string): string {
  const f = String(first ?? "").trim();
  return f && f.toLowerCase() !== "there" ? f : "";
}

/**
 * PURE. Her slot as two lines, a 📅 date line and a ⏰ time line, split on the
 * LAST " at ": "Friday, 11 December 2026 at 07:00 pm IST" →
 * "📅 Friday, 11 December 2026\n⏰ 7:00 pm IST" (a leading zero on the hour
 * dropped). With no " at " it is one 📅 line with the whole string.
 */
export function whenLines(when: string): string {
  const w = String(when ?? "").trim();
  const at = w.lastIndexOf(" at ");
  if (at < 0) return `📅 ${w}`;
  const date = w.slice(0, at).trim();
  const time = w.slice(at + 4).trim().replace(/^0(\d)/, "$1");
  return `📅 ${date}\n⏰ ${time}`;
}

/** The 🔗 line: her Meet link, or where to find it when Cal.com gave none. */
function meetLine(meet: string): string {
  const link = String(meet ?? "").trim();
  if (!link || link === RESCHEDULED_NO_MEET_LINK) return "🔗 Your Google Meet link is in your Cal.com email.";
  return `🔗 Google Meet: ${link}`;
}

/**
 * The one sentence the report request carries about how her numbers may be
 * read (WA-06). Said once, where the report is first asked for.
 */
export const REPORT_AI_LINE = "I may use a private AI tool to read the numbers.";

/** B: her first Confirm tap. Sent with REPORT_BUTTONS. */
export function firstTapText(first: string, when: string, meet: string): string {
  const name = realName(first);
  return (
    `Thank you${name ? `, ${name}` : ""} 😊\n\n` +
    "✅ *Your call is confirmed*\n" +
    `${whenLines(when)}\n` +
    `${meetLine(meet)}\n\n` +
    "One quick question before we talk:\n" +
    "📄 Do you have a recent thyroid blood report (TSH, T3, T4)?\n\n" +
    REPORT_AI_LINE
  );
}

/** C: any later tap. `moved` when the tapped message spoke about another slot. */
export function laterTapText(first: string, when: string, meet: string, moved: boolean): string {
  const name = realName(first);
  const hi = `You are all set${name ? `, ${name}` : ""} ✅`;
  const movedLine = moved ? "Your call was moved. Here is the new time:\n" : "";
  return `${hi}\n\n${movedLine}${whenLines(when)}\n${meetLine(meet)}\n\nSee you on the call 🙂`;
}

/** D: no live upcoming booking on this number. */
export const NO_BOOKING_TEXT =
  `I cannot see a booked call on this number right now.\n\n📅 You can pick a time that suits you here:\n${CAL_BOOKING_PAGE}`;

/** E: the call is about to start, or has just started. `meet` "" when Cal.com has no Meet link. */
export function soonText(time: string, meet: string): string {
  const link = String(meet ?? "").trim();
  const opening = `⏰ Our call starts at ${time}.\n\n`;
  if (!link || link === RESCHEDULED_NO_MEET_LINK) return `${opening}${meetLine("")}`;
  return `${opening}🔗 Join here when it is time:\n${link}`;
}

/** F: Cal.com could not be read. No report question. */
export function calDownText(first: string): string {
  const name = realName(first);
  return `Thank you${name ? `, ${name}` : ""} 😊\n\n✅ Your call is confirmed.\n${meetLine("")}`;
}

/** Her answer to the report question. */
export const REPORT_ANSWER_TEXT: Readonly<Record<ReportAnswer, string>> = {
  yes: "Perfect 👍\n\n📄 Send a clear photo or the PDF right here, any time before our call.",
  no: "No problem at all 🙂\n\nCome to the call anyway. If you get tested before then (TSH, T3, T4), just send the report here.",
  old: "Send the old one anyway 📄\n\nIt still shows me where you started.",
};

/** Her report arrived. First person: he is the one typing. */
export function reportAckText(first: string): string {
  const name = realName(first);
  return (
    `Got it, thank you${name ? ` ${name}` : ""} 😊\n\n` +
    "📄 I have your report now. I will go through it properly before our call, so we can spend our time on what matters for you."
  );
}

/** "6:00 pm IST": the clock time of an instant in India. */
export function istClockTime(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MS);
  const h = d.getUTCHours();
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h % 12 || 12}:${min} ${h < 12 ? "am" : "pm"} IST`;
}

/** Her slot as the v3 templates write it: "Wednesday, 9 December 2026 at 07:00 pm IST". */
export function sessionWhenOf(b: UpcomingBooking): string {
  return v3SessionWhen(confirmationWhen(new Date(b.startMs).toISOString()));
}

const meetOf = (b: UpcomingBooking) => b.meetUrl || RESCHEDULED_NO_MEET_LINK;

// ── Her booking (pure) ───────────────────────────────────────────────────────

/** Did the tapped message speak about a different slot than this booking? */
function isOtherSlot(mapped: MappedMessage, b: UpcomingBooking): boolean {
  if (mapped.startMs !== null && Number.isFinite(mapped.startMs)) {
    return Math.abs(mapped.startMs - b.startMs) > CAL_SAME_SLOT_TOLERANCE_MS;
  }
  return mapped.uid !== b.uid;
}

/**
 * Her current booking: the tapped message's booking if it is still live and
 * not past, else her soonest live free call that has not started (or started
 * under STARTED_GRACE_MINUTES ago). Null when there is none. `moved` when the
 * tapped message spoke about another slot than the one returned.
 */
export function currentBookingOf(
  bookings: readonly UpcomingBooking[],
  phone: string,
  mapped: MappedMessage | null,
  now: number,
): { booking: UpcomingBooking | null; moved: boolean } {
  const notPast = (b: UpcomingBooking) => b.startMs > now - STARTED_GRACE_MINUTES * MINUTE;
  const live = liveFreeCallsOf(bookings, phone)
    .filter(notPast)
    .sort((a, b) => a.startMs - b.startMs);
  // The tapped message is ours, sent to this number about that booking, so its
  // uid counts even when the booking holds her OTHER number (the confirmation
  // also goes to her Leads row number).
  const byUid = mapped ? bookings.find((b) => b.uid === mapped.uid && isLiveFreeCall(b) && notPast(b)) : undefined;
  const booking = byUid ?? live[0] ?? null;
  return { booking, moved: !!(mapped && booking && isOtherSlot(mapped, booking)) };
}

export type ConfirmPlan =
  | { kind: "cal_down"; booking: null; text: string }
  | { kind: "no_booking"; booking: null; text: string }
  | { kind: "soon"; booking: UpcomingBooking; text: string }
  | { kind: "confirm"; booking: UpcomingBooking; moved: boolean; first: string; when: string; meet: string };

/**
 * PURE. Which reply a Confirm tap gets, short of the first-tap question
 * (that needs the ledger: confirmReplyText). `profileName` (her WhatsApp
 * name) is used only when Cal.com gives none.
 */
export function planConfirmReply(input: {
  bookings: readonly UpcomingBooking[] | null;
  phone: string;
  mapped: MappedMessage | null;
  now: number;
  profileName?: string;
}): ConfirmPlan {
  if (input.bookings === null) {
    return { kind: "cal_down", booking: null, text: calDownText(firstNameOf(input.profileName)) };
  }
  const { booking, moved } = currentBookingOf(input.bookings, input.phone, input.mapped, input.now);
  if (!booking) return { kind: "no_booking", booking: null, text: NO_BOOKING_TEXT };
  if (booking.startMs - input.now <= SOON_MINUTES * MINUTE) {
    return { kind: "soon", booking, text: soonText(istClockTime(booking.startMs), meetOf(booking)) };
  }
  return {
    kind: "confirm",
    booking,
    moved,
    first: firstNameOf(booking.name || input.profileName),
    when: sessionWhenOf(booking),
    meet: meetOf(booking),
  };
}

/** B on her first tap, C on every other. */
export function confirmReplyText(plan: Extract<ConfirmPlan, { kind: "confirm" }>, firstTap: boolean): string {
  return firstTap
    ? firstTapText(plan.first, plan.when, plan.meet)
    : laterTapText(plan.first, plan.when, plan.meet, plan.moved);
}

// ── Inbound ──────────────────────────────────────────────────────────────────

export type WebhookTap = PrecallInbound & {
  /** Her WhatsApp profile name ("" when none). Never logged. */
  name: string;
  /** Her message id (wamid), the once-only key. */
  messageId: string;
  /** context.id: OUR message she tapped on ("" when absent). */
  contextId: string;
};

const digitsOf = (s: unknown) => String(s ?? "").replace(/\D/g, "");

/** Every message in one delivery that `keep` accepts, once per message id, in order. Never throws. */
function tapsOf(body: WaWebhook | null | undefined, keep: (m: WaInbound) => boolean): WebhookTap[] {
  const out: WebhookTap[] = [];
  const seen = new Set<string>();
  const entries = Array.isArray(body?.entry) ? body!.entry : [];
  for (const e of entries) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const value = c?.value;
      const contacts = Array.isArray(value?.contacts) ? value!.contacts : [];
      const messages = Array.isArray(value?.messages) ? value!.messages : [];
      for (const m of messages) {
        if (!m || typeof m !== "object" || !keep(m)) continue;
        const phone = digitsOf(m.from);
        if (!phoneKey(phone)) continue;
        const messageId = String(m.id ?? "").trim();
        if (messageId) {
          if (seen.has(messageId)) continue;
          seen.add(messageId);
        }
        const contact = contacts.find((x) => digitsOf(x?.wa_id) === phone);
        const ts = Number(m.timestamp);
        out.push({
          phone,
          type: String(m.type ?? ""),
          timestampS: Number.isFinite(ts) && ts > 0 ? ts : null,
          message: m,
          name: String(contact?.profile?.name ?? ""),
          messageId,
          contextId: String(m.context?.id ?? "").trim(),
        });
      }
    }
  }
  return out;
}

/** Every "Confirm my call" tap in one delivery. */
export function confirmTapsOf(body: WaWebhook | null | undefined): WebhookTap[] {
  return tapsOf(body, (m) => quickReplyOf(m) === "confirm");
}

/** Which report button this is, or null. Read from interactive.button_reply.id only. */
export function reportAnswerOf(m: WaInbound | null | undefined): ReportAnswer | null {
  const id = String(m?.interactive?.button_reply?.id ?? "").trim();
  return REPORT_BUTTONS.find((b) => b.id === id)?.answer ?? null;
}

/** Every report-question answer in one delivery. */
export function reportAnswerTapsOf(body: WaWebhook | null | undefined): WebhookTap[] {
  return tapsOf(body, (m) => reportAnswerOf(m) !== null);
}

const isStale = (timestampS: number | null, now: number) =>
  timestampS !== null && now - timestampS * 1000 > MAX_MESSAGE_AGE_HOURS * 60 * MINUTE;

// ── Shared runner plumbing ───────────────────────────────────────────────────

export type ReplyDeps = {
  /** Cal.com upcoming bookings; null = unreadable. The route shares one read per request. */
  readBookings: () => Promise<UpcomingBooking[] | null>;
  isOptedOut: (phone: string) => Promise<boolean | null>;
  db: () => Promise<D1Database | null>;
  sendText: (to: string, text: string) => Promise<StorySendResult>;
  appendMessage: PrecallStoryDeps["appendMessage"];
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

/** Plus the two sends only a Confirm reply or a report ack can make. */
export type ConfirmReplyDeps = ReplyDeps & {
  sendButtons: (to: string, body: string, buttons: ReplyButton[]) => Promise<StorySendResult>;
  sendVideo: PrecallStoryDeps["sendVideo"];
};

export type ReportAckDeps = ReplyDeps & { sendVideo: PrecallStoryDeps["sendVideo"] };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function once<T>(work: () => Promise<T>, fallback: T): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= work().catch(() => fallback));
}

async function safeSend(send: () => Promise<StorySendResult>): Promise<StorySendResult> {
  try {
    return await send();
  } catch (e) {
    return { sent: false, error: errText(e) };
  }
}

/** Mirror a sent reply into her thread. A Sheets failure never undoes the send. */
async function mirror(deps: ReplyDeps, phone: string, now: number, text: string, messageId: string, label: string) {
  try {
    await deps.appendMessage({
      ts: new Date(now).toISOString(),
      phone,
      direction: "out",
      text,
      messageId,
      name: "",
      read: true,
    });
  } catch (err) {
    (deps.error ?? console.error)(`[${label}] ***${phone.slice(-4)} sent, but the Messages tab mirror failed: ${errText(err)}`);
  }
}

/** The story after B or after her first report: the caller's cached reads, once per lead. */
function storyDeps(
  deps: ReplyDeps & { sendVideo: PrecallStoryDeps["sendVideo"] },
  cached: { bookings: () => Promise<UpcomingBooking[] | null>; db: () => Promise<D1Database | null>; optedOut: boolean | null; now: number },
): PrecallStoryDeps {
  return {
    readBookings: cached.bookings,
    isOptedOut: async () => cached.optedOut,
    db: cached.db,
    sendVideo: deps.sendVideo,
    sendText: deps.sendText,
    appendMessage: deps.appendMessage,
    now: () => cached.now,
    log: deps.log,
    error: deps.error,
  };
}

// ── 1. "Confirm my call" ─────────────────────────────────────────────────────

export type ConfirmSkip =
  | "switch_off"
  | "untrusted"
  | "no_phone"
  | "not_confirm_tap"
  | "window_closed"
  | "opted_out"
  | "not_covered"
  | "already_replied";

export type ConfirmResult =
  | "sent_first"
  | "sent_first_as_text"
  | "sent_again"
  | "sent_moved"
  | "sent_no_booking"
  | "sent_soon"
  | "sent_cal_down"
  | "send_failed"
  | "over_cap"
  | ConfirmSkip;

export type ConfirmOutcome = { phone4: string; uid?: string; result: ConfirmResult; story?: PrecallOutcome["result"] };

export type ConfirmReplyCtx = { mode: WaTemplatesV3Mode; storyMode: PrecallStoryMode; trusted: boolean };

/** The checks that need no lookup. Null = carry on. */
export function confirmEarlySkip(mode: WaTemplatesV3Mode, trusted: boolean, tap: PrecallInbound, now: number): ConfirmSkip | null {
  if (mode === "off") return "switch_off";
  if (!trusted) return "untrusted";
  if (!phoneKey(tap.phone)) return "no_phone";
  if (quickReplyOf(tap.message) !== "confirm") return "not_confirm_tap";
  if (isStale(tap.timestampS, now)) return "window_closed";
  return null;
}

const SENT_RESULT: Record<Exclude<ConfirmPlan["kind"], "confirm">, ConfirmResult> = {
  cal_down: "sent_cal_down",
  no_booking: "sent_no_booking",
  soon: "sent_soon",
};

/**
 * One reply per "Confirm my call" tap in one webhook delivery, then the
 * pre-call story after the first one. Cal.com is read at most once. Never throws.
 */
export async function runConfirmReplies(
  taps: WebhookTap[],
  ctx: ConfirmReplyCtx,
  deps: ConfirmReplyDeps,
): Promise<ConfirmOutcome[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const out: ConfirmOutcome[] = [];
  if (ctx.mode === "off") return taps.map((t) => ({ phone4: t.phone.slice(-4), result: "switch_off" as const }));

  const bookings = once(() => deps.readBookings(), null);
  const db = once(() => deps.db(), null);

  for (const [i, tap] of taps.entries()) {
    const phone4 = tap.phone.slice(-4);
    const note = (o: ConfirmOutcome) => {
      out.push(o);
      log(`[confirm-reply] ***${phone4} ${o.result}${o.uid ? ` uid=${o.uid}` : ""}`);
      return o;
    };
    try {
      if (i >= MAX_PER_REQUEST) {
        note({ phone4, result: "over_cap" });
        continue;
      }
      const early = confirmEarlySkip(ctx.mode, ctx.trusted, tap, now);
      if (early) {
        note({ phone4, result: early });
        continue;
      }
      const optedOut = await deps.isOptedOut(tap.phone).catch(() => null);
      if (optedOut === true && optOutBlocks("booking")) {
        note({ phone4, result: "opted_out" });
        continue;
      }

      const ledger = await db();
      const mapped = tap.contextId ? await lookupMessage(ledger, tap.contextId) : null;
      const plan = planConfirmReply({ bookings: await bookings(), phone: tap.phone, mapped, now, profileName: tap.name });
      const uid = plan.booking?.uid;
      if (!v3CoversHer(ctx.mode, tap.phone, plan.booking)) {
        // Today's behaviour for her: no reply here; the story path sees her tap.
        note({ phone4, uid, result: "not_covered" });
        continue;
      }

      // Once per tapped message. No ledger: reply anyway.
      const claim = await claimKind(ledger, tap.messageId, CONFIRM_REPLY_CLAIM_KIND, now);
      if (claim === "duplicate") {
        note({ phone4, uid, result: "already_replied" });
        continue;
      }

      let text: string;
      let r: StorySendResult;
      let result: ConfirmResult;
      let firstTap = false;
      if (plan.kind === "confirm") {
        // The report question goes once per lead. No ledger ("unclaimed"): C.
        firstTap = (await markReportAsked(ledger, tap.phone, now)) === "won";
        text = confirmReplyText(plan, firstTap);
        if (firstTap) {
          const buttons = REPORT_BUTTONS.map(({ id, title }) => ({ id, title }));
          r = await safeSend(() => deps.sendButtons(tap.phone, text, buttons));
          result = "sent_first";
          if (r.sent) {
            text = `${text}\n[buttons] ${buttons.map((b) => b.title).join(" | ")}`;
          } else if (r.rejected && !r.windowClosed) {
            // Meta refused the button message itself: one answer still goes,
            // without the question.
            error(`[confirm-reply] ***${phone4} buttons refused (${r.error ?? "unknown"}), sending the plain reply`);
            text = confirmReplyText(plan, false);
            r = await safeSend(() => deps.sendText(tap.phone, text));
            result = "sent_first_as_text";
          }
          if (result === "sent_first_as_text" || (!r.sent && (r.rejected || r.skipped))) {
            // The question never reached her: ask it on her next tap. The
            // story still follows a reply that went (it is once per lead).
            await releaseReportAsked(ledger, tap.phone, now);
          }
        } else {
          r = await safeSend(() => deps.sendText(tap.phone, text));
          result = plan.moved ? "sent_moved" : "sent_again";
        }
      } else {
        text = plan.text;
        r = await safeSend(() => deps.sendText(tap.phone, text));
        result = SENT_RESULT[plan.kind];
      }

      if (!r.sent) {
        error(`[confirm-reply] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        // Free the tap's marker so a redelivery of it can try again.
        if (claim === "claimed") await releaseKind(ledger, tap.messageId, CONFIRM_REPLY_CLAIM_KIND);
        note({ phone4, uid, result: "send_failed" });
        continue;
      }
      const outcome = note({ phone4, uid, result });
      await mirror(deps, tap.phone, now, `[confirm reply] ${text}`, r.messageId ?? "", "confirm-reply");

      // The pre-call story: only after the reply to her first tap.
      if (firstTap && ctx.storyMode !== "off") {
        const story = await sendPrecallStoryOnce(
          tap,
          { mode: ctx.storyMode, trusted: ctx.trusted },
          storyDeps(deps, { bookings, db, optedOut, now }),
        );
        outcome.story = story.result;
      }
    } catch (err) {
      error(`[confirm-reply] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}

// ── 2. Her answer to the report question ─────────────────────────────────────

export type AnswerSkip =
  | "switch_off"
  | "untrusted"
  | "no_phone"
  | "not_report_answer"
  | "window_closed"
  | "not_covered"
  | "opted_out"
  | "already_replied"
  | "same_answer";

export type AnswerOutcome = {
  phone4: string;
  answer?: ReportAnswer;
  result: "sent_yes" | "sent_no" | "sent_old" | "send_failed" | "over_cap" | AnswerSkip;
};

/** The checks that need no lookup (the switch is checked once, before the loop). Null = carry on. */
export function answerEarlySkip(trusted: boolean, tap: PrecallInbound, now: number): AnswerSkip | null {
  if (!trusted) return "untrusted";
  if (!phoneKey(tap.phone)) return "no_phone";
  if (!reportAnswerOf(tap.message)) return "not_report_answer";
  if (isStale(tap.timestampS, now)) return "window_closed";
  return null;
}

/**
 * One reply per answer that changed what we know. A double tap, or a
 * redelivery of the same tap, sends nothing. Never throws.
 */
export async function runReportAnswers(
  taps: WebhookTap[],
  ctx: { mode: WaTemplatesV3Mode; trusted: boolean },
  deps: ReplyDeps,
): Promise<AnswerOutcome[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const out: AnswerOutcome[] = [];
  if (ctx.mode === "off") return taps.map((t) => ({ phone4: t.phone.slice(-4), result: "switch_off" as const }));

  const bookings = once(() => deps.readBookings(), null);
  const db = once(() => deps.db(), null);

  for (const [i, tap] of taps.entries()) {
    const phone4 = tap.phone.slice(-4);
    const answer = reportAnswerOf(tap.message) ?? undefined;
    const note = (o: AnswerOutcome) => {
      out.push(o);
      log(`[report-answer] ***${phone4} ${o.result}`);
    };
    try {
      if (i >= MAX_PER_REQUEST) {
        note({ phone4, answer, result: "over_cap" });
        continue;
      }
      const early = answerEarlySkip(ctx.trusted, tap, now);
      if (early || !answer) {
        note({ phone4, answer, result: early ?? "not_report_answer" });
        continue;
      }
      // "on" covers her outright; "owner" by his phone, else by her booking.
      const covered =
        v3CoversHer(ctx.mode, tap.phone, null) ||
        v3CoversHer(ctx.mode, tap.phone, currentBookingOf((await bookings()) ?? [], tap.phone, null, now).booking);
      if (!covered) {
        note({ phone4, answer, result: "not_covered" });
        continue;
      }
      const optedOut = await deps.isOptedOut(tap.phone).catch(() => null);
      if (optedOut === true && optOutBlocks("booking")) {
        note({ phone4, answer, result: "opted_out" });
        continue;
      }

      const ledger = await db();
      // A redelivery of this very tap must not re-record it (she may have
      // changed her answer since) nor reply again.
      if ((await claimKind(ledger, tap.messageId, REPORT_ANSWER_CLAIM_KIND, now)) === "duplicate") {
        note({ phone4, answer, result: "already_replied" });
        continue;
      }
      const recorded = await recordReportAnswer(ledger, tap.phone, answer, now);
      if (recorded === "taken") {
        note({ phone4, answer, result: "same_answer" });
        continue;
      }
      const text = REPORT_ANSWER_TEXT[answer];
      const r = await safeSend(() => deps.sendText(tap.phone, text));
      if (!r.sent) {
        error(`[report-answer] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        // Give back the tap's marker and the answer this call stored, so her
        // next tap of a button is recorded and answered.
        await releaseKind(ledger, tap.messageId, REPORT_ANSWER_CLAIM_KIND);
        if (recorded === "won") await releaseReportAnswer(ledger, tap.phone, now);
        note({ phone4, answer, result: "send_failed" });
        continue;
      }
      note({ phone4, answer, result: `sent_${answer}` });
      await mirror(deps, tap.phone, now, `[report answer reply] ${text}`, r.messageId ?? "", "report-answer");
    } catch (err) {
      error(`[report-answer] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}

// ── 3. Her report file arrived ───────────────────────────────────────────────

export type AckOutcome = {
  phone4: string;
  result:
    | "sent_ack"
    | "ack_taken"
    | "ack_unclaimed"
    | "send_failed"
    | "switch_off"
    | "untrusted"
    | "no_phone"
    | "window_closed"
    | "not_covered"
    | "opted_out";
  /** markReportReceived: won = her first report. */
  received?: "won" | "taken" | "unclaimed";
  story?: PrecallOutcome["result"];
};

/**
 * After lib/report-save stored her photo or document (saved: true): note the
 * report, thank her at most once a day, and after her first report let the
 * pre-call story follow. Never throws.
 */
export async function runReportAck(
  input: ReportSavedInput,
  ctx: { mode: WaTemplatesV3Mode; storyMode: PrecallStoryMode; trusted: boolean },
  deps: ReportAckDeps,
): Promise<AckOutcome> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const phone = digitsOf(input.phone);
  const phone4 = phone.slice(-4);
  const done = (o: AckOutcome) => {
    log(`[report-ack] ***${phone4} ${o.result}${o.received ? ` first=${o.received === "won"}` : ""}`);
    return o;
  };
  try {
    if (ctx.mode === "off") return done({ phone4, result: "switch_off" });
    if (!ctx.trusted) return done({ phone4, result: "untrusted" });
    if (!phoneKey(phone)) return done({ phone4, result: "no_phone" });
    if (isStale(input.timestampS, now)) return done({ phone4, result: "window_closed" });

    const bookings = once(() => deps.readBookings(), null);
    const db = once(() => deps.db(), null);
    const booking = currentBookingOf((await bookings()) ?? [], phone, null, now).booking;
    if (!v3CoversHer(ctx.mode, phone, booking)) return done({ phone4, result: "not_covered" });

    const ledger = await db();
    const received = await markReportReceived(ledger, phone, now);
    const optedOut = await deps.isOptedOut(phone).catch(() => null);
    if (optedOut === true && optOutBlocks("booking")) return done({ phone4, result: "opted_out", received });

    const outcome: AckOutcome = { phone4, result: "ack_unclaimed", received };
    const ack = await claimReportAck(ledger, phone, now);
    if (ack === "won") {
      const text = reportAckText(firstNameOf(booking?.name || input.name));
      const r = await safeSend(() => deps.sendText(phone, text));
      if (r.sent) {
        outcome.result = "sent_ack";
        await mirror(deps, phone, now, `[report ack] ${text}`, r.messageId ?? "", "report-ack");
      } else {
        error(`[report-ack] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        outcome.result = "send_failed";
      }
    } else {
      // taken: thanked already today. unclaimed (no ledger): quiet, since ten
      // pages could otherwise mean ten thank-yous.
      outcome.result = ack === "taken" ? "ack_taken" : "ack_unclaimed";
    }
    done(outcome);

    // Her first report: the story may follow, once per lead, same rules as after B.
    if (received === "won" && ctx.storyMode !== "off") {
      const inbound: PrecallInbound = {
        phone,
        type: input.kind,
        timestampS: input.timestampS,
        message: { from: phone, id: input.messageId, type: input.kind },
      };
      const story = await sendPrecallStoryOnce(
        inbound,
        { mode: ctx.storyMode, trusted: ctx.trusted },
        storyDeps(deps, { bookings, db, optedOut, now }),
      );
      outcome.story = story.result;
    }
    return outcome;
  } catch (err) {
    error(`[report-ack] ***${phone4} threw (swallowed): ${errText(err)}`);
    return { phone4, result: "send_failed" };
  }
}
