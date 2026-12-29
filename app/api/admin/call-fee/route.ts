/**
 * /api/admin/call-fee: the call fee on his desk (lib/fee-desk). Auth: x-admin-key.
 *
 * GET   { ok, asOf, cards, calls }
 *         cards  what needs him, oldest first, each with its words and buttons
 *         calls  the fee behind every call from a week ago on, by bookingUid
 *         503 { error: "fees_not_read", hint } when the fees cannot be read
 *
 * POST  one tap. Body, one of:
 *         { action: "waive", leadId }                          let her book without the fee
 *         { action: "he_missed" | "extend" | "refunded", orderId }
 *         { action: "ack", table: "fee" | "booking", id, kind }  the card is answered
 *         200 { ok: true }   400 { error }   404 / 409 / 503 { error, hint }
 *
 * A refund is made by him in Cashfree: "refunded" writes down that it was.
 * Nothing here moves money, sends a message, writes a sheet cell or tells Meta.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { feePhoneKey } from "@/lib/call-fee-store";
import { FEE_TAP_REFUSALS, FEES_NOT_READ, doFeeTap, feeDesk, parseFeeTap, phoneOfLead, readDeskFees, type FeePerson } from "@/lib/fee-desk";
import { readLeadsColumns } from "@/lib/leads-columns";
import { getLedgerDb } from "@/lib/ledger";

export const dynamic = "force-dynamic";

/** Every Leads row as who she is, oldest first. */
async function people(): Promise<FeePerson[]> {
  const { sheets, sheetId } = await getSheetsClient();
  const { index, rows } = await readLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, names: ["Lead ID", "Name", "Phone"] });
  const cell = (r: string[], name: string) => String(r[index[name]] ?? "").trim();
  return rows.map((r) => ({ leadId: cell(r, "Lead ID"), name: cell(r, "Name"), phone: cell(r, "Phone") }));
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const now = Date.now();
  // Without the sheet the cards still stand, with no name on them.
  const rowsP = people().catch((err) => {
    console.error("[call-fee] Leads not read:", err instanceof Error ? err.message : String(err));
    return [] as FeePerson[];
  });
  const [fees, rows] = await Promise.all([getLedgerDb().then((db) => readDeskFees(db, now)).catch(() => null), rowsP]);
  if (!fees) return NextResponse.json({ error: "fees_not_read", hint: FEES_NOT_READ }, { status: 503 });
  const desk = await feeDesk(fees, { rows: () => rows, keyOf: feePhoneKey, now });
  return NextResponse.json({ ok: true, asOf: new Date(now).toISOString(), ...desk });
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const tap = parseFeeTap(body);
  if (!tap) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const db = await getLedgerDb();
  const done = db
    ? await doFeeTap(db, tap, { phoneOf: async (leadId) => phoneOfLead(await people(), leadId), now: Date.now() })
    : { ok: false as const, error: "fee_not_saved" as const };
  if (done.ok) return NextResponse.json({ ok: true });
  const { status, hint } = FEE_TAP_REFUSALS[done.error];
  return NextResponse.json({ error: done.error, hint }, { status });
}
