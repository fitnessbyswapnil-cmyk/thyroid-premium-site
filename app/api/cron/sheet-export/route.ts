/**
 * GET /api/cron/sheet-export — the weekly copy of the sheet (SEC-05).
 *
 * Writes the Leads, Calls and Messages tabs as three CSV files to the private
 * R2 bucket, keeps eight weeks and deletes older files (lib/sheet-export.ts).
 *
 * It rides on the daily 02:30 UTC trigger ("30 2 * * *", custom-worker.js),
 * after the journey run, and returns at once unless it is Monday in India. No
 * trigger was added for it.
 *
 * Reads the sheet; writes only the bucket. Sends nothing to Meta, sends no
 * WhatsApp, calls no third party.
 *
 * Until the worker has the bucket binding (EXPORT_BUCKET_BINDING), every run
 * answers { skipped: "no_bucket" } before it reads anything.
 *
 * ?force=1 with the admin key runs it on any day (the first run by hand).
 *
 * AUTHORIZATION — one of:
 *   Authorization: Bearer <CRON_SECRET>   (the worker cron)
 *   x-admin-key: <admin key>              (by hand)
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../../admin/_lib";
import { leadsReadRange } from "@/lib/leads-read";
import { CALLS_SHEET } from "@/lib/crm-calls";
import { MESSAGES_SHEET } from "@/lib/wa-messages";
import { getExportBucket, isExportDay, runSheetExport, type ExportTab } from "@/lib/sheet-export";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Each tab whole. The ranges are the ones the tabs' own readers use, or wider. */
const TABS: ExportTab[] = [
  { name: "leads", range: leadsReadRange(SHEET_NAME) },
  { name: "calls", range: `${CALLS_SHEET}!A1:BZ` },
  { name: "messages", range: `${MESSAGES_SHEET}!A1:Z` },
];

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const isCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
  const isAdmin = !isCron && checkAdminKey(req);
  if (!isCron && !isAdmin) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const now = Date.now();
  const forced = isAdmin && req.nextUrl.searchParams.get("force") === "1";
  if (!forced && !isExportDay(now)) {
    return NextResponse.json({ ok: true, skipped: "not_monday" });
  }

  const bucket = await getExportBucket();
  if (!bucket) {
    console.warn("[sheet-export] no bucket bound: nothing read, nothing written");
    return NextResponse.json({ ok: true, skipped: "no_bucket" });
  }

  try {
    const { sheets, sheetId } = await getSheetsClient();
    const result = await runSheetExport({ sheets, spreadsheetId: sheetId, bucket, tabs: TABS, nowMs: now });
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (err) {
    console.error("[sheet-export] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: false, error: "export_failed" }, { status: 500 });
  }
}
