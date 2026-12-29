/**
 * lib/fee-cashfree.ts: SERVER ONLY. The two things the call fee asks Cashfree:
 * make an order, and say whether an order is paid. It refunds nothing.
 *
 * Neither function throws. "unknown" means Cashfree did not answer, and must
 * not be read as "not paid".
 */
import { CALL_FEE, CURRENCY } from "../app/lib/pricing.ts";
import { isFeeOrderId } from "./call-fee.ts";
import { CASHFREE_API_BASE, CASHFREE_API_VERSION } from "./cashfree-lookup.ts";
import { PLACEHOLDER_EMAIL } from "./server-tracking.ts";

/** The address Cashfree sends her and its message back to. The address without www redirects. */
export const FEE_SITE = "https://www.swapnilumbarkarfitness.in";

export type FeeCashfreeDeps = { fetchImpl?: typeof fetch; appId?: string; secret?: string; timeoutMs?: number };

/** The keys on the worker. */
export const cashfreeKeys = (): FeeCashfreeDeps => ({
  appId: process.env.CASHFREE_APP_ID,
  secret: process.env.CASHFREE_SECRET_KEY,
});

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});

/** One request. status 0: no keys, no answer or too slow. */
async function ask(path: string, deps: FeeCashfreeDeps, body?: Json): Promise<{ status: number; body: unknown }> {
  if (!deps.appId || !deps.secret) return { status: 0, body: null };
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${CASHFREE_API_BASE}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
        "x-api-version": CASHFREE_API_VERSION,
        "x-client-id": deps.appId,
        "x-client-secret": deps.secret,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(deps.timeoutMs ?? 6000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

/** Make her order for the call fee. The amount is ours; the browser never sends one. */
export async function createFeeOrder(
  o: { orderId: string; leadId: string; name: string; phone: string; email: string },
  deps: FeeCashfreeDeps = cashfreeKeys(),
): Promise<{ ok: true; sessionId: string } | { ok: false }> {
  const res = await ask("/pg/orders", deps, {
    order_id: o.orderId,
    order_amount: CALL_FEE,
    order_currency: CURRENCY,
    customer_details: {
      // Cashfree takes letters and digits only here.
      customer_id: o.leadId.replace(/[^A-Za-z0-9]/g, "").slice(0, 50),
      customer_phone: o.phone,
      ...(o.name ? { customer_name: o.name.slice(0, 100) } : {}),
      customer_email: o.email || PLACEHOLDER_EMAIL,
    },
    order_meta: {
      return_url: `${FEE_SITE}/session-booked?leadId=${o.leadId}&order_id=${o.orderId}`,
      notify_url: `${FEE_SITE}/api/cashfree-webhook`,
    },
  });
  const sessionId = obj(res.body).payment_session_id;
  if (res.status >= 200 && res.status < 300 && typeof sessionId === "string" && sessionId) return { ok: true, sessionId };
  console.error("[call-fee] Cashfree made no order:", res.status);
  return { ok: false };
}

export type FeeOrderAnswer = { status: "paid"; amount: number } | { status: "pending" | "not_paid" | "unknown" };

/** What Cashfree says about one call-fee order now. */
export async function readFeeOrder(orderId: string, deps: FeeCashfreeDeps = cashfreeKeys()): Promise<FeeOrderAnswer> {
  if (!isFeeOrderId(orderId)) return { status: "not_paid" };
  const path = `/pg/orders/${encodeURIComponent(orderId)}`;
  const order = await ask(path, deps);
  if (order.status === 404) return { status: "not_paid" };
  if (order.status < 200 || order.status >= 300) return { status: "unknown" };
  const o = obj(order.body);
  if (o.order_status === "PAID") return { status: "paid", amount: Number(o.order_amount) };
  if (o.order_status !== "ACTIVE") return { status: o.order_status ? "not_paid" : "unknown" };

  // An open order: a payment may be on its way.
  const pays = await ask(`${path}/payments`, deps);
  if (pays.status < 200 || pays.status >= 300 || !Array.isArray(pays.body)) return { status: "unknown" };
  const states = pays.body.map((p) => String(obj(p).payment_status ?? ""));
  return { status: states.some((s) => s === "PENDING" || s === "SUCCESS") ? "pending" : "not_paid" };
}
