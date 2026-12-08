/**
 * lib/lead-lookup.ts: what the two PUBLIC lead lookups may answer.
 *
 * GET /api/leads/[leadId] and GET /api/lead-status take a lead id from the
 * address bar and need no login. A lead id travels in WhatsApp resume links
 * and page URLs, and page URLs reach GA4, Meta and Clarity, so holding one
 * must not be enough to read a woman's contact details or whether she pays
 * for the programme. Until 30-Nov-2026 the first route returned her full
 * name, phone, email and paid/booked state, and the second returned her first
 * name and her Paid flag (which since #194 marks a programme client).
 *
 * Each answer here is exactly what its live caller reads, and nothing else:
 *   /api/leads/[leadId] -> { firstName }   DecodeQuiz greeting, /session-booked greeting
 *   /api/lead-status    -> found, booked, sessionDate, gate, score,
 *                          patternScore, markersHit
 *                                          DecodeQuiz resume, /session-booked qscore
 *
 * Imports carry explicit .ts extensions, so `node --test` can load it.
 */
import { mergeLeadRows } from "./lead-row-merge.ts";
import { GATE_OUTCOME_HEADER, GATE_REOPENED, isReopenedGate, normalizeGateOutcome } from "./decode-gate.ts";
import { BLOCKERS_HEADER, THYROID_SCORE_HEADER } from "./leads-header.ts";
import { storedMarkersHit, storedPatternScore } from "./decode-resume.ts";

/**
 * Every lead id the funnel has ever minted fits this: dq_<ms>_<rand>,
 * sched_<ms>_<rand>, and the retired lead_, quiz_ and web_ forms. Checking it
 * before Sheets is called means a junk or oversized id costs no Sheets read.
 */
export const LEAD_ID_SHAPE = /^[A-Za-z0-9_-]{6,64}$/;

export function isLeadIdShape(id: unknown): id is string {
  return typeof id === "string" && LEAD_ID_SHAPE.test(id);
}

/**
 * Her first name, from rows read as Leads!B:C (index 0 = Lead ID, 1 = Name).
 * Row 0 is the header. null = no row carries this id.
 */
export function leadFirstName(rows: (string[] | undefined)[], leadId: string): string | null {
  const wanted = leadId.trim();
  if (!wanted) return null;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || String(row[0] ?? "").trim() !== wanted) continue;
    return String(row[1] ?? "").trim().split(/\s+/)[0] ?? "";
  }
  return null;
}

/** The Lead ID column (B), pinned by the quiz when it creates the row. */
const LEAD_ID_COL = 1;

export type LeadStatus = {
  found: boolean;
  booked: boolean;
  sessionDate?: string;
  gate?: string;
  score?: number | null;
  /** The number on her result screen, 0 to 100. null = not on her row. */
  patternScore?: number | null;
  /** How many signs her answers showed. null = not on her row. */
  markersHit?: number | null;
};

/** The older rows carry her result only inside this cell's sentence. */
const STRUGGLES_HEADER = "Weight Struggles";

/**
 * Her booking and gate state, assembled from every row carrying her lead id
 * (see lib/lead-row-merge.ts for why it is never just the newest row).
 * `all` is the Leads tab read from A1, header first. Columns are found by
 * header name, so an inserted column moves nothing.
 *
 * There is deliberately no `paid` and no `firstName` here. No caller read the
 * name, and the consultation is free (intended-flow D1), so Paid can only mean
 * "programme client", which a lead id must not reveal.
 *
 * `patternScore` and `markersHit` are the two numbers her own result screen
 * shows, so the page she reopens from WhatsApp can show them again. They are
 * numbers only: never which signs, never an answer.
 */
export function leadStatusFrom(all: (string[] | undefined)[], leadId: string): LeadStatus {
  const header = (all[0] ?? []).map((h) => String(h ?? "").trim());
  const col = (title: string) => header.lastIndexOf(title);

  const merged = mergeLeadRows(all, leadId, LEAD_ID_COL);
  if (!merged) return { found: false, booked: false };
  const row = merged.cells;
  const cell = (i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");

  const sessionDate = cell(col("Session Date"));
  const bookingStatus = cell(col("Booking Status"));
  // A slot exists if a session date was stamped or the booking status says so.
  // Cancellations must not read as booked.
  const booked =
    (!!sessionDate || /confirm|booked|scheduled/i.test(bookingStatus)) && !/cancel/i.test(bookingStatus);
  const gateCell = cell(col(GATE_OUTCOME_HEADER));
  const gate = normalizeGateOutcome(gateCell);

  return {
    found: true,
    booked,
    sessionDate: booked ? sessionDate : "",
    // The durable record of the gate. Her device may not remember it, but the
    // sheet does: the resume link (and the "View my result" button on her
    // WhatsApp result) must show a timing "not now" woman the no-rush screen
    // again, and a woman who said "Not right now" to the budget question her
    // score with no booking (lib/decode-gate.ts). "" for eligible and legacy.
    // "reopened" is passed through as itself: it is the one value that lets
    // her page show the booking again after her device remembered a gate.
    gate: isReopenedGate(gateCell) ? GATE_REOPENED : gate === "eligible" ? "" : gate,
    // Her intent score. The booking page sends it to Cal.com as `qscore`, the
    // only thing that can turn a Schedule into a QualifiedSchedule.
    score: Number.parseInt(cell(col("Lead Score")), 10) || null,
    // What SHE saw: read back by the resume link, which carries no score.
    patternScore: storedPatternScore(cell(col(THYROID_SCORE_HEADER)), cell(col(STRUGGLES_HEADER))),
    markersHit: storedMarkersHit(cell(col(BLOCKERS_HEADER))),
  };
}
