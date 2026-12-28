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
import { readFlags } from "@/lib/automation-flags";
import { sendBookingCancelled, sendBookingConfirmedSlot, sendBookingRescheduled } from "@/lib/whatsapp";
import { meetUrlFor, readUpcomingCalBookings } from "@/lib/precall-story";
import { bookingAlertKey, sendOwnerAlert } from "@/lib/owner-alert";
import { hasOtherLiveBooking, runBookingState, type BookingTrigger, type CalBookingPayload } from "./booking-state.ts";

/** Never throws: it runs in after(), where a throw is logged by nobody. */
export async function applyBookingState(trigger: BookingTrigger, payload: CalBookingPayload | undefined): Promise<void> {
  try {
    await runBookingState(trigger, payload, {
      sheets: getSheetsClient,
      db: getLedgerDb,
      send: sendBookingConfirmedSlot,
      sendRescheduled: sendBookingRescheduled,
      // Only when the webhook carried no Meet link: the same Cal.com read and
      // match (her phone, this slot) the 1-hour reminder uses.
      readMeetUrl: async (phone, startMs) =>
        meetUrlFor(await readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY }), phone, startMs),
      sendCancelled: sendBookingCancelled,
      cancelPageApproved: async () => (await readFlags()).cancel_page_template_approved,
      // After a cancel: does she still have another live booking on Cal.com?
      // null when Cal.com cannot be read, and the message then goes.
      hasLiveBooking: async (phones, cancelledUid) => {
        const bookings = await readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY });
        return bookings ? hasOtherLiveBooking(bookings, phones, cancelledUid, Date.now()) : null;
      },
      // To the owner's own number only, behind its switch (lib/owner-alert).
      ownerAlert: (reason, booker) =>
        sendOwnerAlert(
          reason,
          { name: booker.name, email: booker.email, phone: booker.phone },
          { dedupeKey: bookingAlertKey(booker.uid, reason), startMs: booker.startMs },
        ),
    });
  } catch (err) {
    console.error(`[booking-state] ${trigger} threw (swallowed):`, err instanceof Error ? err.message : String(err));
  }
}
