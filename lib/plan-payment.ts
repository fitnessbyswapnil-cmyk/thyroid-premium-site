/**
 * lib/plan-payment.ts: is a Cashfree event about one of the two /premium-plans
 * forms? app/api/cashfree-webhook leaves such an event alone.
 *
 * Cashfree's order id for a hosted form is "CFPay_<form name>_<random>", and
 * the form name is the last part of the plan's payment link. Some of its order
 * ids hold no form name, so the form's number, name and address count too,
 * wherever the event carries them. The amount and the payer are never read.
 */
import { PLANS } from "../app/premium-plans/plans.ts";

/** A property of anything: undefined when there is nothing to read. */
const get = (v: unknown, key: string): unknown => (v as Record<string, unknown> | null | undefined)?.[key];
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const lastPart = (address: string): string => address.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? "";

const FORMS = PLANS.map((p) => {
  // "-" and "_" read the same, in the name and around it.
  const name = lastPart(p.cashfree).split(/[-_]/).join("[-_]?");
  return {
    number: String(p.cashfreeFormId),
    name: new RegExp(`^${name}$`, "i"),
    order: new RegExp(`^CFPay[-_]?${name}(?![a-z0-9])`, "i"),
  };
});

/** `body` is the parsed webhook, of any shape. Never throws. */
export function isPlanEvent(body: unknown): boolean {
  const data = get(body, "data");
  const order = get(data, "order");
  const form = get(data, "form");
  const orderIds = [order, get(data, "refund"), get(data, "auto_refund")].map((o) => text(get(o, "order_id")));
  const forms = [
    get(get(order, "order_tags"), "cf_form_id"), get(form, "cf_form_id"), get(form, "form_id"), get(form, "form_url"),
  ].map((v) => lastPart(text(v)));
  return FORMS.some((f) => orderIds.some((id) => f.order.test(id)) || forms.some((v) => v === f.number || f.name.test(v)));
}
