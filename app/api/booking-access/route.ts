/**
 * GET /api/booking-access?orderId=…&leadId=…
 *
 * Answers one question for /session-booked: should this visitor see the
 * booking calendar? The page renders only what this route allows.
 *
 * The rule lives in lib/booking-access.ts: a lead id or an order id opens it,
 * neither keeps it closed. The call is free, so there is nothing to verify
 * with Cashfree or the sheet, and this route makes no network calls. The
 * CASHFREE_* secrets are still used by /api/verify-payment.
 */
import { NextRequest, NextResponse } from "next/server";
import { bookingAccessVerdict } from "@/lib/booking-access";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const p = new URL(req.url).searchParams;
  return NextResponse.json(
    bookingAccessVerdict({
      orderId: p.get("orderId") || p.get("order_id") || "",
      leadId: p.get("leadId") || "",
    }),
  );
}
