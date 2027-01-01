/**
 * POST /api/call-fee/book
 * Body: { leadId, orderId? }
 *
 * Asked by /session-booked while GET /api/booking-access answers "booking", and
 * once for a call booked minutes ago. Books the time she picked on the fee that
 * is open (lib/fee-state.ts feeToBookOn), or says how far that booking is. Her
 * page asks again until the answer is a booking or "none". Answers a
 * PickAnswer (lib/call-pick.ts): only the booking's id and its time are told.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { parseFeeOrderId } from "@/lib/call-fee";
import { bookPick, type PickAnswer } from "@/lib/call-pick";
import { feeLeadFrom } from "@/lib/fee-lead";
import { feeToBookOn } from "@/lib/fee-state";
import { feeRequestBody, feeStateDeps } from "@/lib/fee-state-live";

export const dynamic = "force-dynamic";

const reply = (a: PickAnswer) => NextResponse.json(a, { headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const body = await feeRequestBody(req);
  if (!body) return NextResponse.json({ state: "none" }, { status: 400 });
  const { leadId } = body;
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  if (orderId && parseFeeOrderId(orderId)?.leadId !== leadId) return reply({ state: "none" });
  const deps = feeStateDeps();
  const on = await feeToBookOn({ leadId, orderId }, deps);
  if (!on) return reply({ state: "none" });
  if (on === "unreadable") return reply({ state: "wait" });
  const now = deps.now();
  const work = bookPick(on.db, { ...on.question, open: on.open }, now, () =>
    deps.readSheet().then((read) => feeLeadFrom(read, leadId, now)?.phone ?? "", () => ""));
  // She may close the page or reload it: the question to Cal.com is finished anyway.
  after(() => work);
  return reply(await work);
}
