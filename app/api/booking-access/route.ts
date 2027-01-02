/**
 * GET /api/booking-access?leadId=…&orderId=…
 *
 * What /session-booked shows her now: the FeeState of lib/fee-state.ts, plus
 * `allowed`, true only when the calendar is open. A paid or waived call fee
 * opens it and nothing else does. Either id is enough: a call-fee order id
 * holds her lead id.
 *
 * No auth: a lead id travels in WhatsApp links and page addresses. So the
 * answer holds her first name, whether her fee is paid, whether a fee of hers
 * opens the 4 books and has done so before, and the call time she picked at most, never a phone, an
 * email or an answer she gave.
 */
import { NextRequest, NextResponse } from "next/server";
import { feeState } from "@/lib/fee-state";
import { feeStateDeps } from "@/lib/fee-state-live";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const p = new URL(req.url).searchParams;
  const state = await feeState(
    { leadId: p.get("leadId") ?? "", orderId: p.get("orderId") || p.get("order_id") || "" },
    feeStateDeps(),
  );
  return NextResponse.json({ ...state, allowed: state.state === "open" }, { headers: { "Cache-Control": "no-store" } });
}
