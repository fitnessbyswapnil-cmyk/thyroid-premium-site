/**
 * lib/pay-step.ts: what the pay step (app/schedule/PayStep.tsx) asks for: the
 * open call times, one order from our server, and Cashfree's payment page. The
 * time picker of /session-booked reads the same times and books one with
 * bookTime(), which pays nothing. Runs in the browser and takes only types from
 * the server's files.
 *
 * The order request holds her lead id and her acceptance of the Terms. The
 * server sets the amount.
 */
import type { FeeState, OrderStart } from "./fee-state.ts";
import { isSlot } from "./free-times.ts";

/** Shown when an order cannot be made or Cashfree does not open. */
export const TRY_AGAIN_TEXT = "Please try again in a minute";

const CASHFREE_JS = "https://sdk.cashfree.com/js/v3/cashfree.js";
/** A step that takes longer counts as failed. */
const TIMES_WAIT_MS = 6_000;
const PAY_WAIT_MS = 20_000;

async function askServer(url: string, waitMs: number, init?: RequestInit): Promise<unknown> {
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(), waitMs);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: stop.signal });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(limit);
  }
}

/** The open call times, as UTC ISO, or null when the calendar could not be read. Never rejects. */
export async function openCallTimes(): Promise<string[] | null> {
  try {
    const a = (await askServer("/api/free-times", TIMES_WAIT_MS)) as { times?: unknown; failed?: unknown };
    if (!Array.isArray(a.times) || a.failed) return null;
    const times = a.times.filter(isSlot);
    return a.times.length && !times.length ? null : times;
  } catch {
    return null;
  }
}

/** True only when the calendar was read and holds no open time. Never rejects. */
export const noOpenTime = async (): Promise<boolean> => (await openCallTimes())?.length === 0;

type Cashfree = (o: { mode: "production" }) => {
  checkout(o: { paymentSessionId: string; redirectTarget: "_self" }): Promise<{ error?: unknown } | undefined>;
};

let cashfree: Promise<Cashfree> | null = null;

/** Cashfree's own script, loaded once. After a failure the next call loads it again. */
function loadCashfree(): Promise<Cashfree> {
  cashfree ??= new Promise<Cashfree>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(limit);
      script.remove();
      cashfree = null;
      reject(new Error("cashfree.js did not load"));
    };
    const limit = setTimeout(fail, PAY_WAIT_MS);
    script.src = CASHFREE_JS;
    script.onerror = fail;
    script.onload = () => {
      const loaded = (window as { Cashfree?: Cashfree }).Cashfree;
      if (!loaded) return fail();
      clearTimeout(limit);
      resolve(loaded);
    };
    document.head.appendChild(script);
  });
  return cashfree;
}

/** The time she has on her screen: `pick` from the booking card, with what Cal.com needs, or `slot`, the kept one the server showed. */
export type Chosen = { pick?: Record<string, unknown>; slot?: string };

/**
 * Her tap on the pay button. "opened": this window is on its way to Cashfree.
 * "failed": no answer, or Cashfree did not open. "time_taken": the time that
 * went with her tap is not open any more, and no order was made. Anything else
 * is the server's answer, and no payment page is opened. Never rejects.
 */
export async function startPayment(leadId: string, chosen: Chosen = {}): Promise<FeeState | "opened" | "failed" | "time_taken"> {
  try {
    const answer = (await askServer("/api/call-fee/order", PAY_WAIT_MS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId, ...chosen, termsAccepted: true, pageUrl: `${window.location.origin}${window.location.pathname}` }),
    })) as OrderStart;
    if (typeof answer?.state !== "string") return "failed";
    if (answer.state === "time_taken") return "time_taken";
    if (answer.state !== "ready") return answer;
    const open = (await loadCashfree())({ mode: "production" });
    const done = await open.checkout({ paymentSessionId: answer.sessionId, redirectTarget: "_self" });
    return done?.error ? "failed" : "opened";
  } catch {
    return "failed";
  }
}

/** What the time picker sends to book one time: the form lib/call-pick.ts readPick() reads. */
export type PickToBook = {
  /** UTC ISO. */
  slot: string;
  email: string;
  /** "" when this device does not know it: the server takes it from her row. */
  name: string;
  phone: string;
  /** Left out when she was not asked. */
  recordingOk?: boolean;
  signals: Record<string, string>;
};

/**
 * Books one time on the fee she has. Never makes an order and never opens a
 * payment page (bookOnly). "failed": no answer, or one this request cannot get.
 * Anything else is the server's answer. Never rejects.
 */
export async function bookTime(leadId: string, pick: PickToBook): Promise<FeeState | "failed"> {
  try {
    const answer = (await askServer("/api/call-fee/order", PAY_WAIT_MS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId, bookOnly: true, pick }),
    })) as OrderStart;
    if (typeof answer?.state !== "string" || answer.state === "ready" || answer.state === "time_taken") return "failed";
    return answer;
  } catch {
    return "failed";
  }
}
