/**
 * POST /api/admin/roadmap/sent — "Sent by hand": he sent her roadmap link from
 * his own phone. Body: { bookingUid }.
 * Auth: x-admin-key; not a DUET_ROUTES path, so the owner key only.
 *
 * It records the send (lib/roadmap markRoadmapSent, via "phone"), so the poll
 * never sends it again and the follow-ups count from now. Only a priced
 * roadmap that has not gone yet can be marked.
 *
 * Replies:
 *   200 { ok: true }
 *   400 { error: "bad_json" | "booking_uid_required" }
 *   409 { error: "not_ready" }    no priced roadmap waiting for this call
 *   503 { error: "no_database" }
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { markRoadmapSent } from "@/lib/roadmap";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { bookingUid?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const bookingUid = typeof body?.bookingUid === "string" ? body.bookingUid.trim() : "";
  if (!bookingUid) return NextResponse.json({ error: "booking_uid_required" }, { status: 400 });

  const db = await getLedgerDb();
  if (!db) return NextResponse.json({ error: "no_database" }, { status: 503 });
  if (!(await markRoadmapSent(db, bookingUid, { via: "phone", now: Date.now() }))) {
    return NextResponse.json({ error: "not_ready" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
