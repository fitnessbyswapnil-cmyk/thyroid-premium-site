/**
 * lib/metrics-leads.ts — PURE. The Leads tab as the records lib/metrics
 * computes from.
 *
 * lib/metrics-source.ts loads the tab through lib/leads-read.ts readLeads and
 * hands the table here. Every column, the row's time included, is found by its
 * title; nothing is read by position. Kept apart from metrics-source so it
 * runs under `node --test` with no Sheets client.
 */
import { cellAt, type LeadsTable } from "./leads-table.ts";
import type { LeadRecord } from "./metrics.ts";

/** "₹15,000.00", "15,000", "15000" → 15000. Blank or no digits → null. */
export const amountOf = (v: string): number | null => {
  const cleaned = String(v ?? "").replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

export function leadRecordsFrom(table: LeadsTable): LeadRecord[] {
  const col = table.col;
  const C = {
    createdAt: col("Timestamp"), leadId: col("Lead ID"),
    name: col("Name"), phone: col("Phone"), email: col("Email"),
    paid: col("Paid"), paidAmount: col("Paid Amount"), paidAt: col("Paid At"),
    closedAmt: col("Closed ₹"), closedAt: col("Programme Closed At"),
    programmeValue: col("Programme Value"), programmeCollected: col("Programme Collected"),
    city: col("City"),
    // The quiz score the Today queue has always used; the plain header is newer.
    score: col("Lead Score (/100)") >= 0 ? col("Lead Score (/100)") : col("Lead Score"),
  };
  const out: LeadRecord[] = [];
  for (const { row, cells } of table.rows) {
    const createdAt = cellAt(cells, C.createdAt);
    if (!createdAt && !cellAt(cells, C.phone) && !cellAt(cells, C.email)) continue;
    out.push({
      row,
      leadId: cellAt(cells, C.leadId),
      createdAt,
      name: cellAt(cells, C.name),
      phone: cellAt(cells, C.phone),
      email: cellAt(cells, C.email),
      paid: /^y(es)?$/i.test(cellAt(cells, C.paid)),
      paidAmount: amountOf(cellAt(cells, C.paidAmount)),
      paidAt: cellAt(cells, C.paidAt),
      closedAmt: amountOf(cellAt(cells, C.closedAmt)),
      closedAt: cellAt(cells, C.closedAt),
      programmeValue: amountOf(cellAt(cells, C.programmeValue)),
      programmeCollected: amountOf(cellAt(cells, C.programmeCollected)),
      city: cellAt(cells, C.city),
      leadScore: amountOf(cellAt(cells, C.score)),
    });
  }
  return out;
}
