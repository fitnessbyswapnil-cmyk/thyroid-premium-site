/**
 * GET /api/lead-status?leadId=dq_…
 *
 * Answers one question for the page: has this lead already chosen a slot, and
 * what does the sheet remember about her (the "not now" gate, her score)?
 *
 * Without it the resume link is stateless. A woman who booked in the browser,
 * then tapped the WhatsApp link, was offered the booking again with nothing on
 * screen saying she was already done.
 *
 * No auth: it is keyed on the lead id, and the lead id travels in WhatsApp
 * links and page URLs. So it returns only what its two callers read (see
 * lib/lead-lookup.ts): no name, no contact details and no Paid flag.
 *
 * The sheet read is reused for 60 seconds inside one worker isolate
 * (lib/timed-cache.ts), so many page loads in a minute make one read. A slot
 * she has just chosen can therefore show here up to a minute late. Nothing is
 * stored outside the isolate's memory and the answer keeps the same fields.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSheetsClient } from "../admin/_lib";
import { isLeadIdShape, leadStatusFrom } from "@/lib/lead-lookup";
import { timedCache } from "@/lib/timed-cache";

export const dynamic = "force-dynamic";

const SHEET_NAME = "Leads";

/** How long one read of the sheet is reused, per isolate. */
const SHEET_REUSE_MS = 60_000;
const leadsRows = timedCache<string[][]>(SHEET_REUSE_MS);

export async function GET(req: NextRequest) {
  const leadId = (req.nextUrl.searchParams.get("leadId") ?? "").trim();
  if (!leadId) return NextResponse.json({ error: "missing_leadId" }, { status: 400 });
  // Refused before Sheets is touched, so a junk id costs no read.
  if (!isLeadIdShape(leadId)) return NextResponse.json({ error: "invalid_leadId" }, { status: 400 });

  try {
    const all = await leadsRows.get(async () => {
      const { sheets, sheetId } = await getSheetsClient();
      // A1:DZ, not A1:BZ. The sheet is wider than 78 columns and Gate Outcome
      // sits at BZ, the last column the old range read; one inserted column
      // would have pushed it out of view and switched the "not now" gate off.
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `${SHEET_NAME}!A1:DZ`,
      });
      return (res.data.values as string[][]) ?? [];
    });
    return NextResponse.json(leadStatusFrom(all, leadId));
  } catch (err) {
    // Never block the page on this: an error reads as "unknown", and the page
    // falls back to the normal booking rather than showing a wrong state.
    console.error("[lead-status] lookup failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ found: false, booked: false });
  }
}
