/**
 * lib/pay-step.ts: what the pay step (app/schedule/PayStep.tsx) asks for: the
 * open call times, one order from our server, and Cashfree's payment page. Runs
 * in the browser and takes only types from the server's files.
 *
 * The order request holds her lead id and her acceptance of the Terms. The
 * server sets the amount.
 */
import type { FeeState, OrderStart } from "./fee-state.ts";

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

/** True only when the calendar was read and holds no open time. Never rejects. */
export async function noOpenTime(): Promise<boolean> {
  try {
    const a = (await askServer("/api/free-times", TIMES_WAIT_MS)) as { times?: unknown; failed?: unknown };
    return Array.isArray(a.times) && a.times.length === 0 && !a.failed;
  } catch {
    return false;
  }
}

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
