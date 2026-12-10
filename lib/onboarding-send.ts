/**
 * lib/onboarding-send.ts — SERVER ONLY. The send record for onboarding
 * letters emailed from his Gmail (POST /api/admin/onboarding/send), in D1
 * (thyroid-ledger, table onboarding_letters, migrations/0030).
 *
 * A send is not idempotent: every one that succeeds is another email in her
 * inbox. So a press first CLAIMS the letter, and only the press holding the
 * claim calls the bridge:
 *   claimLetterSend    take the claim, or say why not (already sent, a send
 *                      already in progress)
 *   markLetterSent     the email went: record it and drop the claim
 *   releaseLetterClaim the email did not go: drop the claim so he can retry
 *   readLetterStatus   when each letter last went, for the button
 * A claim older than CLAIM_TTL_MS no longer blocks, so a send that died half
 * way never locks the button for good.
 *
 * Every D1 function takes the database as its first argument; the route
 * passes getLedgerDb(), the tests pass node:sqlite. Each creates the table
 * itself the first time, so sending works before the migration is applied.
 *
 * PRIVACY (migrations/0001): no raw name, phone or email in D1. Her phone is
 * stored as phone_key (lib/journey-store hashKey of "p:" + 10 digits); her
 * address is checked here and passed through, never stored.
 */
import type { D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { LETTER_MAX_BODY, LETTER_MAX_SENDER_NAME, LETTER_MAX_SUBJECT, digits10 } from "./drive.ts";

/** A claim younger than this blocks a second press. */
export const CLAIM_TTL_MS = 2 * 60 * 1000;
/** Most letters one status read answers for. */
export const MAX_STATUS_IDS = 100;

/** Same schema as migrations/0030_onboarding_letters.sql (a test holds the two together). */
export const ONBOARDING_LETTERS_DDL = `CREATE TABLE IF NOT EXISTS onboarding_letters (
  letter_id        TEXT PRIMARY KEY,
  phone_key        TEXT NOT NULL,
  drive_file_id    TEXT,
  sent_at          INTEGER,
  claimed_at       INTEGER,
  gmail_message_id TEXT,
  send_count       INTEGER NOT NULL DEFAULT 0
)`;

/**
 * One plain address: no display name, no list, no spaces. The same pattern as
 * EMAIL_RE_ in scripts/drive-bridge.gs (a test holds the two equal).
 */
export const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const MAX_EMAIL = 254;

export function isSendableEmail(s: unknown): s is string {
  return typeof s === "string" && s.length <= MAX_EMAIL && EMAIL_RE.test(s);
}

const LETTER_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
/** Drive file ids are letters, digits, "-" and "_". */
const FILE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

export function isLetterId(s: unknown): s is string {
  return typeof s === "string" && LETTER_ID_RE.test(s);
}

export type LetterSendRequest = {
  letterId: string;
  phone10: string;
  fileId: string;
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  name: string;
  resend: boolean;
};

export type LetterSendCheck =
  | { ok: true; value: LetterSendRequest }
  | { ok: false; error: string; hint: string };

const bad = (error: string, hint: string): LetterSendCheck => ({ ok: false, error, hint });
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The route's body, checked and normalised; or what is wrong with it, in words he can act on. */
export function checkLetterSend(body: unknown): LetterSendCheck {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const letterId = str(b.letterId).trim();
  if (!isLetterId(letterId)) return bad("bad_letter", "This letter has no id. Make the letter again, then send.");
  const phone10 = digits10(str(b.phone));
  if (phone10.length !== 10) return bad("need_phone", "Her folder is found by her phone number, and this letter has none.");
  const fileId = str(b.fileId).trim();
  if (!FILE_ID_RE.test(fileId)) return bad("need_file", "Save the letter PDF to her Drive folder first, then send.");
  const to = str(b.to).trim();
  if (!isSendableEmail(to)) return bad("bad_recipient", "Type one email address for her, like name@gmail.com, with nothing else around it.");
  const subject = str(b.subject).replace(/[\r\n]+/g, " ").trim();
  if (!subject) return bad("no_subject", "The email has no subject. Add one and send again.");
  if (subject.length > LETTER_MAX_SUBJECT) return bad("too_long", `The subject is over ${LETTER_MAX_SUBJECT} characters. Shorten it.`);
  const textBody = str(b.textBody);
  const htmlBody = str(b.htmlBody);
  if (!textBody.trim() && !htmlBody.trim()) return bad("no_body", "The email has no text. Add the letter text and send again.");
  if (textBody.length > LETTER_MAX_BODY || htmlBody.length > LETTER_MAX_BODY) {
    return bad("too_long", `The email text is over ${LETTER_MAX_BODY.toLocaleString("en-IN")} characters. Shorten it.`);
  }
  const name = str(b.name).replace(/[\r\n"<>]+/g, " ").trim();
  if (name.length > LETTER_MAX_SENDER_NAME) return bad("too_long", `The sender name is over ${LETTER_MAX_SENDER_NAME} characters. Shorten it.`);
  return { ok: true, value: { letterId, phone10, fileId, to, subject, textBody, htmlBody, name, resend: b.resend === true } };
}

/** Ids from "?ids=a,b,c": valid ones only, no repeats, at most MAX_STATUS_IDS. */
export function parseLetterIds(raw: string | null | undefined): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? "").split(",")) {
    const id = part.trim();
    if (isLetterId(id) && !out.includes(id)) out.push(id);
    if (out.length >= MAX_STATUS_IDS) break;
  }
  return out;
}

// ── D1 ─────────────────────────────────────────────────────────────────────

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(ONBOARDING_LETTERS_DDL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

export type ClaimResult =
  | { ok: true }
  | { ok: false; reason: "already_sent"; sentAt: number }
  | { ok: false; reason: "in_flight" }
  | { ok: false; reason: "wrong_client" };

type LetterRow = { phone_key: string; sent_at: number | null; claimed_at: number | null; send_count: number };

/**
 * Take the claim on one letter. Refused when a claim younger than
 * CLAIM_TTL_MS is held (in_flight), when it was already sent and `resend` is
 * false (already_sent), or when the letter id is on record for another
 * phone (wrong_client). One statement decides, so two presses at the same
 * moment cannot both win.
 */
export async function claimLetterSend(
  db: D1Database,
  letterId: string,
  phone10: string,
  now: number,
  resend: boolean,
): Promise<ClaimResult> {
  await ensureTable(db);
  const phoneKey = await hashKey(`p:${digits10(phone10)}`);
  const res = await db
    .prepare(
      `INSERT INTO onboarding_letters (letter_id, phone_key, claimed_at, send_count) VALUES (?1, ?2, ?3, 0)
       ON CONFLICT(letter_id) DO UPDATE SET claimed_at = excluded.claimed_at
       WHERE onboarding_letters.phone_key = excluded.phone_key
         AND (onboarding_letters.claimed_at IS NULL OR onboarding_letters.claimed_at <= ?4)
         AND (onboarding_letters.sent_at IS NULL OR ?5 = 1)`,
    )
    .bind(letterId, phoneKey, now, now - CLAIM_TTL_MS, resend ? 1 : 0)
    .run();
  if (Number(res?.meta?.changes ?? 0) > 0) return { ok: true };

  const row = await db
    .prepare("SELECT phone_key, sent_at, claimed_at, send_count FROM onboarding_letters WHERE letter_id = ?1")
    .bind(letterId)
    .first<LetterRow>();
  if (row && row.phone_key !== phoneKey) return { ok: false, reason: "wrong_client" };
  if (row && row.claimed_at != null && row.claimed_at > now - CLAIM_TTL_MS) return { ok: false, reason: "in_flight" };
  if (row && row.sent_at != null) return { ok: false, reason: "already_sent", sentAt: Number(row.sent_at) };
  // The row changed between the two statements: another press holds it now.
  return { ok: false, reason: "in_flight" };
}

/** The email went: record when, which file and which Gmail message, and drop the claim. */
export async function markLetterSent(
  db: D1Database,
  letterId: string,
  sent: { fileId: string; messageId: string; now: number },
): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      `UPDATE onboarding_letters
          SET sent_at = ?2, claimed_at = NULL, drive_file_id = ?3, gmail_message_id = ?4, send_count = send_count + 1
        WHERE letter_id = ?1`,
    )
    .bind(letterId, sent.now, sent.fileId, sent.messageId)
    .run();
}

/** The email did not go: drop the claim so the next press can try again. */
export async function releaseLetterClaim(db: D1Database, letterId: string): Promise<void> {
  await ensureTable(db);
  await db.prepare("UPDATE onboarding_letters SET claimed_at = NULL WHERE letter_id = ?1").bind(letterId).run();
}

export type LetterStatus = { sentAt: number | null; sendCount: number };

/** When each of these letters last went, for the ones on record. */
export async function readLetterStatus(db: D1Database, letterIds: string[]): Promise<Record<string, LetterStatus>> {
  const out: Record<string, LetterStatus> = {};
  const ids = letterIds.filter(isLetterId).slice(0, MAX_STATUS_IDS);
  if (!ids.length) return out;
  await ensureTable(db);
  const marks = ids.map((_, i) => `?${i + 1}`).join(", ");
  const { results } = await db
    .prepare(`SELECT letter_id, sent_at, send_count FROM onboarding_letters WHERE letter_id IN (${marks})`)
    .bind(...ids)
    .all<{ letter_id: string; sent_at: number | null; send_count: number }>();
  for (const r of results ?? []) {
    out[String(r.letter_id)] = { sentAt: r.sent_at == null ? null : Number(r.sent_at), sendCount: Number(r.send_count ?? 0) };
  }
  return out;
}
