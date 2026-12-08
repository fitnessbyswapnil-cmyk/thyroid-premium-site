/**
 * POST /api/admin/confirm-sale — the second button on a "Confirm this sale"
 * card. Body: { orderRef, answer }. Auth: x-admin-key.
 *
 *   answer "not_a_sale"       "Not a programme sale" on a payment with a lead row
 *   answer "payment_handled"  "Done, hide this" on a payment with no lead id
 *
 * It stores his answer as one row in D1 booking_claims (uid = the Cashfree
 * order reference), so the card stays hidden. That is all it does: no sheet
 * cell, no ledger change, no WhatsApp, and no Meta sender is imported here (a
 * test keeps it so). The first button, "Yes, record the sale", does not come
 * here: it posts to /api/admin/mark like every other sale. DATA-01, OPS-02.
 *
 * Replies:
 *   200 { ok: true }
 *   400 { error: "bad_json" | "order_ref_required" | "answer_invalid" }
 *   503 { error: "not_saved" }   no database, or the write did not land; the card stays
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { parseConfirmSaleAnswer } from "@/lib/confirm-sale";
import { getLedgerDb } from "@/lib/ledger";
import { claimKind } from "@/lib/precall-story";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const parsed = parseConfirmSaleAnswer(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const stored = await claimKind(await getLedgerDb(), parsed.orderRef, parsed.answer, Date.now());
  // "duplicate" is the same answer given twice: already hidden.
  if (stored === "unclaimed") return NextResponse.json({ error: "not_saved" }, { status: 503 });
  // The answer and nothing else: no reference, no amount, no name.
  console.log(`[admin/confirm-sale] answer stored (${parsed.answer})`);
  return NextResponse.json({ ok: true });
}
