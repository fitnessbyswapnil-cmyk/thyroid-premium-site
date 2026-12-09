/**
 * GET /api/admin/creative-outcomes?days=90   (x-admin-key; days is 14 or 90)
 *
 * The SPEND half of the by-ad table: what each ad cost over the window, from
 * the D1 cache the hourly /api/cron/ads-refresh keeps (lib/ads-cache; no live
 * Windsor call). Two windows exist because the refresh stores two per-ad
 * snapshots, 14 and 90 days.
 *
 * It reads no sheet. What each ad BROUGHT in the same window (leads,
 * bookings, held calls, clients, revenue) is lib/metrics outcomesByAd, sent
 * by /api/admin/metrics as `adOutcomes`, and the screen sets the two side by
 * side with lib/ad-outcomes adTable. So the by-ad numbers come from the same
 * dataset and the same rules as every tile, and this request costs one D1
 * batch where it used to read the whole Leads grid a second time (DATA-02).
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { readAdsCache } from "@/lib/ads-cache";
import { adWindowDays, type AdSpend } from "@/lib/ad-outcomes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const days = adWindowDays(req.nextUrl.searchParams.get("days"));
  // The daily rows are not used here; asking only for today's keeps the read small.
  const cache = await readAdsCache(new Date().toISOString().slice(0, 10));
  const snapshot = days === 14 ? cache?.ads ?? [] : cache?.ads90 ?? [];
  const ads: AdSpend[] = snapshot.map((a) => ({ adId: a.adId, adName: a.adName, spend: a.spend }));
  return NextResponse.json({
    days,
    ads,
    // Only the 90-day snapshot records its own fetch time; the 14-day one is
    // written by the same refresh as the daily rows.
    spendAsOf: ads.length ? (days === 14 ? cache?.asOf ?? null : cache?.ads90AsOf ?? null) : null,
    spendNote: ads.length ? "" : "no ad spend cached yet — the hourly refresh fills it",
    generatedAt: new Date().toISOString(),
  });
}
