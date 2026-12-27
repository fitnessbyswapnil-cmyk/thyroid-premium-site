/**
 * GET /api/booking-access?orderId=…&leadId=…
 *
 * Answers one question for /session-booked: should this visitor see the
 * booking calendar? The page renders only what this route allows.
 *
 *   { allowed: true }                 show the calendar
 *   { allowed: false, gated: true }   her saved answers offer no call: the
 *                                     page sends her back to her score
 *   { allowed: false }                neither id was sent
 *
 * The rule lives in lib/booking-access.ts. An order id opens it with no read;
 * a lead id costs one read of six columns of the Leads tab, made fresh each
 * time, so a changed gate counts at once. No auth, like /api/lead-status, so
 * the answer never says why she was let in. The call is free, so nothing is
 * verified with Cashfree here; /api/verify-payment still does that.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSheetsClient, SHEET_NAME } from "../admin/_lib";
import { ACCESS_COLUMNS, bookingAccessVerdict, savedGateTurnsAway } from "@/lib/booking-access";
import { readLeadsColumns } from "@/lib/leads-columns";

export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

async function readAccessColumns() {
  const { sheets, sheetId } = await getSheetsClient();
  return readLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, names: [...ACCESS_COLUMNS] });
}

export async function GET(req: NextRequest) {
  const p = new URL(req.url).searchParams;
  const ids = {
    orderId: p.get("orderId") || p.get("order_id") || "",
    leadId: p.get("leadId") || "",
  };
  const { allowed } = bookingAccessVerdict(ids);
  if (allowed && (await savedGateTurnsAway(ids, readAccessColumns))) {
    return NextResponse.json({ allowed: false, gated: true }, NO_STORE);
  }
  return NextResponse.json({ allowed }, NO_STORE);
}
