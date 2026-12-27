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
 *   sinceChange  the same counts from the date he set (lib/numbers-since),
 *              or null when none is set; left out when the date cannot be read
 *   health     the desk's one dot, green or red with the reason
 *              (lib/health-alerts), and since when each red check has been red
 *
 * Reads: the dataset loadJourneys keeps for a minute (Leads sheet, Cal.com,
 * Calls, Messages), the saved date, the ad cache (one D1 batch: 30 days,
 * or every cached day when a date is set), two Leads columns by header
 * name (row 1, then one batchGet) for profession, and for the dot one D1
 * batch, the WhatsApp statuses, the stored check states and the Fathom check.
 * Nothing per woman, nothing sent, nothing written. A part that cannot be read
 * costs its own figures, not the page.
 *
 * POST { changeDate: "yyyy-mm-dd" | null } saves or removes that date, and
 * nothing else -> 200 { ok: true, changeDate }
 *   400 { error: "bad_json" | "bad_date" }   503 { error: "no_database" }   502 { error: "save_failed" }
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
import { NUMBERS_WINDOWS, PROFESSION_HEADERS, numbersOf, professionByRowOf, sinceChangeOf, weeklyFitOf, type NumbersResponse } from "@/lib/numbers";
import { parseChangeDate, readChangeDate, saveChangeDate } from "@/lib/numbers-since";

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
    const windowStart = isoDate(now - Math.max(...NUMBERS_WINDOWS) * DAY_MS);
    const changeDateP = readChangeDate().catch((e) => { swallow("change date")(e); return undefined; });
    // With a date set, every cached day is read: sinceChangeOf also says when the cache starts after the date.
    const adsP = changeDateP.then((date) => readAdsCache(date ? null : windowStart)).catch(swallow("ad cache"));
    const professionP = (async () => {
      const { sheets, sheetId } = await getSheetsClient();
      return readLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, names: [...PROFESSION_HEADERS] });
    })().catch(swallow("profession columns"));

    const healthP = adsP.then((ads) => healthOf(now, ads));

    const [{ loaded, journeys }, changeDate, ads, professionRead, health] = await Promise.all([loadJourneys({ now }), changeDateP, adsP, professionP, healthP]);
    const daily = ads?.daily ?? null;
    const professionByRow = professionRead ? professionByRowOf(professionRead) : new Map<number, string>();

    const body: NumbersResponse = {
      generatedAt: new Date(now).toISOString(),
      windows: numbersOf({
        data: loaded.data,
        journeys,
        now,
        daily,
        professionOfRow: (row) => professionByRow.get(row) ?? "",
      }),
      weeklyFit: weeklyFitOf(journeys, now),
      sinceChange: changeDate ? sinceChangeOf({ data: loaded.data, journeys, now, daily, date: changeDate }) : changeDate === undefined ? undefined : null,
      spendAsOf: ads?.asOf ?? null,
      health,
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[numbers] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "numbers_failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const reply = (status: number, body: Record<string, unknown>) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (!checkAdminKey(req)) return reply(401, { error: "unauthorized" });

  let body: { changeDate?: unknown } | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return reply(400, { error: "bad_json" });
  }
  const raw = body?.changeDate;
  const changeDate = parseChangeDate(raw, Date.now());
  // Only an explicit null removes the date.
  if (raw !== null && !changeDate) return reply(400, { error: "bad_date" });

  if (!(await getLedgerDb())) return reply(503, { error: "no_database" });
  try {
    await saveChangeDate(changeDate);
  } catch (err) {
    console.error("[numbers] change date not saved:", err instanceof Error ? err.message : String(err));
    return reply(502, { error: "save_failed" });
  }
  return reply(200, { ok: true, changeDate });
}
