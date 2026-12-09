/**
 * lib/partner-ask.ts — SERVER ONLY. The one WhatsApp question about whoever
 * decides with her (WA-08), and where her answer is kept.
 *
 * WHY. The quiz and the booked page both ask her to bring the person who
 * shares the decision, and then WhatsApp never mentions them again. Most
 * undecided calls end on "I need to ask at home".
 *
 * THE THREE STEPS
 *   1. When she books (lib/booking-state, which has her Leads row in hand):
 *      her "Decision Maker" answer reads as shared and "Partner On Call" is
 *      not yes → one row (booking uid, DECIDES_SHARED_KIND) in D1
 *      booking_claims. So the reply path below never reads the sheet.
 *   2. After the reply to her first "Confirm my call" (lib/confirm-reply):
 *      that marker exists, the switch partner_ask (lib/send-modes) covers her
 *      and the booking has not been asked (PARTNER_ASK_KIND) → ONE message,
 *      PARTNER_ASK_TEXT with PARTNER_BUTTONS. Free-form: her own message
 *      opened the window. Never a template.
 *   3. Her tap (lib/confirm-reply runPartnerAnswers): "Partner On Call" on
 *      her Leads row becomes yes or no (writePartnerOnCall), and she gets the
 *      one line in PARTNER_ANSWER_TEXT. The Today badge reads that column
 *      already (lib/decision-maker decisionBadge).
 *
 * THE SWITCH is partner_ask, which starts at "owner": only his own test
 * identities. Off: no question, no answer, no write.
 *
 * Nothing here goes to Meta's Conversions API, and no answer is logged: logs
 * carry the last four digits, a row number and an outcome.
 */
import { classifyDecisionRole, classifyPartnerOnCall, findColumn } from "./decision-maker.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { MATCH_COLUMNS, SHEET_NAME, colLetter, findLeadRowNumber, type SheetsClient } from "./lead-sheet.ts";
import { openLeadsColumns, writeRowCells } from "./leads-mark.ts";
import type { D1Database } from "./ledger.ts";
import type { WaInbound } from "./wa-webhook.ts";

// ── Names ────────────────────────────────────────────────────────────────────

/** Her quiz answer about who decides (lib/lead-sheet LEAD_COLUMNS, read by name). */
export const DECISION_MAKER_HEADER = "Decision Maker";

/** booking_claims kind: this booking's lead decides with someone (uid = booking uid). */
export const DECIDES_SHARED_KIND = "decides_shared";
/** booking_claims kind: this booking was asked the partner question (uid = booking uid). */
export const PARTNER_ASK_KIND = "partner_ask";
/** booking_claims kind: this answer tap was handled (uid = her message id). */
export const PARTNER_ANSWER_CLAIM_KIND = "partner_answer";

// ── The words (the guide's, no em or en dash, no price) ─────────────────────

export const PARTNER_ASK_TEXT =
  "One more thing: if someone at home decides with you, please ask them to join for the last 15 minutes. It saves you explaining everything again.";

export type PartnerAnswer = "yes" | "no";

/** The two buttons (titles at most 20 characters). `answer` is what the sheet cell gets. */
export const PARTNER_BUTTONS: readonly { id: string; title: string; answer: PartnerAnswer }[] = [
  { id: "partner_yes", title: "They will join", answer: "yes" },
  { id: "partner_no", title: "Only me", answer: "no" },
];

/**
 * The line she gets back. An empty string means "note her answer, send
 * nothing": the owner may choose that for either one.
 */
export const PARTNER_ANSWER_TEXT: Readonly<Record<PartnerAnswer, string>> = {
  yes: "Thank you. I will keep the last 15 minutes for them.",
  no: "No problem. See you on the call.",
};

// ── Who is asked (pure) ──────────────────────────────────────────────────────

/** Someone else is in the decision, and she has not already said they will join. */
export function decidesShared(decisionRaw: string | null | undefined, partnerRaw: string | null | undefined): boolean {
  return classifyDecisionRole(String(decisionRaw ?? "")) === "shared" && classifyPartnerOnCall(String(partnerRaw ?? "")) !== "yes";
}

/**
 * The same, from her Leads row. Both columns are found by header name and
 * both may be missing: no "Decision Maker" column, or an empty cell, is never
 * read as shared.
 */
export function rowDecidesShared(header: readonly string[], row: readonly string[]): boolean {
  const decision = findColumn(header, DECISION_MAKER_HEADER);
  if (decision < 0) return false;
  const partner = findColumn(header, PARTNER_ON_CALL_HEADER);
  return decidesShared(row[decision], partner >= 0 ? row[partner] : "");
}

/** Which partner button this is, or null. Read from interactive.button_reply.id only. */
export function partnerAnswerOf(m: WaInbound | null | undefined): PartnerAnswer | null {
  const id = String(m?.interactive?.button_reply?.id ?? "").trim();
  return PARTNER_BUTTONS.find((b) => b.id === id)?.answer ?? null;
}

// ── The marker (D1 booking_claims) ───────────────────────────────────────────

const D1_TIMEOUT_MS = 2000;

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Is there a (uid, kind) row in booking_claims? ONE keyed read. null when it
 * cannot be known (no ledger, no table yet, no answer): the caller then sends
 * nothing, since this message is optional. Never throws.
 */
export async function hasClaim(db: D1Database | null, uid: string, kind: string): Promise<boolean | null> {
  if (!db || !uid) return null;
  try {
    const row = await within(
      D1_TIMEOUT_MS,
      db.prepare("SELECT 1 AS found FROM booking_claims WHERE uid = ?1 AND kind = ?2").bind(uid, kind).first<{ found: number }>(),
    );
    return !!row;
  } catch (err) {
    console.error("[partner-ask] marker read failed (no send):", errText(err));
    return null;
  }
}

// ── Her answer on her Leads row ──────────────────────────────────────────────

export type PartnerWrite =
  | "written"
  /** No Leads row carries this number. */
  | "no_row"
  /** The column is missing and could not be added safely, or is not ours to write. */
  | "no_column"
  | "error";

/**
 * Write "Partner On Call" = yes / no on HER row: the newest row with her
 * number (lib/lead-sheet findLeadRowNumber, as the booking webhook matches a
 * phone). The column is found by header name; a sheet that has never had it
 * gets ONE header cell past the last column (lib/leads-mark openLeadsColumns,
 * which refuses on a short read), and no other header cell is ever written.
 * The value is one cell, RAW (lib/leads-mark writeRowCells, which refuses
 * row 1). Three Sheets calls when the column exists. Never throws.
 */
export async function writePartnerOnCall(
  open: () => Promise<{ sheets: SheetsClient; sheetId: string }>,
  phone: string,
  answer: PartnerAnswer,
): Promise<PartnerWrite> {
  const phone4 = String(phone ?? "").replace(/\D/g, "").slice(-4);
  try {
    const { sheets, sheetId } = await open();
    const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
    const letter = colLetter(MATCH_COLUMNS.phone);
    const res = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: sheetId,
      ranges: [`${SHEET_NAME}!${letter}:${letter}`],
      majorDimension: "COLUMNS",
    });
    const phones = ((res.data.valueRanges?.[0]?.values?.[0] as unknown[]) ?? []).map((v) => String(v ?? ""));
    const row = findLeadRowNumber({ phones, phone });
    if (!row) {
      console.log(`[partner-ask] ***${phone4} answer not written: no Leads row with this number`);
      return "no_row";
    }
    const col = await cols.resolve(PARTNER_ON_CALL_HEADER);
    if (!col.ok) {
      console.warn(`[partner-ask] ***${phone4} answer not written: column ${col.reason}`);
      return "no_column";
    }
    await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: [{ index: col.index, value: answer }] });
    console.log(`[partner-ask] ***${phone4} row=${row} partner on call written`);
    return "written";
  } catch (err) {
    console.error(`[partner-ask] ***${phone4} answer write failed:`, errText(err));
    return "error";
  }
}
