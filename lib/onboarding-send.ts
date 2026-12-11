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
 *
 * THE LETTER WITHOUT HIS FORM (lib/jobs/sale-auto, switch onboarding_auto)
 *   autoLetterInput  her letter's form, filled from her quiz row and the
 *                    payment the job recorded
 *   sendAutoLetter   the PDF route's steps, then the send route's: build,
 *                    print, save to her folder, claim, email, record
 * The same functions as the two routes, in the same order; nothing about the
 * letter or the email is written here.
 */
import type { D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import {
  BridgeError,
  LETTER_MAX_BODY,
  LETTER_MAX_SENDER_NAME,
  LETTER_MAX_SUBJECT,
  digits10,
  type BridgeConfig,
  type ResolvedBridgeConfig,
} from "./drive.ts";
import {
  buildLetter,
  emptyLetterInput,
  letterEmail,
  letterFileName,
  quizClient,
  quizStartingPoint,
  type LetterInput,
} from "./onboarding-letter.ts";
import { onboardingLetterHtml } from "./onboarding-letter-html.ts";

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

// ── The letter without his form ──────────────────────────────────────────────

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
/** A time as a calendar day in India, YYYY-MM-DD. */
const istDay = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

/** Bridge answers after which the email may already have gone (the send route's MAYBE_SENT). */
export const LETTER_MAYBE_SENT: ReadonlySet<string> = new Set(["timeout", "no_id"]);

/**
 * PURE. Her letter's form as the Letters tab would hold it after "Load":
 * her name, phone, email, city and starting point from her quiz row (header
 * title -> value), the programme preset, the fee and one payment from the
 * sale. The letter is dated `now`; the programme starts the day after the
 * sale was recorded (`recordedAt`), on his calendar.
 */
export function autoLetterInput(o: {
  fields: Record<string, string>;
  amount: number;
  orderRef: string;
  paidAtMs: number;
  recordedAt: number;
  now: number;
}): LetterInput {
  const input = emptyLetterInput(istDay(o.now));
  return {
    ...input,
    client: quizClient(o.fields),
    programme: { ...input.programme, fee: o.amount, startDate: istDay(o.recordedAt + DAY_MS) },
    payments: [{ ref: o.orderRef, date: istDay(o.paidAtMs), amount: o.amount, source: "cashfree", checked: false }],
    startingPoint: quizStartingPoint(o.fields),
  };
}

export type AutoLetterOutcome =
  /** The email went (or had already gone: note "already_sent"). */
  | { state: "sent"; note: string }
  /** Nothing went; the next poll may try again. */
  | { state: "retry"; note: string }
  /** Nothing went, and trying again will not help. */
  | { state: "failed"; note: string }
  /** Google did not confirm the email: it may have gone. Never tried again by itself. */
  | { state: "unsure"; note: string };

export type AutoLetterDeps = {
  db: D1Database;
  /** lib/bridge-settings liveBridgeConfig. */
  bridge: () => Promise<ResolvedBridgeConfig>;
  /** lib/pdf-render renderPdf. Throws an error with a `code`. */
  render: (html: string) => Promise<Uint8Array>;
  /** lib/drive saveClientFile. */
  save: (input: { name: string; phone: string; fileName: string; mimeType: string; base64: string; dedupeKey: string; replace?: boolean }, cfg: BridgeConfig) => Promise<{ id: string }>;
  /** lib/drive sendClientLetter. */
  send: (input: { to: string; subject: string; textBody: string; htmlBody: string; fileId: string; name: string; phone?: string }, cfg: BridgeConfig) => Promise<{ messageId: string }>;
  now: () => number;
};

const codeOf = (err: unknown) => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && code ? code : "failed";
};

/**
 * Make her letter, save it in her Drive folder, and email it from his Gmail,
 * once. The letter is claimed (claimLetterSend) after it is saved and before
 * the email goes, as the desk's Send does. Never throws.
 */
export async function sendAutoLetter(input: LetterInput, to: string, deps: AutoLetterDeps): Promise<AutoLetterOutcome> {
  const built = buildLetter(input);
  if (built.errors.length) return { state: "failed", note: "letter_invalid" };
  const phone10 = digits10(String(input.client.phone ?? ""));
  if (phone10.length !== 10) return { state: "failed", note: "need_phone" };
  if (!isSendableEmail(to)) return { state: "failed", note: "bad_recipient" };
  const model = built.model;

  let cfg: ResolvedBridgeConfig;
  try {
    cfg = await deps.bridge();
  } catch {
    return { state: "retry", note: "bridge_settings" };
  }
  if (cfg.missing.length) return { state: "failed", note: "not_configured" };

  let fileId: string;
  try {
    const pdf = await deps.render(onboardingLetterHtml(model));
    const saved = await deps.save(
      {
        name: model.fullName,
        phone: phone10,
        fileName: letterFileName(model),
        mimeType: "application/pdf",
        base64: Buffer.from(pdf).toString("base64"),
        dedupeKey: model.id,
        replace: true,
      },
      cfg,
    );
    fileId = saved.id;
  } catch (err) {
    // Nothing was emailed. Saving again replaces the same file (dedupeKey).
    return { state: "retry", note: codeOf(err) };
  }

  let claim: ClaimResult;
  try {
    claim = await claimLetterSend(deps.db, model.id, phone10, deps.now(), false);
  } catch {
    return { state: "retry", note: "claim_failed" };
  }
  if (!claim.ok) {
    if (claim.reason === "already_sent") return { state: "sent", note: "already_sent" };
    if (claim.reason === "in_flight") return { state: "retry", note: "in_flight" };
    return { state: "failed", note: "wrong_client" };
  }

  const mail = letterEmail(model);
  let messageId: string;
  try {
    // No sender name: Gmail shows his account's own.
    ({ messageId } = await deps.send(
      { to, subject: mail.subject, textBody: mail.text, htmlBody: mail.html, fileId, name: "", phone: phone10 },
      cfg,
    ));
  } catch (err) {
    const code = err instanceof BridgeError ? err.code : codeOf(err);
    // The claim stays: the email may have gone, and the desk's button waits out its 2 minutes.
    if (LETTER_MAYBE_SENT.has(code)) return { state: "unsure", note: code };
    try {
      await releaseLetterClaim(deps.db, model.id);
    } catch {
      // The claim lapses by itself after CLAIM_TTL_MS.
    }
    return { state: "failed", note: code };
  }

  try {
    await markLetterSent(deps.db, model.id, { fileId, messageId, now: deps.now() });
  } catch {
    return { state: "sent", note: "unrecorded" };
  }
  return { state: "sent", note: "" };
}
