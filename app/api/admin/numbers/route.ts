/**
 * GET /api/admin/numbers — the Numbers tab, for 7 and 30 days (lib/numbers):
 *
 *   funnel     Leads → Booked → Confirmed → Showed → Paid
 *   costs      cost per booked call, cost per client (Today's rule)
 *   creatives  which ad brought clients, clients first
 *   whoPays    paying clients by city, age band, profession, who decides,
 *              and days from first row to payment
 *   weeklyFit  women who finished the quiz in the last 7 days and the 7 before,
 *              and how many are ideal clients (lib/ideal-client)
 *   health     the desk's one dot, green or red with the reason
 *              (lib/health-alerts), and since when each red check has been red
 *
 * Reads: the dataset loadJourneys keeps for a minute (Leads sheet, Cal.com,
 * Calls, Messages), the ad cache (one D1 batch), two Leads columns by header
 * name (row 1, then one batchGet) for profession, and for the dot one D1
 * batch, the WhatsApp statuses, the stored check states and the Fathom check.
 * Nothing per woman, nothing sent, nothing written. A part that cannot be read
 * costs its own figures, not the page.
 *
 * Auth: x-admin-key (checkAdminKey). Not a DUET_ROUTES path, so the owner key only.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { loadJourneys } from "@/lib/journey-source";
import { isoDate, readAdsCache } from "@/lib/ads-cache";
import { readLeadsColumns } from "@/lib/leads-columns";
import { getLedgerDb } from "@/lib/ledger";
import { readStatuses } from "@/lib/wa-status";
import { fathomHealth } from "@/lib/fathom-health";
import {
  healthDot, healthReport, readHealthAlertInputs, readHealthHeartbeats, waFailureRateOf,
  type AdsCacheView, type HealthReport,
} from "@/lib/health-alerts";
import { NUMBERS_WINDOWS, PROFESSION_HEADERS, numbersOf, professionByRowOf, weeklyFitOf, type NumbersResponse } from "@/lib/numbers";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;

const swallow = (what: string) => (e: unknown) => {
  console.error(`[numbers] ${what} read failed (swallowed):`, e instanceof Error ? e.message : String(e));
  return null;
};

async function healthOf(now: number, ads: AdsCacheView | null): Promise<HealthReport> {
  const db = await getLedgerDb().catch(swallow("ledger"));
  const [inputs, stored] = await Promise.all([
    readHealthAlertInputs({
      db,
      now,
      ads,
      fathomHealth,
      waFailureRate: async (t) => waFailureRateOf(await readStatuses(t - DAY_MS, { db: async () => db }), t),
    }),
    readHealthHeartbeats(db),
  ]);
  return healthReport(healthDot(inputs, now), stored, inputs.pollLastRunAt);
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const now = Date.now();
    const adsP = readAdsCache(isoDate(now - Math.max(...NUMBERS_WINDOWS) * DAY_MS)).catch(swallow("ad cache"));
    const professionP = (async () => {
      const { sheets, sheetId } = await getSheetsClient();
      return readLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, names: [...PROFESSION_HEADERS] });
    })().catch(swallow("profession columns"));

    const healthP = adsP.then((ads) => healthOf(now, ads));

    const [{ loaded, journeys }, ads, professionRead, health] = await Promise.all([loadJourneys({ now }), adsP, professionP, healthP]);
    const professionByRow = professionRead ? professionByRowOf(professionRead) : new Map<number, string>();

    const body: NumbersResponse = {
      generatedAt: new Date(now).toISOString(),
      windows: numbersOf({
        data: loaded.data,
        journeys,
        now,
        daily: ads?.daily ?? null,
        professionOfRow: (row) => professionByRow.get(row) ?? "",
      }),
      weeklyFit: weeklyFitOf(journeys, now),
      spendAsOf: ads?.asOf ?? null,
      health,
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[numbers] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "numbers_failed" }, { status: 500 });
  }
}
