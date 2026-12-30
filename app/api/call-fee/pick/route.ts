/**
 * POST /api/call-fee/pick
 * Body: { leadId, slot, name, email, phone, recordingOk, signals }
 *
 * The booking card keeps the time she picked before she goes to pay
 * (app/schedule/ScheduleClient.tsx). Posted with keepalive; the payment never
 * waits for it. { ok: false }: not stored, and she picks on the calendar after
 * paying. Nothing about her is ever answered.
 */
import { NextRequest, NextResponse } from "next/server";
import { readPick, savePick } from "@/lib/call-pick";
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
  const pick = readPick(body, now);
  if (!pick) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const db = await getLedgerDb();
    if (!db) throw new Error("no database");
    await savePick(db, pick, now);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[call-pick] not kept:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
