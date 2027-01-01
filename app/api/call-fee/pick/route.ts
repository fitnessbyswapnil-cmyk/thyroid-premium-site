/**
 * POST /api/call-fee/pick
 * Body: { leadId, slot, email, name?, phone?, recordingOk?, signals }
 *
 * She leaves this browser to pay in Chrome or from her WhatsApp link
 * (app/schedule/ScheduleClient.tsx): the time she picked is kept, so the pay
 * screen there shows it. It is booked only when she pays with that time on her
 * screen (POST /api/call-fee/order). { leadId, slot: "" } forgets an older one.
 * Nothing about her is ever answered.
 */
import { NextRequest, NextResponse } from "next/server";
import { forgetPick, readPick, savePick } from "@/lib/call-pick";
import { isLeadIdShape } from "@/lib/lead-lookup";
import { getLedgerDb } from "@/lib/ledger";

export const dynamic = "force-dynamic";

/** Room for five UTM values and two click ids. */
const MAX_BODY_CHARS = 8192;

export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return NextResponse.json({ ok: false }, { status: 400 });
  const now = Date.now();
  let body: unknown = null;
  try {
    const raw = await req.text();
    body = raw.length > MAX_BODY_CHARS ? null : JSON.parse(raw);
  } catch { /* refused below */ }
  const { leadId, slot } = (body ?? {}) as { leadId?: unknown; slot?: unknown };
  const none = slot === "" && isLeadIdShape(leadId) ? leadId : "";
  const pick = readPick(body, now);
  if (!pick && !none) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const db = await getLedgerDb();
    if (!db) throw new Error("no database");
    if (pick) await savePick(db, pick, now);
    else await forgetPick(db, none);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[call-pick] not kept:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
