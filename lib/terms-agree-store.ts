/**
 * lib/terms-agree-store.ts — SERVER ONLY. D1 for her "I AGREE" to the Terms
 * (LEG-04). The rules are in lib/terms-agree.ts (pure); this file is the two
 * places they meet the database, table terms_acceptances
 * (lib/legal/acceptance.ts, migrations/0013_terms_acceptances.sql).
 *
 *  - queueTermsAgree / recordTermsAgree: what lib/wa-webhook does with a
 *    TRUSTED inbound "I AGREE". One inserted row: her phone KEY, the Terms
 *    version in force (LEGAL_VERSION, never a typed string), the time Meta
 *    stamped on her message, source "pre_payment". No lead id (the webhook
 *    knows her number, not her row), no page and no IP: it did not come from
 *    a page. Her words are not stored; the row says that she agreed, when,
 *    and to which version.
 *  - readPrePaymentAccepted: what the desk asks before it builds the cards.
 *    One batched read for the few women whose next step is the payment link.
 *
 * SENDS NOTHING. No reply to her, no message to anyone, nothing to Meta.
 *
 * NEVER THROWS. A failed write costs the record, and her card then goes on
 * offering the ask. A failed read is "nobody has accepted", so the card
 * offers the ask rather than the link. Off Cloudflare (next dev, node --test)
 * getLedgerDb() is null: nothing is recorded and every read is empty.
 *
 * PRIVACY. phone_key is the SHA-256 of "p:" + her last 10 digits
 * (lib/journey-store hashKey). Never the number, never her words, and a log
 * line names the last four digits and the message id, nothing more.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { recordAcceptance } from "./legal/acceptance.ts";
import { LEGAL_VERSION } from "./legal/details.ts";
import { PRE_PAYMENT_SOURCE, hasPrePaymentAcceptance, type AcceptanceLookupRow } from "./terms-agree.ts";

export { isAgreeInbound } from "./terms-agree.ts";

/** D1 caps bound parameters per query at 100. */
const IN_CHUNK = 50;
/** A D1 call that has not answered by now is abandoned. */
const D1_TIMEOUT_MS = 2500;

const digits10 = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "").slice(-10);
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** For the tests only: the routes use the worker's binding. */
export type TermsAgreeDeps = { db?: () => Promise<D1Database | null> };

// ── Her reply, recorded ─────────────────────────────────────────────────────

export type TermsAgreeInput = {
  /** Digits as Meta sent them (91XXXXXXXXXX). */
  phone: string;
  /** When she sent it, epoch ms (Meta's timestamp on her message). */
  at: number;
};

/** recorded: a new row. already: this same message was recorded before (Meta resent it). */
export type TermsAgreeResult = "recorded" | "already" | "not_recorded";
export type RecordTermsAgree = (input: TermsAgreeInput) => Promise<TermsAgreeResult>;

/**
 * One pre_payment acceptance of the current Terms version for her number.
 * A redelivery of the same message (same number, version and second) adds no
 * second row. Never throws.
 */
export async function recordTermsAgree(input: TermsAgreeInput, deps: TermsAgreeDeps = {}): Promise<TermsAgreeResult> {
  try {
    const p = digits10(input.phone);
    if (p.length !== 10 || !Number.isFinite(input.at) || input.at <= 0) return "not_recorded";
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return "not_recorded";
    try {
      const seen = await within(
        D1_TIMEOUT_MS,
        db
          .prepare(
            `SELECT 1 AS seen FROM terms_acceptances
              WHERE phone_key = ?1 AND source = ?2 AND terms_version = ?3 AND at = ?4 LIMIT 1`,
          )
          .bind(await hashKey(`p:${p}`), PRE_PAYMENT_SOURCE, LEGAL_VERSION, input.at)
          .first<{ seen: number }>(),
      );
      if (seen) return "already";
    } catch {
      // No table yet (recordAcceptance creates it) or a slow read: write the row.
    }
    return (await recordAcceptance(db, { phone: p, source: PRE_PAYMENT_SOURCE, at: input.at })) ? "recorded" : "not_recorded";
  } catch (err) {
    console.error("[terms-agree] record failed (swallowed):", errText(err));
    return "not_recorded";
  }
}

/**
 * What lib/wa-webhook calls for one trusted "I AGREE": the D1 write, inside
 * after() so it outlives the response, logged by the last four digits and the
 * message id. `record` defaults to recordTermsAgree; the tests pass a fake.
 */
export function queueTermsAgree(
  m: { phone: string; messageId: string; timestampS?: string },
  io: {
    after: (work: () => Promise<void>) => void;
    record?: RecordTermsAgree;
    log: (line: string) => void;
    error: (line: string) => void;
  },
): void {
  const sentS = Number(m.timestampS);
  const at = Number.isFinite(sentS) && sentS > 0 ? sentS * 1000 : Date.now();
  const who = `***${m.phone.slice(-4)} id=${m.messageId || "(none)"}`;
  io.after(async () => {
    try {
      const r = await (io.record ?? recordTermsAgree)({ phone: m.phone, at });
      io.log(`[wa-webhook] terms agree from ${who}: ${r}`);
    } catch (err) {
      io.error(`[wa-webhook] terms agree store threw (swallowed) for ${who}: ${errText(err)}`);
    }
  });
}

// ── Who has accepted, for the desk ──────────────────────────────────────────

/**
 * The numbers (last 10 digits) that have a pre_payment acceptance of the
 * CURRENT Terms version. One batch for the whole list; an empty list asks D1
 * nothing. Never throws: any failure is an empty answer.
 */
export async function readPrePaymentAccepted(phones: readonly string[], deps: TermsAgreeDeps = {}): Promise<Set<string>> {
  const out = new Set<string>();
  const unique = [...new Set(phones.map(digits10).filter((p) => p.length === 10))];
  if (!unique.length) return out;
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return out;
    const keys = await Promise.all(unique.map((p) => hashKey(`p:${p}`)));
    const statements = [];
    for (let i = 0; i < keys.length; i += IN_CHUNK) {
      const part = keys.slice(i, i + IN_CHUNK);
      const marks = part.map((_, n) => `?${n + 3}`).join(", ");
      statements.push(
        db
          .prepare(
            `SELECT lead_id, phone_key, terms_version, terms_accepted, source FROM terms_acceptances
              WHERE source = ?1 AND terms_version = ?2 AND phone_key IN (${marks})`,
          )
          .bind(PRE_PAYMENT_SOURCE, LEGAL_VERSION, ...part),
      );
    }
    const results = await within(D1_TIMEOUT_MS, db.batch<AcceptanceLookupRow>(statements));
    const rows = results.flatMap((r) => r.results ?? []);
    unique.forEach((phone, i) => {
      if (hasPrePaymentAcceptance(rows, { phoneKey: keys[i] }, LEGAL_VERSION)) out.add(phone);
    });
  } catch (err) {
    console.error("[terms-agree] read failed (swallowed, nobody counted as accepted):", errText(err));
  }
  return out;
}
