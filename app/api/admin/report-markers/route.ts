/**
 * GET /api/admin/report-markers?phone=<10 digits> — her report's numbers for
 * the Root Cause page, as { status, reason, markers }.
 *
 *   status   "verified"     markers holds every test from her verified reports
 *            "needs_check"  her newest report did not pass the rules; reason says why
 *            "queued"       her newest report is waiting for the reader
 *            "none"         no report of hers has been queued
 *   markers  name, value, unit, low, high and the report's date, exactly as
 *            printed; [] unless verified. Red or green is worked out by the
 *            page from the value and the range (lib/root-cause statusOf).
 *
 * Found by her phone key (lib/journey-store hashKey), never her name.
 * Auth: x-admin-key.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { hashKey } from "@/lib/journey-store";
import { reportMarkersFor } from "@/lib/report-markers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const digits = (req.nextUrl.searchParams.get("phone") ?? "").replace(/\D/g, "");
  if (digits.length < 10) {
    return NextResponse.json({ error: "need_phone", hint: "Her report is found by her phone number, and this row has none." }, { status: 400 });
  }

  const her = await reportMarkersFor(await hashKey(`p:${digits.slice(-10)}`));
  return NextResponse.json(her, { headers: { "Cache-Control": "no-store" } });
}
