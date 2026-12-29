/**
 * lib/cashfree-lookup.ts
 *
 * Read-only lookup of one Cashfree payment by its reference, for the admin
 * onboarding-letter tool. It only ever sends GET requests: it creates, changes
 * and refunds nothing.
 *
 * Cashfree's API cannot search payments by phone or email, so a payment is
 * found by its reference: an order id (Payment Gateway orders, and the
 * "CFPay_…" ids that Payment Forms and Payment Pages create) or a Payment Link
 * id. The order endpoint is tried first; a 404 there falls through to links.
 *
 * Endpoints read (x-api-version 2023-08-01):
 *   GET /pg/orders/{id}            order_amount, order_status, customer_details
 *   GET /pg/orders/{id}/payments   payment_status, payment_amount, payment_time
 *   GET /pg/links/{id}             link_amount_paid, link_amount, link_status,
 *                                  customer_details
 *   GET /pg/links/{id}/orders      the link's orders; the PAID one is read
 *                                  through /payments for the payment time
 *
 * No env, no next imports and no logging: the caller passes the keys and a
 * fetch, so tests run with a fake fetch and no network.
 */

import { isFeeOrderId } from "./call-fee.ts";

export type CashfreeFound = {
  ref: string;
  kind: "order" | "link";
  amount: number;
  /** When the money arrived, as a UTC ISO string, or "" when Cashfree did not say. */
  paidAt: string;
  /** paidAt as an India (IST) calendar date YYYY-MM-DD, or "". */
  date: string;
  status: string;
  paid: boolean;
  name: string;
  email: string;
  /** The last 10 digits of the phone Cashfree holds, or "". */
  phone: string;
};

export type CashfreeLookupCode = "not_configured" | "bad_ref" | "not_found" | "not_paid" | "failed";

export type CashfreeLookup =
  | { ok: true; found: CashfreeFound }
  | { ok: false; ref: string; code: CashfreeLookupCode; detail: string };

export type CashfreeLookupDeps = {
  fetchImpl?: typeof fetch;
  appId?: string;
  secret?: string;
  base?: string;
  timeoutMs?: number;
};

export const CASHFREE_API_BASE = "https://api.cashfree.com";
export const CASHFREE_API_VERSION = "2023-08-01";
export const DEFAULT_LOOKUP_TIMEOUT_MS = 8000;
/** The most references one batch lookup reads. */
export const MAX_REFS = 8;

const REF_PATTERN = /^[A-Za-z0-9_.-]{3,120}$/;

/** True when `ref` has only letters, digits, "_", "-" and "." and is 3–120 characters long. */
export function isValidRef(ref: string): boolean {
  return REF_PATTERN.test(ref);
}

/**
 * Splits a cell holding one or more references ("a, b,c", or one per line)
 * into a list: trimmed, blanks dropped, duplicates removed, first order kept.
 */
export function splitRefs(cell: string): string[] {
  const out: string[] = [];
  for (const part of String(cell ?? "").split(/[,;\s]+/)) {
    const ref = part.trim();
    if (ref && !out.includes(ref)) out.push(ref);
  }
  return out;
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** An ISO timestamp as a UTC ISO string, or "" when it does not parse. */
export function toUtcIso(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

/** An ISO timestamp as the IST calendar date YYYY-MM-DD, or "" when it does not parse. */
export function istDate(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10) : "";
}

type Json = Record<string, unknown>;

const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const last10 = (v: unknown): string => str(v).replace(/\D/g, "").slice(-10);
/** Rounds to paise, so summed float amounts read as 20000, not 19999.999…. */
const money = (n: number): number => Math.round(n * 100) / 100;

type Customer = { name: string; email: string; phone: string };

function customerOf(body: Json): Customer {
  const c = obj(body.customer_details);
  return { name: str(c.customer_name), email: str(c.customer_email), phone: last10(c.customer_phone) };
}

type Got = { status: number; body: unknown };

/** One GET against the Cashfree API: the status and the parsed body (null when not JSON). */
async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Got> {
  const res = await fetchImpl(url, { method: "GET", headers, signal });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

class LookupHttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`Cashfree answered HTTP ${status}`);
    this.status = status;
  }
}

type Paid = { count: number; amount: number; time: string };

/** The SUCCESS payments in a /payments list: how many, their total, and the latest payment time. */
function successPayments(list: unknown): Paid {
  const out: Paid = { count: 0, amount: 0, time: "" };
  if (!Array.isArray(list)) return out;
  let latest = -Infinity;
  for (const item of list) {
    const p = obj(item);
    if (str(p.payment_status).toUpperCase() !== "SUCCESS") continue;
    out.count += 1;
    out.amount += num(p.payment_amount);
    const when = str(p.payment_completion_time) || str(p.payment_time);
    const ms = Date.parse(when);
    if (Number.isFinite(ms) && ms > latest) {
      latest = ms;
      out.time = when;
    }
  }
  out.amount = money(out.amount);
  return out;
}

/**
 * Looks one reference up in Cashfree. Order first, then Payment Link on a 404.
 * Never throws: every failure comes back as { ok: false, code, detail }, and a
 * failure detail carries only an HTTP status, never a response body.
 */
export async function lookupCashfreeRef(rawRef: string, deps: CashfreeLookupDeps): Promise<CashfreeLookup> {
  const ref = String(rawRef ?? "").trim();
  const fail = (code: CashfreeLookupCode, detail: string): CashfreeLookup => ({ ok: false, ref, code, detail });

  if (!isValidRef(ref)) {
    return fail("bad_ref", "A reference is 3–120 letters, digits, '_', '-' or '.'.");
  }
  if (isFeeOrderId(ref)) return fail("not_found", "This is the fee for the call, not a coaching payment.");
  const appId = deps.appId?.trim();
  const secret = deps.secret?.trim();
  if (!appId || !secret) return fail("not_configured", "Cashfree keys are not set.");

  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = (deps.base ?? CASHFREE_API_BASE).replace(/\/+$/, "");
  const headers = {
    accept: "application/json",
    "x-api-version": CASHFREE_API_VERSION,
    "x-client-id": appId,
    "x-client-secret": secret,
  };
  const id = encodeURIComponent(ref);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS);
  const get = (path: string) => getJson(fetchImpl, `${base}${path}`, headers, controller.signal);

  try {
    const order = await get(`/pg/orders/${id}`);
    if (order.status >= 200 && order.status < 300) {
      return finish(await readOrder(ref, obj(order.body), get));
    }
    if (order.status !== 404) throw new LookupHttpError(order.status);

    const link = await get(`/pg/links/${id}`);
    if (link.status === 404) return fail("not_found", "No Cashfree order or payment link has this reference.");
    if (link.status < 200 || link.status >= 300) throw new LookupHttpError(link.status);
    return finish(await readLink(ref, obj(link.body), get));
  } catch (err) {
    if (err instanceof LookupHttpError) return fail("failed", err.message);
    if (controller.signal.aborted) return fail("failed", "Cashfree did not answer in time.");
    return fail("failed", "Cashfree could not be reached.");
  } finally {
    clearTimeout(timer);
  }

  function finish(found: CashfreeFound): CashfreeLookup {
    if (!found.paid) return fail("not_paid", `Cashfree shows this ${found.kind} as ${found.status || "unpaid"}.`);
    return { ok: true, found };
  }
}

type Get = (path: string) => Promise<Got>;

async function readOrder(ref: string, order: Json, get: Get): Promise<CashfreeFound> {
  const status = str(order.order_status).toUpperCase();
  const payments = await get(`/pg/orders/${encodeURIComponent(ref)}/payments`);
  // The order itself was found, so a failed payments read only costs the date.
  const paid = payments.status >= 200 && payments.status < 300 ? successPayments(payments.body) : successPayments(null);
  const time = paid.time;
  return {
    ref,
    kind: "order",
    amount: paid.count > 0 ? paid.amount : money(num(order.order_amount)),
    paidAt: toUtcIso(time),
    date: istDate(time),
    status,
    paid: status === "PAID" || paid.count > 0,
    ...customerOf(order),
  };
}

async function readLink(ref: string, link: Json, get: Get): Promise<CashfreeFound> {
  const status = str(link.link_status).toUpperCase();
  const amountPaid = num(link.link_amount_paid);
  const customer = customerOf(link);
  let time = "";

  if (status === "PAID" || amountPaid > 0) {
    // The link body has no payment time: read it from the link's PAID order.
    const orders = await get(`/pg/links/${encodeURIComponent(ref)}/orders`);
    const list = orders.status >= 200 && orders.status < 300 && Array.isArray(orders.body) ? orders.body : [];
    const paidOrder = list.map(obj).find((o) => str(o.order_status).toUpperCase() === "PAID");
    const orderId = paidOrder ? str(paidOrder.order_id) : "";
    if (orderId) {
      const payments = await get(`/pg/orders/${encodeURIComponent(orderId)}/payments`);
      if (payments.status >= 200 && payments.status < 300) time = successPayments(payments.body).time;
      const fromOrder = customerOf(paidOrder ?? {});
      if (!customer.name) customer.name = fromOrder.name;
      if (!customer.email) customer.email = fromOrder.email;
      if (!customer.phone) customer.phone = fromOrder.phone;
    }
  }

  return {
    ref,
    kind: "link",
    amount: money(amountPaid > 0 ? amountPaid : num(link.link_amount)),
    paidAt: toUtcIso(time),
    date: istDate(time),
    status,
    paid: status === "PAID" || amountPaid > 0,
    ...customer,
  };
}

/**
 * Looks up several references at once, in parallel: duplicates removed, at
 * most MAX_REFS read. Results come back in the order the references were given.
 */
export async function lookupCashfreeRefs(refs: string[], deps: CashfreeLookupDeps): Promise<CashfreeLookup[]> {
  const unique: string[] = [];
  for (const raw of refs ?? []) {
    const ref = String(raw ?? "").trim();
    if (ref && !unique.includes(ref)) unique.push(ref);
  }
  return Promise.all(unique.slice(0, MAX_REFS).map((ref) => lookupCashfreeRef(ref, deps)));
}
