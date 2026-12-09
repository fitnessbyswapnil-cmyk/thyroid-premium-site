/**
 * GET /api/admin/metrics?days=14   (days=0 → all time)
 *
 * The ONE source of business numbers for Today, Pipeline, Analytics and the
 * digest. Every figure is computed by lib/metrics from the dataset
 * lib/metrics-source loads; this route only chooses the window.
 *
 * `journey` is the per-woman layer (lib/journey): the funnel by furthest stage
 * reached, the pipeline and nurture counters, and the ONE needs-action list —
 * Pipeline, Analytics and Today all show this list and this count.
 *
 * Read-only. Sends nothing to Meta, writes nothing to the sheet.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { summarize, checklistSummary, windowFor, hiddenAsTestOf, attendanceByRow, outcomesByAd } from "@/lib/metrics";
import { AD_WINDOW_DAYS } from "@/lib/ad-outcomes";
import { loadJourneys } from "@/lib/journey-source";
import { funnelOf, OVERDUE_AFTER_MIN, NURTURE_AFTER_DAYS } from "@/lib/journey";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const raw = Number(req.nextUrl.searchParams.get("days") ?? 14);
  const days = Number.isFinite(raw) ? Math.max(0, Math.min(3650, Math.floor(raw))) : 14;
  try {
    const j = await loadJourneys({ force: req.nextUrl.searchParams.get("fresh") === "1" });
    const { data, sources } = j.loaded;
    const now = j.now;
    const summary = summarize(data, windowFor(days, now), now);
    // Month-to-date and all-time, for the few figures that are about the month
    // or the whole history rather than the chosen range (on-pace, close rate).
    const monthStart = new Date(now);
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const month = summarize(data, { from: monthStart.getTime(), to: now + 1 }, now);
    const allTime = summarize(data, windowFor(0, now), now);
    // What the test rule leaves out of every number above, row by row, so a
    // real woman caught by it can be seen (OPS-04). All time, not the window.
    const hidden = hiddenAsTestOf(data);
    const byAd = outcomesByAd(data, AD_WINDOW_DAYS.map((d) => windowFor(d, now)), now);
    return NextResponse.json({
      days,
      summary: {
        ...summary,
        excludedTestRows: {
          leads: summary.excludedTestRows.leads,
          bookings: summary.excludedTestRows.bookings + sources.ownerTestBookingsDroppedAtSource,
        },
      },
      hiddenAsTest: {
        leads: hidden.leads,
        // His own bookings that lib/cal-bookings removes while reading Cal.com
        // are counted here too. They never reach `data`, so they have no line
        // in `rows`.
        bookings: hidden.bookings + sources.ownerTestBookingsDroppedAtSource,
        rows: hidden.rows,
      },
      month: { revenue: month.revenue, won: month.won },
      allTime: { won: allTime.won, attended: allTime.attended, revenue: allTime.revenue },
      // Who joined a call, from the Calls sheet, all time, by Leads-sheet row
      // for the Analytics lead table. The one attendance record (lib/metrics
      // attendanceByRow).
      attendance: {
        byRow: Object.fromEntries(attendanceByRow(data)),
      },
      // What each ad brought (leads, bookings, held calls, clients, revenue),
      // for the two windows the per-ad spend exists for, keyed by days. Its
      // own windows, not `days`: the screens set it beside 14 and 90 days of
      // spend (lib/ad-outcomes). No extra read: the same dataset as above.
      adOutcomes: Object.fromEntries(byAd.map((rows, i) => [String(AD_WINDOW_DAYS[i]), rows])),
      checklist: checklistSummary(data.calls),
      journey: {
        funnel: funnelOf(j.journeys, windowFor(days, now)),
        pipeline: j.pipeline,
        needsAction: j.needsAction,
        rules: { overdueAfterMin: OVERDUE_AFTER_MIN, nurtureAfterDays: NURTURE_AFTER_DAYS },
      },
      sources,
      generatedAt: new Date(now).toISOString(),
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
