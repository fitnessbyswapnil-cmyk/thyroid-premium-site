/**
 * lib/jobs/call-fee.ts: the call fee's part of the five-minute poll. The rules
 * are in lib/call-fee, the rows in lib/call-fee-store.
 *
 * Each run, in this order:
 *  1. The first run writes down when the fee went live (feeLiveSince).
 *  2. Unpaid orders are asked about at Cashfree, a few a run, and a paid one is
 *     counted as paid now (settlePaid, which counts one payment once), and the
 *     time she picked is booked on it (lib/book-on-fee).
 *  3. The Cal.com bookings this run already read are compared with the fee
 *     table (lib/fee-schedule reconcileBookings; null when not readable).
 *  4. A time she paid for whose booking is not known is looked for once more,
 *     one a run (lib/call-pick settleUnsure), and old picks are deleted.
 *  5. A woman who paid and picked no time gets CALL_FEE_RECEIVED_TEMPLATE, 10
 *     minutes after the payment and once more the next morning at 10
 *     (feeMessagesDue). Not while the time she picked may still be booked.
 *
 * GATES of the message, in order: the flag fee_received_template_approved;
 * Cal.com readable, and no call of hers ahead in it; the STOP list and the
 * do-not-message list, both readable; her number found on the Leads sheet;
 * then per send the run's budget (ctx.takeSend) and the claim in D1
 * (claimNudge). A send that did not go frees the claim. A woman whose number is
 * not found gets nothing here: the desk shows her card.
 *
 * SMALL NUMBERS. Orders asked about and messages tried are at most
 * MAX_FEE_STEPS_PER_RUN together, MAX_FEE_ORDERS_PER_RUN of them orders, and
 * each takes one send from the run's budget. A run that counted a payment or
 * decided a booking stops there. The rest wait for the next poll. A run with
 * nothing due makes eight D1 statements here, and those of the booking check.
 *
 * A dry run lists the messages only: it asks Cashfree nothing, counts no
 * payment and claims nothing. Never throws. Items and logs carry the last four
 * digits at most.
 */
import { CALL_FEE_TEXT } from "../../app/lib/pricing.ts";
import { feeMessagesDue, type FeeMessage } from "../call-fee.ts";
import {
  claimNudge, feeLiveSince, feePhoneKey, readLive, releaseNudge, settlePaid, takeOrdersToCheck,
} from "../call-fee-store.ts";
import { dropOldPicks, settleUnsure, unsurePicks, type PickAnswer } from "../call-pick.ts";
import { readFeeOrder, type FeeOrderAnswer } from "../fee-cashfree.ts";
import { readFlags, type Flags } from "../automation-flags.ts";
import { MATCH_COLUMNS } from "../lead-sheet.ts";
import { firstNameOf, phoneKey, type SendOutcome } from "../reminder-plan.ts";
import type { RawCalBooking } from "../precall-story.ts";
import { sendDidNotGo } from "../show-up.ts";
import { isTemplateConfigError, sendTryingLanguages, sendWhatsAppTemplate } from "../whatsapp.ts";
import type { D1Database } from "../ledger.ts";
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";

export const CALL_FEE_RECEIVED_TEMPLATE = "call_fee_received_v1";
/** The template's body, the same as in docs/templates. {{1}} is her first name. */
export const CALL_FEE_RECEIVED_TEXT = `Hi {{1}}, I have received your ${CALL_FEE_TEXT} for the 60-minute consultation call. You have not picked a time yet. Tap the button below to choose one.`;

export const MAX_FEE_ORDERS_PER_RUN = 2;
export const MAX_FEE_STEPS_PER_RUN = 3;
/** How many of the newest Leads rows are searched by phone when her lead id is not on the sheet. */
const PHONE_SEARCH_ROWS = 300;
/** Leads column C, "Name" (lib/lead-sheet MATCH_COLUMNS has the others). */
const NAME_COLUMN = 2;

export type CallFeeDeps = {
  readFlags: (db: D1Database) => Promise<Flags>;
  readOrder: (orderId: string) => Promise<FeeOrderAnswer>;
  /** The booking check. `decided`: how many bookings it settled this run. */
  reconcile: (r: { db: D1Database; now: number; bookings: readonly RawCalBooking[] | null }) => Promise<{ decided: number; sent: number; failed: number }>;
  /** Books the time she picked on a fee that was just counted. */
  bookPicked: (leadId: string, orderId: string) => Promise<PickAnswer["state"]>;
  /** Looks for one booking that is not known yet. */
  settleUnsure: (db: D1Database, orderId: string, now: number) => Promise<PickAnswer["state"]>;
  /** Sends the template (mirrored into the Messages tab). Her lead id ends the button's address. */
  send: (phone: string, params: string[], leadId: string) => Promise<SendOutcome>;
  isConfigError: (error: string | undefined) => boolean;
};

const liveDeps: CallFeeDeps = {
  readFlags: (db) => readFlags(db),
  readOrder: (orderId) => readFeeOrder(orderId),
  reconcile: async (r) => {
    const { reconcileBookings, sendSchedule } = await import("../fee-schedule.ts");
    return reconcileBookings({ ...r, sendSchedule });
  },
  bookPicked: async (leadId, orderId) => (await (await import("../book-on-fee.ts")).bookOnFee(leadId, orderId)).state,
  settleUnsure: (db, orderId, now) => settleUnsure(db, orderId, now),
  send: (phone, params, leadId) =>
    sendTryingLanguages((lang) => sendWhatsAppTemplate(phone, CALL_FEE_RECEIVED_TEMPLATE, params, lang, leadId)),
  isConfigError: isTemplateConfigError,
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const cell = (row: string[] | undefined, i: number) => String(row?.[i] ?? "").trim();

type Her = { name: string; phone: string };

/** Her name and number on the Leads sheet: by her lead id, else by the key of her phone. */
function leadFinder(rows: readonly string[][]): (leadId: string, key: string) => Promise<Her | null> {
  const her = (row: string[]): Her => ({
    name: cell(row, NAME_COLUMN),
    phone: cell(row, MATCH_COLUMNS.phone).replace(/\.0$/, "").replace(/\D/g, ""),
  });
  let byKey: Map<string, string[]> | undefined;
  return async (leadId, key) => {
    const own = rows.find((r) => cell(r, MATCH_COLUMNS.leadId) === leadId && phoneKey(her(r).phone));
    if (own) return her(own);
    if (!key) return null;
    if (!byKey) {
      byKey = new Map();
      for (const r of rows.slice(-PHONE_SEARCH_ROWS)) byKey.set(await feePhoneKey(her(r).phone), r);
    }
    const same = byKey.get(key);
    return same ? her(same) : null;
  };
}

export async function runCallFeeJobs(ctx: JobCtx, deps: CallFeeDeps = liveDeps): Promise<JobResult> {
  const result = emptyResult("call-fee");
  const note = (action: string) => {
    result.items.push({ who: "-", action });
  };
  const count = (why: string) => {
    result.skipped[why] = (result.skipped[why] ?? 0) + 1;
  };
  /** One part of the job. Its failure is reported and the next part still runs. */
  const part = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (err) {
      result.error = [result.error, errText(err)].filter(Boolean).join("; ");
    }
  };
  const findHer = leadFinder(ctx.sheet.rows);
  let steps = 0;
  /** A payment was counted or a booking decided: the rest waits for the next poll. */
  let enough = false;
  /** Room for one more order or message. */
  const takeStep = () => {
    if (steps >= MAX_FEE_STEPS_PER_RUN || !ctx.takeSend()) return false;
    steps++;
    return true;
  };

  const checkOrders = async (db: D1Database) => {
    for (const order of await takeOrdersToCheck(db, ctx.now, MAX_FEE_ORDERS_PER_RUN)) {
      if (!takeStep()) return note("the rest wait for the next poll");
      const answer = await deps.readOrder(order.order_id);
      if (answer.status !== "paid") {
        count(`order_${answer.status}`);
        continue;
      }
      const her = await findHer(order.lead_id, order.phone_key);
      const settled = await settlePaid(db, {
        orderId: order.order_id,
        amount: answer.amount,
        paidAt: ctx.now,
        now: ctx.now,
        phoneKey: order.phone_key || (await feePhoneKey(her?.phone)),
      });
      const action = { paid: "payment found: her fee counts now", extra: "payment found: a second fee", already: "payment already counted", wrong_amount: "payment of another amount: not counted", not_a_fee: "not a call fee" }[settled];
      result.items.push({ who: maskPhone(her?.phone ?? ""), action });
      if (settled === "paid") {
        const call = await deps.bookPicked(order.lead_id, order.order_id);
        if (call !== "none") note(`the time she picked: ${call === "booked" ? "booked" : "being booked"}`);
      }
      enough ||= settled === "paid" || settled === "extra";
      if (settled === "wrong_amount") console.warn("[call-fee] a paid order has another amount than the fee: not counted");
    }
  };

  const checkBookings = async (db: D1Database) => {
    const r = await deps.reconcile({ db, now: ctx.now, bookings: (ctx.pollBookings ?? null) as readonly RawCalBooking[] | null });
    if (r.decided || r.failed) note(`booking check: ${r.decided} decided, ${r.sent} sent, ${r.failed} failed`);
    enough = r.decided > 0;
  };

  /** Orders whose booking is not known after this run has looked. */
  const waiting = new Set<string>();
  const checkPicks = async (db: D1Database) => {
    await dropOldPicks(db, ctx.now);
    const open = [...(await unsurePicks(db, ctx.now)).values()].filter((p) => p.open).sort((a, b) => a.askedAt - b.askedAt);
    for (const p of open) waiting.add(p.orderId);
    if (!open.length || !takeStep()) return;
    const found = await deps.settleUnsure(db, open[0].orderId, ctx.now);
    if (found === "booked" || found === "none") waiting.delete(open[0].orderId);
    note(`a booking not confirmed: ${found === "booked" ? "found" : found === "none" ? "not made, she picks again" : "not known yet"}`);
  };

  const sendMessages = async (db: D1Database) => {
    const due = feeMessagesDue((await readLive(db, ctx.now)).fees, ctx.now).filter((m) => !waiting.has(m.fee.order_id));
    if (!due.length) return;
    if (!(await deps.readFlags(db)).fee_received_template_approved) return note("template switch off");
    if (!ctx.calBookings) return note("Cal.com unreadable: nothing sent");
    if (!ctx.messagesOff) return note("do-not-message list unreadable: nothing sent");

    const reachable: (FeeMessage & { her: Her; key: string })[] = [];
    for (const message of due) {
      const her = await findHer(message.fee.lead_id, message.fee.phone_key);
      const key = phoneKey(her?.phone ?? "");
      if (!her || !key) count("noNumber");
      else if (ctx.calBookings.get(key)?.some((start) => start > ctx.now)) count("hasCall");
      else if (ctx.messagesOff.has(key)) count("messagesOff");
      else reachable.push({ ...message, her, key });
    }
    if (!reachable.length) return;
    const optedOut = await ctx.optedOut(reachable.map((m) => m.her.phone));
    if (!optedOut) return note("STOP list unreadable: nothing sent");

    for (const { stage, fee, her, key } of reachable) {
      const who = maskPhone(key);
      if (optedOut.has(key)) {
        count("optedOut");
        continue;
      }
      if (ctx.dryRun) {
        result.items.push({ who, action: `would send ${CALL_FEE_RECEIVED_TEMPLATE}`, detail: stage === 1 ? "10 minutes after the payment" : "the next morning" });
        continue;
      }
      if (!takeStep()) return note("the rest wait for the next poll");
      if (!(await claimNudge(db, fee.order_id, stage, ctx.now))) {
        count("alreadyClaimed");
        continue;
      }
      const r = await deps.send(her.phone, [firstNameOf(her.name)], fee.lead_id).catch((e): SendOutcome => ({ sent: false, error: errText(e) }));
      if (r.sent) {
        result.sent++;
        result.items.push({ who, action: `sent ${CALL_FEE_RECEIVED_TEMPLATE}` });
        continue;
      }
      result.failed++;
      result.items.push({ who, action: "send failed", detail: (r.error || r.skipped || "").slice(0, 120) });
      if (sendDidNotGo(r)) await releaseNudge(db, fee.order_id, stage);
      if (deps.isConfigError(r.error)) return note("template not sendable: stopped for this run");
    }
  };

  await part(async () => {
    const db = await ctx.db().catch(() => null);
    if (!db) return note("no ledger: nothing done");
    if (!ctx.dryRun) {
      await feeLiveSince(db, ctx.now);
      await part(() => checkOrders(db));
      if (!enough) await part(() => checkBookings(db));
    }
    let known = true;
    if (!enough && !ctx.dryRun) {
      known = false;
      await part(async () => {
        await checkPicks(db);
        known = true;
      });
    }
    if (!enough && known) await part(() => sendMessages(db));
  });
  return result;
}
