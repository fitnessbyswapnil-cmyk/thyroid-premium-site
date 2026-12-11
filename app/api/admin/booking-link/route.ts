/**
 * GET /api/admin/booking-link?uid=<bookingUid>&phone=<her phone>&name=<her name>
 *
 * For the "Before our call" snapshot (/admin/snapshot): reads her one booking
 * from Cal.com and returns its start and Google Meet link, with whether the
 * booking is hers (lib/call-snapshot bookingIsHers: her phone is one the
 * booker gave and the first names match). The link is returned only when it
 * is hers.
 *
 *   200 { ok: true, startMs, meetUrl, check: { phone, name } }
 *   200 { ok: false, reason, check? }   no booking, no link, or not hers
 *   401                                 wrong or missing key (owner key only)
 *
 * It reads one booking and changes nothing. No message is sent.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { readCalBookingByUid } from "@/lib/waiting-nudge";
import { isGoogleMeetUrl, phoneKey } from "@/lib/reminder-plan";
import { bookingIsHers } from "@/lib/call-snapshot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const uid = (q.get("uid") ?? "").trim();
  const name = (q.get("name") ?? "").trim();
  const phone = (q.get("phone") ?? "").trim();
  const b = await readCalBookingByUid({ apiKey: process.env.CAL_API_KEY, uid });
  if (b === null) return NextResponse.json({ ok: false, reason: "Cal.com could not be read. Try again in a minute." });
  if (b === "not_found") return NextResponse.json({ ok: false, reason: "Cal.com has no booking with this id." });
  if (b.status === "cancelled" || b.status === "rejected") return NextResponse.json({ ok: false, reason: "This booking is cancelled." });
  const check = bookingIsHers({ name, phoneKey: phoneKey(phone) }, { name: b.name, phones: b.phones });
  if (!check.ok) return NextResponse.json({ ok: false, reason: "This booking's name or phone does not match her. No link was used.", check: { phone: check.phone, name: check.name } });
  if (!isGoogleMeetUrl(b.meetUrl)) return NextResponse.json({ ok: false, reason: "Her booking has no Google Meet link yet.", check: { phone: true, name: true } });
  return NextResponse.json({ ok: true, startMs: b.startMs, meetUrl: b.meetUrl, check: { phone: true, name: true } });
}
