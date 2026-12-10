/**
 * lib/wa-flow-state.ts — SERVER ONLY. What the WhatsApp booking flow
 * remembers between messages, in D1 (thyroid-ledger, binding LEDGER,
 * migrations/0014_wa_flow_state.sql).
 *
 * Two tables:
 *   wa_flow_state   one row per lead phone (hashed): her answer to the report
 *                   question, when a report first arrived, when she was last
 *                   thanked for one, the one free reminder, and the pre-call
 *                   story. Every "only once" in the flow is a single atomic
 *                   UPDATE here, so two isolates can never both send.
 *   wa_message_map  outgoing booking message id (wamid) → Cal.com booking uid
 *                   and the slot it spoke about. A button tap carries the id of
 *                   the message it was on (context.id), so a "Confirm my call"
 *                   tap on an OLD message still resolves to her booking.
 *
 * PRIVACY: the phone is stored only as hashKey("p:<10 digits>"), the same key
 * drive_files.phone_key uses, so the CRM can join the two. No name, phone or
 * email.
 *
 * Degrades like lib/ledger.ts: with no binding (Vercel copy, next dev,
 * node --test without a fake) every reader returns "nothing stored" and every
 * claim returns "unclaimed". Nothing exported here throws.
 */
import { hashKey } from "./journey-store.ts";
import type { D1Database } from "./ledger.ts";

export type ReportAnswer = "yes" | "no" | "old";
export const REPORT_ANSWERS: readonly ReportAnswer[] = ["yes", "no", "old"];

export type FlowState = {
  phoneKey: string;
  reportAnswer: ReportAnswer | null;
  reportAskedAt: number | null;
  reportAnsweredAt: number | null;
  reportReceivedAt: number | null;
  reportAckedAt: number | null;
  reportNudgedAt: number | null;
  storyAt: number | null;
  updatedAt: number;
};

/** won: this call took it, act. taken: someone already did, do not act.
 *  unclaimed: no ledger or it failed to answer. Each caller decides what
 *  unclaimed means for it (the ack and the nudge stay quiet; see their notes). */
export type FlowClaim = "won" | "taken" | "unclaimed";

export type MessageKind = "confirm" | "rescheduled" | "reminder";
export type MappedMessage = { messageId: string; uid: string; kind: MessageKind; startMs: number | null; at: number };

/** Same schema as migrations/0014_wa_flow_state.sql (a test holds the two together). */
export const WA_FLOW_DDL = [
  `CREATE TABLE IF NOT EXISTS wa_flow_state (
    phone_key            TEXT PRIMARY KEY,
    report_answer        TEXT,
    report_asked_at      INTEGER,
    report_answered_at   INTEGER,
    report_received_at   INTEGER,
    report_acked_at      INTEGER,
    report_nudged_at     INTEGER,
    story_at             INTEGER,
    updated_at           INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wa_message_map (
    message_id  TEXT PRIMARY KEY,
    uid         TEXT NOT NULL,
    kind        TEXT NOT NULL,
    start_ms    INTEGER,
    at          INTEGER NOT NULL
  )`,
];

/** "Got it" at most once a day, however many pages she sends. */
export const REPORT_ACK_GAP_MS = 24 * 60 * 60 * 1000;
/** One pre-call story per lead in this window: a reschedule chain is one call. */
export const STORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const TIMEOUT_MS = 2000;
const readyDbs = new WeakSet<D1Database>();

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The last 10 digits: how every part of the funnel names a phone. "" when fewer. */
export function phone10Of(phone: string): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

/** The stored key for a phone: hashKey("p:<10 digits>"), as drive_files uses. "" for no phone. */
export async function phoneKeyOf(phone: string): Promise<string> {
  const p10 = phone10Of(phone);
  return p10 ? hashKey(`p:${p10}`) : "";
}

async function ready(db: D1Database): Promise<void> {
  if (readyDbs.has(db)) return;
  await within(TIMEOUT_MS, db.batch(WA_FLOW_DDL.map((sql) => db.prepare(sql))));
  readyDbs.add(db);
}

/** Makes sure her row exists, so every stamp below is a plain conditional UPDATE. */
async function ensureRow(db: D1Database, key: string, at: number): Promise<void> {
  await within(
    TIMEOUT_MS,
    db.prepare(`INSERT OR IGNORE INTO wa_flow_state (phone_key, updated_at) VALUES (?1, ?2)`).bind(key, at).run(),
  );
}

type Row = {
  phone_key: string;
  report_answer: string | null;
  report_asked_at: number | null;
  report_answered_at: number | null;
  report_received_at: number | null;
  report_acked_at: number | null;
  report_nudged_at: number | null;
  story_at: number | null;
  updated_at: number;
};

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

function toState(r: Row): FlowState {
  const answer = REPORT_ANSWERS.includes(r.report_answer as ReportAnswer) ? (r.report_answer as ReportAnswer) : null;
  return {
    phoneKey: r.phone_key,
    reportAnswer: answer,
    reportAskedAt: num(r.report_asked_at),
    reportAnsweredAt: num(r.report_answered_at),
    reportReceivedAt: num(r.report_received_at),
    reportAckedAt: num(r.report_acked_at),
    reportNudgedAt: num(r.report_nudged_at),
    storyAt: num(r.story_at),
    updatedAt: Number(r.updated_at),
  };
}

/**
 * Runs an atomic "stamp it if not yet" UPDATE for her phone. The UPDATE's
 * WHERE clause carries the condition; one changed row means this call won.
 */
async function claim(
  db: D1Database | null,
  phone: string,
  at: number,
  label: string,
  sql: string,
  extra: unknown[] = [],
): Promise<FlowClaim> {
  if (!db) return "unclaimed";
  const key = await phoneKeyOf(phone);
  if (!key) return "unclaimed";
  try {
    await ready(db);
    await ensureRow(db, key, at);
    const r = await within(TIMEOUT_MS, db.prepare(sql).bind(key, at, ...extra).run());
    const changes = r?.meta?.changes;
    if (changes === 1) return "won";
    if (changes === 0) return "taken";
    return "unclaimed";
  } catch (err) {
    console.error(`[wa-flow-state] ${label} failed:`, errText(err));
    return "unclaimed";
  }
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** Her stored state, or null (none yet, or no ledger). Never throws. */
export async function readFlowState(db: D1Database | null, phone: string): Promise<FlowState | null> {
  if (!db) return null;
  const key = await phoneKeyOf(phone);
  if (!key) return null;
  try {
    await ready(db);
    const r = await within(TIMEOUT_MS, db.prepare(`SELECT * FROM wa_flow_state WHERE phone_key = ?1`).bind(key).first<Row>());
    return r ? toState(r) : null;
  } catch (err) {
    console.error("[wa-flow-state] read failed:", errText(err));
    return null;
  }
}

/**
 * Every stored state for these phones in ONE read, keyed by the 10-digit phone
 * as given. For the reminder cron, which checks a whole run of candidates.
 * null when the ledger could not answer (the caller then holds report-based
 * sends rather than guessing); an empty map when nothing is stored.
 */
export async function readFlowStates(db: D1Database | null, phones: string[]): Promise<Map<string, FlowState> | null> {
  const out = new Map<string, FlowState>();
  if (!db) return null;
  const byKey = new Map<string, string>();
  for (const p of phones) {
    const p10 = phone10Of(p);
    if (p10) byKey.set(await phoneKeyOf(p10), p10);
  }
  if (!byKey.size) return out;
  try {
    await ready(db);
    // A few hundred rows at most: one full read beats one lookup per phone.
    const res = await within(TIMEOUT_MS, db.prepare(`SELECT * FROM wa_flow_state`).all<Row>());
    for (const r of res?.results ?? []) {
      const p10 = byKey.get(r.phone_key);
      if (p10) out.set(p10, toState(r));
    }
    return out;
  } catch (err) {
    console.error("[wa-flow-state] bulk read failed:", errText(err));
    return null;
  }
}

// ── The report question ─────────────────────────────────────────────────────

/** We asked her the report question. Returns won the first time only. */
export function markReportAsked(db: D1Database | null, phone: string, at: number): Promise<FlowClaim> {
  return claim(
    db, phone, at, "report asked",
    `UPDATE wa_flow_state SET report_asked_at = ?2, updated_at = ?2 WHERE phone_key = ?1 AND report_asked_at IS NULL`,
  );
}

/**
 * Her answer (a button tap). The latest answer wins, so a "No report yet"
 * followed later by "Yes, I will send it" counts as yes. won when the stored
 * answer changed, taken when it was already this answer (a double tap).
 */
export function recordReportAnswer(db: D1Database | null, phone: string, answer: ReportAnswer, at: number): Promise<FlowClaim> {
  if (!REPORT_ANSWERS.includes(answer)) return Promise.resolve("unclaimed");
  return claim(
    db, phone, at, "report answer",
    `UPDATE wa_flow_state SET report_answer = ?3, report_answered_at = ?2, updated_at = ?2
     WHERE phone_key = ?1 AND (report_answer IS NULL OR report_answer <> ?3)`,
    [answer],
  );
}

/** A report file arrived. won the first time only; later files keep the first stamp. */
export function markReportReceived(db: D1Database | null, phone: string, at: number): Promise<FlowClaim> {
  return claim(
    db, phone, at, "report received",
    `UPDATE wa_flow_state SET report_received_at = ?2, updated_at = ?2 WHERE phone_key = ?1 AND report_received_at IS NULL`,
  );
}

/**
 * May we send "Got it, thank you"? won at most once per REPORT_ACK_GAP_MS,
 * so ten pages in a row get one thank-you. unclaimed (no ledger): do NOT send;
 * a missing thank-you costs less than ten of them.
 */
export function claimReportAck(db: D1Database | null, phone: string, at: number, gapMs = REPORT_ACK_GAP_MS): Promise<FlowClaim> {
  return claim(
    db, phone, at, "report ack",
    `UPDATE wa_flow_state SET report_acked_at = ?2, updated_at = ?2
     WHERE phone_key = ?1 AND (report_acked_at IS NULL OR report_acked_at <= ?2 - ?3)`,
    [gapMs],
  );
}

/**
 * The one free report reminder. won once per lead, and only while no report
 * has arrived and her answer still fits the kind: "answered" needs yes (or
 * old); "unanswered" needs no answer at all and the question asked. The
 * conditions are in the UPDATE, so a report or an answer that lands between
 * the cron's read and its send still stops it. Both kinds share one stamp, so
 * she never gets both. unclaimed: do NOT send.
 */
export function claimReportNudge(
  db: D1Database | null,
  phone: string,
  at: number,
  kind: "answered" | "unanswered" = "answered",
): Promise<FlowClaim> {
  const answerCondition =
    kind === "answered"
      ? "report_answer IN ('yes', 'old')"
      : "report_answer IS NULL AND report_asked_at IS NOT NULL";
  return claim(
    db, phone, at, "report nudge",
    `UPDATE wa_flow_state SET report_nudged_at = ?2, updated_at = ?2
     WHERE phone_key = ?1 AND report_nudged_at IS NULL AND report_received_at IS NULL
       AND ${answerCondition}`,
  );
}

/**
 * Gives a stamp back when the message it guarded definitely did not go (Meta
 * refused it or it was never sent), so her next tap or message can try again.
 * Only the stamp this call wrote (same `at`) is cleared. Never on an unknown
 * outcome (a timeout): then it stays, so she can never get it twice.
 */
async function release(db: D1Database | null, phone: string, at: number, column: "report_asked_at" | "story_at", label: string): Promise<boolean> {
  if (!db) return false;
  const key = await phoneKeyOf(phone);
  if (!key) return false;
  try {
    await ready(db);
    const r = await within(
      TIMEOUT_MS,
      db.prepare(`UPDATE wa_flow_state SET ${column} = NULL WHERE phone_key = ?1 AND ${column} = ?2`).bind(key, at).run(),
    );
    return r?.meta?.changes === 1;
  } catch (err) {
    console.error(`[wa-flow-state] ${label} release failed:`, errText(err));
    return false;
  }
}

/** The reply to her answer did not go: forget the answer this call stored, so her next tap is recorded and answered. */
export async function releaseReportAnswer(db: D1Database | null, phone: string, at: number): Promise<boolean> {
  if (!db) return false;
  const key = await phoneKeyOf(phone);
  if (!key) return false;
  try {
    await ready(db);
    const r = await within(
      TIMEOUT_MS,
      db
        .prepare(`UPDATE wa_flow_state SET report_answer = NULL, report_answered_at = NULL WHERE phone_key = ?1 AND report_answered_at = ?2`)
        .bind(key, at)
        .run(),
    );
    return r?.meta?.changes === 1;
  } catch (err) {
    console.error("[wa-flow-state] report answer release failed:", errText(err));
    return false;
  }
}

/** The report question did not go: ask again on her next Confirm tap. */
export function releaseReportAsked(db: D1Database | null, phone: string, at: number): Promise<boolean> {
  return release(db, phone, at, "report_asked_at", "report asked");
}

/** The story did not go: it may go on her next first-tap or first report. */
export function releaseStoryStamp(db: D1Database | null, phone: string, at: number): Promise<boolean> {
  return release(db, phone, at, "story_at", "story");
}

/**
 * The pre-call story: once per lead per STORY_WINDOW_MS, so a booking that is
 * rescheduled twice (three Cal.com uids) still gets it once.
 */
export function claimStory(db: D1Database | null, phone: string, at: number, windowMs = STORY_WINDOW_MS): Promise<FlowClaim> {
  return claim(
    db, phone, at, "story",
    `UPDATE wa_flow_state SET story_at = ?2, updated_at = ?2
     WHERE phone_key = ?1 AND (story_at IS NULL OR story_at <= ?2 - ?3)`,
    [windowMs],
  );
}

// ── Outgoing message → booking ──────────────────────────────────────────────

/** Remember which booking a message we sent was about. Never throws. */
export async function recordMessage(db: D1Database | null, m: MappedMessage): Promise<boolean> {
  if (!db || !m.messageId || !m.uid) return false;
  try {
    await ready(db);
    await within(
      TIMEOUT_MS,
      db
        .prepare(
          `INSERT INTO wa_message_map (message_id, uid, kind, start_ms, at) VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT(message_id) DO UPDATE SET uid = ?2, kind = ?3, start_ms = ?4, at = ?5`,
        )
        .bind(m.messageId, m.uid, m.kind, m.startMs, m.at)
        .run(),
    );
    return true;
  } catch (err) {
    console.error("[wa-flow-state] message map write failed:", errText(err));
    return false;
  }
}

/** The booking a tapped message was about, or null. Never throws. */
export async function lookupMessage(db: D1Database | null, messageId: string): Promise<MappedMessage | null> {
  if (!db || !messageId) return null;
  try {
    await ready(db);
    const r = await within(
      TIMEOUT_MS,
      db
        .prepare(`SELECT message_id, uid, kind, start_ms, at FROM wa_message_map WHERE message_id = ?1`)
        .bind(messageId)
        .first<{ message_id: string; uid: string; kind: string; start_ms: number | null; at: number }>(),
    );
    if (!r) return null;
    return { messageId: r.message_id, uid: r.uid, kind: r.kind as MessageKind, startMs: num(r.start_ms), at: Number(r.at) };
  } catch (err) {
    console.error("[wa-flow-state] message map read failed:", errText(err));
    return null;
  }
}
