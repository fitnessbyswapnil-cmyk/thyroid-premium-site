/**
 * lib/quiz-lead-row.ts — SERVER-ONLY. One quiz submission becomes her row on
 * the Leads tab (SEC-06).
 *
 * This is the block POST /api/quiz-lead always ran, moved here line for line
 * so that two callers share it:
 *   - the route, when she submits;
 *   - the timed run (lib/lead-outbox-run.ts), for a submission that was kept
 *     in D1 because the sheet could not be written at that moment.
 * One function, so the two can never disagree about which answer goes in
 * which column.
 *
 * Column positions are resolved by HEADER NAME against the live sheet at the
 * moment of the write, never stored: a lead written twenty minutes late still
 * lands in today's columns.
 *
 * What a late write (`replay`) does differently, and nothing else:
 *   - her row already carries this very submission (same Timestamp): nothing
 *     is written;
 *   - her row exists from an EARLIER submission: her cells are updated, and a
 *     Status her row already holds is left as it is, because other jobs may
 *     have moved it on since;
 *   - her row was written by a LATER submission (or its time cannot be read):
 *     only the cells that row has empty are filled, so an older answer never
 *     replaces a newer one;
 *   - the lookup of her row failing is an error, not "append": the row stays
 *     kept and is tried again;
 *   - the welcome stamp is written only when the caller says so.
 *
 * Her click ids ("FBC" and "FBP", lib/click-ids, TRK-06) are HANDED IN, never
 * made here: the route decides them once when she submits (lib/fbc.ts,
 * TRK-07) and the same pair comes back from D1 for a late write. This file
 * reads no clock, so a row written late cannot carry a value stamped at the
 * time of the write. A click id her row already holds is never replaced, on a
 * live write or a late one.
 */
import { readHeaderRow, columnPlacer, THYROID_SCORE_HEADER, BLOCKERS_HEADER } from "./leads-header.ts";
import { PARTNER_ON_CALL_HEADER, normalizePartnerOnCall, partnerAskedAfter } from "./decode-commitment.ts";
import { GATE_OUTCOME_HEADER, normalizeGateOutcome } from "./decode-gate.ts";
import { QUIZ_TIER_HEADER } from "./lead-scoring.ts";
import { WELCOME_HEADER, WELCOME_DUE } from "./welcome-plan.ts";
import { BOT_CHECK_HEADER, UNVERIFIED } from "./turnstile.ts";
import { findLeadRow, writeQuizLead, type QuizLeadWriteResult } from "./quiz-lead-write.ts";
import { clickIdCells, type ClickIdPair } from "./click-ids.ts";
import { wholeClickId } from "./fbc.ts";
import { LEAD_ID_COLUMN } from "./lead-row-merge.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";

// Proven positions from the live sheet (same block /api/admin/dashboard
// reads) — used only when the header name isn't found in the live row.
const FALLBACK: Record<string, number> = {
  Name: 2, Phone: 3, Email: 4, Age: 5, "Thyroid Condition": 6,
  "Weight Struggles": 7, "Main Goal": 10,
  "UTM Source": 11, "UTM Medium": 12, "UTM Campaign": 13, FBclid: 14, "Visitor ID": 15,
  Status: 16, "Lead Tier": 36, City: 37, Goal: 38, "Biggest Challenge": 39,
  Diagnosis: 40, "On Medication": 41, "Struggle Duration": 42, "Tried Before": 44,
  "Amount Spent": 45, "Commitment (1-10)": 46, Timing: 47, "UTM Content": 50,
  "UTM Term": 51, "Lead Score": 52,
};

const str = (v?: string) => (v ?? "").toString().trim().slice(0, 500);

// ── What of a submission reaches her row ────────────────────────────────────
//
// The three lists below are every field of a post writeQuizLeadRow reads (a
// test holds the function and the lists together). With the two click-id
// strings the route hands over beside them (`clickIds`), they are exactly what
// is kept in D1 for a lead whose sheet write failed: no bot-check token, no
// Meta event id, no IP address, and nothing else her browser sent.

export const LEAD_ROW_TEXT_FIELDS = [
  "source", "leadId", "name", "phone", "email", "city", "age", "diagnosis", "onMedication",
  "struggleDuration", "symptoms", "biggestChallenge", "triedBefore", "amountSpent", "goal",
  "commitment", "timing", "budget", "decisionMaker", "partnerOnCall", "gateOutcome", "leadTier", "profession",
] as const;
export const LEAD_ROW_NUMBER_FIELDS = ["leadScore", "patternScore", "markersHit"] as const;
export const LEAD_ROW_ATTRIBUTION_FIELDS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "visitor_id",
] as const;

type TextField = (typeof LEAD_ROW_TEXT_FIELDS)[number];
type NumberField = (typeof LEAD_ROW_NUMBER_FIELDS)[number];
type AttributionField = (typeof LEAD_ROW_ATTRIBUTION_FIELDS)[number];

/** The part of a /api/quiz-lead post that her row is built from. */
export type QuizLeadRowPayload = { [K in TextField]?: string } & { [K in NumberField]?: number } & {
  attribution?: { [K in AttributionField]?: string };
};

/**
 * PURE. A copy of `payload` holding only the fields her row is built from,
 * each text value trimmed and capped the way the writer caps it. Anything else
 * a post carries is left behind. Her click id is the one exception to the cap:
 * it is kept whole or not at all (lib/fbc.ts wholeClickId), as the writer
 * keeps it.
 */
export function leadRowPayload(payload: QuizLeadRowPayload): QuizLeadRowPayload {
  const src = (payload ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of LEAD_ROW_TEXT_FIELDS) {
    const v = src[k];
    if (typeof v === "string" || typeof v === "number") {
      const s = str(String(v));
      if (s) out[k] = s;
    }
  }
  for (const k of LEAD_ROW_NUMBER_FIELDS) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  const at = src.attribution;
  if (at && typeof at === "object") {
    const picked: Record<string, string> = {};
    for (const k of LEAD_ROW_ATTRIBUTION_FIELDS) {
      const v = (at as Record<string, unknown>)[k];
      const s = k === "fbclid" ? wholeClickId(v) : typeof v === "string" ? str(v) : "";
      if (s) picked[k] = s;
    }
    if (Object.keys(picked).length > 0) out.attribution = picked;
  }
  return out as QuizLeadRowPayload;
}

/** Her Timestamp cell: column A, pinned by position like the Lead ID beside it. */
const TIMESTAMP_COLUMN = 0;

export type QuizLeadRowResult = {
  /** The welcome stamp was placed in her row, so the five-minute poll owns her first message. */
  welcomeQueued: boolean;
  /** "already": a late write found this very submission on her row and wrote nothing. */
  wrote: QuizLeadWriteResult | { action: "already"; row: number };
};

/**
 * Writes one submission to the Leads tab. Throws when Sheets cannot be read
 * or written; the caller decides what a failure means.
 */
export async function writeQuizLeadRow(opts: {
  sheets: SheetsClient;
  sheetId: string;
  sheetName: string;
  payload: QuizLeadRowPayload;
  /** The bot check could not verify this submission (lib/turnstile.ts). */
  unverified: boolean;
  /** When she submitted, as the ISO text stored in her Timestamp cell. */
  at: string;
  /**
   * Her fbc and fbp as the route decided them when she submitted (lib/click-ids
   * pickClickIds). The same pair for the live write and for a late one.
   */
  clickIds?: ClickIdPair;
  /** Only from the timed run that writes a kept lead later. */
  replay?: { queueWelcome: boolean };
}): Promise<QuizLeadRowResult> {
  const { sheets, sheetId, payload, unverified } = opts;
  const SHEET_NAME = opts.sheetName;

  // All of row 1. This used to read A1:BC1, which stops at 55 columns on a
  // sheet that runs to CS. Budget is in BD, so it always looked missing, and
  // "adding" it rewrote the whole of row 1 on almost every completed quiz.
  const hdr = await readHeaderRow(sheets, sheetId, SHEET_NAME);
  const idx = (name: string): number | null => {
    const i = hdr.lastIndexOf(name);
    if (i >= 0) return i;
    return name in FALLBACK ? FALLBACK[name] : null;
  };

  // Find a column by HEADER NAME. If the sheet has never had it, add the
  // header as one cell after the last column in use. Every late-added column
  // goes through this, so none of them is a hardcoded index, a column someone
  // inserted by hand cannot push a value into its neighbour, and no existing
  // header cell is ever written. Returns -1 when the header cannot be added.
  const placeColumn = columnPlacer({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, header: hdr });

  // "Budget", "Decision Maker" and "Profession" have no FALLBACK position, so
  // idx() would return null if one were missing and set() would silently drop
  // the answer. Placing them adds the header instead. A header that cannot
  // be written loses that one answer, never the lead.
  let budgetIdx = -1;
  if (str(payload.budget)) {
    budgetIdx = await placeColumn("Budget");
    if (budgetIdx < 0) console.error("[quiz-lead] could not place the Budget column; answer dropped, lead saved");
  }
  let decisionIdx = -1;
  if (str(payload.decisionMaker)) {
    decisionIdx = await placeColumn("Decision Maker");
    if (decisionIdx < 0) console.error("[quiz-lead] could not place the Decision Maker column; answer dropped, lead saved");
  }
  // Her "What do you do?" answer. The same text also stays inside the Weight
  // Struggles sentence ("Work: ..."), which older readers use.
  let professionIdx = -1;
  if (str(payload.profession)) {
    professionIdx = await placeColumn("Profession");
    if (professionIdx < 0) console.error("[quiz-lead] could not place the Profession column; answer dropped, lead saved");
  }

  const cells = new Map<number, string>();
  const set = (name: string, value: string) => {
    if (!value) return;
    const i = idx(name);
    if (i !== null) cells.set(i, value);
  };

  // Her raw click id for the "FBclid" cell, whole or not at all (lib/fbc.ts,
  // TRK-07): str() would cut a long one, and a shortened click id is a
  // different click id.
  const clickId = wholeClickId(payload.attribution?.fbclid);

  // Fixed positions (not header-name-dependent, matches /api/leads convention)
  cells.set(TIMESTAMP_COLUMN, opts.at); // Timestamp
  cells.set(1, str(payload.leadId)); // Lead ID

  set("Name", str(payload.name));
  set("Phone", str(payload.phone));
  set("Email", str(payload.email));
  set("Age", str(payload.age));
  set("Thyroid Condition", str(payload.diagnosis));
  set("Weight Struggles", str(payload.symptoms));
  set("Main Goal", str(payload.goal));
  set("UTM Source", str(payload.attribution?.utm_source));
  set("UTM Medium", str(payload.attribution?.utm_medium));
  set("UTM Campaign", str(payload.attribution?.utm_campaign));
  set("FBclid", clickId);
  set("Visitor ID", str(payload.attribution?.visitor_id));
  set("Status", "lead_captured");
  set("Lead Tier", str(payload.leadTier));
  set("City", str(payload.city));
  set("Goal", str(payload.goal));
  set("Biggest Challenge", str(payload.biggestChallenge));
  set("Diagnosis", str(payload.diagnosis));
  set("On Medication", str(payload.onMedication));
  set("Struggle Duration", str(payload.struggleDuration));
  set("Tried Before", str(payload.triedBefore));
  set("Amount Spent", str(payload.amountSpent));
  set("Commitment (1-10)", str(payload.commitment));
  set("Timing", str(payload.timing));
  if (budgetIdx >= 0 && str(payload.budget)) cells.set(budgetIdx, str(payload.budget));
  if (decisionIdx >= 0 && str(payload.decisionMaker)) cells.set(decisionIdx, str(payload.decisionMaker));
  if (professionIdx >= 0 && str(payload.profession)) cells.set(professionIdx, str(payload.profession));
  set("UTM Content", str(payload.attribution?.utm_content));
  set("UTM Term", str(payload.attribution?.utm_term));
  if (typeof payload.leadScore === "number") set("Lead Score", String(payload.leadScore));
  // The number SHE saw on screen, and how many of the seven blockers her
  // answers flagged. Both existed only inside the Weight Struggles sentence
  // and in the Meta payload, so nothing could read them back as numbers,
  // which is why her follow-up message could not quote her own score.
  // Neither header exists on the live sheet and neither has a FALLBACK, so
  // set() used to drop both values silently. Placing them adds the headers.
  if (typeof payload.patternScore === "number") {
    const scoreIdx = await placeColumn(THYROID_SCORE_HEADER);
    if (scoreIdx >= 0) cells.set(scoreIdx, String(payload.patternScore));
    else console.error("[quiz-lead] could not place the Thyroid Score column; score dropped, lead saved");
  }
  if (typeof payload.markersHit === "number") {
    const blockersIdx = await placeColumn(BLOCKERS_HEADER);
    if (blockersIdx >= 0) cells.set(blockersIdx, String(payload.markersHit));
    else console.error("[quiz-lead] could not place the Blockers column; count dropped, lead saved");
  }

  // Bot check marker. Written ONLY for an unverified submission, so an
  // accepted row is exactly what it was before Turnstile existed. Losing the
  // marker is tolerated — losing the lead is not.
  if (unverified) {
    const botIdx = await placeColumn(BOT_CHECK_HEADER);
    if (botIdx >= 0) cells.set(botIdx, UNVERIFIED);
    else console.error("[quiz-lead] could not place the Bot Check marker; lead saved unmarked");
  }

  // The commitment follow-up from the /decode quiz. Empty means she decides
  // alone and was never shown the question, so nothing is written and the
  // column is not created for a blank. Anything the map does not recognise
  // is dropped rather than guessed at.
  const partnerOnCall = normalizePartnerOnCall(payload.partnerOnCall);
  if (partnerOnCall) {
    const partnerIdx = await placeColumn(PARTNER_ON_CALL_HEADER);
    if (partnerIdx >= 0) cells.set(partnerIdx, partnerOnCall);
    else console.error("[quiz-lead] could not place the Partner On Call column; answer dropped, lead saved");
  }
  // She went back, changed her answers and submitted again, and the follow-up
  // is no longer asked: the quiz sends the field blank, and the answer her row
  // holds from before is emptied. Only on a live post that answers the decision
  // question and carries the field; a late write never empties a cell.
  const partnerGone =
    !opts.replay && !partnerOnCall && typeof payload.partnerOnCall === "string" && str(payload.decisionMaker) !== "" &&
    partnerAskedAfter({ budget: payload.budget, decision: payload.decisionMaker }) === null;

  // The gate's verdict. Written for EVERY outcome, so the sheet records
  // what the funnel actually decided rather than leaving it to be re-derived
  // from the Timing answer months later, after the option labels have moved.
  // Her quality tier, in a column of its own. set("Lead Tier", …) above still
  // runs, but that column (AK) also carries a sheet formula from June
  // (buildLeadScoring_v1) that shows "⏳ Awaiting ₹299" whenever AJ is blank,
  // on rows the quiz never wrote. Make never wrote AK; the old note blaming
  // it was wrong.
  const quizTier = str(payload.leadTier);
  if (quizTier) {
    const tierIdx = await placeColumn(QUIZ_TIER_HEADER);
    if (tierIdx >= 0) cells.set(tierIdx, quizTier);
    else console.error("[quiz-lead] could not place the Quiz Tier column; tier left to the shared column");
  }

  const gate = normalizeGateOutcome(payload.gateOutcome);
  if (gate) {
    const gateIdx = await placeColumn(GATE_OUTCOME_HEADER);
    if (gateIdx >= 0) cells.set(gateIdx, gate);
    else console.error("[quiz-lead] could not place the Gate Outcome column; lead saved unstamped");
  }

  // Her welcome WhatsApp is queued, not sent (lib/welcome-plan.ts). Sent the
  // instant she submitted, it reached a woman who booked straight away next
  // to her booking confirmation, telling her to book a call she had just
  // booked. The poll sends it WELCOME_DELAY_MINUTES later only if she has not
  // booked by then. Same audience as the old instant send: every verified
  // submission except the Cal.com pay-at-end path, which gets its booking
  // confirmation below instead.
  //
  // A late write stamps it only when its caller allows that (replay).
  const stampWelcome = !opts.replay || opts.replay.queueWelcome;
  let welcomeIdx = -1;
  if (stampWelcome && str(payload.phone) && !unverified && str(payload.source) !== "calcom_pay_at_end") {
    welcomeIdx = await placeColumn(WELCOME_HEADER);
    if (welcomeIdx >= 0) cells.set(welcomeIdx, WELCOME_DUE);
    else console.error("[quiz-lead] could not place the Welcome column; welcome sent straight away instead");
  }

  // Her Meta click id and browser id (lib/click-ids, TRK-06). Both are the
  // values the route decided when she submitted and handed in: the fbc is the
  // one string her booking hint, QuizComplete and Lead carry; the browser id
  // is the value her page sent, else the cookie on her request. A late write
  // gets the same pair back from D1, so nothing is decided again here.
  // Written only when the sheet HAS an "FBC" / "FBP" column, found by name;
  // nothing here adds a header. No column or no value: no cell.
  const clickCells = clickIdCells(hdr, {
    fbc: [opts.clickIds?.fbc],
    fbp: [opts.clickIds?.fbp],
  });
  for (const c of clickCells) cells.set(c.index, c.value);

  // Update the lead's existing row if it has one, and only append when it
  // does not. This route used to append unconditionally, so a second post
  // carrying the same Lead ID — the resume link reopening checkout, the
  // Cal.com pay-at-end path, a retried request — produced a SECOND row for
  // one woman. The payment then marked one row and the reminder cron read
  // the other, which is how a woman who had just paid received "your
  // consultation is still open" eight minutes later.
  const leadId = str(payload.leadId);
  let targetRow = 0;
  if (leadId) {
    try {
      targetRow = await findLeadRow({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, leadIdColumn: LEAD_ID_COLUMN, leadId });
    } catch (lookupErr) {
      // A late write must know whether her row exists before it writes.
      if (opts.replay) throw lookupErr;
      console.error("[quiz-lead] lead lookup failed, appending:", lookupErr instanceof Error ? lookupErr.message : String(lookupErr));
    }
  }

  // A late write that finds her row reads two of its cells first, in one call.
  //   - The same Timestamp: this submission is already there (it was written
  //     and only the bookkeeping was missed). Nothing more is written.
  //   - An earlier Timestamp: the row is from an earlier submission and is
  //     updated like any resubmit, except that a Status it already holds stays.
  //   - A later Timestamp, or one that cannot be read as a time: a newer
  //     submission holds her row. Only its empty cells are filled.
  // In both of the last two a click id her row already holds stays: every
  // cell is in the keep list of the second, the click-id cells in the first's.
  if (opts.replay && targetRow) {
    const statusIdx = idx("Status");
    const ranges = [`${SHEET_NAME}!${colLetter(TIMESTAMP_COLUMN)}${targetRow}`];
    if (statusIdx !== null) ranges.push(`${SHEET_NAME}!${colLetter(statusIdx)}${targetRow}`);
    const got = await sheets.spreadsheets.values.batchGet({ spreadsheetId: sheetId, ranges });
    const held = (k: number) => String(got.data.valueRanges?.[k]?.values?.[0]?.[0] ?? "").trim();
    if (held(0) === opts.at) return { welcomeQueued: false, wrote: { action: "already", row: targetRow } };
    const rowTime = Date.parse(held(0));
    if (!(Number.isFinite(rowTime) && rowTime < Date.parse(opts.at))) {
      const filled = await writeQuizLead({
        sheets,
        spreadsheetId: sheetId,
        sheetName: SHEET_NAME,
        cells,
        targetRow,
        keepIfFilled: [...cells.keys()],
      });
      return { welcomeQueued: welcomeIdx >= 0, wrote: filled };
    }
    if (statusIdx !== null && held(1) !== "") cells.delete(statusIdx);
  }

  // The write itself is lib/quiz-lead-write.ts (SEC-05). Every value is
  // stored RAW, as the text sent. A new lead is one appended row. A second
  // post for the same lead writes only the cells it sets, one range per
  // cell, never her whole row: a later post carries fewer fields than the
  // gate did and only its non-empty values land (a Partner On Call answer
  // that no longer applies is the one cell emptied), and a welcome that was
  // already sent or settled is not queued again, and a click id her row
  // already holds is kept (keepIfFilled).
  const wrote = await writeQuizLead({
    sheets,
    spreadsheetId: sheetId,
    sheetName: SHEET_NAME,
    cells,
    targetRow,
    // First write only: the click she arrived with is never replaced (TRK-06).
    keepIfFilled: [...(welcomeIdx >= 0 ? [welcomeIdx] : []), ...clickCells.map((c) => c.index)],
    clear: partnerGone ? [hdr.lastIndexOf(PARTNER_ON_CALL_HEADER)] : [],
  });
  if (wrote.action === "update") console.log(`[quiz-lead] updated ${wrote.written} cell(s) on existing row ${wrote.row} for ${leadId}`);
  return { welcomeQueued: welcomeIdx >= 0, wrote };
}
