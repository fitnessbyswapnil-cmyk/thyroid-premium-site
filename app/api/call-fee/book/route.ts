/**
 * POST /api/call-fee/book
 * Body: { leadId, orderId? }
 *
 * Asked by /session-booked while GET /api/booking-access answers "booking", and
 * once for a call booked minutes ago. Books the time she picked on the fee that
 * is open (lib/book-on-fee.ts), or says how far that booking is. Her
 * page asks again until the answer is a booking or "none". Answers a
 * PickAnswer (lib/call-pick.ts): only the booking's id and its time are told.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { bookOnFee } from "@/lib/book-on-fee";
import { parseFeeOrderId } from "@/lib/call-fee";
import type { PickAnswer } from "@/lib/call-pick";
import { feeRequestBody } from "@/lib/fee-state-live";

export const dynamic = "force-dynamic";

const reply = (a: PickAnswer) => NextResponse.json(a, { headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const body = await feeRequestBody(req);
  if (!body) return NextResponse.json({ state: "none" }, { status: 400 });
  const { leadId } = body;
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  if (orderId && parseFeeOrderId(orderId)?.leadId !== leadId) return reply({ state: "none" });
  const work = bookOnFee(leadId, orderId);
  // She may close the page or reload it: the question to Cal.com is finished anyway.
  after(() => work);
  return reply(await work);
}
