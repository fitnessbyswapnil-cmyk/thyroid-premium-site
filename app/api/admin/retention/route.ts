/**
 * GET /api/admin/retention — the retention report (WA-06). REPORT ONLY.
 *
 * Says how many old WhatsApp message rows and report folders belong to women
 * who are not clients, and lists them by first name and last four digits
 * (lib/retention). It runs when he presses the button in Today's settings: no
 * timed trigger calls it.
 *
 * This route has one method, GET, and it only reads: the Messages tab's time
 * and number columns, a few Leads columns, Cal.com's bookings and one D1
 * SELECT (lib/retention-run). It clears nothing, moves nothing, stores
 * nothing and never calls the Drive bridge. No message text, file name, full
 * number or email is in the answer.
 *
 * A source that cannot be read gives 503 with a plain reason and no list.
 *
 * Auth: x-admin-key (checkAdminKey).
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { runRetentionReport } from "@/lib/retention-run";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const run = await runRetentionReport();
  return NextResponse.json(run, { status: run.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
