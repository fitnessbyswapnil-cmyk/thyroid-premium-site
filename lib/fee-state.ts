/**
 * lib/fee-state.ts: SERVER ONLY. One answer to "what does she see now", used by
 * the calendar page, the pay button and the order route, so no two of them can
 * disagree.
 *
 * The order of the questions matters:
 *   1. a fee that counts opens the calendar, whatever else is true;
 *   2. an order she has made is looked up at Cashfree before she is asked to
 *      pay, so a payment on its way is never followed by a second one. The one
 *      in her address is looked up before the sheet is read: her page asks
 *      every few seconds while she waits;
 *   3. a call ahead, an expired fee, then the two filters of her newest quiz;
 *   4. only then the pay button.
 *
 * What cannot be read is never read as "no fee": she is asked to try again in a
 * minute and he gets an alert.
 */
import { CALL_FEE } from "../app/lib/pricing.ts";
import { feeOpensBooks } from "./books.ts";
import { DAY_MS, MINUTE_MS, feeOrderId, feePosition, parseFeeOrderId, type FeeRow, type NoFeeWhy } from "./call-fee.ts";
import { feePhoneKey, openOrder, readFees, recordOrder, settlePaid } from "./call-fee-store.ts";
import type { GateOutcome } from "./decode-gate.ts";
import type { FeeOrderAnswer } from "./fee-cashfree.ts";
import { feeLeadFrom, type FeeLead } from "./fee-lead.ts";
import { leadFirstNameOf, isLeadIdShape } from "./lead-lookup.ts";
import type { LeadsColumnsRead } from "./leads-columns.ts";
import type { D1Database } from "./ledger.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";

export type FeeAlert = "fee_db_unreadable" | "fee_sheet_unreadable" | "fee_order_failed";

export type FeeStateDeps = {
  db: () => Promise<D1Database | null>;
  /** FEE_LEAD_COLUMNS of the Leads tab. */
  readSheet: () => Promise<LeadsColumnsRead>;
  readOrder: (orderId: string) => Promise<FeeOrderAnswer>;
  createOrder: (o: { orderId: string; leadId: string; name: string; phone: string; email: string }) => Promise<{ ok: true; sessionId: string } | { ok: false }>;
  /** Tells him that something needs him. Must not throw or block. */
  alert: (why: FeeAlert) => void;
  now: () => number;
  /** The time she picked and has not booked (lib/call-pick.ts), or "". Must not throw. */
  pickedSlot?: (db: D1Database, leadId: string, now: number) => Promise<string>;
};

export type FeeState = (
  /** Show the calendar. `paid`: her fee is paid, not waived. */
  | { state: "open"; paid?: true }
  /** She has a call ahead. */
  | { state: "booked" }
  /** Show the pay button. `why` says how her last fee ended. */
  | { state: "pay"; askThyroid: boolean; why: NoFeeWhy }
  /** Her payment is on its way, or Cashfree has not answered yet. Ask again; never a second payment. */
  | { state: "checking" }
  /** The order in her address was not paid. */
  | { state: "not_paid"; askThyroid: boolean }
  /** Her newest quiz offers no call. */
  | { state: "not_now"; gate: Exclude<GateOutcome, "eligible"> }
  /** Paid, but unused for 30 days: he decides. */
  | { state: "expired" }
  | { state: "no_quiz" }
  | { state: "try_again" }
) & {
  firstName?: string;
  /** Her lead id, when the address held only the order id. */
  leadId?: string;
  /** A fee of hers opens the 4 books (lib/books.ts). */
  books?: true;
  /** Beside a pay button: the time she picked before it, as UTC ISO. */
  picked?: string;
};

export type OrderStart = { state: "ready"; orderId: string; sessionId: string } | FeeState;

/** How long after her quiz a missing row may still be on its way to the sheet. */
const ROW_LAG_MS = 10 * MINUTE_MS;
/** An unpaid order older than this is not asked about when she opens the page. */
const LOOK_BACK_MS = DAY_MS;

type Look = {
  state: FeeState;
  lead: FeeLead | null;
  phoneKey: string;
  fees: FeeRow[];
  db: D1Database | null;
};

/** The calendar, and whether the fee that opens it is paid: a waived one is not. */
const openFor = (fee: FeeRow): FeeState => (fee.status === "paid" ? { state: "open", paid: true } : { state: "open" });

async function look(ids: { leadId?: string; orderId?: string }, deps: FeeStateDeps): Promise<Look> {
  const now = deps.now();
  const order = parseFeeOrderId(ids.orderId);
  const given = (ids.leadId ?? "").trim();
  const leadId = given || order?.leadId || "";
  /** Only an order made for this lead id counts. */
  const orderId = order && order.leadId === leadId ? String(ids.orderId) : "";
  const out: Look = { state: { state: "no_quiz" }, lead: null, phoneKey: "", fees: [], db: null };
  const answer = (state: FeeState): Look => {
    const firstName = leadFirstNameOf(out.lead?.name);
    const books = out.fees.some((f) => feeOpensBooks(f.status));
    out.state = { ...state, ...(firstName ? { firstName } : {}), ...(given ? {} : { leadId }), ...(books ? { books } : {}) };
    return out;
  };
  if (!isLeadIdShape(leadId)) return out;

  const readHer = () => deps.readSheet().then(
    (read) => ({ ok: true as const, lead: feeLeadFrom(read, leadId, now) }),
    (err) => {
      console.error("[call-fee] Leads not read:", err instanceof Error ? err.message : String(err));
      return { ok: false as const, lead: null };
    },
  );

  const early = orderId ? null : readHer();

  // 1. Her fees, by lead id first: that needs no sheet.
  let readable = true;
  const position = async (phoneKey: string) => {
    out.fees = out.db && readable ? await readFees(out.db, { leadId, phoneKey }) : [];
    return feePosition(out.fees, now);
  };
  let pos: ReturnType<typeof feePosition> = { kind: "none", why: null };
  try {
    out.db = await deps.db();
    if (!out.db) throw new Error("no database");
    pos = await position("");
  } catch (err) {
    readable = false;
    console.error("[call-fee] fees not read:", err instanceof Error ? err.message : String(err));
  }
  const answers = new Map<string, FeeOrderAnswer>();
  const askCashfree = async (id: string): Promise<FeeOrderAnswer> => {
    const a = answers.get(id) ?? (await deps.readOrder(id));
    answers.set(id, a);
    return a;
  };
  const waiting = (a: FeeOrderAnswer) => a.status === "pending" || a.status === "unknown";
  const checking = () => {
    if (!readable) deps.alert("fee_db_unreadable");
    return answer({ state: "checking" });
  };
  const mayBeUnpaid = (id: string) => (out.fees.find((f) => f.order_id === id)?.status ?? "created") === "created";
  if (orderId && pos.kind !== "open" && pos.kind !== "booked" && mayBeUnpaid(orderId) && waiting(await askCashfree(orderId))) return checking();

  const got = await (early ?? readHer());
  out.lead = got.lead;
  out.phoneKey = await feePhoneKey(got.lead?.phone);
  if (readable && out.phoneKey && pos.kind !== "open" && pos.kind !== "booked") {
    try {
      pos = await position(out.phoneKey);
    } catch {
      readable = false;
    }
  }
  if (pos.kind === "open") return answer(openFor(pos.fee));
  if (pos.kind === "booked") return answer({ state: "booked" });

  // 2. Her orders that we do not know to be paid: the one in the address, and the newest she made.
  const unpaid = out.fees.filter((f) => f.status === "created" && now - f.created_at < LOOK_BACK_MS).map((f) => f.order_id);
  const ask = [...new Set([...(orderId && mayBeUnpaid(orderId) ? [orderId] : []), ...unpaid.slice(0, 2)])];
  let returned: FeeOrderAnswer["status"] | null = null;
  let onItsWay = false;
  for (const id of ask) {
    const a = await askCashfree(id);
    if (id === orderId) returned = a.status;
    if (waiting(a)) onItsWay = true;
    if (a.status !== "paid" || a.amount !== (out.fees.find((f) => f.order_id === id)?.amount ?? CALL_FEE)) continue;
    if (!out.db || !readable) return answer({ state: "open", paid: true });
    try {
      const settled = await settlePaid(out.db, { orderId: id, amount: a.amount, paidAt: now, now, phoneKey: out.phoneKey });
      pos = await position(out.phoneKey);
      if (settled === "paid" || pos.kind === "open") {
        return answer(pos.kind === "booked" ? { state: "booked" } : pos.kind === "open" ? openFor(pos.fee) : { state: "open", paid: true });
      }
    } catch (err) {
      // Cashfree says she paid. Its own message, or the timed job, writes the fee.
      console.error("[call-fee] paid order not written:", err instanceof Error ? err.message : String(err));
      return answer({ state: "open", paid: true });
    }
  }
  if (onItsWay) return checking();

  // 3. What else stands before the pay button.
  if (!readable) {
    deps.alert("fee_db_unreadable");
    return answer({ state: "try_again" });
  }
  if (!got.ok) {
    deps.alert("fee_sheet_unreadable");
    return answer({ state: "try_again" });
  }
  if (!got.lead) {
    const madeAt = Number(/_(\d{13})_/.exec(leadId)?.[1] ?? 0);
    return answer({ state: now - madeAt < ROW_LAG_MS ? "try_again" : "no_quiz" });
  }
  // The owner tests this page while an older test call of his is still ahead.
  if (got.lead.callAhead && !isOwnerTestIdentity(got.lead)) return answer({ state: "booked" });
  if (pos.kind === "expired") return answer({ state: "expired" });
  if (got.lead.gate !== "eligible") return answer({ state: "not_now", gate: got.lead.gate });

  // 4. The pay button.
  const slot = (out.db && (await deps.pickedSlot?.(out.db, leadId, now))) || "";
  const picked = slot ? { picked: slot } : {};
  if (returned === "not_paid") return answer({ state: "not_paid", askThyroid: got.lead.askThyroid, ...picked });
  // A call from before the fee has no row among her fees: the sheet knows it.
  const why = (pos.kind === "none" ? pos.why : null) ?? (got.lead.callOver ? "call_time" : null);
  return answer({ state: "pay", askThyroid: got.lead.askThyroid, why, ...picked });
}

/** What she sees now. Writes only a payment that Cashfree confirms. */
export async function feeState(ids: { leadId?: string; orderId?: string }, deps: FeeStateDeps): Promise<FeeState> {
  return (await look(ids, deps)).state;
}

/** Her tap on the pay button: one order, or the state that stands in its way. */
export async function startOrder(ids: { leadId: string }, deps: FeeStateDeps): Promise<OrderStart> {
  const { state, lead, phoneKey, fees, db } = await look(ids, deps);
  if ((state.state !== "pay" && state.state !== "not_paid") || !lead || !db) return state;
  const now = deps.now();
  const again = openOrder(fees, now);
  if (again?.session_id) return { state: "ready", orderId: again.order_id, sessionId: again.session_id };

  const orderId = feeOrderId(ids.leadId, now);
  const fail = (): OrderStart => {
    deps.alert("fee_order_failed");
    return { state: "try_again" };
  };
  if (!orderId || !lead.phone) return fail();
  const row = { orderId, leadId: ids.leadId, phoneKey, amount: CALL_FEE, now };
  try {
    await recordOrder(db, row);
  } catch (err) {
    console.error("[call-fee] order not written:", err instanceof Error ? err.message : String(err));
    return fail();
  }
  const made = await deps.createOrder({ orderId, leadId: ids.leadId, name: lead.name, phone: lead.phone, email: lead.email });
  if (!made.ok) return fail();
  // Only needed to open the same payment page again: her payment does not wait for it.
  await recordOrder(db, { ...row, sessionId: made.sessionId }).catch(() => undefined);
  return { state: "ready", orderId, sessionId: made.sessionId };
}
