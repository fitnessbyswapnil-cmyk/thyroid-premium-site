/**
 * lib/legal/acceptance.ts — SERVER-ONLY. The record that she accepted the
 * Terms of Service and the No-Refund Policy when she submitted a form
 * (developer instructions §6, "Record of acceptance").
 *
 * WHAT. One row per saved submission, never updated or deleted by the code:
 * the terms version, terms_accepted, the time in IST (+05:30), the page she
 * submitted from and her IP. Her name, phone and email "as submitted" are in
 * her Leads row, which the lead id points to; here she is found by that id or
 * by her phone key, the same SHA-256 the rest of the ledger uses.
 *
 * WHY D1 AND NOT THE LEADS SHEET. The sheet needs no manual step either (the
 * #207 header placer adds columns), but it is ~101 columns wide and some of
 * its readers stop short: /api/admin/broadcast reads A1:CZ (104 columns) and
 * appends its "Tpl <name>" stamp at the width it read, so pushing the tab
 * past CZ would put that stamp on top of a live header, the 24-Sep failure
 * again. Five acceptance columns would get it most of the way there. A table
 * of its own adds nothing to the sheet, keeps every acceptance (a cell would
 * be overwritten by her next submission), and cannot be edited by hand.
 *
 * NO MANUAL STEP. The table is created here, lazily, the first time a record
 * is written (the booking-hints pattern), so this works before
 * migrations/0013_terms_acceptances.sql is applied. Applying the migration
 * only puts the schema on record; a test holds the two together.
 *
 * FAIL-OPEN. Nothing here throws, and every D1 call gives up after 2 s. No
 * binding (Vercel copy, next dev, node --test), an error or a timeout mean
 * "no record", logged; the lead, her score and her messages are untouched.
 *
 * PRIVACY. migrations/0001: this database never holds a raw name, phone or
 * email. A row holds the lead id (a random id, accepted only in the two shapes
 * the funnel mints, so it can never carry a phone number), the phone KEY, the
 * page without its query string (lead ids and click ids travel there), and
 * the IP Cloudflare saw (cf-connecting-ip only: the client can forge
 * x-forwarded-for).
 */
import { LEGAL_VERSION } from "./details.ts";
import type { D1Database } from "../ledger.ts";
import { hashKey } from "../journey-store.ts";
import { cleanIp, isHintLeadId } from "../booking-hints.ts";

/** Same schema as migrations/0013_terms_acceptances.sql (a test holds the two together). */
export const TERMS_ACCEPTANCES_DDL = [
  `CREATE TABLE IF NOT EXISTS terms_acceptances (
    id             INTEGER PRIMARY KEY,
    lead_id        TEXT,
    phone_key      TEXT,
    terms_version  TEXT NOT NULL,
    terms_accepted INTEGER NOT NULL CHECK (terms_accepted IN (0, 1)),
    lifestyle_ack  INTEGER CHECK (lifestyle_ack IN (0, 1)),
    accepted_at    TEXT NOT NULL,
    page_url       TEXT,
    ip_address     TEXT,
    source         TEXT,
    at             INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_terms_acceptances_lead ON terms_acceptances (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_terms_acceptances_phone ON terms_acceptances (phone_key)`,
];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const D1_TIMEOUT_MS = 2000;
const MAX_PAGE_URL_LENGTH = 300;
const readyDbs = new WeakSet<D1Database>();

/** "2026-12-10T14:32:05+05:30" for that instant. IST has no daylight saving, so +05:30 is exact. */
export function istTimestamp(ms: number): string {
  return `${new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
}

/**
 * The page she submitted from: origin and path only, or null. The query
 * string is dropped on purpose (her lead id, fbclid and, on some pages, her
 * name travel there); the path is what says which page, and so which consent
 * line, she saw.
 */
export function cleanPageUrl(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const page = `${u.origin}${u.pathname}`;
    return page.length <= MAX_PAGE_URL_LENGTH ? page : null;
  } catch {
    return null;
  }
}

/** Which entry point posted ("decode_quiz", "schedule_page"), as a plain slug, or null. */
export function cleanSource(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  return /^[a-z0-9_]{1,40}$/.test(s) ? s : null;
}

/** Her last 10 digits, or "" when there are fewer. */
function digits10(phone: string | null | undefined): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

export type AcceptanceInput = {
  leadId?: string | null;
  phone?: string | null;
  /** Which form: the payload's `source`. */
  source?: string | null;
  /** The request's Referer header: the page the form was on. */
  pageUrl?: string | null;
  /** The request's cf-connecting-ip header. */
  ip?: string | null;
  /** Payment forms only (the lifestyle-coaching checkbox). Left NULL for every other form. */
  lifestyleAck?: boolean;
  /** When she submitted, epoch ms. */
  at: number;
};

export type AcceptanceRow = {
  lead_id: string | null;
  phone_key: string | null;
  terms_version: string;
  terms_accepted: 1;
  lifestyle_ack: 0 | 1 | null;
  accepted_at: string;
  page_url: string | null;
  ip_address: string | null;
  source: string | null;
  at: number;
};

/**
 * The row to store, or null when the submission names nobody (no lead id in
 * the funnel's shape and no 10-digit phone): a record no one can be matched
 * to proves nothing.
 */
export async function acceptanceRow(input: AcceptanceInput): Promise<AcceptanceRow | null> {
  const leadId = input.leadId && isHintLeadId(input.leadId) ? input.leadId : null;
  const p = digits10(input.phone);
  const phoneKey = p ? await hashKey(`p:${p}`) : null;
  if (!leadId && !phoneKey) return null;
  return {
    lead_id: leadId,
    phone_key: phoneKey,
    terms_version: LEGAL_VERSION,
    terms_accepted: 1,
    lifestyle_ack: typeof input.lifestyleAck === "boolean" ? (input.lifestyleAck ? 1 : 0) : null,
    accepted_at: istTimestamp(input.at),
    page_url: cleanPageUrl(input.pageUrl),
    ip_address: cleanIp(input.ip),
    source: cleanSource(input.source),
    at: input.at,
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
 * Stores one acceptance. True only when the row landed. Never throws.
 *
 * Every submission is its own row: the gate's Back button resubmits, and each
 * of those is an acceptance of its own, so nothing is merged or replaced.
 */
export async function recordAcceptance(db: D1Database | null, input: AcceptanceInput): Promise<boolean> {
  if (!db) return false;
  try {
    const row = await acceptanceRow(input);
    if (!row) return false;
    if (!readyDbs.has(db)) {
      await within(D1_TIMEOUT_MS, db.batch(TERMS_ACCEPTANCES_DDL.map((sql) => db.prepare(sql))));
      readyDbs.add(db);
    }
    await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `INSERT INTO terms_acceptances
             (lead_id, phone_key, terms_version, terms_accepted, lifestyle_ack, accepted_at, page_url, ip_address, source, at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(
          row.lead_id, row.phone_key, row.terms_version, row.terms_accepted, row.lifestyle_ack,
          row.accepted_at, row.page_url, row.ip_address, row.source, row.at,
        )
        .run(),
    );
    return true;
  } catch (err) {
    console.error("[terms-acceptance] record failed (lead saved, acceptance unrecorded):", err instanceof Error ? err.message : String(err));
    return false;
  }
}
