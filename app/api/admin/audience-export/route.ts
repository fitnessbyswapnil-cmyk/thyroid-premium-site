/**
 * GET /api/admin/audience-export — the paying clients as a CSV for a Meta
 * Custom Audience, which the owner downloads and uploads in Ads Manager
 * himself (lib/audience-export).
 *
 * The file holds three columns, phone, email, value, and nothing else: no
 * name, no answer, no report, no health detail. Its name is "clients-<year>.csv".
 * Nothing is sent to Meta from here.
 *
 * Reads the dataset lib/metrics-source keeps for a minute. Writes nothing.
 *
 * Auth: x-admin-key (checkAdminKey), and the OWNER key only: the Duet key is
 * refused even if a later change adds this path to DUET_ROUTES.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, deskKeyRoleOf } from "../_lib";
import { loadMetricsDataset } from "@/lib/metrics-source";
import { audienceCsv, audienceFileName, audienceRows } from "@/lib/audience-export";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req) || deskKeyRoleOf(req) !== "owner") return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const { data } = await loadMetricsDataset();
    return new NextResponse(audienceCsv(audienceRows(data)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${audienceFileName(Date.now())}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[audience-export] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "export_failed" }, { status: 500 });
  }
}
