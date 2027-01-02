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
 *
 * A fee opens the calendar only when no booking is being made on it
 * (lib/call-pick.ts). While one is, and while that cannot be read, the answer
 * is "booking". It comes from the database alone, so a reload, a second tab and
 * Back all hear the same.
 */
import { CALL_FEE } from "../app/lib/pricing.ts";
import { feeOpensBooks } from "./books.ts";
import { DAY_MS, MINUTE_MS, feeOrderId, feePosition, parseFeeOrderId, type FeeRow, type NoFeeWhy } from "./call-fee.ts";
import { feePhoneKey, openOrder, readFees, recordOrder, settlePaid } from "./call-fee-store.ts";
import type { Pick, PickQuestion, Standing, TieQuestion } from "./call-pick.ts";
import type { GateOutcome } from "./decode-gate.ts";
import type { FeeOrderAnswer } from "./fee-cashfree.ts";
import { feeLeadFrom, type FeeLead } from "./fee-lead.ts";
import { isSlot } from "./free-times.ts";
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
  /** Where the pick that belongs to her fee stands. Rejects when it cannot be read. */
  pickStanding?: (db: D1Database, q: PickQuestion, now: number) => Promise<Standing>;
  /** Ties the time she has now to the order she is about to pay. Rejects when it was not written. */
  tiePick?: (db: D1Database, q: TieQuestion) => Promise<"tied" | "none" | "busy">;
  /** Whether that time is still free, read now. null: it could not be read. */
  timeOpen?: (slot: string) => Promise<boolean | null>;
  /** Drops the time kept for her: it is not shown to her again. */
  forgetPick?: (db: D1Database, leadId: string) => Promise<unknown>;
};

export type FeeState = (
  /** Show the calendar. `paid`: her fee is paid, not waived. `notBooked`: Cal.com did not book the time she picked. */
  | { state: "open"; paid?: true; notBooked?: "taken" | "other" }
  /** The time she picked is being booked, or nobody knows yet whether it was. Never the calendar. */
  | { state: "booking"; paid?: true }
  /** She has a call ahead. `justMade`: booked for her minutes ago, at `at`. */
  | { state: "booked"; justMade?: true; at?: string }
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
  /** With `books`: a call of hers is over or a late cancel used a fee, so all 4 stood open for her before. */
  booksAll?: true;
  /** Beside a pay button: the time she picked before it, as UTC ISO. */
  picked?: string;
};

/** "time_taken": the time on her screen has passed or is not free any more, and no order was made. */
export type OrderStart = { state: "ready"; orderId: string; sessionId: string } | { state: "time_taken" } | FeeState;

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
  /** The fee behind "open", "booking" and "booked". */
  fee: FeeRow | null;
};

/** The pick that may be booked on this fee: not one from before another order of hers. */
const questionFor = (leadId: string, orderId: string, fees: readonly FeeRow[]): PickQuestion => ({
  leadId,
  orderId,
  otherOrderAt: Math.max(0, ...fees.filter((f) => f.order_id !== orderId && f.status === "created").map((f) => f.created_at)),
});

async function look(ids: { leadId?: string; orderId?: string }, deps: FeeStateDeps): Promise<Look> {
  const now = deps.now();
  const order = parseFeeOrderId(ids.orderId);
  const given = (ids.leadId ?? "").trim();
  const leadId = given || order?.leadId || "";
  /** Only an order made for this lead id counts. */
  const orderId = order && order.leadId === leadId ? String(ids.orderId) : "";
  const out: Look = { state: { state: "no_quiz" }, lead: null, phoneKey: "", fees: [], db: null, fee: null };
  /** Her fees on another lead id, when the fee that counts was found without them. Only the books look at them. */
  let older: FeeRow[] = [];
  const answer = (state: FeeState): Look => {
    const firstName = leadFirstNameOf(out.lead?.name);
    const ended = [...out.fees, ...older].some((f) => feeOpensBooks(f.status) && (f.status === "used" || (f.booking_at !== null && f.booking_at <= now)));
    const books = out.fees.some((f) => feeOpensBooks(f.status)) ? { books: true as const, ...(ended ? { booksAll: true as const } : {}) } : {};
    out.state = { ...state, ...(firstName ? { firstName } : {}), ...(given ? {} : { leadId }), ...books };
    return out;
  };
  if (!isLeadIdShape(leadId)) return out;

  /** A fee with no booking on it: the calendar, unless a booking is being made. `id`: an order Cashfree calls paid, when no row could be read. */
  const withFee = async (fee: FeeRow | null, id = ""): Promise<Look> => {
    out.fee = fee;
    const paid = !fee || fee.status === "paid" ? { paid: true as const } : {};
    let pick: Standing = { kind: "none" };
    try {
      if (!out.db) throw new Error("no database");
      if (deps.pickStanding) pick = await deps.pickStanding(out.db, questionFor(leadId, fee?.order_id ?? id, out.fees), now);
      else if (!readable) throw new Error("fees not read");
    } catch (err) {
      console.error("[call-fee] her pick not read:", err instanceof Error ? err.message : String(err));
      deps.alert("fee_db_unreadable");
      return answer({ state: "booking", ...paid });
    }
    if (pick.kind === "booking") return answer({ state: "booking", ...paid });
    if (pick.kind === "booked") return answer({ state: "booked", ...(pick.fresh ? { justMade: true, at: pick.slot } : {}) });
    return answer({ state: "open", ...paid, ...(pick.kind === "not_booked" ? { notBooked: pick.why } : {}) });
  };
  /** A call ahead on her fee, and whether it is the one just booked for her. */
  const withCall = async (fee: FeeRow): Promise<Look> => {
    out.fee = fee;
    const pick = await (out.db && deps.pickStanding?.(out.db, questionFor(leadId, fee.order_id, out.fees), now).catch(() => null));
    const made = pick?.kind === "booked" ? pick.fresh && pick.uid === fee.booking_uid : pick?.kind === "booking" && Date.parse(pick.slot) === fee.booking_at;
    return answer({ state: "booked", ...(made && fee.booking_at ? { justMade: true, at: new Date(fee.booking_at).toISOString() } : {}) });
  };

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
  } else if (readable && out.db && out.phoneKey) {
    older = await readFees(out.db, { leadId, phoneKey: out.phoneKey }).catch(() => []);
  }
  if (pos.kind === "open") return withFee(pos.fee);
  if (pos.kind === "booked") return withCall(pos.fee);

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
    if (!out.db || !readable) return withFee(null, id);
    try {
      const settled = await settlePaid(out.db, { orderId: id, amount: a.amount, paidAt: now, now, phoneKey: out.phoneKey });
      pos = await position(out.phoneKey);
      if (settled === "paid" || pos.kind === "open") {
        return pos.kind === "booked" ? withCall(pos.fee) : withFee(pos.kind === "open" ? pos.fee : null, id);
      }
    } catch (err) {
      // Cashfree says she paid. Its own message, or the timed job, writes the fee.
      console.error("[call-fee] paid order not written:", err instanceof Error ? err.message : String(err));
      return withFee(null, id);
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

/** What POST /api/call-fee/book needs: the fee her time is booked on. */
export type FeeToBookOn = { db: D1Database; question: PickQuestion; open: boolean };

/**
 * The fee that may be booked on, or that covers her call now. null: no fee of
 * hers does either. "unreadable": ask again. Found by her lead id it needs no
 * sheet: her page asks every few seconds.
 */
export async function feeToBookOn(ids: { leadId: string; orderId?: string }, deps: FeeStateDeps): Promise<FeeToBookOn | "unreadable" | null> {
  const { leadId } = ids;
  const found = (db: D1Database, fee: FeeRow, fees: readonly FeeRow[]): FeeToBookOn => ({
    db, open: !fee.booking_uid, question: questionFor(leadId, fee.order_id, fees),
  });
  try {
    const db = await deps.db();
    if (!db) return "unreadable";
    const fees = await readFees(db, { leadId, phoneKey: "" });
    const pos = feePosition(fees, deps.now());
    if (pos.kind === "open" || pos.kind === "booked") return found(db, pos.fee, fees);
    const all = await look(ids, deps);
    if (all.fee && all.db) return found(all.db, all.fee, all.fees);
    return all.state.state === "booking" ? "unreadable" : null;
  } catch (err) {
    console.error("[call-fee] fee to book on not read:", err instanceof Error ? err.message : String(err));
    return "unreadable";
  }
}

/**
 * Her tap on the pay button. `pick` or `slot`: the time she has on her screen
 * (lib/call-pick.ts tiePick). `bookOnly`: her tap in the time picker of
 * /session-booked, which books on the fee she has and never pays.
 */
export type OrderAsk = { leadId: string; pick?: Pick | null; slot?: string; bookOnly?: boolean };

/**
 * One order, or the state that stands in its way. No order is made, and none is
 * used again, for a time that has passed or is not free any more. When nobody
 * can read whether it is free, she goes on: the booking after the payment finds
 * out. A `slot` that is not the time kept for her could not be booked, so it is
 * answered like a taken one.
 *
 * The time she has now is tied to the order before she can pay it. When that
 * cannot be written, an order that may hold an older time is not used again, and
 * a new one holds none: she picks on the calendar after paying.
 *
 * With `bookOnly` no order is made or used again: without an open fee and a
 * time that can be tied to it, the answer is the state she is in.
 */
export async function startOrder(ask: OrderAsk, deps: FeeStateDeps): Promise<OrderStart> {
  const { leadId } = ask;
  const time = ask.pick?.slot ?? (isSlot(ask.slot) ? ask.slot : "");
  // Read beside her fees and the sheet, so her tap waits for the slowest one only.
  const free = (time && deps.timeOpen?.(time).catch(() => null)) || null;
  const { state, lead, phoneKey, fees, db, fee } = await look({ leadId }, deps);
  const now = deps.now();
  // Her name and number come from her row, just read: the booking after the payment then needs no sheet.
  const pick = ask.pick && { ...ask.pick, name: ask.pick.name || (lead?.name ?? ""), phone: ask.pick.phone || (lead?.phone ?? "") };
  const tie = async (on: D1Database, orderId: string) => (await deps.tiePick?.(on, { ...ask, pick, orderId, now })) ?? "none";
  const notTied = (err: unknown) => console.error("[call-pick] not tied to the order:", err instanceof Error ? err.message : String(err));

  // Nothing to pay: the time she has just tapped is booked on the fee she has.
  // In the time picker her newest time counts: it takes the place of an earlier
  // one that Cal.com was not asked for yet (tiePick).
  const another = ask.bookOnly && state.state === "booking" && ask.pick;
  if ((another || (state.state === "open" && (ask.pick || ask.slot))) && fee && db) {
    try {
      if ((await tie(db, fee.order_id)) === "none") return state;
      return { state: "booking", ...("paid" in state && state.paid ? { paid: true } : {}), ...(state.firstName ? { firstName: state.firstName } : {}) };
    } catch (err) {
      notTied(err);
      return { state: "try_again" };
    }
  }
  if (ask.bookOnly) return state;
  if ((state.state !== "pay" && state.state !== "not_paid") || !lead || !db) return state;
  const kept = time !== "" && state.picked === time;
  if (time && (Date.parse(time) <= now || (!ask.pick && !kept) || (await free) === false)) {
    if (kept) await deps.forgetPick?.(db, leadId).catch((err) => console.error("[call-pick] not dropped:", err instanceof Error ? err.message : String(err)));
    return { state: "time_taken" };
  }
  const again = openOrder(fees, now);
  if (again?.session_id) {
    try {
      await tie(db, again.order_id);
      return { state: "ready", orderId: again.order_id, sessionId: again.session_id };
    } catch (err) {
      notTied(err);
    }
  }

  const orderId = feeOrderId(leadId, now);
  const fail = (): OrderStart => {
    deps.alert("fee_order_failed");
    return { state: "try_again" };
  };
  if (!orderId || !lead.phone) return fail();
  const row = { orderId, leadId, phoneKey, amount: CALL_FEE, now };
  try {
    await recordOrder(db, row);
  } catch (err) {
    console.error("[call-fee] order not written:", err instanceof Error ? err.message : String(err));
    return fail();
  }
  await tie(db, orderId).catch(notTied);
  const made = await deps.createOrder({ orderId, leadId, name: lead.name, phone: lead.phone, email: lead.email });
  if (!made.ok) return fail();
  // Only needed to open the same payment page again: her payment does not wait for it.
  await recordOrder(db, { ...row, sessionId: made.sessionId }).catch(() => undefined);
  return { state: "ready", orderId, sessionId: made.sessionId };
}
