/**
 * GET /api/call-fee/schedule?uid=<Cal.com booking uid>   { schedule }
 *
 *   "send"   this booking's Schedule goes to Meta
 *   "no"     it does not
 *   "later"  not decided yet: the booking has not reached us, or it could not
 *            be read. The booked page asks again (lib/booking-handoff).
 *
 * The answer is the one /api/cal-webhook stored for the server's own Schedule
 * (lib/fee-schedule). Nothing else about the booking is told.
 */
import { isBookingUid } from "../../../../lib/booking-handoff.ts";
import { readSchedule } from "../../../../lib/call-fee-store.ts";
import { getLedgerDb } from "../../../../lib/ledger.ts";

export const dynamic = "force-dynamic";

async function answer(uid: string): Promise<"send" | "no" | "later"> {
  if (!isBookingUid(uid)) return "later";
  try {
    const db = await getLedgerDb();
    return (db && (await readSchedule(db, uid))) ?? "later";
  } catch (err) {
    console.error("[call-fee] schedule not read:", err instanceof Error ? err.message : String(err));
    return "later";
  }
}

export async function GET(req: Request) {
  const uid = new URL(req.url).searchParams.get("uid") ?? "";
  return Response.json({ schedule: await answer(uid) }, { headers: { "Cache-Control": "no-store" } });
}
