"use client";

/**
 * The client side of the one metrics layer.
 *
 * Every tab reads its business numbers through this hook, from
 * /api/admin/metrics, and never computes them. The date range is shared too:
 * choosing "30 days" on one tab moves every tab, so Today, Pipeline and
 * Analytics always show the same window — two tabs on different windows was
 * half of why the same business looked like two different ones.
 */
import { useCallback, useEffect, useState } from "react";
import type { Summary, ChecklistSummary, HiddenAsTest, AdOutcome } from "@/lib/metrics";
import type { FunnelStep, NeedsAction, PipelineCounts } from "@/lib/journey";

export type MetricsPayload = {
  days: number;
  summary: Summary;
  /**
   * Everything the test rule leaves out of every number, all time. `bookings`
   * can be larger than the booking lines in `rows`: his own bookings removed
   * while Cal.com is read are counted and cannot be listed.
   */
  hiddenAsTest: HiddenAsTest;
  month: { revenue: number; won: number };
  allTime: { won: number; attended: number; revenue: number };
  /**
   * Who joined a call, from the Calls sheet, all time. `byRow`: Leads-sheet
   * row number to "Y" (joined) or "N" (recorded as not joined); a row with no
   * entry has no recorded outcome.
   */
  attendance: { byRow: Record<string, "Y" | "N"> };
  /**
   * What each ad brought, by the UTM Content on her rows ("" when they name
   * none): leads, bookings, held calls, clients and revenue. Keyed by the
   * window in days, "14" and "90" (lib/ad-outcomes AD_WINDOW_DAYS), which are
   * the two windows the per-ad spend exists for. Not the chosen range.
   */
  adOutcomes: Record<string, AdOutcome[]>;
  checklist: ChecklistSummary;
  /** Per woman: funnel by furthest stage, pipeline/nurture, the one action list. */
  journey: {
    funnel: FunnelStep[];
    pipeline: PipelineCounts;
    needsAction: NeedsAction;
    rules: { overdueAfterMin: number; nurtureAfterDays: number };
  };
  sources: { leadRows: number; bookings: number; calls: number; bookingsError: string; loadedAt: string };
  generatedAt: string;
};

const RANGE_STORE = "admin_range_days";
const RANGE_EVENT = "admin-range-changed";
export const RANGE_CHOICES = [7, 14, 30, 90, 0] as const;
export const rangeLabel = (d: number) => (d === 0 ? "All" : `${d}d`);

function readRange(): number {
  try {
    const v = Number(localStorage.getItem(RANGE_STORE));
    return (RANGE_CHOICES as readonly number[]).includes(v) ? v : 14;
  } catch {
    return 14;
  }
}

/** The shared date range. Setting it on any tab updates all of them. */
export function useRange(): [number, (d: number) => void] {
  // Start at the stored range, not 14-then-stored: starting at 14 made every
  // tab fetch twice on load (days=14, then days=7), and on Workers each extra
  // request can land on a cold isolate that burns ~1.5 s of CPU booting.
  const [days, setDays] = useState(() => (typeof window === "undefined" ? 14 : readRange()));
  useEffect(() => {
    const sync = () => setDays(readRange());
    sync();
    window.addEventListener(RANGE_EVENT, sync);
    return () => window.removeEventListener(RANGE_EVENT, sync);
  }, []);
  const set = useCallback((d: number) => {
    try {
      localStorage.setItem(RANGE_STORE, String(d));
    } catch {
      /* storage blocked: this tab still moves */
    }
    setDays(d);
    window.dispatchEvent(new Event(RANGE_EVENT));
  }, []);
  return [days, set];
}

export function useMetrics(adminKey: string | null, days: number) {
  const [data, setData] = useState<MetricsPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (fresh = false) => {
    if (!adminKey) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/metrics?days=${days}${fresh ? "&fresh=1" : ""}`, {
        headers: { "x-admin-key": adminKey },
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `metrics ${res.status}`);
      setData(json as MetricsPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [adminKey, days]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return { data, error, loading, reload: load };
}

export const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
export const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
