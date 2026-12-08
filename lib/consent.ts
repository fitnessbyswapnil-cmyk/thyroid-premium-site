/**
 * lib/consent.ts: SERVER-ONLY. The record of her answer to a consent
 * question: the recording question on the booking card (CALL-02) and the
 * one box on the quiz gate (QZ-04, written by /api/quiz-lead with the lead it
 * has just saved; that box is required, so only a yes is ever stored for it).
 *
 * WHAT. One row per answer in the D1 table `consents`, never updated or
 * deleted by the code: her lead id, which question (kind), the version of the
 * exact words she saw, yes or no, and the time in IST (+05:30). A "no" is
 * stored too, so "she did not agree" is a fact on record and not an absence.
 *
 * THE WORDS live in lib/consent-wording.ts, which the booking card also
 * reads, so the version stored here always matches the label shown. They are
 * re-exported below.
 *
 * NO MANUAL STEP. The table is created here, lazily, the first time a row is
 * written (the lib/legal/acceptance.ts pattern), so this works before
 * migrations/0016_consents.sql is applied. Applying the migration only puts
 * the schema on record; a test holds the two together.
 *
 * FAIL-OPEN. recordConsent never throws, and every D1 call gives up after
 * 2 s. No binding (next dev, node --test), an error or a timeout mean "no
 * record", logged. Her booking never waits on this.
 *
 * PRIVACY. migrations/0001: this database never holds a raw name, phone or
 * email. A row holds the lead id (a random id; one that could carry a phone
 * number is refused), the phone KEY (the same SHA-256 the rest of the ledger
 * uses) and the page without its query string.
 */
import { containsPhoneNumber, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import { cleanPageUrl, cleanSource, istTimestamp } from "./legal/acceptance.ts";
import { CONSENT_KINDS, CONSENT_WORDING, isConsentKind, type ConsentKind } from "./consent-wording.ts";

export { CONSENT_KINDS, CONSENT_WORDING, isConsentKind };
export type { ConsentKind };

/** Same schema as migrations/0016_consents.sql (a test holds the two together). */
export const CONSENTS_DDL = [
  `CREATE TABLE IF NOT EXISTS consents (
    id              INTEGER PRIMARY KEY,
    lead_id         TEXT NOT NULL,
    phone_key       TEXT,
    kind            TEXT NOT NULL,
    wording_version TEXT NOT NULL,
    granted         INTEGER NOT NULL CHECK (granted IN (0, 1)),
    at              TEXT NOT NULL,
    page_url        TEXT,
    source          TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_consents_lead ON consents (lead_id)`,
];

const D1_TIMEOUT_MS = 2000;
const readyDbs = new WeakSet<D1Database>();

/** Her last 10 digits, or "" when there are fewer. */
function digits10(phone: unknown): string {
  const d = (typeof phone === "string" || typeof phone === "number" ? String(phone) : "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

/** What a caller hands over. Everything from a request body arrives as `unknown`. */
export type ConsentInput = {
  leadId: unknown;
  kind: unknown;
  /** Only a real boolean is an answer. */
  granted: unknown;
  /** Her number, any format. Hashed to phone_key; never stored. */
  phone?: unknown;
  /** When she answered, epoch ms. */
  now: number;
  /** The page the form was on (the request's Referer header). */
  pageUrl?: string | null;
  /** Which form posted, as a plain slug ("booking_card"). */
  source?: string | null;
  /**
   * The version of the words her page showed, when the form sends it (the
   * quiz gate does). It must be the version in force: a page still open from
   * before a wording change showed her other words, and a row naming today's
   * version for them would be untrue, so nothing is stored for it.
   */
  wordingVersion?: unknown;
};

export type ConsentRow = {
  lead_id: string;
  phone_key: string | null;
  kind: ConsentKind;
  wording_version: string;
  granted: 0 | 1;
  at: string;
  page_url: string | null;
  source: string | null;
};

/**
 * The row to store, or null when there is nothing honest to store:
 *   - the lead id is not in a shape the funnel mints, or could carry a phone
 *     number;
 *   - the kind is unknown, or its question is not asked anywhere yet;
 *   - `granted` is not a boolean (a string "false" must never become a yes);
 *   - the form named a wording version that is not the one in force.
 */
export async function consentRow(input: ConsentInput): Promise<ConsentRow | null> {
  if (!isLeadIdShape(input.leadId) || containsPhoneNumber(input.leadId)) return null;
  if (!isConsentKind(input.kind)) return null;
  const wording = CONSENT_WORDING[input.kind];
  if (!wording) return null;
  if (input.wordingVersion !== undefined && input.wordingVersion !== wording.version) return null;
  if (typeof input.granted !== "boolean") return null;
  if (!Number.isFinite(input.now)) return null;
  const p = digits10(input.phone);
  return {
    lead_id: input.leadId,
    phone_key: p ? await hashKey(`p:${p}`) : null,
    kind: input.kind,
    wording_version: wording.version,
    granted: input.granted ? 1 : 0,
    at: istTimestamp(input.now),
    page_url: cleanPageUrl(input.pageUrl),
    source: cleanSource(input.source),
  };
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Stores one answer. True only when the row landed. Never throws.
 *
 * Every answer is its own row: if she goes back and answers again, the newer
 * row is her current answer and the older one stays as history.
 */
export async function recordConsent(db: D1Database | null, row: ConsentRow | null): Promise<boolean> {
  if (!db || !row) return false;
  try {
    if (!readyDbs.has(db)) {
      await within(D1_TIMEOUT_MS, db.batch(CONSENTS_DDL.map((sql) => db.prepare(sql))));
      readyDbs.add(db);
    }
    await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `INSERT INTO consents
             (lead_id, phone_key, kind, wording_version, granted, at, page_url, source)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        )
        .bind(row.lead_id, row.phone_key, row.kind, row.wording_version, row.granted, row.at, row.page_url, row.source)
        .run(),
    );
    return true;
  } catch (err) {
    console.error("[consent] record failed (booking unaffected, answer unrecorded):", err instanceof Error ? err.message : String(err));
    return false;
  }
}
