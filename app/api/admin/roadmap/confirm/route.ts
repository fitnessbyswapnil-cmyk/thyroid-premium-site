/**
 * POST /api/admin/roadmap/confirm — his price for a roadmap the job held for
 * him (Aaj, Needs you: "Price for ..."), or for a call he priced on his desk.
 * Body: { bookingUid, tier, phone?, callAt?, byHand? }.
 * Auth: x-admin-key; not a DUET_ROUTES path, so the owner key only.
 *
 * It sets the price (lib/roadmap confirmRoadmapPrice) and sends nothing: the
 * next five-minute poll sends her roadmap under the same rules as any other
 * (send mode, STOP, sending hours, her window). With `byHand: true` the poll
 * never sends it: it stays on the desk as a plan to send until
 * /api/admin/roadmap/sent marks it.
 *
 * With `phone`, the call's number must be that one (last 10 digits), or no
 * price is set. With `callAt` too (when the call started, an ISO time with its
 * zone, in the last CALL_MAX_AGE_DAYS), a call that has no roadmap yet gets
 * one, unless the Calls tab has another number for that booking. A plan he
 * sends by hand, not sent yet, moves to `phone` when the Calls tab has that number.
 *
 * Replies:
 *   200 { ok: true, url, price, hasLink }        url: her page. hasLink: that price has a payment link saved
 *   400 { error: "bad_json" | "booking_uid_required" | "not_a_tier" }
 *   400 { error: "call_time_invalid" | "by_hand_invalid", hint }
 *   404 { error: "not_found" }                   no roadmap for this call
 *   409 { error: "already_sent", url, price }    it went: her page and its price
 *   409 { error: "in_flight" }                   it is going now
 *   409 { error: "phone_mismatch", hint }        the call has another number
 *   503 { error: "no_database" }
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { readCalls } from "@/lib/crm-calls";
import { getLedgerDb } from "@/lib/ledger";
import { isPriceTier, payLinkFor, readPaymentLinks } from "@/lib/payment-links";
import { BY_HAND, confirmRoadmapPrice, ensureRoadmap, moveRoadmapPhone, phoneKeyOf, readRoadmap, roadmapUrl } from "@/lib/roadmap";
import { tenDigits } from "@/lib/desk-mcp/guard";

export const dynamic = "force-dynamic";

const STATUS = { not_a_tier: 400, not_found: 404, already_sent: 409, in_flight: 409 } as const;
const CALL_MAX_AGE_DAYS = 30;

/** The call's start in ms, or null: not an ISO time with its zone, in the future, or too old. */
function callTime(v: unknown, now: number): number | null {
  const ms = typeof v === "string" && /T.*(Z|[+-]\d{2}:?\d{2})$/.test(v.trim()) ? Date.parse(v.trim()) : NaN;
  return ms <= now && ms >= now - CALL_MAX_AGE_DAYS * 86_400_000 ? ms : null;
}

/** The 10 digits the Calls tab has for this booking. "" when it has none, or cannot be read. */
async function phoneOnCalls(bookingUid: string): Promise<string> {
  try {
    return tenDigits((await readCalls()).find((c) => c.bookingUid.trim() === bookingUid)?.phone);
  } catch (err) {
    console.error("[roadmap/confirm] Calls read failed (number not checked):", err instanceof Error ? err.message : String(err));
    return "";
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { bookingUid?: unknown; tier?: unknown; phone?: unknown; callAt?: unknown; byHand?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const bookingUid = typeof body?.bookingUid === "string" ? body.bookingUid.trim() : "";
  if (!bookingUid) return NextResponse.json({ error: "booking_uid_required" }, { status: 400 });

  const now = Date.now();
  const tier = typeof body?.tier === "number" ? body.tier : NaN;
  const callAt = body?.callAt === undefined ? null : callTime(body.callAt, now);
  if (body?.callAt !== undefined && callAt === null) {
    return NextResponse.json({ error: "call_time_invalid", hint: `No price was set. The call must have started already, and at most ${CALL_MAX_AGE_DAYS} days ago.` }, { status: 400 });
  }

  if (body?.byHand !== undefined && typeof body.byHand !== "boolean") {
    return NextResponse.json({ error: "by_hand_invalid", hint: "No price was set. byHand must be true or false." }, { status: 400 });
  }

  const db = await getLedgerDb();
  if (!db) return NextResponse.json({ error: "no_database" }, { status: 503 });
  if (body?.phone !== undefined) {
    const phoneKey = await phoneKeyOf(String(body.phone));
    const ten = tenDigits(body.phone);
    let row = await readRoadmap(db, bookingUid);
    let other = !!row && row.phone_key !== phoneKey;
    if (!row && callAt !== null && ten && isPriceTier(tier)) {
      const onCalls = await phoneOnCalls(bookingUid);
      other = !!onCalls && onCalls !== ten;
      if (!other) await ensureRoadmap(db, { bookingUid, phoneKey, callAt, now });
    } else if (other && row?.hold_reason === BY_HAND && ten && (await phoneOnCalls(bookingUid)) === ten) {
      row = await moveRoadmapPhone(db, bookingUid, phoneKey);
      other = row?.phone_key !== phoneKey;
    }
    if (other) {
      return NextResponse.json({ error: "phone_mismatch", hint: "This booking has another number, so no price was set. Check her number on your Calls sheet." }, { status: 409 });
    }
  }
  const result = await confirmRoadmapPrice(db, bookingUid, tier, now, body?.byHand === true);
  if (!result.ok && result.reason !== "already_sent") return NextResponse.json({ error: result.reason }, { status: STATUS[result.reason] });
  const row = await readRoadmap(db, bookingUid);
  const plan = row ? { url: roadmapUrl(row.token), price: row.price } : {};
  if (!result.ok) return NextResponse.json({ error: result.reason, ...plan }, { status: STATUS[result.reason] });
  return NextResponse.json({ ok: true, ...plan, hasLink: payLinkFor(tier, await readPaymentLinks(db)) !== null });
}
