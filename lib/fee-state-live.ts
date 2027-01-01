/**
 * lib/fee-state-live.ts: SERVER ONLY. The worker's own database, Leads tab,
 * Cashfree and owner alert behind lib/fee-state.ts, and how the two public
 * call-fee POST routes read a request.
 */
import { after } from "next/server";
import { getSheetsClient, SHEET_NAME } from "@/app/api/admin/_lib";
import { HOUR_MS } from "./call-fee.ts";
import { stillOpen } from "./cal-free-times.ts";
import { forgetPick, pickStanding, pickedSlot, tiePick } from "./call-pick.ts";
import { createFeeOrder, readFeeOrder } from "./fee-cashfree.ts";
import { FEE_LEAD_COLUMNS } from "./fee-lead.ts";
import type { FeeStateDeps } from "./fee-state.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import { readLeadsColumns, type LeadsColumnsRead } from "./leads-columns.ts";
import { getLedgerDb } from "./ledger.ts";
import { sendOwnerAlert } from "./owner-alert.ts";
import { within } from "./wa-optout.ts";

/** How long she waits for the sheet. */
const SHEET_LIMIT_MS = 4000;

async function readFeeLeads(): Promise<LeadsColumnsRead> {
  const { sheets, sheetId } = await getSheetsClient();
  return readLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, names: [...FEE_LEAD_COLUMNS] });
}

/** For use inside a request: an alert goes out after the answer, at most one an hour for each reason. */
export const feeStateDeps = (): FeeStateDeps => ({
  db: getLedgerDb,
  readSheet: () => within(SHEET_LIMIT_MS, readFeeLeads()),
  readOrder: (orderId) => readFeeOrder(orderId),
  createOrder: (order) => createFeeOrder(order),
  alert: (why) =>
    after(async () => {
      await sendOwnerAlert(why, null, { dedupeKey: `${why}:${Math.floor(Date.now() / HOUR_MS)}` });
    }),
  now: () => Date.now(),
  pickedSlot,
  pickStanding,
  tiePick,
  timeOpen: (slot) => stillOpen(slot, Date.now()),
  forgetPick,
});

/** A real body holds a lead id and one page address. */
const MAX_BODY_CHARS = 4096;
/** The order's body also holds the time she picked, with five UTM values and two click ids. */
export const MAX_ORDER_CHARS = 8192;

/** What a call-fee POST carries, or null when it is too large, malformed or has no lead id. */
export async function feeRequestBody(req: Request, max = MAX_BODY_CHARS): Promise<(Record<string, unknown> & { leadId: string }) | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  try {
    const raw = await req.text();
    if (raw.length > max) return null;
    const body = JSON.parse(raw) as Record<string, unknown> | null;
    return body && isLeadIdShape(body.leadId) ? { ...body, leadId: body.leadId } : null;
  } catch {
    return null;
  }
}
