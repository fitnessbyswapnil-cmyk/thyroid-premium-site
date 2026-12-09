/**
 * GET /api/admin/reports?since=<ms>&limit=<n> — every WhatsApp report the
 * system has handled, as an index the CRM can read. Read-only.
 *
 *   -> { rows: [{ mediaId, phoneKey, fileName, mime, receivedAt, messageId,
 *                 driveFileId, driveUrl, folderId, status, savedAt }],
 *        next }
 *
 * One row per WhatsApp media id (D1 drive_files, migrations/0005 and 0015,
 * lib/report-save listReports):
 *   status "saved"             in her Drive folder; driveUrl opens it
 *   status "pending:<reason>"  tried and missed; the retry job (every 15
 *                              minutes) tries again
 *   status "skip:<reason>"     can never be saved (gone from WhatsApp, over 20 MB)
 *
 * since  epoch ms, inclusive, on savedAt (when the row was last written, so a
 *        pending row that later saves comes back). Default 0.
 * limit  1..500, default 100.
 * next   the savedAt to ask for next when this page was full, else null. The
 *        row at that exact millisecond comes back once more: key on mediaId.
 *
 * Her number is never here, only phoneKey: the SHA-256 of "p:" + her last 10
 * digits (lib/journey-store hashKey), the key every other table uses.
 *
 * Auth: x-admin-key, as /api/admin/save-report.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { listReports, REPORTS_PAGE_DEFAULT, REPORTS_PAGE_MAX } from "@/lib/report-save";

export const dynamic = "force-dynamic";

/** A whole number at least 0, or null when the value is there but is not one. */
function wholeParam(raw: string | null, fallback: number): number | null {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized", hint: "The admin key is missing or wrong." }, { status: 401 });
  }

  const q = req.nextUrl.searchParams;
  const since = wholeParam(q.get("since"), 0);
  const limitRaw = wholeParam(q.get("limit"), REPORTS_PAGE_DEFAULT);
  if (since == null || limitRaw == null) {
    return NextResponse.json(
      { error: "bad_query", hint: `since is epoch milliseconds; limit is 1 to ${REPORTS_PAGE_MAX}.` },
      { status: 400 },
    );
  }
  const limit = Math.min(REPORTS_PAGE_MAX, Math.max(1, limitRaw));

  let rows;
  try {
    rows = await listReports({ since, limit });
  } catch (err) {
    console.error("[reports] D1 read failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "read_failed", hint: "The report index could not be read. Try again." }, { status: 502 });
  }
  if (!rows) {
    return NextResponse.json(
      { error: "no_ledger", hint: "The report index is in D1, which only the Cloudflare worker has." },
      { status: 503 },
    );
  }
  const next = rows.length === limit ? rows[rows.length - 1].savedAt : null;
  return NextResponse.json({ rows, next });
}
