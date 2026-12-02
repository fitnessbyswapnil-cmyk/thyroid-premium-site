/**
 * SERVER ONLY. The production binding of lib/ideal-client-stamp: the real
 * Sheets client (getSheetsClient, which passes googleClientOptions). Used by
 * app/api/cal-webhook inside after(), only when the booking is ideal.
 *
 * Kept apart for the same reason as lib/booking-state-sheet.ts: the admin
 * helpers import next/server, which `node --test` cannot load.
 */
import { getSheetsClient } from "@/app/api/admin/_lib";
import { SHEET_NAME } from "@/lib/lead-sheet";
import { stampIdealClient, type StampOutcome } from "./ideal-client-stamp.ts";

/** Never throws. */
export async function stampIdealClientOnSheet(rows: readonly number[] | undefined, atIso: string): Promise<StampOutcome> {
  try {
    const { sheets, sheetId } = await getSheetsClient();
    return await stampIdealClient({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME }, rows, atIso);
  } catch (err) {
    console.error("[ideal-client] stamp could not reach the sheet (swallowed):", err instanceof Error ? err.message : String(err));
    return "failed";
  }
}
