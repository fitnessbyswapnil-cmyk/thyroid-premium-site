/**
 * SERVER ONLY. Her stored fbc, fbp and visitor id for a CallHeld that a Fathom
 * recording caused: the same Leads lookup, by her phone or email
 * (lib/click-ids), that the desk's "she attended" tap makes.
 *
 * Handed to lib/call-held as `signals: () => storedSignals(…)`, so it runs only
 * once the event is going out. It throws on a Sheets failure; the sender then
 * sends the event without them. A lookup is three outside calls: a Google
 * sign-in, the header row, and the columns it needs.
 */
import { getSheetsClient, SHEET_NAME } from "@/app/api/admin/_lib";
import { readLeadSignals, type LeadSignals } from "./click-ids.ts";

export async function storedSignals(who: { phone?: string; email?: string }): Promise<LeadSignals | null> {
  const { sheets, sheetId } = await getSheetsClient();
  return readLeadSignals({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, who: { phone: who.phone, email: who.email } });
}
