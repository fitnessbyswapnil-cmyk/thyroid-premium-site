/**
 * lib/record-only-sale.ts — PURE. What POST /api/admin/mark does with a
 * programme sale: refuse it, save it and send it to Meta, or save it only
 * ("record only"). No I/O here; the route reads and writes, this decides.
 *
 * WHY THIS EXISTS (DATA-01)
 * The owner has to enter sales that were made weeks ago. A sale older than 7
 * days must never reach Meta, and a sale must never go out with a time other
 * than its own. So:
 *
 *  1. A sale needs the date she paid. No date, no save.
 *  2. A sale older than 7 days is saved only when "Record only" is ticked.
 *  3. A record-only sale is saved in ONE write, and that write also fills the
 *     "Meta Sent" cell with `<time>|record_only|<amount>|<event id>`.
 *     lib/leads-mark sendWinOnce refuses any row whose "Meta Sent" cell is not
 *     empty, so a record-only sale can never be sent later, by any button.
 *  4. A record-only sale sends nothing: no Meta event, no ledger row, no
 *     WhatsApp.
 *
 * "Older than 7 days" is lib/payment-date isStaleForMeta, the same comparison
 * the date field and the sender (lib/meta-conversion) use.
 */
import { isStaleForMeta } from "./payment-date.ts";
import { CLOSED_HEADER, META_SENT_HEADER, programmeCloseCells } from "./leads-mark.ts";

/** The word in a record-only "Meta Sent" stamp, where a sent sale has the event name. */
export const RECORD_ONLY_MARK = "record_only";
/** `meta.status` in the reply for a sale that was saved and not sent. */
export const RECORD_ONLY_STATUS = "record_only";

export type SaleRefusal = "paid_at_required" | "sale_too_old_for_meta";

/** The HTTP reply for each refusal. Nothing is written before either. */
export const SALE_REFUSAL_REPLY: Record<SaleRefusal, { status: number; body: { error: SaleRefusal; hint?: string } }> = {
  paid_at_required: { status: 400, body: { error: "paid_at_required" } },
  sale_too_old_for_meta: { status: 409, body: { error: "sale_too_old_for_meta", hint: "record_only" } },
};

/**
 * The posted `paidAt` as a time, or null when it is missing or not a date.
 * Only an ISO date or date-time is accepted ("2026-12-01" or
 * "2026-12-01T06:30:00.000Z"): Date.parse alone also reads "5" as a date.
 */
export function parsePaidAt(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

/** The time of the sale: the posted time, or now when the posted time is in the future (a phone clock, a typo). */
export function saleTimeOf(paidAtMs: number, nowMs: number): number {
  return paidAtMs > nowMs ? nowMs : paidAtMs;
}

/**
 * The two rules checked before anything is read or written. null = go on.
 * Order matters: the date first, then the age.
 */
export function saleRefusal(o: { paidAtMs: number | null | undefined; nowMs: number; recordOnly: boolean }): SaleRefusal | null {
  if (o.paidAtMs === null || o.paidAtMs === undefined || !Number.isFinite(o.paidAtMs)) return "paid_at_required";
  if (isStaleForMeta(saleTimeOf(o.paidAtMs, o.nowMs), o.nowMs) && !o.recordOnly) return "sale_too_old_for_meta";
  return null;
}

/** `<now ISO>|record_only|<amount>|<event id>`: the same four parts as a sent sale's stamp. */
export function recordOnlyStamp(nowMs: number, amount: number, eventId: string): string {
  return `${new Date(nowMs).toISOString()}|${RECORD_ONLY_MARK}|${amount}|${eventId}`;
}

export type SalePlan =
  | { action: "refuse"; error: SaleRefusal; cells: []; sendToMeta: false }
  | {
      action: "record_only" | "record_and_send";
      /** Header title → value, for ONE write to her row, so the row is never half saved. */
      cells: Array<[string, string]>;
      sendToMeta: boolean;
      /** The time of the sale, for the sheet and, when it is sent, for Meta. */
      closedAtMs: number;
    };

export function planSaleWrite(o: {
  /** The full agreed price. Above 0: the caller has checked. */
  amount: number;
  /** parsePaidAt(body.paidAt). */
  paidAtMs: number | null | undefined;
  nowMs: number;
  /** The "Record only. Do not send to Meta." tick. */
  recordOnly: boolean;
  /** What her "Meta Sent" cell holds now. Only read for a record-only sale. */
  metaSentCell: string;
  /** The Meta event id this sale would carry (lib/meta-conversion programEventId), for the stamp. */
  eventId: string;
  /** What she has paid so far, when the sale is on instalments. */
  collected?: number;
  rail?: string;
  /** The amount exactly as posted, for the sale cell. Defaults to the number. */
  closedCell?: string;
}): SalePlan {
  const error = saleRefusal(o);
  if (error) return { action: "refuse", error, cells: [], sendToMeta: false };

  const closedAtMs = saleTimeOf(o.paidAtMs as number, o.nowMs);
  const collected = Number.isFinite(o.collected) && (o.collected as number) > 0 ? (o.collected as number) : o.amount;
  const cells: Array<[string, string]> = [
    [CLOSED_HEADER, o.closedCell ?? String(o.amount)],
    ...programmeCloseCells({
      amount: o.amount,
      collected,
      paidAt: new Date(closedAtMs).toISOString(),
      rail: (o.rail ?? "manual").slice(0, 24),
    }),
  ];

  if (!o.recordOnly) {
    // Not stamped here: sendWinOnce stamps "Meta Sent" only after Meta accepted the sale.
    return { action: "record_and_send", cells, sendToMeta: true, closedAtMs };
  }
  // A cell that already holds a value is left as it is: a sale Meta already
  // has stays marked as sent, and an earlier record-only stamp keeps its time.
  if (!o.metaSentCell.trim()) cells.push([META_SENT_HEADER, recordOnlyStamp(o.nowMs, o.amount, o.eventId)]);
  return { action: "record_only", cells, sendToMeta: false, closedAtMs };
}
