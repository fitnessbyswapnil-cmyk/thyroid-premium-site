/**
 * POST /api/call-fee/order
 * Body: { leadId, termsAccepted: true, pageUrl?, pick?, slot? }
 *   or: { leadId, bookOnly: true, pick }
 *
 * Her tap on the pay button. Answers an OrderStart (lib/fee-state.ts): "ready"
 * with the order id and Cashfree's session id, or the state that stands before
 * a payment. The amount is the server's; nothing in the body sets it. 400 when
 * the Terms were not accepted or there is no lead id.
 *
 * With `bookOnly` it is her tap in the time picker of /session-booked. The time
 * is tied to the fee she has open and the answer is "booking". Without an open
 * fee, or with a pick that cannot be used, the answer is the state she is in.
 * Nothing is paid, so no order is made and the Terms are not asked for.
 *
 * The time she has on her screen comes with the tap and is tied to this order
 * before she can pay it (lib/call-pick.ts): `pick` from the booking card, with
 * what Cal.com needs, or `slot`, the kept time the pay screen shows. One that
 * has passed or is not free any more is answered with "time_taken", and there
 * is no order. Anything else that cannot be used counts as none.
 *
 * When an order is ready, her acceptance of the Terms is stored after the
 * answer (lib/legal/acceptance.ts).
 */
import { NextRequest, NextResponse, after } from "next/server";
import { readPick } from "@/lib/call-pick";
import { startOrder } from "@/lib/fee-state";
import { MAX_ORDER_CHARS, feeRequestBody, feeStateDeps } from "@/lib/fee-state-live";
import { isSlot } from "@/lib/free-times";
import { getLedgerDb } from "@/lib/ledger";
import { recordAcceptance } from "@/lib/legal/acceptance";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const at = Date.now();
  const body = await feeRequestBody(req, MAX_ORDER_CHARS);
  if (!body) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const bookOnly = body.bookOnly === true;
  if (!bookOnly && body.termsAccepted !== true) return NextResponse.json({ error: "terms_not_accepted" }, { status: 400 });

  const sent = (body.pick && typeof body.pick === "object" ? body.pick : {}) as Record<string, unknown>;
  const pick = readPick({ ...sent, leadId: body.leadId }, at);
  // A time that has passed makes no pick: startOrder is told of it as a slot.
  const slot = [body.slot, sent.slot].find(isSlot);
  const start = await startOrder({ leadId: body.leadId, pick, slot, bookOnly }, feeStateDeps());
  if (start.state === "ready") {
    const accepted = {
      leadId: body.leadId,
      source: "call_fee",
      pageUrl: typeof body.pageUrl === "string" ? body.pageUrl : req.headers.get("referer"),
      ip: req.headers.get("cf-connecting-ip"),
      at,
    };
    after(async () => {
      await recordAcceptance(await getLedgerDb(), accepted);
    });
  }
  return NextResponse.json(start, { headers: { "Cache-Control": "no-store" } });
}
