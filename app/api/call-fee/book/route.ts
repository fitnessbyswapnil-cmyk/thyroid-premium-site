/**
 * POST /api/call-fee/book
 * Body: { leadId, orderId? }
 *
 * She is back from a payment, or tapped the pay button while a fee of hers was
 * still open: books the time she picked, once her fee opens the calendar
 * (lib/fee-state.ts) and not before. Answers a PickAnswer
 * (lib/call-pick.ts). Only the booking's id and its time are told.
 */
import { NextRequest, NextResponse } from "next/server";
import { parseFeeOrderId } from "@/lib/call-fee";
import { bookPick, type PickAnswer } from "@/lib/call-pick";
import { feeLeadFrom } from "@/lib/fee-lead";
import { feeState } from "@/lib/fee-state";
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
  if ((await feeState({ leadId, orderId }, deps)).state !== "open") return reply({ state: "none" });
  const now = deps.now();
  return reply(await bookPick(await deps.db().catch(() => null), leadId, now, () =>
    deps.readSheet().then((read) => feeLeadFrom(read, leadId, now)?.phone ?? "", () => "")));
}
