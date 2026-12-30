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

/** How long the page waits for her booking, and how often it asks while another request makes it. */
export const BOOK_WAIT_MS = 30_000;
const BOOK_EVERY_MS = 2_000;

/** Asks the server to book the time she picked before she paid. null: no answer. Never rejects. */
export async function askBooking(ids: Ids): Promise<PickAnswer | null> {
  const until = Date.now() + BOOK_WAIT_MS;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), BOOK_WAIT_MS);
  try {
    for (;;) {
      const res = await fetch("/api/call-fee/book", {
        method: "POST", cache: "no-store", signal: ctl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: ids.leadId || parseFeeOrderId(ids.orderId)?.leadId, orderId: ids.orderId }),
      });
      const answer = res.ok ? ((await res.json()) as PickAnswer | null) : null;
      if (answer?.state !== "wait" || Date.now() + BOOK_EVERY_MS > until) return answer;
      await new Promise((r) => setTimeout(r, BOOK_EVERY_MS));
    }
  } catch {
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

// ── The screen ───────────────────────────────────────────────────────────────

const STATES: readonly FeeState["state"][] = [
  "open", "booked", "pay", "checking", "not_paid", "not_now", "expired", "no_quiz", "try_again",
];

export type View = {
  /** The server's answer; "loading" before the first one; "still_checking" after two minutes of "checking". */
  screen: FeeState["state"] | "loading" | "still_checking";
  answer: FeeState | null;
  /** When the page first heard that her payment is on its way. */
  since: number | null;
};

export const LOADING: View = { screen: "loading", answer: null, since: null };

/** The screen after an answer. An open calendar stays open: she may be booking on it. */
export function nextView(was: View, answer: FeeState | null, now: number): View {
  if (was.screen === "open") return was;
  if (answer?.state === "checking" || (!answer && was.screen === "checking")) {
    const since = was.since ?? now;
    return { screen: now - since < CHECK_FOR_MS ? "checking" : "still_checking", answer: answer ?? was.answer, since };
  }
  return { screen: answer?.state ?? "try_again", answer, since: null };
}

// ── Her 4 books ──────────────────────────────────────────────────────────────

/**
 * Whether her books stand under this screen, when the books are offered. Only a
 * paid or waived fee leads to "open" and "expired". On "booked" and "pay" the
 * server's answer says whether a fee of hers opens them: a call booked before
 * the fee has none, and a fee that was used or returned still does.
 */
export function booksUnder({ screen, answer }: View): boolean {
  if (screen === "open" || screen === "expired") return true;
  return (screen === "booked" || screen === "pay") && answer?.books === true;
}

/** Whether the server said that the fee behind this answer is paid, not waived. */
export const saysPaid = (answer: FeeState | null): boolean => answer?.state === "open" && answer.paid === true;

// ── Words ────────────────────────────────────────────────────────────────────

/** The first line above the calendar when the books are offered. A waived fee is not called paid. */
export function pickTimeHeading({ paid, slot }: { paid: boolean; slot: string }): string {
  if (slot) return paid ? "Paid. Now confirm your time." : "Now confirm your time.";
  return paid ? "Paid. Now pick your time." : "Now pick your time.";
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
