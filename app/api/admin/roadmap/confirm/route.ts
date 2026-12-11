/**
 * POST /api/admin/roadmap/confirm — his price for a roadmap the job held for
 * him (Aaj, Needs you: "Price for ..."). Body: { bookingUid, tier }.
 * Auth: x-admin-key; not a DUET_ROUTES path, so the owner key only.
 *
 * It sets the price (lib/roadmap confirmRoadmapPrice) and sends nothing: the
 * next five-minute poll sends her roadmap under the same rules as any other
 * (send mode, STOP, sending hours, her window).
 *
 * Replies:
 *   200 { ok: true }
 *   400 { error: "bad_json" | "booking_uid_required" | "not_a_tier" }
 *   404 { error: "not_found" }                    no roadmap for this call
 *   409 { error: "already_sent" | "in_flight" }   it went, or is going now
 *   503 { error: "no_database" }
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { confirmRoadmapPrice } from "@/lib/roadmap";

export const dynamic = "force-dynamic";

const STATUS = { not_a_tier: 400, not_found: 404, already_sent: 409, in_flight: 409 } as const;

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { bookingUid?: unknown; tier?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const bookingUid = typeof body?.bookingUid === "string" ? body.bookingUid.trim() : "";
  if (!bookingUid) return NextResponse.json({ error: "booking_uid_required" }, { status: 400 });

  const db = await getLedgerDb();
  if (!db) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const result = await confirmRoadmapPrice(db, bookingUid, typeof body?.tier === "number" ? body.tier : NaN, Date.now());
  if (!result.ok) return NextResponse.json({ error: result.reason }, { status: STATUS[result.reason] });
  return NextResponse.json({ ok: true });
}
