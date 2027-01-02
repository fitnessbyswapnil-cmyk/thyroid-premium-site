/**
 * lib/session-booked-view.ts: PURE, safe in client components. Which screen
 * /session-booked shows, and the words that depend on her.
 *
 * The server decides (lib/fee-state.ts, over GET /api/booking-access). The page
 * asks it, asks again while a payment is on its way, and draws one screen for
 * the answer. No answer is never read as a yes or as a no.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { DAY_MS, FEE_VALID_MS, FREE_CHANGE_MS, HOUR_MS, isFeeOrderId, parseFeeOrderId, type NoFeeWhy } from "./call-fee.ts";
import type { PickAnswer } from "./call-pick.ts";
import type { FeeState } from "./fee-state.ts";

/** How long the page waits for one answer. */
export const ANSWER_MS = 8_000;
/** While a payment is on its way: how often the page asks, and for how long. */
export const CHECK_EVERY_MS = 4_000;
export const CHECK_FOR_MS = 120_000;

// ── Who is asked about ───────────────────────────────────────────────────────

export type Ids = { leadId: string; orderId: string };

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The ids to ask about. A lead id or a call-fee order id in the link says who
 * she is, and nothing saved on this device is put beside it. `stored` is the
 * parsed NATIVE_BOOKING_KEY, used when the link names nobody.
 */
export function idsToAsk(link: URLSearchParams, stored: unknown): Ids {
  const leadId = link.get("leadId") || "";
  const orderId = link.get("order_id") || link.get("orderId") || "";
  if (leadId || isFeeOrderId(orderId)) return { leadId, orderId };
  const kept = (stored ?? {}) as { leadId?: unknown; orderId?: unknown };
  return { leadId: text(kept.leadId), orderId: orderId || text(kept.orderId) };
}

/** Do the details saved on this device belong to the woman these ids name? */
export function savedDetailsAreHers(ids: Ids, savedLeadId: unknown): boolean {
  return !savedLeadId || savedLeadId === (ids.leadId || parseFeeOrderId(ids.orderId)?.leadId);
}

/** What the server says about her now, or null when it gave no answer. */
export async function askAccess(ids: Ids): Promise<FeeState | null> {
  if (!ids.leadId && !ids.orderId) return { state: "no_quiz" };
  const qs = new URLSearchParams();
  if (ids.orderId) qs.set("orderId", ids.orderId);
  if (ids.leadId) qs.set("leadId", ids.leadId);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ANSWER_MS);
  try {
    const res = await fetch(`/api/booking-access?${qs}`, { cache: "no-store", signal: ctl.signal });
    const answer = res.ok ? ((await res.json()) as FeeState | null) : null;
    return answer && STATES.includes(answer.state) ? answer : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── The time she picked ──────────────────────────────────────────────────────

/** How long the page waits for one answer: the server may be waiting for Cal.com. */
const BOOK_ANSWER_MS = 25_000;
/** How often it asks, and how often once she has read that her time comes on WhatsApp. */
const BOOK_EVERY_MS = 2_000;
const BOOK_SLOWLY_MS = 10_000;
/** From here on the page says that her time is confirmed on WhatsApp. */
export const BOOK_LATE_MS = 30_000;
/** After this the page stops asking. Cal.com's own message and the five-minute job still bring her booking. */
export const BOOK_FOLLOW_MS = 15 * 60_000;

async function askBook(ids: Ids): Promise<PickAnswer | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), BOOK_ANSWER_MS);
  try {
    const res = await fetch("/api/call-fee/book", {
      method: "POST", cache: "no-store", signal: ctl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId: ids.leadId || parseFeeOrderId(ids.orderId)?.leadId, orderId: ids.orderId }),
    });
    return res.ok ? ((await res.json()) as PickAnswer | null) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** An answer that says nothing about a booking that is being made. */
const saysNothing = (a: FeeState | null): boolean => !a || a.state === "booking" || a.state === "checking" || a.state === "try_again";

/**
 * Follows her booking until the server knows how it ended. Returns the booking,
 * or null once `ended` was given the server's other answer, or nobody knew for
 * BOOK_FOLLOW_MS. No answer, an error and a dropped connection are asked again:
 * they never mean that there is no booking. `late` runs once. Never rejects.
 */
export async function followBooking(
  ids: Ids,
  on: { late: () => void; ended: (a: FeeState) => void; stopped: () => boolean },
): Promise<{ uid: string; start: string } | null> {
  const until = Date.now() + BOOK_FOLLOW_MS;
  let isLate = false;
  const late = () => {
    if (isLate || on.stopped()) return;
    isLate = true;
    on.late();
  };
  const timer = setTimeout(late, BOOK_LATE_MS);
  try {
    while (!on.stopped() && Date.now() < until) {
      const a = await askBook(ids);
      if (on.stopped()) return null;
      if (a?.state === "booked") return { uid: a.uid, start: a.start };
      if (a?.state === "late") late();
      if (a?.state === "none") {
        const now = await askAccess(ids);
        if (on.stopped()) return null;
        if (now && !saysNothing(now)) {
          on.ended(now);
          return null;
        }
      }
      await new Promise((r) => setTimeout(r, isLate ? BOOK_SLOWLY_MS : BOOK_EVERY_MS));
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A booking's start in the words the booked page shows, in India time. "" for no time. */
export function bookedWords(start: string): { date: string; time: string } {
  const at = new Date(start);
  if (!start || Number.isNaN(at.getTime())) return { date: "", time: "" };
  const timeZone = "Asia/Kolkata";
  return {
    date: at.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone }),
    time: at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone }),
  };
}

/**
 * A booking's date and time as bookedWords() writes them, in the words of the
 * booked page's heading: "Tue 5 Jan, 7:00 PM". "" when either is not known or
 * reads another way.
 */
export function bookedTime(date: string, time: string): string {
  const d = date.match(/^([A-Za-z]{3})[A-Za-z]*,? (\d{1,2} [A-Za-z]{3})/);
  const t = time.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
  return d && t ? `${d[1]} ${d[2]}, ${Number(t[1])}:${t[2]} ${t[3].toUpperCase()}` : "";
}

// ── The screen ───────────────────────────────────────────────────────────────

const STATES: readonly FeeState["state"][] = [
  "open", "booking", "booked", "pay", "checking", "not_paid", "not_now", "expired", "no_quiz", "try_again",
];

export type View = {
  /** The server's answer; "loading" before the first one; "still_checking" after two minutes of "checking". */
  screen: FeeState["state"] | "loading" | "still_checking";
  answer: FeeState | null;
  /** When the page first heard that her payment is on its way. */
  since: number | null;
};

export const LOADING: View = { screen: "loading", answer: null, since: null };

/**
 * The screen after an answer. An open calendar stays open: she may be booking on
 * it. A booking that is being made stays so until an answer says how it ended.
 */
export function nextView(was: View, answer: FeeState | null, now: number): View {
  if (was.screen === "open") return was;
  if (was.screen === "booking" && saysNothing(answer)) return was;
  if (answer?.state === "checking" || (!answer && was.screen === "checking")) {
    const since = was.since ?? now;
    return { screen: now - since < CHECK_FOR_MS ? "checking" : "still_checking", answer: answer ?? was.answer, since };
  }
  return { screen: answer?.state ?? "try_again", answer, since: null };
}

/**
 * What the page does with the answer to her tap on "Book" (lib/pay-step.ts
 * bookTime). `view`: the screen that comes now, set as it is and not through
 * nextView(), which keeps an open calendar open. `view` null: she stays where
 * she is, and with `calendar` Cal.com's own calendar stands there, because the
 * server could not tie her time to her fee.
 */
export function afterPick(answer: FeeState | "failed", now: number): { view: View | null; calendar: boolean } {
  if (answer === "failed" || answer.state === "try_again" || !STATES.includes(answer.state)) return { view: null, calendar: false };
  if (answer.state === "open") return { view: null, calendar: true };
  return { view: nextView(LOADING, answer, now), calendar: false };
}

// ── Her 4 books ──────────────────────────────────────────────────────────────

/** "first": one book is open, and the other 3 wait for the call. "all": all 4 are open. "after": all 4, and she has had one before her call. */
export type Shelf = "first" | "all" | "after";

/**
 * Which of her books stand on this screen, when the books are offered. None
 * before a time is booked: picking it is the one thing to do there. One while
 * her call is ahead. All 4 after it, and when a fee was returned or not used in
 * time. After a call they stay open when she books another one. The server's answer says whether a fee of hers opens them: a call booked
 * before the fee has none.
 *
 * This is what the page shows. A paid fee opens every book's address.
 */
export function booksUnder({ screen, answer }: View): Shelf | null {
  if (screen === "expired") return "all";
  if (answer?.books !== true) return null;
  if (screen === "booked") return answer.booksAll ? "after" : "first";
  if (screen !== "pay") return null;
  return answer.booksAll || (answer.state === "pay" && answer.why) ? "after" : "all";
}

/** Whether the server said that the fee behind this answer is paid, not waived. */
export const saysPaid = (answer: FeeState | null): boolean =>
  (answer?.state === "open" || answer?.state === "booking") && answer.paid === true;

// ── Words ────────────────────────────────────────────────────────────────────

/** The heading above the times. A waived fee is not called paid. */
export function pickTimeHeading({ paid }: { paid: boolean }): string {
  return paid ? "Paid. When should we talk?" : "When should we talk?";
}

/** Beside the times, to every woman alike: it depends on no answer of hers. */
export const TOGETHER_LINE = "If someone at home decides with you, pick a time when they can join the last 15 minutes.";

/** Above the calendar when Cal.com did not book the time she picked. */
export function notBookedLine(why: "taken" | "other" | undefined, o: { paid: boolean }): string {
  if (!why) return "";
  const safe = o.paid ? " Your payment is safe." : "";
  if (why === "taken") return `That time was just taken.${safe} Pick another time.`;
  return `Your time is not booked yet.${safe} Please pick a time below.`;
}

/** How her last fee ended, above the pay step. "" when she had none. */
export function payReason(why: NoFeeWhy): string {
  if (!why) return "";
  const last = {
    call_time: "Your last call time is over.",
    late_cancel: `Your last call was cancelled less than ${FREE_CHANGE_MS / HOUR_MS} hours before it.`,
    cancelled_again: `You cancelled a second time on the same ${CALL_FEE_TEXT}.`,
  }[why];
  return `${last} You are welcome to pick a new time. A new call needs ${CALL_FEE_TEXT}.`;
}

/** Days an unused fee opens the calendar. */
export const FEE_DAYS = FEE_VALID_MS / DAY_MS;

/** The ready WhatsApp sentences. */
export const noTimeText = (leadId: string): string =>
  `Hi Swapnil, no open time suits me for the 60-minute call. Lead: ${leadId}`;
export const expiredText = (leadId: string): string =>
  `Hi Swapnil, I did not use my 60-minute call within ${FEE_DAYS} days. Can you help me? Lead: ${leadId}`;

// ── /payment-success ─────────────────────────────────────────────────────────

/** The order id in the address of the old return page. */
export const returnedOrderId = (p: URLSearchParams): string =>
  p.get("order_id") || p.get("orderId") || p.get("payment_ref") || "";

/** Cashfree order statuses in which nothing was paid: left open, or closed unpaid. */
const UNPAID = ["ACTIVE", "EXPIRED", "TERMINATED", "TERMINATION_REQUESTED"];
/** How often an order that is not paid is asked about again: Cashfree may still be processing it. */
const ASK_AGAIN = 4;

/**
 * What the old return page shows after /api/verify-payment answered `asked`
 * times before. "unsure": nobody could say whether she paid, so the page says
 * neither. null: there was no answer.
 */
export function paymentScreen(answer: { paid?: boolean; status?: string } | null, asked: number): "confirmed" | "ask_again" | "notpaid" | "unsure" {
  if (!answer) return "unsure";
  if (answer.paid) return "confirmed";
  if (asked < ASK_AGAIN) return "ask_again";
  return UNPAID.includes(answer.status ?? "") ? "notpaid" : "unsure";
}

/** Where the old return page sends a call-fee order. null for every other order. */
export function feeReturnPath(p: URLSearchParams): string | null {
  const orderId = returnedOrderId(p);
  const fee = parseFeeOrderId(orderId);
  return fee && `/session-booked?${new URLSearchParams({ leadId: fee.leadId, order_id: orderId })}`;
}
