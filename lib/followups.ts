/**
 * lib/followups.ts — the day 1, 3 and 7 follow-ups after her roadmap: who
 * gets one today, the words, and the send record. The five-minute poll sends
 * them (lib/jobs/followups); his one-tap follow-up on the desk
 * (lib/next-action) is the same step by hand. No IO of its own: every
 * function is pure except the three D1 ones at the end, which take the
 * database as their first argument.
 *
 * WHEN
 * Day 1, 3 and 7 (FOLLOW_UP_DAYS) after the IST day her roadmap went, counted
 * as the desk counts them (followUpDueAt), and only ON that day: a follow-up
 * that could not go on its own day is not sent the next morning beside the
 * next one. The poll sends between 9 am and 9 pm IST only. Until the roadmap
 * reader is connected, the day her held, priced call took place is the
 * anchor, which is what the desk counts from today.
 *
 * STOPS (no follow-up at all this round)
 *  - she paid for the programme;
 *  - she paid a part of the fee (the ₹2,000 token or more): the saved links
 *    are for the full price;
 *  - she replied STOP;
 *  - she wrote that she is not interested (isNotInterested), on or after the
 *    day of the call;
 *  - her booking is cancelled;
 *  - she has booked another call that is still ahead (the desk stops then too).
 * SKIPS (this follow-up only)
 *  - it already went: his tap or this job recorded the mark followup_<n>
 *    (lib/journey-marks) for this round, or he typed a message to her since
 *    it fell due (the desk's own rule);
 *  - there is no saved payment link for her price;
 *  - her window is shut and the template cannot go: not approved
 *    (followup_templates_approved off), or held for #131049 (lib/wa-cap).
 *
 * HOW IT REACHES HER
 *  - Her 24-hour window open: FOLLOWUP_BODIES as a plain session message.
 *    This is the main path: free-form text is never capped, and a message
 *    with a payment link is likely to be filed MARKETING by Meta.
 *  - Shut: followup_day<d>_v1 with her first name and the link, the same
 *    words, once Meta approved it. A test holds FOLLOWUP_BODIES equal to the
 *    "Body (exact)" of docs/templates/followup_day<d>_v1.md.
 *
 * ONCE PER FOLLOW-UP (followup_claims, migrations/0034)
 * One row per woman and day, claimed before the send. Only the call that took
 * the claim sends. A send WhatsApp refused releases it (up to
 * MAX_SEND_ATTEMPTS tries); a send whose outcome is unknown keeps it, so it
 * can never go twice. A row from a round that began more than ROUND_GAP_MS
 * before this one is an earlier call's and may be claimed again.
 *
 * PRIVACY: phone_key is lib/journey-store hashKey("p:" + her last 10 digits).
 * No name, number or words of hers in D1.
 */
import type { D1Database } from "./ledger.ts";
import type { MarkKind } from "./journey-marks.ts";
import { FOLLOW_UP_DAYS, REVIEW_WINDOW_DAYS, TEMPLATE_FOR, followUpDueAt } from "./next-action.ts";
import { firstName } from "./draft-message.ts";
import { replyWindow } from "./summary.ts";
import { normalise } from "./wa-optout.ts";
import { isWonRow } from "./metrics.ts";
import { TOKEN_AMOUNT } from "./payment-links.ts";
import { phoneKey, sessionInstant } from "./reminder-plan.ts";
import { recipientOf } from "./thank-you.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** 1, 2, 3: one number per entry of FOLLOW_UP_DAYS, so a day added to the list is a follow-up of its own. */
export type FollowupN = Exclude<Partial<typeof FOLLOW_UP_DAYS>["length"], 0>;
export type FollowupDay = (typeof FOLLOW_UP_DAYS)[number];

/** A woman's call this long ago or less can still have a follow-up due (the desk's window). */
export const LOOKBACK_MS = REVIEW_WINDOW_DAYS * DAY;
/** A mark or a message from this long before the anchor belongs to this round: his pay-link tap on the call, her "not interested" right after it. */
export const SAME_ROUND_SLACK_MS = 6 * HOUR;
/** A claim whose round began this much earlier than this one's is an earlier call's: past the day-7 follow-up's own day. */
export const ROUND_GAP_MS = 8 * DAY;
/** A follow-up WhatsApp refused is tried again on a later poll, at most this many times in all. */
export const MAX_SEND_ATTEMPTS = 3;

// ── The words ────────────────────────────────────────────────────────────────

/**
 * The one wording per follow-up. {{1}} her first name, {{2}} the payment link
 * for her price. Each is the "Body (exact)" of its template doc, character
 * for character (a test holds them together): change one and the other must
 * change in the same commit, and so must Meta's copy.
 */
export const FOLLOWUP_BODIES: Readonly<Record<FollowupDay, string>> = {
  1:
    "Hi {{1}}, Swapnil here. Thank you again for your time on our call. How are you feeling about the plan we went through?\n\n" +
    "If any part of it needs more explaining, just reply here. When you are ready to begin the programme, this is your payment link:\n" +
    "{{2}}\n\n" +
    "Any question at all, I am here.",
  3:
    "Hi {{1}}, Swapnil here. Many women like to talk it over with family before they decide, and that is completely fine.\n\n" +
    "If it helps, I am happy to join a short call with them and answer their questions myself. Just reply here with a time that suits you.\n\n" +
    "Your payment link, for whenever you are ready:\n" +
    "{{2}}\n\n" +
    "Take all the time you need.",
  7:
    "Hi {{1}}, Swapnil here. This is my last message about the programme, so I do not crowd your chat.\n\n" +
    "If now is not the right time, I understand. If you decide to go ahead later, this is your payment link:\n" +
    "{{2}}\n\n" +
    "You can reply here any time with a question. Wishing you good health.",
};

/** The day (1, 3, 7) of follow-up n (1, 2, 3). */
export const dayOf = (n: FollowupN): FollowupDay => FOLLOW_UP_DAYS[n - 1];

/** The session text: her first name and the link put into the body. */
export function followupText(n: FollowupN, name: string, link: string): string {
  // Functions, not strings: a name holding "$&" must not be read as a pattern.
  return FOLLOWUP_BODIES[dayOf(n)].replace("{{1}}", () => firstName(name)).replace("{{2}}", () => link);
}

/** The template and its two parameters, as lib/next-action names them for his tap. */
export function followupTemplate(n: FollowupN, name: string, link: string): { name: string; params: string[] } {
  return { name: TEMPLATE_FOR[`followup_${n}`].name, params: [firstName(name), link] };
}

// ── "Not interested" ─────────────────────────────────────────────────────────

/**
 * Phrases that mean she is saying no, matched as whole words inside her
 * message after lib/wa-optout normalise() (lower case, no punctuation, so
 * "don't" reads "dont"). A message is a no when it holds any of them. Price
 * questions and "let me think" are not here: they are a conversation, not a no.
 */
export const NOT_INTERESTED_PHRASES: readonly string[] = [
  "not interested",
  "not intrested",
  "not intersted",
  "no interest",
  "no thanks",
  "no thank you",
  "no thankyou",
  "no thanx",
  "not now",
  "not right now",
  "not for me",
  "not joining",
  "wont join",
  "will not join",
  "not going to join",
  "dont want to join",
  "do not want to join",
  "not going ahead",
  "wont go ahead",
  "will not go ahead",
  "decided not to",
  "cant afford",
  "cannot afford",
  "can not afford",
  "nahi chahiye",
  "nahi karna",
  "nahi karni",
  "interest nahi",
  "interested nahi",
  "abhi nahi",
  "join nahi",
];

export function isNotInterested(text: string | null | undefined): boolean {
  const n = ` ${normalise(String(text ?? ""))} `;
  return n.trim().length > 0 && NOT_INTERESTED_PHRASES.some((p) => n.includes(` ${p} `));
}

// ── When ─────────────────────────────────────────────────────────────────────

/** The follow-up whose IST day is today, or null. */
export function dueFollowup(anchorAt: number, now: number): { n: FollowupN; day: FollowupDay; at: number } | null {
  if (!Number.isFinite(anchorAt) || !Number.isFinite(now)) return null;
  for (const [i, day] of FOLLOW_UP_DAYS.entries()) {
    const n = (i + 1) as FollowupN;
    const at = followUpDueAt(anchorAt, n);
    if (at <= now && now < at + DAY) return { n, day, at };
  }
  return null;
}

// ── Who: the Leads sheet ─────────────────────────────────────────────────────

/** One woman with a call in the last LOOKBACK_MS, from her Leads rows. */
export type FollowupPerson = {
  phone10: string;
  name: string;
  email: string;
  /** Start of her latest call that has begun, ms. */
  sessionAt: number;
  /** A programme sale on any of her rows (lib/metrics isWonRow), or a sale marked at any amount. */
  paid: boolean;
  /** A payment of TOKEN_AMOUNT or more on any of her rows: a part of the fee when she is not `paid`. */
  partPaid: boolean;
  /** The row of that call says Booking Status "Cancelled". */
  cancelled: boolean;
  /** Another booking of hers, not cancelled, is still ahead. */
  bookedAgain: boolean;
};

const norm = (s: string) => String(s ?? "").trim().toLowerCase();
const cell = (row: string[], i: number) => (i < 0 ? "" : String(row?.[i] ?? "").trim());
const amount = (v: string): number | null => {
  const cleaned = String(v ?? "").replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

/**
 * Every woman whose latest call began in the last LOOKBACK_MS, grouped by her
 * last ten digits. Only a plainly Indian number counts (lib/thank-you
 * recipientOf): putting 91 before the last ten digits of a foreign number
 * would message a stranger. Columns are found by header name: the booking columns by
 * their first match (as the poll's reminders find them), the money columns
 * by their last (as lib/metrics-source does, where older layouts left
 * duplicates). The slot's time sits in the column right of "Session Date",
 * which has no header (lib/booking-state). No "Session Date" column: nobody.
 */
export function peopleFromSheet(sheet: { header: string[]; rows: string[][] }, now: number): FollowupPerson[] {
  const h = sheet.header.map(norm);
  const first = (t: string) => h.indexOf(norm(t));
  const last = (t: string) => h.lastIndexOf(norm(t));
  const C = {
    name: first("Name"),
    phone: first("Phone"),
    email: first("Email"),
    status: first("Booking Status"),
    session: first("Session Date"),
    closed: last("Closed ₹"),
    paidAmount: last("Paid Amount"),
    programmeValue: last("Programme Value"),
  };
  if (C.phone < 0 || C.session < 0) return [];
  const byPhone = new Map<string, FollowupPerson>();
  for (const row of sheet.rows) {
    // A number read back as a float ("9876543210.0") is still hers.
    const phone10 = recipientOf(cell(row, C.phone).replace(/\.0$/, ""))?.phone10;
    if (!phone10) continue;
    const p = byPhone.get(phone10) ?? { phone10, name: "", email: "", sessionAt: 0, paid: false, partPaid: false, cancelled: false, bookedAgain: false };
    byPhone.set(phone10, p);
    const [closedAmt, programmeValue] = [amount(cell(row, C.closed)), amount(cell(row, C.programmeValue))];
    // A sale marked at any amount stops the messages, though lib/metrics counts one only above the fee line.
    if ((closedAmt ?? 0) > 0 || (programmeValue ?? 0) > 0 || isWonRow({ closedAmt, programmeValue, paidAmount: amount(cell(row, C.paidAmount)) })) {
      p.paid = true;
    }
    if ((amount(cell(row, C.paidAmount)) ?? 0) >= TOKEN_AMOUNT) p.partPaid = true;
    const at = sessionInstant(cell(row, C.session), cell(row, C.session + 1));
    if (at === null) continue;
    const cancelled = /^cancel/i.test(cell(row, C.status));
    if (at > now) {
      if (!cancelled) p.bookedAgain = true;
      continue;
    }
    if (now - at > LOOKBACK_MS || at <= p.sessionAt) continue;
    Object.assign(p, { name: cell(row, C.name), email: cell(row, C.email), sessionAt: at, cancelled });
  }
  return [...byPhone.values()].filter((p) => p.sessionAt > 0);
}

// ── Anchor, until the roadmap reader is connected: the Calls tab ─────────────

/** The Calls-tab fields this reads (lib/crm-calls CallRow). */
export type CallLike = { phone: string; occurredAt: string; attended: string; pricePitched: string; amountAgreed: string };

/**
 * Her latest call in the last LOOKBACK_MS that she attended and where a price
 * was named: its start, and the amount agreed or else the price pitched
 * (lib/next-action quotedOf). Null when there is none.
 */
export function callAnchorFor(calls: readonly CallLike[], phone10: string, now: number): { at: number; amount: number } | null {
  let best: { at: number; amount: number } | null = null;
  for (const c of calls) {
    if (phoneKey(c.phone) !== phone10 || !/^y/i.test(String(c.attended ?? "").trim())) continue;
    const price = amount(c.amountAgreed) || amount(c.pricePitched);
    const at = Date.parse(String(c.occurredAt ?? ""));
    if (!price || !Number.isFinite(at) || at > now || now - at > LOOKBACK_MS) continue;
    if (!best || at > best.at) best = { at, amount: price };
  }
  return best;
}

// ── Her thread ───────────────────────────────────────────────────────────────

/** The Messages-tab fields this reads (lib/wa-messages WaMessage). */
export type MessageLike = { ts: string; phone: string; direction: "in" | "out"; text: string };

export type Thread = {
  /** Her messages to us. */
  inbound: { at: number; text: string }[];
  /** Last message typed by a person to her: not a "[template]" or "[delivery failed]" line. 0 = never. */
  lastManualOut: number;
  /** Her 24-hour window, computed the way the inbox computes it (lib/summary replyWindow). */
  windowOpen: boolean;
};

export function threadOf(messages: readonly MessageLike[], phone10: string, now: number): Thread {
  const hers = messages.filter((m) => phoneKey(m.phone) === phone10);
  const inbound: Thread["inbound"] = [];
  let lastManualOut = 0;
  for (const m of hers) {
    const at = Date.parse(m.ts);
    if (!Number.isFinite(at)) continue;
    if (m.direction === "in") inbound.push({ at, text: m.text });
    else if (!/^\[/.test(m.text ?? "") && at > lastManualOut) lastManualOut = at;
  }
  return { inbound, lastManualOut, windowOpen: replyWindow(hers, phone10, now).open };
}

// ── The decision ─────────────────────────────────────────────────────────────

export type StopReason = "paid" | "part_paid" | "opted_out" | "cancelled" | "booked_again";
export type SkipReason =
  | StopReason
  | "no_anchor"
  | "not_interested"
  | "not_due"
  | "already_sent"
  | "wrote_by_hand"
  | "no_link"
  | "capped"
  | "window_closed";

export type FollowupFacts = {
  name: string;
  paid: boolean;
  partPaid: boolean;
  optedOut: boolean;
  cancelled: boolean;
  bookedAgain: boolean;
  /** Her roadmap's send time, or her held call's start; null when neither. */
  anchorAt: number | null;
  /** The payment link for her price (lib/payment-links payLinkFor), or null. */
  link: string | null;
  marks: Partial<Record<MarkKind, { at: number }>>;
  thread: Thread;
  /** followup_templates_approved. */
  templateApproved: boolean;
  /** A marketing template to her is held for #131049 right now. */
  capped: boolean;
};

export type FollowupSend = {
  n: FollowupN;
  day: FollowupDay;
  /** IST midnight of the day it fell due. */
  dueAt: number;
  via: "session" | "template";
  text: string;
  /** The template, when it may go: the send itself when the window is shut, the fallback when Meta says it is shut after all. */
  template: { name: string; params: string[] } | null;
};

export type FollowupDecision = { send: true; plan: FollowupSend } | { send: false; reason: SkipReason };

/** The stops the Leads sheet and the STOP list answer, before anything else is read. */
export function standingStop(f: Pick<FollowupFacts, "paid" | "partPaid" | "optedOut" | "cancelled" | "bookedAgain">): StopReason | null {
  if (f.paid) return "paid";
  if (f.partPaid) return "part_paid";
  if (f.optedOut) return "opted_out";
  if (f.cancelled) return "cancelled";
  if (f.bookedAgain) return "booked_again";
  return null;
}

export function decideFollowup(f: FollowupFacts, now: number): FollowupDecision {
  const skip = (reason: SkipReason): FollowupDecision => ({ send: false, reason });
  const stop = standingStop(f);
  if (stop) return skip(stop);
  if (f.anchorAt === null || !Number.isFinite(f.anchorAt)) return skip("no_anchor");
  const from = f.anchorAt - SAME_ROUND_SLACK_MS;
  if (f.thread.inbound.some((m) => m.at >= from && isNotInterested(m.text))) return skip("not_interested");
  const due = dueFollowup(f.anchorAt, now);
  if (!due) return skip("not_due");
  const mark = f.marks[`followup_${due.n}`];
  if (mark && Number.isFinite(mark.at) && mark.at >= from) return skip("already_sent");
  if (f.thread.lastManualOut >= due.at) return skip("wrote_by_hand");
  if (!f.link) return skip("no_link");
  const template = f.templateApproved && !f.capped ? followupTemplate(due.n, f.name, f.link) : null;
  const via = f.thread.windowOpen ? "session" : template ? "template" : null;
  if (!via) return skip(f.templateApproved ? "capped" : "window_closed");
  return { send: true, plan: { n: due.n, day: due.day, dueAt: due.at, via, text: followupText(due.n, f.name, f.link), template } };
}

// ── The send record (D1) ─────────────────────────────────────────────────────

/** Same schema as migrations/0034_followup_claims.sql (a test holds the two together). */
export const FOLLOWUP_CLAIMS_DDL = `CREATE TABLE IF NOT EXISTS followup_claims (
  phone_key   TEXT NOT NULL,
  day         INTEGER NOT NULL,
  anchor_at   INTEGER NOT NULL,
  claimed_at  INTEGER,
  sent_at     INTEGER,
  via         TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (phone_key, day)
)`;

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(FOLLOWUP_CLAIMS_DDL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

/**
 * Take the claim on one follow-up. true: this caller sends it. One statement
 * decides, so two polls at the same moment cannot both win. Refused while a
 * send is in progress or its outcome is unknown (claimed_at set), once it was
 * sent, and after MAX_SEND_ATTEMPTS; a row from an earlier round is replaced.
 */
export async function claimFollowup(
  db: D1Database,
  c: { key: string; day: FollowupDay; anchorAt: number; now: number },
): Promise<boolean> {
  await ensureTable(db);
  const res = await db
    .prepare(
      `INSERT INTO followup_claims (phone_key, day, anchor_at, claimed_at, attempts) VALUES (?1, ?2, ?3, ?4, 1)
       ON CONFLICT(phone_key, day) DO UPDATE SET
         anchor_at = excluded.anchor_at, claimed_at = excluded.claimed_at,
         sent_at = CASE WHEN followup_claims.anchor_at < ?5 THEN NULL ELSE followup_claims.sent_at END,
         via = CASE WHEN followup_claims.anchor_at < ?5 THEN NULL ELSE followup_claims.via END,
         attempts = CASE WHEN followup_claims.anchor_at < ?5 THEN 1 ELSE followup_claims.attempts + 1 END
       WHERE followup_claims.anchor_at < ?5
          OR (followup_claims.claimed_at IS NULL AND followup_claims.sent_at IS NULL AND followup_claims.attempts < ?6)`,
    )
    .bind(c.key, c.day, c.anchorAt, c.now, c.anchorAt - ROUND_GAP_MS, MAX_SEND_ATTEMPTS)
    .run();
  return Number(res?.meta?.changes ?? 0) > 0;
}

/** It went: record when and how. The row stays claimed, so it never goes again this round. */
export async function markFollowupSent(db: D1Database, key: string, day: FollowupDay, sent: { now: number; via: "session" | "template" }): Promise<void> {
  await ensureTable(db);
  await db
    .prepare("UPDATE followup_claims SET sent_at = ?3, via = ?4 WHERE phone_key = ?1 AND day = ?2")
    .bind(key, day, sent.now, sent.via)
    .run();
}

/** WhatsApp refused it: drop the claim so a later poll can try again. */
export async function releaseFollowup(db: D1Database, key: string, day: FollowupDay): Promise<void> {
  await ensureTable(db);
  await db
    .prepare("UPDATE followup_claims SET claimed_at = NULL WHERE phone_key = ?1 AND day = ?2 AND sent_at IS NULL")
    .bind(key, day)
    .run();
}
