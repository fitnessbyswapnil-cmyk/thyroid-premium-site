/**
 * lib/audience-export.ts — PURE. The paying clients as a customer list for a
 * Meta Custom Audience (GET /api/admin/audience-export): one row per woman,
 * the three columns phone, email, value, and nothing else.
 *
 *  WHO    every woman with programme money (lib/metrics paymentsOf, kind
 *         "programme": ₹15,000 or more, or a sale marked on the desk), all
 *         time, test identities left out. One woman is one row however many
 *         sheet rows, bookings or payments she has (lib/metrics clusterPeople).
 *  PHONE  digits with the country code, no "+": a 10-digit number gets 91.
 *  EMAIL  trimmed and lower case. The payment flow's placeholder address, or
 *         anything that is not one plain address, is left empty.
 *  VALUE  the programme money collected from her, all time, whole rupees
 *         (lib/metrics' revenue rule).
 *  NEVER  her name, her quiz answers, her reports or anything about her
 *         health. The writer reads exactly the keys in AUDIENCE_COLUMNS, so a
 *         row carrying anything else still writes only those three.
 *
 * A woman with neither a usable phone nor an email is left out: Meta could
 * not match her.
 */
import { clusterPeople, paymentsOf, PLACEHOLDER_EMAIL, type Dataset } from "./metrics.ts";

export const AUDIENCE_COLUMNS = ["phone", "email", "value"] as const;
export type AudienceRow = { phone: string; email: string; value: number };

/** Digits with the country code, no "+"; "" when it cannot be a phone number. */
export function normalisePhone(raw: string | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : "";
}

const PLAIN_EMAIL = /^[a-z0-9][a-z0-9._%+-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** Trimmed, lower case; "" for the placeholder address or anything that is not one plain address. */
export function normaliseEmail(raw: string | undefined): string {
  const e = String(raw ?? "").trim().toLowerCase();
  return e && e !== PLACEHOLDER_EMAIL && PLAIN_EMAIL.test(e) ? e : "";
}

/** Every paying client, one row each, ordered by phone then email. */
export function audienceRows(data: Pick<Dataset, "leads" | "bookings">): AudienceRow[] {
  const people = clusterPeople(data);
  const personOf = new Map<string, (typeof people)[number]>();
  for (const p of people) for (const k of p.keys) personOf.set(k, p);

  const value = new Map<string, number>();
  for (const pay of paymentsOf(data.leads)) {
    if (pay.kind !== "programme") continue;
    const p = personOf.get(pay.person);
    if (p) value.set(p.id, (value.get(p.id) ?? 0) + (pay.amount ?? 0));
  }

  const out: AudienceRow[] = [];
  for (const p of people) {
    const v = value.get(p.id);
    if (v === undefined) continue;
    // Of the numbers on her records that end in her 10 digits, the longest
    // keeps the country code she typed (a number from abroad is not 91).
    const typed = [...p.rows.map((r) => r.phone), ...p.bookings.map((b) => b.phone)]
      .map((x) => String(x ?? "").replace(/\D/g, "").replace(/^0+/, ""))
      .filter((x) => p.phone && x.endsWith(p.phone))
      .sort((a, b) => b.length - a.length);
    const phone = normalisePhone(typed[0] ?? p.phone);
    const email = normaliseEmail(p.email);
    if (!phone && !email) continue;
    out.push({ phone, email, value: Math.round(v) });
  }
  return out.sort((a, b) => a.phone.localeCompare(b.phone) || a.email.localeCompare(b.email));
}

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The CSV: the header line, then one line per row, each holding exactly AUDIENCE_COLUMNS. */
export function audienceCsv(rows: readonly AudienceRow[]): string {
  const lines = [AUDIENCE_COLUMNS.join(","), ...rows.map((r) => AUDIENCE_COLUMNS.map((c) => cell(String(r[c] ?? ""))).join(","))];
  return `${lines.join("\n")}\n`;
}

/** "clients-2026.csv": the year in India, and no other word. */
export function audienceFileName(now: number): string {
  return `clients-${new Date(now + 330 * 60_000).getUTCFullYear()}.csv`;
}
