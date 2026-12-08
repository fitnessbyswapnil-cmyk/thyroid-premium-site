/**
 * GET /api/admin/health — send-health numbers for the desk (TRK-08).
 *
 *   meta      server events in the last 24 hours: sent, waiting for the retry
 *             cron (`failed`), given up (`dead`), and the age of the oldest
 *             waiting one in minutes.
 *   schedule  calls booked in the last 24 hours against the Schedule events
 *             recorded as sent: bookings, scheduleSent, missing.
 *   lines     the same as the sentences the nightly owner message prints.
 *
 * COUNTS ONLY: no name, phone, email, lead id, event id, booking uid or error
 * text is in the answer (lib/meta-health.ts healthSnapshot). A part that could
 * not be read is null, never zero.
 *
 * Read-only. It sends nothing to Meta and writes nothing. One Cal.com read
 * (the 50 most recently made bookings) and two D1 reads.
 *
 * Auth: x-admin-key (checkAdminKey). Answers 503 off Cloudflare, where there
 * is no LEDGER binding.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { fetchBookings } from "@/lib/cal-bookings";
import { healthLines, healthSnapshot, type CoverageBooking } from "@/lib/meta-health";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = await getLedgerDb();
  if (!db) {
    return NextResponse.json(
      { ok: false, error: "No LEDGER binding on this host. The ledger exists only on the Cloudflare worker." },
      { status: 503 },
    );
  }

  // Newest-made first, so one page holds the whole last day (this account
  // books a handful of calls a day). A failed read is a null, not an empty
  // list: "no bookings" and "could not read Cal.com" must not look alike. The
  // read's own error text stays in the worker log.
  const cal = await fetchBookings(50);
  if (cal.error) console.warn("[admin/health] Cal.com bookings not read; coverage left out");
  const bookings: CoverageBooking[] | null = cal.error
    ? null
    : cal.bookings.map((b) => ({
        uid: b.uid,
        createdAt: b.createdAt,
        name: b.name,
        email: b.email,
        phone: b.phone,
        rescheduledFromUid: b.rescheduledFromUid,
      }));

  const snapshot = await healthSnapshot({ db, bookings, nowMs: Date.now() });
  return NextResponse.json(
    { ok: true, ...snapshot, lines: healthLines(snapshot) },
    { headers: { "cache-control": "no-store" } },
  );
}
