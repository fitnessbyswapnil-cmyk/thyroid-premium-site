/**
 * GET /api/admin/onboarding/prefill?phone=9876543210
 *
 * Everything the Letters tab can fill in for one client before he types:
 *  - from her quiz row(s) on the Leads tab: name, phone, email, city, and the
 *    "Your starting point" answers (lib/onboarding-letter quizClient and
 *    quizStartingPoint, read by header name);
 *  - every payment reference stored against her: the Leads "Payment Ref" cell
 *    and the D1 `payments` rows for her lead ids;
 *  - each of those references checked live with Cashfree (read-only), which
 *    supplies the confirmed amount and date, and her email when the quiz had
 *    none.
 *
 *   200 { found, client, startingPoint, payments[], checks{ref: code}, feeHint }
 *   400 { error: "phone_required" }   401 unauthorized
 *
 * Her rows are merged oldest to newest, newest non-empty value per column, the
 * same way /api/admin/lead does. Nothing about her is logged.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { lookupCashfreeRefs, splitRefs } from "@/lib/cashfree-lookup";
import { quizClient, quizStartingPoint, type LetterPayment } from "@/lib/onboarding-letter";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A paid_at in ms as her calendar date in India, YYYY-MM-DD. */
function istDay(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

/** "₹40,000" / "40000.00" / "40,000 INR" → 40000; anything unreadable → 0. */
function amountOf(cell: string): number {
  const n = Number(String(cell ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const phone = (req.nextUrl.searchParams.get("phone") ?? "").replace(/\D/g, "").slice(-10);
  if (phone.length !== 10) return NextResponse.json({ error: "phone_required" }, { status: 400 });

  const { sheets, sheetId } = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: SHEET_NAME });
  const all = (res.data.values as string[][]) ?? [];
  const header = (all[0] ?? []).map((h) => String(h ?? "").trim());
  const col = (name: string) => header.indexOf(name);
  const phoneCol = col("Phone") >= 0 ? col("Phone") : 3;
  const idCol = col("Lead ID") >= 0 ? col("Lead ID") : 1;

  const merged: string[] = [];
  const leadIds = new Set<string>();
  for (let i = 1; i < all.length; i++) {
    const row = all[i] ?? [];
    if (String(row[phoneCol] ?? "").replace(/\D/g, "").slice(-10) !== phone) continue;
    const id = String(row[idCol] ?? "").trim();
    if (id) leadIds.add(id);
    for (let c = 0; c < row.length; c++) {
      const v = String(row[c] ?? "").trim();
      if (v !== "") merged[c] = v;
    }
  }
  const fields: Record<string, string> = {};
  header.forEach((h, i) => {
    const v = String(merged[i] ?? "").trim();
    if (h && v && !(h in fields)) fields[h] = v;
  });
  const found = leadIds.size > 0 || Object.keys(fields).length > 0;

  // Payments the site recorded: per-payment amounts and times live in D1,
  // keyed by lead id; the sheet holds the list of references.
  const site = new Map<string, LetterPayment>();
  const db = await getLedgerDb();
  if (db && leadIds.size > 0) {
    const ids = [...leadIds].slice(0, 20);
    const q = `SELECT order_ref, amount, paid_at FROM payments WHERE status = 'paid' AND lead_id IN (${ids.map(() => "?").join(",")})`;
    const rows = await db.prepare(q).bind(...ids).all<{ order_ref: string; amount: number; paid_at: number }>();
    for (const r of rows.results ?? []) {
      site.set(r.order_ref, { ref: r.order_ref, date: istDay(Number(r.paid_at)), amount: Math.round(Number(r.amount) || 0), source: "site", checked: false });
    }
  }
  for (const ref of splitRefs(fields["Payment Ref"] ?? "")) {
    if (!site.has(ref)) site.set(ref, { ref, date: "", amount: 0, source: "site", checked: false });
  }

  const checks: Record<string, string> = {};
  let cashfreeEmail = "";
  const refs = [...site.keys()];
  if (refs.length > 0) {
    const results = await lookupCashfreeRefs(refs, {
      appId: process.env.CASHFREE_APP_ID,
      secret: process.env.CASHFREE_SECRET_KEY,
    });
    for (const r of results) {
      if (r.ok) {
        checks[r.found.ref] = r.found.paid ? "ok" : "not_paid";
        if (r.found.paid) {
          site.set(r.found.ref, { ref: r.found.ref, date: r.found.date, amount: Math.round(r.found.amount), source: "cashfree", checked: true });
          if (!cashfreeEmail && r.found.email) cashfreeEmail = r.found.email;
        }
      } else {
        checks[r.ref] = r.code;
      }
    }
  }

  const client = quizClient(fields);
  if (!client.phone) client.phone = phone;
  if (!client.email && cashfreeEmail) client.email = cashfreeEmail;

  return NextResponse.json({
    found,
    client,
    startingPoint: quizStartingPoint(fields),
    payments: [...site.values()].sort((a, b) => (a.date || "9").localeCompare(b.date || "9")),
    checks,
    feeHint: amountOf(fields["Programme Value"] ?? ""),
  });
}
