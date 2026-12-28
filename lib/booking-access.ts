/**
 * lib/booking-access.ts: who /session-booked shows the calendar to.
 *
 * The consultation is free (intended-flow D1), so this is not a payment check.
 * A lead id ties her booking back to her quiz row, her score and her
 * attribution; an order id is what /payment-success forwards. Holding neither
 * (someone opening /session-booked bare) gets the fallback screen.
 *
 * An order id opens the calendar without a read. With a lead id, her saved
 * Gate Outcome (lib/decode-gate.ts) is read from the Leads tab: a woman whose
 * answers offer no booking goes back to her score. She still gets in when
 *   - her rows show she has booked before, a cancelled call included;
 *   - she is a programme payer (Paid = Y);
 *   - a newer quiz on her number came out eligible.
 * "Her rows" are the rows with her lead id and the rows with her number, since
 * a booking or a payment can be stamped on a row found by phone.
 *
 * Whatever cannot be known lets her in: a blank or older row, an id with no
 * row yet, a malformed id, a sheet that fails or is slow.
 */
import { normalizeGateOutcome, offersBooking, GATE_OUTCOME_HEADER } from "./decode-gate.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import type { LeadsColumnsRead } from "./leads-columns.ts";

export type BookingAccessVerdict = {
  allowed: boolean;
  /** How the decision was reached, for support and log triage. */
  via: "free_consultation" | "order_id" | "none";
};

/** What the ids alone decide: either one opens the calendar, neither keeps it closed. */
export function bookingAccessVerdict(ids: { leadId?: string; orderId?: string }): BookingAccessVerdict {
  const leadId = (ids.leadId ?? "").trim();
  const orderId = (ids.orderId ?? "").trim();
  if (leadId) return { allowed: true, via: "free_consultation" };
  if (orderId) return { allowed: true, via: "order_id" };
  return { allowed: false, via: "none" };
}

/** The only columns the gate check reads, by header name. */
export const ACCESS_COLUMNS = ["Lead ID", "Phone", GATE_OUTCOME_HEADER, "Session Date", "Booking Status", "Paid"] as const;

export type AccessRead = LeadsColumnsRead;

/** Indian mobiles arrive as 90000 00001, +91 90000 00001 or 9000000001.0. "" when there are not ten digits. */
function last10(v: string): string {
  const d = v.replace(/\.0$/, "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

/** PURE: does her saved gate turn this lead id away from the calendar? Rows are oldest first. */
export function gateTurnsAway({ index, rows }: AccessRead, leadId: string): boolean {
  const wanted = leadId.trim();
  if (!wanted) return false;
  const cell = (row: string[], name: (typeof ACCESS_COLUMNS)[number]) => {
    const i = index[name] ?? -1;
    return i >= 0 ? String(row[i] ?? "").trim() : "";
  };

  // Her newest non-empty gate, the row it is on, and her number.
  let gate = "";
  let gateRow = -1;
  const phones = new Set<string>();
  rows.forEach((row, i) => {
    if (cell(row, "Lead ID") !== wanted) return;
    const g = cell(row, GATE_OUTCOME_HEADER);
    if (g) { gate = g; gateRow = i; }
    const phone = last10(cell(row, "Phone"));
    if (phone) phones.add(phone);
  });
  if (offersBooking(gate)) return false;

  // A row that lets a woman in, and only then whether it is hers.
  return !rows.some((row, i) =>
    (cell(row, "Session Date") !== "" ||
      cell(row, "Booking Status") !== "" ||
      /^y(es)?$/i.test(cell(row, "Paid")) ||
      (i > gateRow && normalizeGateOutcome(cell(row, GATE_OUTCOME_HEADER)) === "eligible")) &&
    (cell(row, "Lead ID") === wanted || phones.has(last10(cell(row, "Phone")))));
}

/** How long the calendar waits for the sheet. */
export const ACCESS_READ_LIMIT_MS = 2500;

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * gateTurnsAway() on a fresh read of the sheet. An order id or a malformed
 * lead id answers without a read. False when the read fails or takes longer
 * than `limitMs`. Nothing is kept between calls.
 */
export async function savedGateTurnsAway(
  ids: { leadId?: string; orderId?: string },
  read: () => Promise<AccessRead>,
  limitMs: number = ACCESS_READ_LIMIT_MS,
): Promise<boolean> {
  const leadId = (ids.leadId ?? "").trim();
  if ((ids.orderId ?? "").trim() || !isLeadIdShape(leadId)) return false;
  try {
    return gateTurnsAway(await within(limitMs, read()), leadId);
  } catch (err) {
    console.error("[booking-access] gate not read, let in:", err instanceof Error ? err.message : String(err));
    return false;
  }
}
