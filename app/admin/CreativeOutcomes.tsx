"use client";

/**
 * Cost per client by creative — the report that decides budget, not clicks.
 *
 * Rendered inside Analytics and takes its tokens, so it follows the theme. Its
 * rules used to be black at 15% and 7% — invisible on the dark panel it sat on
 * — and its note was ink at 70% opacity; now they are the system's hairline and
 * ink2.
 */
import { useEffect, useState } from "react";
import { readAdminKey } from "./adminKey";
import { FONT, type Tokens } from "./tokens";

type Row = { creative: string; key: string; spend: number; leads: number; booked: number; clients: number; revenue: number; costPerBooking: number | null; costPerClient: number | null };
const rupee = (n: number | null) => (n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);

/**
 * `attendedByAd` is /api/admin/metrics' attendance.byAd: women who joined a
 * call, from the Calls sheet, by the UTM Content that brought them. The
 * "Showed" column is that number and nothing else; a dash until it has loaded.
 */
export default function CreativeOutcomes({ t, attendedByAd }: { t: Tokens; attendedByAd?: Record<string, number> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    const key = readAdminKey();
    if (!key) return;
    fetch("/api/admin/creative-outcomes", { headers: { "x-admin-key": key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { rows?: Row[]; spendNote?: string; spendAsOf?: string | null } | null) => {
        if (d?.rows) setRows(d.rows);
        const asOf = d?.spendAsOf
          ? `spend as of ${new Date(d.spendAsOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}`
          : "";
        setNote([asOf, d?.spendNote ?? ""].filter(Boolean).join(" · "));
      })
      .catch(() => {});
  }, []);
  if (!rows) return null;
  return (
    <section style={{ marginTop: 28 }}>
      <h2 style={{ fontSize: 18, fontWeight: 500, fontFamily: FONT.serif, margin: "0 0 4px" }}>Cost per client, by creative</h2>
      <p style={{ fontSize: 13, color: t.ink2, margin: "0 0 10px" }}>
        Spend per ad (last 90 days) joined to closes on UTM content. A cheap booking that never closes is the most expensive click you buy.{note ? ` — ${note}` : ""}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead><tr>{["Creative", "Spend", "Leads", "Booked", "Showed", "Clients", "Revenue", "₹ / booking", "₹ / client"].map((h) => (
            <th key={h} style={{ textAlign: h === "Creative" ? "left" : "right", padding: "6px 8px", borderBottom: `1px solid ${t.hairline}`, fontWeight: 600 }}>{h}</th>))}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.creative}>
              <td style={{ padding: "6px 8px", borderBottom: `1px solid ${t.hairline}` }}>{r.creative}</td>
              {[rupee(r.spend), r.leads, r.booked, attendedByAd ? (r.leads > 0 ? attendedByAd[r.key] ?? 0 : 0) : "—", r.clients, rupee(r.revenue), rupee(r.costPerBooking), rupee(r.costPerClient)].map((v, i) => (
                <td key={i} style={{ textAlign: "right", padding: "6px 8px", borderBottom: `1px solid ${t.hairline}`, fontVariantNumeric: "tabular-nums", fontWeight: i === 7 ? 600 : 400 }}>{v}</td>))}
            </tr>))}</tbody>
        </table>
      </div>
    </section>
  );
}
