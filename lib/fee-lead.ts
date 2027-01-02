/**
 * lib/fee-lead.ts: PURE. Who may pay the call fee, from the Leads tab.
 *
 * Two answers can keep it back, and nothing else, each only while its gate is
 * on (GATES in lib/decode-gate.ts): "Not right now" to money and "Just
 * exploring for now" to timing. They are read from her
 * NEWEST finished quiz, on her lead id or on her number, so a fresh quiz
 * replaces an old answer in either direction. Her quiz score is not read.
 */
import { GATE_OUTCOME_HEADER, savedGate, type GateOutcome } from "./decode-gate.ts";
import type { LeadsColumnsRead } from "./leads-columns.ts";
import { callEndOf } from "./next-action.ts";
import { sessionInstant } from "./reminder-plan.ts";

/** The only columns read, by header name. */
export const FEE_LEAD_COLUMNS = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "Diagnosis", "Timing", "Budget", GATE_OUTCOME_HEADER,
  "Session Date", "Session Time", "Booking Status",
] as const;
type Column = (typeof FEE_LEAD_COLUMNS)[number];

/** The answer that asks "This coaching is for women with a thyroid problem" before the pay button. */
const NO_THYROID_ANSWER = "no";

export type FeeLead = {
  name: string;
  /** Ten digits, or "". */
  phone: string;
  email: string;
  gate: GateOutcome;
  askThyroid: boolean;
  /** The sheet holds a call of hers that is not over and not cancelled. */
  callAhead: boolean;
  /** The sheet holds a call of hers that is over and was not cancelled. */
  callOver: boolean;
};

const tenDigits = (v: string): string => {
  const d = v.replace(/\.0$/, "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

/** Her row and her newest finished quiz. null when no row carries this lead id. */
export function feeLeadFrom({ index, rows }: LeadsColumnsRead, leadId: string, now: number): FeeLead | null {
  const wanted = leadId.trim();
  const cell = (row: string[], name: Column) => {
    const i = index[name] ?? -1;
    return i >= 0 ? String(row[i] ?? "").trim() : "";
  };
  const own = rows.filter((r) => wanted !== "" && cell(r, "Lead ID") === wanted);
  if (!own.length) return null;
  /** Her newest non-empty value in a column: a booking row leaves the answers of her quiz row standing. */
  const newest = (name: Column) => own.map((r) => cell(r, name)).filter(Boolean).at(-1) ?? "";
  const phone = own.map((r) => tenDigits(cell(r, "Phone"))).filter(Boolean).at(-1) ?? "";

  const hers = rows.filter((r) => cell(r, "Lead ID") === wanted || (phone !== "" && tenDigits(cell(r, "Phone")) === phone));
  let quiz: string[] | null = null;
  let quizAt = -Infinity;
  for (const r of hers) {
    if (!cell(r, "Timing") && !cell(r, "Budget") && !cell(r, GATE_OUTCOME_HEADER)) continue;
    const at = Date.parse(cell(r, "Timestamp"));
    // Rows are oldest first, so one with no readable time counts by its place.
    const t = Number.isNaN(at) ? quizAt : at;
    if (t >= quizAt) { quiz = r; quizAt = t; }
  }

  const callEnds = hers
    .filter((r) => !/cancel/i.test(cell(r, "Booking Status")))
    .map((r) => sessionInstant(cell(r, "Session Date"), cell(r, "Session Time")))
    .filter((start) => start !== null)
    .map(callEndOf);

  return {
    name: newest("Name"),
    phone,
    email: newest("Email"),
    gate: quiz ? savedGate({ timing: cell(quiz, "Timing"), budget: cell(quiz, "Budget"), outcome: cell(quiz, GATE_OUTCOME_HEADER) }) : "eligible",
    askThyroid: (quiz ? cell(quiz, "Diagnosis") : "").toLowerCase() === NO_THYROID_ANSWER,
    callAhead: callEnds.some((end) => end > now),
    callOver: callEnds.some((end) => end <= now),
  };
}
