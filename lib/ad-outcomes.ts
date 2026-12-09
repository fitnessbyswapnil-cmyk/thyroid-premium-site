/**
 * lib/ad-outcomes.ts: each ad's spend beside what the ad brought. PURE.
 *
 * Two halves, each from its one source, joined here and nowhere else:
 *
 *  - WHAT THE AD BROUGHT is lib/metrics outcomesByAd: leads, bookings, held
 *    calls, clients and revenue by "UTM Content", from the same dataset and
 *    the same rules as every tile on the desk. /api/admin/metrics sends it,
 *    for the two windows below.
 *  - WHAT THE AD COST is the per-ad spend the hourly refresh stores in D1
 *    (lib/ads-cache). /api/admin/creative-outcomes and /api/admin/ads send it.
 *
 * The by-ad table used to read the Leads sheet a second time, for all time,
 * and set that beside 90 days of spend. Now both halves cover the same days,
 * and the sheet is read once, by the metrics dataset.
 *
 * The verdict (lib/ad-verdict.ts) is worked out here from the joined row, so
 * the screen prints it and decides nothing.
 *
 * Type-only import from lib/metrics, and lib/ad-verdict imports nothing, so
 * the desk screen and `node --test` both load this file.
 */
import type { AdOutcome } from "./metrics.ts";
import { adVerdict, type AdVerdict } from "./ad-verdict.ts";

/**
 * The windows the by-ad numbers exist for, in days. These are the two per-ad
 * spend snapshots the hourly refresh keeps (ads_14d and ads_90d): a third
 * window would have outcomes and no spend to set beside them.
 */
export const AD_WINDOW_DAYS = [14, 90] as const;
export type AdWindowDays = (typeof AD_WINDOW_DAYS)[number];

/** `?days=` as one of the windows. Anything that is not 14 is the 90-day table. */
export function adWindowDays(raw: string | number | null | undefined): AdWindowDays {
  return Number(raw) === 14 ? 14 : 90;
}

/** One ad's spend, as the cache holds it. */
export type AdSpend = { adId: string; adName: string; spend: number };

const clean = (v: unknown) => String(v ?? "").trim();

/**
 * Does this "UTM Content" name this ad? The ad's Meta id exactly, or its name
 * whatever the case. The ad links carry the name; a few older ones the id.
 * An empty value names no ad.
 */
export function namesAd(utmContent: string, ad: { adId: string; adName: string }): boolean {
  const key = clean(utmContent);
  if (!key) return false;
  const id = clean(ad.adId);
  const name = clean(ad.adName);
  return (id !== "" && key === id) || (name !== "" && key.toLowerCase() === name.toLowerCase());
}

const NO_OUTCOME: Omit<AdOutcome, "key"> = { leads: 0, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0 };

/** What this ad brought: the outcome row its id or name matches, or all zeros. */
export function outcomeForAd(outcomes: readonly AdOutcome[], ad: { adId: string; adName: string }): AdOutcome {
  return outcomes.find((o) => namesAd(o.key, ad)) ?? { key: "", ...NO_OUTCOME };
}

/**
 * Of the ad's calls whose time has passed, the share with an outcome marked.
 * null when it has none yet: there is nothing to mark (lib/ad-verdict).
 */
export function outcomeCoverage(o: Pick<AdOutcome, "pastCalls" | "markedCalls">): number | null {
  return o.pastCalls > 0 ? o.markedCalls / o.pastCalls : null;
}

/** The label for the women whose rows name no ad. */
export const NO_AD_LABEL = "(no utm_content)";

export type AdTableRow = {
  /** What the screen prints: "Ad name (ad id)", the UTM Content, or NO_AD_LABEL. */
  creative: string;
  /** The UTM Content the outcomes were grouped by. "" for an ad with spend and no woman, and for NO_AD_LABEL. */
  key: string;
  spend: number;
  leads: number;
  booked: number;
  held: number;
  clients: number;
  revenue: number;
  costPerBooking: number | null;
  costPerHeld: number | null;
  costPerClient: number | null;
};

/**
 * The by-ad table: one row per UTM Content that brought anyone, one more per
 * ad that spent and brought no one, largest spend first. An ad's spend lands
 * on the row its id or name matches (namesAd); two ads that share a name
 * share a row.
 */
export function adTable(outcomes: readonly AdOutcome[], ads: readonly AdSpend[]): AdTableRow[] {
  type Row = Omit<AdTableRow, "costPerBooking" | "costPerHeld" | "costPerClient">;
  const rows: Row[] = outcomes.map((o) => ({
    creative: o.key || NO_AD_LABEL,
    key: o.key,
    spend: 0,
    leads: o.leads,
    booked: o.booked,
    held: o.held,
    clients: o.clients,
    revenue: o.revenue,
  }));
  // Ads that matched no outcome row, by their own id (else name), so a second
  // snapshot line for the same ad adds to the first.
  const spendOnly = new Map<string, Row>();
  for (const ad of ads) {
    const id = clean(ad.adId);
    const name = clean(ad.adName);
    const spend = Number.isFinite(ad.spend) ? ad.spend : 0;
    const label = name && id ? `${name} (${id})` : name || id;
    const hit = rows.find((r) => namesAd(r.key, ad));
    if (hit) {
      hit.spend += spend;
      // A row keyed by the bare id reads better with the ad's name beside it.
      if (hit.creative === id && name) hit.creative = label;
      continue;
    }
    const own = id || name;
    if (!own) continue;
    const e = spendOnly.get(own) ?? { creative: label, key: "", spend: 0, leads: 0, booked: 0, held: 0, clients: 0, revenue: 0 };
    e.spend += spend;
    spendOnly.set(own, e);
  }
  return [...rows, ...spendOnly.values()]
    .map((r) => ({
      ...r,
      costPerBooking: r.booked ? r.spend / r.booked : null,
      costPerHeld: r.held ? r.spend / r.held : null,
      costPerClient: r.clients ? r.spend / r.clients : null,
    }))
    .sort((a, b) => b.spend - a.spend);
}

/** One ad from the delivery feed, with what the verdict needs from it. */
export type AdDelivery = AdSpend & { impressions?: number; linkClicks?: number; frequency?: number };

export type JudgedAd = {
  leads: number;
  booked: number;
  held: number;
  /** Link click-through rate in percent; 0 when the ad has no impressions. */
  ctr: number;
  costPerLead: number | null;
  costPerBooking: number | null;
  costPerHeld: number | null;
  verdict: AdVerdict;
};

/**
 * One ad's line in the verdict table: what it brought in the window, what
 * each of those cost, and the verdict (lib/ad-verdict).
 */
export function judgeAd(ad: AdDelivery, outcomes: readonly AdOutcome[]): JudgedAd {
  const o = outcomeForAd(outcomes, ad);
  const impressions = ad.impressions ?? 0;
  const ctr = impressions > 0 ? ((ad.linkClicks ?? 0) / impressions) * 100 : 0;
  return {
    leads: o.leads,
    booked: o.booked,
    held: o.held,
    ctr,
    costPerLead: o.leads > 0 ? ad.spend / o.leads : null,
    costPerBooking: o.booked > 0 ? ad.spend / o.booked : null,
    costPerHeld: o.held > 0 ? ad.spend / o.held : null,
    verdict: adVerdict({
      spend: ad.spend,
      booked: o.booked,
      held: o.held,
      coverage: outcomeCoverage(o),
      ctr,
      frequency: ad.frequency ?? 0,
    }),
  };
}
