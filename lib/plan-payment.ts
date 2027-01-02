/**
 * lib/plan-payment.ts: is a Cashfree event about one of the /premium-plans
 * forms? app/api/cashfree-webhook leaves such an event alone.
 *
 * Cashfree's order id for a hosted form is "CFPay_<form name>_<random>", and
 * the form name is the last part of the plan's payment link. Some of its order
 * ids hold no form name, so the form's number, name and address count too,
 * wherever the event carries them. A name must match whole: a form called
 * "<plan form>-something" is another form. The amount and the payer are never
 * read.
 */
import { PLANS } from "../app/premium-plans/plans.ts";

/** A property of anything: undefined when there is nothing to read. */
const get = (v: unknown, key: string): unknown => (v as Record<string, unknown> | null | undefined)?.[key];
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const lastPart = (address: string): string => address.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? "";

/** The plans' earlier forms. A payment or refund on one is still a plan's. */
const EARLIER_FORMS = [
  { name: "fat-loss-5900", number: "427825742" },
  { name: "fat-loss-7900", number: "427825971" },
];
const FORMS = [
  ...PLANS.map((p) => ({ name: lastPart(p.cashfree), number: String(p.cashfreeFormId) })),
  ...EARLIER_FORMS,
];

/** `body` is the parsed webhook, of any shape. Never throws. */
export function isPlanEvent(body: unknown): boolean {
  const data = get(body, "data");
  const order = get(data, "order");
  const orderIds = [order, get(data, "refund"), get(data, "auto_refund")].map((o) => text(get(o, "order_id")));
  const forms = [get(order, "order_tags"), get(data, "form"), data]
    .flatMap((v) => [get(v, "cf_form_id"), get(v, "form_id"), get(v, "form_url")])
    .map((v) => lastPart(text(v)));
  return FORMS.some(
    ({ name, number }) =>
      forms.some((v) => v === number || v === name) || orderIds.some((id) => `${id}_`.startsWith(`CFPay_${name}_`)),
  );
}
