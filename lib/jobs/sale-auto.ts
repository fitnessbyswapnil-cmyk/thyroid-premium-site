/**
 * lib/jobs/sale-auto.ts — SERVER-ONLY. The sale job, inside the five-minute
 * poll:
 *
 *  1. A programme payment that needs no judgement (lib/pay-asks
 *     planAutoSales: one lead row, a programme price, inside Meta's 7 days)
 *     is recorded as her sale through lib/record-sale-core
 *     recordProgrammeSale, with the same values "Yes, record the sale" posts
 *     (autoSaleOf). Every other payment stays a "Confirm this sale" card
 *     (saleCardsForOwner lists them).
 *  2. After a sale THIS job recorded, her onboarding letter is made and
 *     emailed from his Gmail (lib/onboarding-send sendAutoLetter), and her
 *     ThyroWell invite is queued with its 15-minute wait (lib/thyrowell-invite
 *     requestInvite).
 *
 * SWITCHES
 *  sale_auto_record (lib/send-modes)  whose payments are recorded
 *  onboarding_auto                    whose letter goes and whose invite is queued
 *  THYROWELL_INVITE                   the invite's own switch, read by requestInvite
 * "owner" covers his own test identity only (lib/owner-filter).
 *
 * ONCE EACH (D1 table sale_auto, migrations/0035)
 *  The job takes a payment's row BEFORE it records the sale; only the run that
 *  inserted the row goes on, and a payment with a row is never recorded by the
 *  job again: a sale that failed goes back to being a card. If he also presses
 *  the button, the "Meta Sent" stamp and the ledger's event id still stop a
 *  second Purchase. The letter and the invite each move 'pending' -> 'working'
 *  in one conditional UPDATE before they are done, and the letter takes its own
 *  claim (lib/onboarding-send claimLetterSend) before the email goes.
 *
 * LIMITS
 *  At most MAX_SALES_PER_RUN sales, one letter and one invite a run. Letters
 *  and invites go between 9 am and 9 pm IST only (an invite is queued only when
 *  its send, 15 minutes later, is inside them too), never to a number that
 *  replied STOP, and a letter takes one send from the run's budget. A dry run
 *  reads, plans and lists; it claims, writes and sends nothing.
 *
 * Never throws. Items and logs carry the last four digits at most.
 */
import type { D1Database } from "../ledger.ts";
import { SHEET_NAME } from "../lead-sheet.ts";
import { headerIndex } from "../leads-columns.ts";
import { liveBridgeConfig } from "../bridge-settings.ts";
import { saveClientFile, sendClientLetter } from "../drive.ts";
import { renderPdf } from "../pdf-render.ts";
import { readModes as readStoredModes, modeCovers, type Modes } from "../send-modes.ts";
import { isWithinSendingHoursIST } from "../reminder-plan.ts";
import { autoLetterInput, isSendableEmail, sendAutoLetter, type AutoLetterOutcome } from "../onboarding-send.ts";
import { INVITE_WAIT_MS, inviteMode, provisionConfig, requestInvite, usableEmail, type Reply } from "../thyrowell-invite.ts";
import { readInviteRows } from "../thyrowell-invite-sheet.ts";
import { recordProgrammeSale, type MarkReply, type ProgrammeSale } from "../record-sale-core.ts";
import type { LetterInput } from "../onboarding-letter.ts";
import type { SheetsClient } from "../lead-sheet.ts";
import type { ConfirmSale } from "../confirm-sale.ts";
import {
  payColumnsOf,
  planAutoSales,
  readDuePayments,
  saleLeads,
  salesToConfirm,
  type LeadsInput,
  type PaymentRow,
  type SaleLead,
} from "../pay-asks.ts";
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";

export const MAX_SALES_PER_RUN = 1;
/** A step that has said 'working' this long belongs to a run that stopped half way. */
export const WORKING_STALE_MS = 10 * 60_000;
/** A claimed sale with no answer this long is shown to him as a card again. */
export const CLAIM_STALE_MS = 15 * 60_000;
/** Attempts at a letter or an invite that ended before anything went. */
export const MAX_STEP_TRIES = 3;
/** Letters and invites are only done for sales this recent. */
export const ONBOARDING_DAYS = 7;
const DAY_MS = 86_400_000;

// ── The table ───────────────────────────────────────────────────────────────

/** Same schema as migrations/0035_sale_auto.sql (a test holds the two together). */
export const SALE_AUTO_DDL = `CREATE TABLE IF NOT EXISTS sale_auto (
  order_ref     TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL,
  amount        REAL NOT NULL,
  paid_at       INTEGER NOT NULL,
  sale_state    TEXT NOT NULL,
  sale_note     TEXT,
  letter_state  TEXT,
  letter_note   TEXT,
  letter_tries  INTEGER NOT NULL DEFAULT 0,
  invite_state  TEXT,
  invite_note   TEXT,
  invite_tries  INTEGER NOT NULL DEFAULT 0,
  claimed_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
)`;

export type SaleAutoRow = {
  order_ref: string;
  lead_id: string;
  amount: number;
  paid_at: number;
  sale_state: "claimed" | "recorded" | "failed";
  sale_note: string | null;
  letter_state: string | null;
  letter_note: string | null;
  letter_tries: number;
  invite_state: string | null;
  invite_note: string | null;
  invite_tries: number;
  claimed_at: number;
  updated_at: number;
};

type Step = "letter" | "invite";
/** The two steps' columns. Fixed names, never from input. */
const COLS: Record<Step, { state: string; note: string; tries: string }> = {
  letter: { state: "letter_state", note: "letter_note", tries: "letter_tries" },
  invite: { state: "invite_state", note: "invite_note", tries: "invite_tries" },
};

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

export function ensureSaleAutoTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(SALE_AUTO_DDL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

const noTable = (err: unknown) => /no such table/i.test(err instanceof Error ? err.message : String(err));

/** The job's rows for these payments. A database without the table has none. */
export async function readSaleAutoRows(db: D1Database, orderRefs: readonly string[]): Promise<Map<string, SaleAutoRow>> {
  const out = new Map<string, SaleAutoRow>();
  const refs = [...new Set(orderRefs)].slice(0, 90);
  if (!refs.length) return out;
  try {
    const marks = refs.map((_, i) => `?${i + 1}`).join(", ");
    const { results } = await db.prepare(`SELECT * FROM sale_auto WHERE order_ref IN (${marks})`).bind(...refs).all<SaleAutoRow>();
    for (const r of results ?? []) out.set(String(r.order_ref), r);
  } catch (err) {
    if (!noTable(err)) throw err;
  }
  return out;
}

/** Take a payment before its sale is recorded. true: this run holds it. One statement decides. */
export async function claimSale(
  db: D1Database,
  p: { orderRef: string; leadId: string; amount: number; paidAt: number },
  now: number,
): Promise<boolean> {
  await ensureSaleAutoTable(db);
  const res = await db
    .prepare(
      `INSERT INTO sale_auto (order_ref, lead_id, amount, paid_at, sale_state, claimed_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, 'claimed', ?5, ?5)
       ON CONFLICT(order_ref) DO NOTHING`,
    )
    .bind(p.orderRef, p.leadId, p.amount, p.paidAt, now)
    .run();
  return Number(res?.meta?.changes ?? 0) > 0;
}

/** The sale's outcome, and whether the letter and the invite are the job's to do. */
async function finishSale(
  db: D1Database,
  orderRef: string,
  o: { state: "recorded" | "failed"; note: string; next: "pending" | null },
  now: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE sale_auto SET sale_state = ?2, sale_note = ?3, letter_state = ?4, invite_state = ?4, updated_at = ?5
        WHERE order_ref = ?1 AND sale_state = 'claimed'`,
    )
    .bind(orderRef, o.state, o.note.slice(0, 60), o.next, now)
    .run();
}

/** Recorded sales of the last ONBOARDING_DAYS whose letter or invite is still to do. */
async function openSteps(db: D1Database, now: number): Promise<SaleAutoRow[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM sale_auto
          WHERE sale_state = 'recorded' AND claimed_at >= ?1
            AND (letter_state IN ('pending', 'working') OR invite_state IN ('pending', 'working'))
          ORDER BY claimed_at LIMIT 20`,
      )
      .bind(now - ONBOARDING_DAYS * DAY_MS)
      .all<SaleAutoRow>();
    return results ?? [];
  } catch (err) {
    if (noTable(err)) return [];
    throw err;
  }
}

/** 'pending' -> 'working'. true: this run holds the step. */
async function takeStep(db: D1Database, orderRef: string, step: Step, now: number): Promise<boolean> {
  const c = COLS[step];
  const res = await db
    .prepare(`UPDATE sale_auto SET ${c.state} = 'working', updated_at = ?2 WHERE order_ref = ?1 AND ${c.state} = 'pending'`)
    .bind(orderRef, now)
    .run();
  return Number(res?.meta?.changes ?? 0) > 0;
}

/** Where a step ended. `tried`: an attempt that ended before anything went, counted towards MAX_STEP_TRIES. */
async function setStep(db: D1Database, orderRef: string, step: Step, state: string, note: string, now: number, tried = false): Promise<void> {
  const c = COLS[step];
  await db
    .prepare(`UPDATE sale_auto SET ${c.state} = ?2, ${c.note} = ?3, ${c.tries} = ${c.tries} + ?4, updated_at = ?5 WHERE order_ref = ?1`)
    .bind(orderRef, state, note.slice(0, 60), tried ? 1 : 0, now)
    .run();
}

// ── The sale ────────────────────────────────────────────────────────────────

/**
 * PURE. The sale recordProgrammeSale is given for a payment: the values
 * "Yes, record the sale" posts for the same payment (lib/confirm-sale
 * confirmSaleRequest), as /api/admin/mark reads them.
 */
export function autoSaleOf(pick: { payment: PaymentRow; lead: SaleLead }, now: number): ProgrammeSale {
  const amount = Math.round(Number(pick.payment.amount) * 100) / 100;
  return {
    row: pick.lead.row,
    sent: { leadId: pick.lead.leadId, phoneLast4: pick.lead.phoneLast4 },
    amount,
    value: String(amount),
    paidAtMs: Math.min(Number(pick.payment.paid_at), now),
    recordOnly: false,
    collected: Number(undefined),
    rail: "cashfree",
    nowMs: now,
  };
}

// ── What the job is handed ──────────────────────────────────────────────────

export type InviteRequest = { row: number; leadId: string; last4: string; email: string };

export type SaleAutoDeps = {
  readModes: (db: D1Database) => Promise<Modes>;
  /** lib/pay-asks readDuePayments, every amount (so parts of one fee are seen together). */
  readPayments: (db: D1Database, now: number) => Promise<PaymentRow[] | null>;
  /** lib/record-sale-core recordProgrammeSale on the Leads tab. Never throws. */
  record: (sale: ProgrammeSale) => Promise<MarkReply>;
  /** lib/onboarding-send sendAutoLetter. Never throws. */
  sendLetter: (input: LetterInput, to: string, db: D1Database) => Promise<AutoLetterOutcome>;
  /** lib/thyrowell-invite requestInvite. */
  queueInvite: (input: InviteRequest, db: D1Database, now: number) => Promise<Reply>;
};

/** The Leads tab, opened once per run, on first use. */
function sheetOpener(): () => Promise<{ sheets: SheetsClient; sheetId: string }> {
  let opened: Promise<{ sheets: SheetsClient; sheetId: string }> | null = null;
  return () => {
    // Loaded here, not at the top: the admin helpers need the Next.js runtime.
    opened ??= import("@/app/api/admin/_lib").then((m) => m.getSheetsClient() as Promise<{ sheets: SheetsClient; sheetId: string }>);
    opened.catch(() => (opened = null));
    return opened;
  };
}

/** The real services. Each run gets its own, so the sheet is opened at most once per run. */
export function liveSaleAutoDeps(): SaleAutoDeps {
  const open = sheetOpener();
  return {
    readModes: (db) => readStoredModes(db),
    readPayments: (db, now) => readDuePayments(db, now, 1),
    record: (sale) => recordProgrammeSale(sale, { open, sheetName: SHEET_NAME }),
    sendLetter: (input, to, db) =>
      sendAutoLetter(input, to, {
        db,
        bridge: () => liveBridgeConfig(db),
        render: (html) => renderPdf(html),
        save: saveClientFile,
        send: sendClientLetter,
        now: () => Date.now(),
      }),
    queueInvite: (input, db, now) =>
      requestInvite(input, {
        mode: inviteMode(),
        config: provisionConfig(),
        db: async () => db,
        readRows: async (rows) => {
          const { sheets, sheetId } = await open();
          return readInviteRows(sheets, sheetId, rows);
        },
        now,
      }),
  };
}

// ── The run ─────────────────────────────────────────────────────────────────

const digits10 = (v: unknown) => String(v ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "").slice(-10);
const count = (r: JobResult, reason: string) => {
  r.skipped[reason] = (r.skipped[reason] ?? 0) + 1;
};

/** Her row in this run's read of the sheet, by lead id: the only one, or null. */
function rowOf(ctx: JobCtx, leadId: string): { row: number; values: string[] } | null {
  const at = headerIndex(ctx.sheet.header, "Lead ID");
  if (at < 0 || !leadId) return null;
  const hits: number[] = [];
  ctx.sheet.rows.forEach((r, i) => {
    if (String(r[at] ?? "").trim() === leadId) hits.push(i);
  });
  return hits.length === 1 ? { row: hits[0] + 2, values: ctx.sheet.rows[hits[0]] } : null;
}

/** Header title -> value, for lib/onboarding-letter quizClient and quizStartingPoint. */
function fieldsOf(header: readonly string[], values: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  header.forEach((h, i) => {
    const title = String(h ?? "").trim();
    const v = String(values[i] ?? "").trim();
    if (title && v && !(title in out)) out[title] = v;
  });
  return out;
}

async function recordSales(ctx: JobCtx, db: D1Database, modes: Modes, deps: SaleAutoDeps, r: JobResult): Promise<void> {
  const payments = await deps.readPayments(db, ctx.now);
  if (!payments) {
    count(r, "payments_unread");
    return;
  }
  const leads: LeadsInput = () => saleLeads(ctx.sheet.rows, payColumnsOf(ctx.sheet.header));
  const claimed = await readSaleAutoRows(db, payments.map((p) => p.order_ref));
  const plan = planAutoSales({ payments, leads, now: ctx.now, mode: modes.sale_auto_record, claimed: new Set(claimed.keys()) });
  let done = 0;
  for (const d of plan) {
    if (d.action === "hold" || d.action === "skip") {
      count(r, d.reason);
      continue;
    }
    if (d.action === "wait") {
      count(r, "settling");
      continue;
    }
    const who = maskPhone(d.lead.phone);
    if (done >= MAX_SALES_PER_RUN) {
      count(r, "next_run");
      continue;
    }
    done++;
    if (ctx.dryRun) {
      r.items.push({ who, action: "record_sale", detail: `₹${d.payment.amount}` });
      continue;
    }
    const claim = { orderRef: d.orderRef, leadId: d.lead.leadId, amount: Number(d.payment.amount), paidAt: Number(d.payment.paid_at) };
    if (!(await claimSale(db, claim, ctx.now))) {
      count(r, "claimed");
      continue;
    }
    const reply = await deps.record(autoSaleOf(d, ctx.now));
    const ok = reply.status === 200;
    const meta = (reply.body.meta as { status?: unknown } | undefined)?.status;
    const note = ok ? String(meta ?? "") : String(reply.body.error ?? reply.status);
    await finishSale(db, d.orderRef, { state: ok ? "recorded" : "failed", note, next: ok ? "pending" : null }, ctx.now);
    r.items.push({ who, action: ok ? "sale_recorded" : "sale_failed", detail: note });
    if (!ok) r.failed++;
    console.log(`[sale-auto] sale ${ok ? "recorded" : "failed"} ${who} ${note}`);
  }
}

async function onboard(ctx: JobCtx, db: D1Database, modes: Modes, deps: SaleAutoDeps, r: JobResult): Promise<void> {
  const rows = await openSteps(db, ctx.now);
  let letters = 0;
  let invites = 0;
  const inHours = isWithinSendingHoursIST(ctx.now);
  const inviteInHours = inHours && isWithinSendingHoursIST(ctx.now + INVITE_WAIT_MS);

  for (const s of rows) {
    const hers = rowOf(ctx, s.lead_id);
    const fields = hers ? fieldsOf(ctx.sheet.header, hers.values) : {};
    const who = { name: fields["Name"] ?? "", phone: fields["Phone"] ?? "", email: fields["Email"] ?? "" };
    const masked = maskPhone(who.phone);
    const phone10 = digits10(who.phone);

    for (const step of ["letter", "invite"] as const) {
      const state = step === "letter" ? s.letter_state : s.invite_state;
      const tries = step === "letter" ? s.letter_tries : s.invite_tries;
      if (state === "working") {
        if (ctx.now - s.updated_at < WORKING_STALE_MS || ctx.dryRun) continue;
        // A run stopped half way. A letter may have gone; queueing an invite again finds the one it made.
        if (step === "letter") await setStep(db, s.order_ref, step, "unsure", "stopped", ctx.now);
        else await setStep(db, s.order_ref, step, "pending", "stopped", ctx.now);
        continue;
      }
      if (state !== "pending") continue;

      let skip = "";
      if (!hers) skip = "row_not_found";
      else if (!modeCovers(modes.onboarding_auto, who)) skip = "mode";
      else if ((await ctx.optedOut([phone10]))?.has(phone10) !== false) skip = "opted_out";
      else if (step === "letter" && !isSendableEmail(usableEmail(who.email))) skip = "no_email";
      if (skip) {
        count(r, `${step}_${skip}`);
        if (!ctx.dryRun) await setStep(db, s.order_ref, step, "skipped", skip, ctx.now);
        continue;
      }
      if (!(step === "letter" ? inHours : inviteInHours)) {
        count(r, "outside_hours");
        continue;
      }
      if ((step === "letter" ? letters : invites) >= 1) {
        count(r, "next_run");
        continue;
      }
      if (ctx.dryRun) {
        r.items.push({ who: masked, action: step === "letter" ? "send_letter" : "queue_invite" });
        if (step === "letter") letters++;
        else invites++;
        continue;
      }
      // The step first, the send budget second: a step another run holds uses
      // no send. Out of budget: the letter goes back to pending for the next poll.
      if (!(await takeStep(db, s.order_ref, step, ctx.now))) continue;
      if (step === "letter" && !ctx.takeSend()) {
        await setStep(db, s.order_ref, step, "pending", s.letter_note ?? "", ctx.now);
        count(r, "send_budget");
        continue;
      }

      if (step === "letter") {
        letters++;
        const input = autoLetterInput({
          fields,
          amount: Number(s.amount),
          orderRef: s.order_ref,
          paidAtMs: Number(s.paid_at),
          recordedAt: s.claimed_at,
          now: ctx.now,
        });
        const out = await deps.sendLetter(input, usableEmail(who.email), db);
        const retry = out.state === "retry" && tries + 1 < MAX_STEP_TRIES;
        const state = out.state === "retry" ? (retry ? "pending" : "failed") : out.state;
        await setStep(db, s.order_ref, step, state, out.note, ctx.now, out.state === "retry");
        r.items.push({ who: masked, action: "letter", detail: `${state}${out.note ? ` ${out.note}` : ""}` });
        if (out.state === "sent" && out.note !== "already_sent") r.sent++;
        if (state === "failed" || state === "unsure") r.failed++;
        console.log(`[sale-auto] letter ${state} ${masked} ${out.note}`);
      } else {
        invites++;
        const reply = await deps.queueInvite(
          { row: hers!.row, leadId: s.lead_id, last4: phone10.slice(-4), email: usableEmail(who.email) },
          db,
          ctx.now,
        );
        const [state, note, tried] = inviteOutcome(reply);
        const final = tried && tries + 1 >= MAX_STEP_TRIES ? "failed" : state;
        await setStep(db, s.order_ref, step, final, note, ctx.now, tried);
        r.items.push({ who: masked, action: "invite", detail: `${final} ${note}` });
        if (final === "failed") r.failed++;
        console.log(`[sale-auto] invite ${final} ${masked} ${note}`);
      }
    }
  }
}

/** requestInvite's reply -> [state, note, an attempt to count towards MAX_STEP_TRIES]. */
function inviteOutcome(reply: Reply): [string, string, boolean] {
  const error = String(reply.body.error ?? "");
  if (reply.http === 200) return ["queued", reply.body.existing ? "existing" : "", false];
  if (reply.http === 404) return ["skipped", "invite_off", false];
  if (reply.http === 403) return ["skipped", "owner_only", false];
  if (reply.http === 422) return ["skipped", "no_email", false];
  if (error === "not_configured") return ["skipped", "not_configured", false];
  if (reply.http === 503) return ["pending", error || "unavailable", true];
  return ["failed", error || String(reply.http), false];
}

/** The sale job. Never throws. */
export async function runSaleAutoJobs(ctx: JobCtx, deps: SaleAutoDeps = liveSaleAutoDeps()): Promise<JobResult> {
  const r = emptyResult("sale-auto");
  try {
    const db = await ctx.db();
    if (!db) {
      count(r, "no_database");
      return r;
    }
    const modes = await deps.readModes(db);
    if (modes.sale_auto_record !== "off") await recordSales(ctx, db, modes, deps, r);
    else count(r, "sale_auto_record_off");
    // Run even when onboarding_auto is off: a sale's letter and invite are then
    // marked skipped, so turning the switch on later never sends for old sales.
    await onboard(ctx, db, modes, deps, r);
  } catch (err) {
    r.error = err instanceof Error ? err.message.slice(0, 200) : "error";
    console.error("[sale-auto] stopped:", r.error);
  }
  return r;
}

// ── The cards that stay his ─────────────────────────────────────────────────

/**
 * "Confirm this sale" cards for the payments the job will not record: every
 * card lib/pay-asks paymentsToConfirm lists, less those planAutoSales marks
 * "record" or "wait" under the stored sale_auto_record, and those the job
 * recorded or is recording. A sale the job could not record, or one it took
 * and has not answered for CLAIM_STALE_MS, is listed again. Null when the
 * payments could not be read. Never throws.
 */
export async function saleCardsForOwner(
  db: D1Database | null,
  leads: LeadsInput,
  now: number,
  read: { modes?: (db: D1Database) => Promise<Modes>; jobsOn?: boolean } = {},
): Promise<ConfirmSale[] | null> {
  try {
    if (!db) return null;
    const payments = await readDuePayments(db, now, 1);
    if (!payments) return null;
    const cards = salesToConfirm({ payments, leads, now });
    if (cards.length === 0) return cards;
    const [modes, rows] = await Promise.all([(read.modes ?? readStoredModes)(db), readSaleAutoRows(db, cards.map((c) => c.orderRef))]);
    const theJobs = new Set<string>();
    // The job records only on a poll that runs the jobs (AUTOMATION_JOBS=on);
    // until then every payment keeps its card, whatever the stored mode says.
    const jobsOn = read.jobsOn ?? process.env.AUTOMATION_JOBS === "on";
    for (const d of jobsOn ? planAutoSales({ payments, leads, now, mode: modes.sale_auto_record, claimed: new Set(rows.keys()) }) : []) {
      if (d.action === "record" || d.action === "wait") theJobs.add(d.orderRef);
    }
    for (const [ref, row] of rows) {
      if (row.sale_state === "recorded" || (row.sale_state === "claimed" && now - row.claimed_at < CLAIM_STALE_MS)) theJobs.add(ref);
    }
    return cards.filter((c) => !theJobs.has(c.orderRef));
  } catch (err) {
    console.error("[sale-auto] cards read failed:", err instanceof Error ? err.message : String(err));
    return null;
  }
}
