/**
 * POST /api/admin/record-sale — the "Record an old sale" form on Pipeline.
 * Body: { phone, name, amount, paidAt }. Auth: x-admin-key.
 *
 * For a programme sale made before the dashboard was kept, for a woman who may
 * have no Leads row. It ALWAYS records only: whatever the date, it sends
 * nothing to Meta, writes nothing to the ledger and sends no WhatsApp. The
 * Meta sender is not imported here or in lib/old-sale (a test keeps it so).
 * A sale that should reach Meta is entered on her card ("Did she pay?"),
 * which posts to /api/admin/mark. DATA-01.
 *
 * Replies:
 *   200 { ok: true, meta: { status: "record_only" } }
 *   400 { error: "phone_invalid" | "name_required" | "amount_invalid" | "paid_at_required" }
 *   409 { error: "sale_already_recorded" }   her phone already has a sale; nothing written
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { OLD_SALE_REFUSAL_STATUS, parseOldSale, recordOldSale, type OldSaleRefusal } from "@/lib/old-sale";
import { RECORD_ONLY_STATUS } from "@/lib/record-only-sale";

export const dynamic = "force-dynamic";

const isRefusal = (e: string): e is OldSaleRefusal => e in OLD_SALE_REFUSAL_STATUS;

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { phone?: unknown; name?: unknown; amount?: unknown; paidAt?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const parsed = parseOldSale(body ?? {});
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: OLD_SALE_REFUSAL_STATUS[parsed.error] });

  try {
    const { sheets, sheetId } = await getSheetsClient();
    const done = await recordOldSale({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, sale: parsed.sale, nowMs: Date.now() });
    if (!done.ok) {
      if (isRefusal(done.error)) return NextResponse.json({ error: done.error }, { status: OLD_SALE_REFUSAL_STATUS[done.error] });
      // Row 1 read back too narrow to add a column safely: nothing was written, trying again is safe.
      if (done.error === "header_read_short") return NextResponse.json({ error: done.error }, { status: 503 });
      return NextResponse.json({ error: done.error }, { status: done.error === "reserved_column" ? 400 : 500 });
    }
    // No name, no number in the log: the action and nothing else.
    console.log(`[admin/record-sale] old sale recorded only (${done.action})`);
    return NextResponse.json({ ok: true, meta: { status: RECORD_ONLY_STATUS } });
  } catch (err) {
    console.error("[admin/record-sale]", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  }
}
