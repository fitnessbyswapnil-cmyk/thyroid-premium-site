/**
 * lib/timing-reopen.ts: PURE. The one way a "not now" lead can open again.
 *
 * A woman who answered "In a month or two" or "Just exploring for now" is
 * stored as nurture_timing and sees no booking (lib/decode-gate.ts). The day 30
 * message (lib/timing-followup.ts) brings her back to answer the money and
 * timing questions again. PUT /api/quiz-lead hands those two answers here,
 * and only they can change what is stored:
 *
 *   stored nurture_timing   the new answers decide, by the same gateOutcome
 *   stored nurture_money    stays closed, whatever is sent
 *   anything else           nothing is stored; the new answers are only read
 *
 * lib/decode-gate.ts and its strictest-wins rule are unchanged.
 */
import { GATE_OUTCOME_HEADER, NURTURE_TIMING_ANSWERS, gateOutcome, normalizeGateOutcome, type GateOutcome } from "./decode-gate.ts";
import { BUDGET_ANSWERS } from "./budget-answers.ts";
import { idealClientVerdict } from "./ideal-client.ts";
import { answerColumns } from "./booking-lead-score.ts";
import { mergeLeadRows } from "./lead-row-merge.ts";
import { signalColumns, signalsFromCells, type LeadSignals } from "./click-ids.ts";
import { MATCH_COLUMNS, PIN, colLetter } from "./lead-sheet.ts";
import { BOT_CHECK_HEADER } from "./turnstile.ts";

/** The quiz's timing answers, word for word (a test holds the two together). */
export const TIMING_ANSWERS: readonly string[] = ["This week", "This month", ...NURTURE_TIMING_ANSWERS];

export type AgainAnswers = { budget: string; timing: string };

/** The two answers, or null when either is not one of the quiz's own options. */
export function againAnswers(body: unknown): AgainAnswers | null {
  const { budget, timing } = (body ?? {}) as Record<string, unknown>;
  if (typeof budget !== "string" || !BUDGET_ANSWERS.includes(budget)) return null;
  if (typeof timing !== "string" || !TIMING_ANSWERS.includes(timing)) return null;
  return { budget, timing };
}

export type Reopen =
  | { kind: "unknown" }
  /** Nothing to store: she is closed by money, or was never closed by timing. */
  | { kind: "asis"; outcome: GateOutcome }
  | {
      kind: "save";
      outcome: GateOutcome;
      /** The answer and gate cells to write, on every row that is hers. */
      cells: { range: string; values: string[][] }[];
      /** She now passes lib/ideal-client, and her quiz passed the bot check. */
      qualified: boolean;
      who: { name: string; email: string; phone: string };
      signals: LeadSignals;
    };

/** `all` is the Leads tab read from A1, header first. Throws when a column the answers belong in is missing. */
export function planReopen(all: (string[] | undefined)[], leadId: string, a: AgainAnswers, sheetName: string): Reopen {
  const header = (all[0] ?? []).map((h) => String(h ?? "").trim());
  const merged = mergeLeadRows(all, leadId, MATCH_COLUMNS.leadId);
  if (!merged) return { kind: "unknown" };
  const cell = (i: number) => (i >= 0 ? String(merged.cells[i] ?? "").trim() : "");

  const gateCol = header.lastIndexOf(GATE_OUTCOME_HEADER);
  const stored = normalizeGateOutcome(cell(gateCol));
  if (stored === "nurture_money") return { kind: "asis", outcome: stored };
  const outcome = gateOutcome(a);
  if (stored !== "nurture_timing") return { kind: "asis", outcome };

  const cols = answerColumns(header);
  if (cols.budget < 0 || cols.timing < 0) throw new Error("the Budget or Timing column is missing");
  const write: [number, string][] = [[cols.budget, a.budget], [cols.timing, a.timing], [gateCol, outcome]];
  return {
    kind: "save",
    outcome,
    cells: merged.rows.flatMap((row) =>
      write.map(([col, value]) => ({ range: `${sheetName}!${colLetter(col)}${row}`, values: [[value]] })),
    ),
    qualified:
      !cell(header.lastIndexOf(BOT_CHECK_HEADER)) &&
      idealClientVerdict({
        ...a,
        city: cell(cols.city),
        decisionMaker: cell(cols.decisionMaker),
        partnerOnCall: cell(cols.partnerOnCall),
      }).ideal,
    who: { name: cell(PIN.name), email: cell(MATCH_COLUMNS.email), phone: cell(MATCH_COLUMNS.phone) },
    signals: signalsFromCells(merged.cells, signalColumns(header)),
  };
}
