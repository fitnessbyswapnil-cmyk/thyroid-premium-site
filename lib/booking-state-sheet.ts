/**
 * SERVER ONLY. The production binding of lib/booking-state: the real Sheets
 * client (getSheetsClient, which passes googleClientOptions), the D1 ledger
 * and the WhatsApp sender. Used by app/api/cal-webhook inside after().
 *
 * Kept apart from lib/booking-state.ts for the same reason as
 * lib/booking-lead-score-sheet.ts: the admin helpers import next/server, which
 * `node --test` cannot load, and the logic must stay testable without it.
 */
import { getSheetsClient } from "@/app/api/admin/_lib";
import { getLedgerDb } from "@/lib/ledger";
import { sendBookingConfirmedSlot } from "@/lib/whatsapp";
import { runBookingState, type BookingTrigger, type CalBookingPayload } from "./booking-state.ts";

/** Never throws: it runs in after(), where a throw is logged by nobody. */
export async function applyBookingState(trigger: BookingTrigger, payload: CalBookingPayload | undefined): Promise<void> {
  try {
    await runBookingState(trigger, payload, {
      sheets: getSheetsClient,
      db: getLedgerDb,
      send: sendBookingConfirmedSlot,
    });
  } catch (err) {
    console.error(`[booking-state] ${trigger} threw (swallowed):`, err instanceof Error ? err.message : String(err));
  }
}
