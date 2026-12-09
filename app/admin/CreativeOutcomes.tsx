"use client";

/**
 * Cost per client by creative — the report that decides budget, not clicks.
 *
 * Rendered inside Analytics and takes its tokens, so it follows the theme. Its
 * rules used to be black at 15% and 7% — invisible on the dark panel it sat on
 * — and its note was ink at 70% opacity; now they are the system's hairline and
 * ink2.
 */
import { useEffect, useMemo, useState } from "react";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import type { AdOutcome } from "@/lib/metrics";
import { adTable, type AdSpend, type AdWindowDays } from "@/lib/ad-outcomes";

/** The window of this table: spend and outcomes both cover these days. */
const DAYS: AdWindowDays = 90;
const rupee = (n: number | null) => (n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);

/**
 * `outcomes` is /api/admin/metrics' adOutcomes: what each ad brought, by
 * window, from lib/metrics (leads, bookings, calls the Calls sheet says she
 * joined, clients, revenue). This screen fetches only what each ad cost over
 * the same days and prints lib/ad-outcomes adTable. It counts nothing itself.
 */
export default function CreativeOutcomes({ t, outcomes }: { t: Tokens; outcomes?: Record<string, AdOutcome[]> }) {
  const [ads, setAds] = useState<AdSpend[] | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    const key = readAdminKey();
    if (!key) return;
    fetch(`/api/admin/creative-outcomes?days=${DAYS}`, { headers: { "x-admin-key": key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ads?: AdSpend[]; spendNote?: string; spendAsOf?: string | null } | null) => {
        if (d?.ads) setAds(d.ads);
        const asOf = d?.spendAsOf
          ? `spend as of ${new Date(d.spendAsOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}`
          : "";
        setNote([asOf, d?.spendNote ?? ""].filter(Boolean).join(" · "));
      })
      .catch(() => {});
  }, []);
  const brought = outcomes?.[String(DAYS)];
  const rows = useMemo(() => (ads && brought ? adTable(brought, ads) : null), [ads, brought]);
  if (!rows) return null;
  return (
    <section
      style={{
        marginTop: 24,
        padding: 24,
        background: t.card,
        color: t.ink1,
        border: `1px solid ${t.hairline}`,
        borderRadius: RADIUS.card,
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`,
        fontFamily: FONT.sans,
      }}
    >
      <h2 style={{ fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, fontFamily: FONT.serif, color: t.ink1, margin: "0 0 8px" }}>Cost per client, by creative</h2>
      <p style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink2, margin: "0 0 20px", maxWidth: "75ch" }}>
        Spend per ad (last 90 days) joined to closes on UTM content. A cheap booking that never closes is the most expensive click you buy.{note ? ` — ${note}` : ""}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse", fontSize: FS.base, lineHeight: 1.4 }}>
          <thead><tr>{["Creative", "Spend", "Leads", "Booked", "Showed", "Clients", "Revenue", "₹ / booking", "₹ / client"].map((h) => (
            <th key={h} style={{ textAlign: h === "Creative" ? "left" : "right", padding: "0 12px 10px", borderBottom: `1px solid ${t.hairline}`, fontSize: FS.sm, fontWeight: 600, color: t.ink2, whiteSpace: "nowrap" }}>{h}</th>))}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.creative}>
              <td style={{ height: 48, padding: "10px 12px", borderBottom: `1px solid ${t.hairline}`, fontWeight: 500, overflowWrap: "anywhere" }}>{r.creative}</td>
              {[rupee(r.spend), r.leads, r.booked, r.held, r.clients, rupee(r.revenue), rupee(r.costPerBooking), rupee(r.costPerClient)].map((v, i) => (
                <td key={i} style={{ height: 48, textAlign: "right", padding: "10px 12px", borderBottom: `1px solid ${t.hairline}`, fontFamily: FONT.mono, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontWeight: i === 7 ? 700 : 400 }}>{v}</td>))}
            </tr>))}</tbody>
        </table>
      </div>
    </section>
  );
}
