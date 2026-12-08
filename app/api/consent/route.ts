/**
 * POST /api/consent
 *
 * Stores her answer to the recording question on the booking card
 * (app/schedule/ScheduleClient.tsx), yes or no, as one row in D1 (CALL-02).
 * The card posts it with `keepalive` as it opens the calendar and never waits
 * for the reply, so nothing here can hold up a booking.
 *
 * Body: { leadId, kind, granted, phone? }
 *   leadId   the id the quiz gate minted for her
 *   kind     "call_recording" (the only kind a browser may post)
 *   granted  true = she ticked the box, false = she left it empty
 *   phone    optional; hashed to the ledger's phone key, never stored raw
 *
 * Replies { ok: true } when the row is stored, 400 for a body that names no
 * storable answer, and 503 when the answer was valid but could not be stored
 * (no database on this host, or D1 did not answer).
 *
 * The one insert happens before the response because it is the whole job.
 * No sheet read and no Google client: this stays far inside the CPU budget.
 */
import { NextResponse } from "next/server";
import { getLedgerDb } from "@/lib/ledger";
import { consentRow, recordConsent, type ConsentKind } from "@/lib/consent";

export const dynamic = "force-dynamic";

/** A real body is about 120 bytes. Anything far larger is not this form. */
const MAX_BODY_CHARS = 1024;

/**
 * The kinds a browser may post here. The quiz gate's consent is written by
 * the quiz's own route, with the lead it has just saved, not through this one.
 */
const POSTABLE_KINDS: readonly ConsentKind[] = ["call_recording"];

/** Which form each postable kind comes from (the row's `source`). */
const SOURCE_OF: Partial<Record<ConsentKind, string>> = { call_recording: "booking_card" };

const refuse = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });

export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return refuse("too_large");

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_CHARS) return refuse("too_large");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return refuse("invalid_body");
    body = parsed as Record<string, unknown>;
  } catch {
    return refuse("invalid_body");
  }

  const kind = POSTABLE_KINDS.find((k) => k === body.kind);
  if (!kind) return refuse("invalid_consent");

  // Shape checks first (lead id, kind, a real boolean), so a junk post never
  // reaches the database.
  const row = await consentRow({
    leadId: body.leadId,
    kind,
    granted: body.granted,
    phone: body.phone,
    now: Date.now(),
    pageUrl: req.headers.get("referer"),
    source: SOURCE_OF[kind],
  });
  if (!row) return refuse("invalid_consent");

  const stored = await recordConsent(await getLedgerDb(), row);
  if (!stored) return NextResponse.json({ ok: false, error: "not_recorded" }, { status: 503 });
  return NextResponse.json({ ok: true });
}
