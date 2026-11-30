/**
 * lib/booking-access.ts: who /session-booked shows the calendar to.
 *
 * The consultation is free (intended-flow D1), so this is no longer a payment
 * check. A lead id ties her booking back to her quiz row, her score and her
 * attribution; an order id is what /payment-success forwards. Holding either
 * one opens the calendar. Holding neither (someone opening /session-booked
 * bare) gets the fallback screen, as before.
 *
 * Until 30-Nov-2026 the route behind this still carried the Rs 299 checks.
 * The lead check was unreachable (any lead id returned early), so the only
 * live path was an order id on its own, which made the worker call
 * api.cashfree.com with the live keys for any string a visitor sent, and then
 * allowed her anyway when Cashfree could not answer. That decided nothing and
 * let strangers spend live-key Cashfree calls. Nothing here makes a network
 * call now.
 *
 * The one behaviour change: a real but UNPAID order id used to be refused and
 * is now allowed. That cannot cost anything while the call is free.
 */
export type BookingAccessVerdict = {
  allowed: boolean;
  /** How the decision was reached, for support and log triage. */
  via: "free_consultation" | "order_id" | "none";
};

export function bookingAccessVerdict(ids: { leadId?: string; orderId?: string }): BookingAccessVerdict {
  const leadId = (ids.leadId ?? "").trim();
  const orderId = (ids.orderId ?? "").trim();
  if (leadId) return { allowed: true, via: "free_consultation" };
  if (orderId) return { allowed: true, via: "order_id" };
  return { allowed: false, via: "none" };
}
