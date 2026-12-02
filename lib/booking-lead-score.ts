/**
 * A Cal.com booking's quiz answers (and score), found server-side.
 *
 * WHY. QualifiedSchedule is the Meta signal that marks which bookings came
 * from the right women. The cal webhook already holds what it needs to ask the
 * sheet directly: the lead id Cal carries in metadata, and the phone and email
 * she booked with. So it asks, and no browser hop (local storage, a forwarded
 * link, another phone) can lose the answer on the way.
 *
 * Since 2-Dec-2026 the webhook decides QualifiedSchedule from her ANSWERS
 * (lib/ideal-client: budget, timing, metro city, who decides) instead of from
 * the lead score. The score bar (45) passed 43 of 49 bookings. findBookingAnswers
 * is what the webhook uses; findBookingLeadScore stays as the score reader.
 *
 * Match order is strictest first. A lead id is exact. Phone and email are how
 * a woman who booked from a forwarded link is still found, and they only run
 * when there is no lead id to go on, so a known lead is never confused with a
 * namesake. Rows are merged the same way lib/lead-row-merge does it — newest
 * non-empty value per column — because one woman is routinely spread across
 * several rows by three different writers.
 */
import { mergeLeadRows } from "./lead-row-merge.ts";
import { IDEAL_ANSWER_HEADERS, type IdealAnswers } from "./ideal-client.ts";

export type SheetCols = { leadId: number; phone: number; email: number; score: number };

export type Booker = { leadId?: string; phone?: string; email?: string };

export type ScoreMatch = { score: number; matchedBy: "leadId" | "phone" | "email"; rows: number[] };

const last10 = (s: string | undefined) => String(s ?? "").replace(/\D/g, "").slice(-10);
const lower = (s: string | undefined) => String(s ?? "").trim().toLowerCase();

/** A usable score is a whole positive number. "", "0", "abc" and "-3" are not. */
function asScore(v: string | undefined): number | null {
  const n = Number.parseInt(String(v ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * @param all  Every sheet row, header at index 0.
 * @param placeholderEmail  The address used when a woman gave none; never a match key.
 */
export function findBookingLeadScore(
  all: (string[] | undefined)[],
  who: Booker,
  cols: SheetCols,
  placeholderEmail = "",
): ScoreMatch | null {
  // 1. Lead id — exact, and the only key used when she has one.
  const leadId = String(who.leadId ?? "").trim();
  if (leadId) {
    const merged = mergeLeadRows(all, leadId, cols.leadId);
    const score = merged ? asScore(merged.cells[cols.score]) : null;
    return merged && score ? { score, matchedBy: "leadId", rows: merged.rows } : null;
  }

  // 2 and 3. Phone, then email. Gather every row that matches, oldest first,
  // and merge exactly as a lead-id match would.
  const byKey = (matchedBy: "phone" | "email", hit: (row: string[]) => boolean): ScoreMatch | null => {
    const rows: number[] = [];
    let score: number | null = null;
    for (let i = 1; i < all.length; i++) {
      const row = all[i];
      if (!row || !hit(row)) continue;
      rows.push(i + 1);
      const s = asScore(row[cols.score]);
      if (s) score = s; // newest non-empty wins
    }
    return score ? { score, matchedBy, rows } : null;
  };

  const phone = last10(who.phone);
  if (phone.length === 10) {
    const m = byKey("phone", (r) => last10(r[cols.phone]) === phone);
    if (m) return m;
  }

  const email = lower(who.email);
  if (email && email !== lower(placeholderEmail)) {
    const m = byKey("email", (r) => lower(r[cols.email]) === email);
    if (m) return m;
  }
  return null;
}

/** Locate the score column by header, rightmost occurrence, else the fallback. */
export function scoreColumn(header: string[], fallback = 52): number {
  const i = header.map((h) => String(h ?? "").trim()).lastIndexOf("Lead Score");
  return i >= 0 ? i : fallback;
}

// ── Her answers (QualifiedSchedule, lib/ideal-client) ───────────────────────

export type AnswerKey = keyof IdealAnswers;

/** Where her answers sit. -1 means the sheet has no such header (the answer reads as blank). */
export type AnswerCols = { leadId: number; phone: number; email: number; answers: Record<AnswerKey, number> };

export type AnswersMatch = { answers: IdealAnswers; matchedBy: "leadId" | "phone" | "email"; rows: number[] };

const ANSWER_KEYS = Object.keys(IDEAL_ANSWER_HEADERS) as AnswerKey[];

/**
 * Each answer column by header name, RIGHTMOST occurrence: the same rule
 * /api/quiz-lead uses when it writes them (hdr.lastIndexOf), so the reader
 * always looks where the writer wrote.
 */
export function answerColumns(header: string[]): Record<AnswerKey, number> {
  const h = header.map((x) => String(x ?? "").trim());
  const out = {} as Record<AnswerKey, number>;
  for (const k of ANSWER_KEYS) out[k] = h.lastIndexOf(IDEAL_ANSWER_HEADERS[k]);
  return out;
}

/**
 * Her answers, merged newest non-empty per column across every row that is
 * hers. Null when no row matches. By lead id, a match whose answer cells are
 * all blank comes back with empty answers (lib/ideal-client: not ideal). By
 * phone or email, a match with no answers is skipped so the next key is tried.
 *
 * @param all  Every sheet row, header at index 0 (sparse rows are fine).
 */
export function findBookingAnswers(
  all: (string[] | undefined)[],
  who: Booker,
  cols: AnswerCols,
  placeholderEmail = "",
): AnswersMatch | null {
  const read = (cells: (string | undefined)[]): IdealAnswers => {
    const a: IdealAnswers = {};
    for (const k of ANSWER_KEYS) {
      const c = cols.answers[k];
      const v = c >= 0 ? String(cells[c] ?? "").trim() : "";
      if (v) a[k] = v;
    }
    return a;
  };

  // 1. Lead id: exact, and the only key used when she has one. A different
  //    woman on the same phone must never lend her answers to this booking.
  const leadId = String(who.leadId ?? "").trim();
  if (leadId) {
    const merged = mergeLeadRows(all, leadId, cols.leadId);
    return merged ? { answers: read(merged.cells), matchedBy: "leadId", rows: merged.rows } : null;
  }

  // 2 and 3. Phone, then email: every matching row, oldest first, newest
  // non-empty value per answer.
  const byKey = (matchedBy: "phone" | "email", hit: (row: string[]) => boolean): AnswersMatch | null => {
    const rows: number[] = [];
    const cells: string[] = [];
    for (let i = 1; i < all.length; i++) {
      const row = all[i];
      if (!row || !hit(row)) continue;
      rows.push(i + 1);
      for (const k of ANSWER_KEYS) {
        const c = cols.answers[k];
        const v = c >= 0 ? String(row[c] ?? "").trim() : "";
        if (v) cells[c] = v;
      }
    }
    // A match must carry at least one answer, else the next key is tried:
    // her phone may sit only on a later booking row while the quiz row that
    // holds her answers was found by email (the old score lookup worked the
    // same way).
    const answers = read(cells);
    return rows.length && Object.keys(answers).length ? { answers, matchedBy, rows } : null;
  };

  const phone = last10(who.phone);
  if (phone.length === 10) {
    const m = byKey("phone", (r) => last10(r[cols.phone]) === phone);
    if (m) return m;
  }

  const email = lower(who.email);
  if (email && email !== lower(placeholderEmail)) {
    const m = byKey("email", (r) => lower(r[cols.email]) === email);
    if (m) return m;
  }
  return null;
}
