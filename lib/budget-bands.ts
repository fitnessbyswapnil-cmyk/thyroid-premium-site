/**
 * lib/budget-bands.ts: PURE. The one place a budget answer is read (QZ-02).
 *
 * The /decode quiz asks how much she can invest. Her answer is a label, and
 * that label is stored in the Leads sheet ("Budget") and read back by the fit
 * rule (lib/ideal-client.ts), both lead scores (lib/lead-scoring.ts,
 * lib/lead-score.ts) and the desk (app/admin/AnalyticsDashboard.tsx). Each of
 * those used to compare the text its own way. They all read it here now.
 *
 * THE OPTIONS FOLLOW THE PRICE. The price is typed once, in lib/offer.ts, and
 * the four rupee options are built from it: the edges sit at three, four and
 * six fifths of the price, so the price itself is inside the third option.
 * Change the price there and the options here move with it. The only rupee
 * figures typed in this file are the three retired options below, kept word
 * for word because they are what older rows hold.
 *
 * READING A LABEL. Three kinds, each matched as the WHOLE label, never as a
 * piece of one ("Up to ₹15,000" and "₹15,000 to ₹20,000" share a figure):
 *  - the two answers with no figure, "I'll decide on the call" and "Not right
 *    now", by their words;
 *  - the three options the quiz offered until this change. They are stored on
 *    every row written before it, so they are listed below word for word and
 *    keep the meaning they had: the two larger ones "high", the smallest "mid";
 *  - an option in today's shape ("Up to ₹X", "₹X to ₹Y", "More than ₹X"), by
 *    the figures inside it against the price today. So a row stored under an
 *    earlier price still reads sensibly after the price moves.
 * Anything else is "unknown". Unknown is never treated as able to pay.
 */
import { PROGRAMME_PRICE } from "./offer.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";

export type BudgetBand = "high" | "mid" | "low" | "decide" | "none" | "unknown";

/** She has not named a figure. Verbatim the quiz option. */
export const DECIDE_ON_CALL = "I'll decide on the call";

/**
 * The quiz's rupee options until WP-A9, exactly as they are stored on older
 * rows. Stored answers, not prices: nothing here follows lib/offer.ts, and
 * nothing here is offered to a visitor any more.
 */
export const LEGACY_BUDGET_BANDS: Readonly<Record<string, BudgetBand>> = {
  "I can invest ₹50,000": "high",
  "I can invest ₹30,000": "high",
  "I can invest ₹15,000": "mid",
};

/** Edges as fifths of the price: below 3/5 is "low", up to 4/5 is "mid", and the price sits between 4/5 and 6/5. */
const LOW_TOP_FIFTHS = 3;
const MID_TOP_FIFTHS = 4;
const HIGH_TOP_FIFTHS = 6;

/** A band edge, to the nearest thousand rupees. */
const edge = (price: number, fifths: number): number => Math.round((price * fifths) / 5 / 1000) * 1000;

/**
 * "₹15,000", Indian grouping. Written out rather than left to the browser's
 * locale data: the label she taps is the value that is stored, so every
 * device has to produce the same characters.
 */
export function rupeeLabel(n: number): string {
  const s = String(Math.round(n));
  if (s.length <= 3) return `₹${s}`;
  return `₹${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${s.slice(-3)}`;
}

export type BudgetOption = { label: string; band: Exclude<BudgetBand, "unknown"> };

/** The budget question's options for a given price, in quiz order. */
export function budgetOptionsFor(price: number): BudgetOption[] {
  const low = rupeeLabel(edge(price, LOW_TOP_FIFTHS));
  const mid = rupeeLabel(edge(price, MID_TOP_FIFTHS));
  const high = rupeeLabel(edge(price, HIGH_TOP_FIFTHS));
  return [
    { label: `Up to ${low}`, band: "low" },
    { label: `${low} to ${mid}`, band: "mid" },
    { label: `${mid} to ${high}`, band: "high" },
    { label: `More than ${high}`, band: "high" },
    { label: DECIDE_ON_CALL, band: "decide" },
    // Last on purpose: the one answer that takes the booking away
    // (lib/decode-gate.ts, NURTURE_MONEY_ANSWER).
    { label: NURTURE_MONEY_ANSWER, band: "none" },
  ];
}

/** What the quiz offers today, at the price in lib/offer.ts. */
export const BUDGET_OPTIONS: readonly BudgetOption[] = budgetOptionsFor(PROGRAMME_PRICE);

/** The same options as plain labels, for the quiz's question list. */
export const BUDGET_LABELS: readonly string[] = BUDGET_OPTIONS.map((o) => o.label);

/** Trimmed, single-spaced, lower case, straight apostrophe: how a label is compared. */
const key = (v: string | null | undefined): string =>
  String(v ?? "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

const LEGACY_BY_KEY = new Map(Object.entries(LEGACY_BUDGET_BANDS).map(([label, band]) => [key(label), band]));

const amount = (digits: string): number => Number(digits.replace(/,/g, ""));

/**
 * A label in today's shape, read by its own figures against a price. Null
 * when the text is not in that shape at all. The whole label must match.
 *  - "high": her range reaches the price;
 *  - "mid":  it reaches four fifths of the price;
 *  - "low":  it stops below that.
 */
export function budgetRangeBand(label: string | null | undefined, price: number = PROGRAMME_PRICE): "high" | "mid" | "low" | null {
  const s = key(label);
  let top: number;
  const upTo = /^up to ₹ ?(\d[\d,]*)$/.exec(s);
  const range = /^₹ ?(\d[\d,]*) to ₹ ?(\d[\d,]*)$/.exec(s);
  if (/^more than ₹ ?\d[\d,]*$/.test(s)) top = Infinity;
  else if (upTo) top = amount(upTo[1]);
  else if (range) top = amount(range[2]);
  else return null;
  if (Number.isNaN(top)) return null;
  if (top >= price) return "high";
  if (top >= edge(price, MID_TOP_FIFTHS)) return "mid";
  return "low";
}

/** Which band a stored budget answer is in. See the header for the three kinds of label. */
export function budgetBand(label: string | null | undefined, price: number = PROGRAMME_PRICE): BudgetBand {
  const s = key(label);
  if (!s) return "unknown";
  if (s === key(NURTURE_MONEY_ANSWER)) return "none";
  if (s === key(DECIDE_ON_CALL)) return "decide";
  return LEGACY_BY_KEY.get(s) ?? budgetRangeBand(s, price) ?? "unknown";
}

// ── The desk's budget chip and its "ready" filter ───────────────────────────

/**
 * How the desk ranks a budget answer: 3 = can fund the programme, 2 = close,
 * 1 = well under, 0 = no figure given. The /decode quiz's answers, old and
 * new, are read by band. Wording from the older funnels and from Cal.com
 * keeps the text rules it always had, so every existing row ranks as before.
 */
export function budgetRank(b: string | null | undefined): number {
  const band = budgetBand(b);
  if (band === "high") return 3;
  if (band === "mid") return 2;
  if (band === "low") return 1;
  if (band === "decide" || band === "none") return 0;
  const t = String(b ?? "").toLowerCase();
  // Quiz-funnel wording.
  if (t.includes("20,000 or more") || t.includes("20000 or more")) return 3;
  if (t.includes("10,000") && t.includes("20,000")) return 2;
  // Cal.com qualifying wording, typed by hand or reworded over time.
  if (t.includes("50,000") || t.includes("50000") || t.includes("30,000") || t.includes("30000")) return 3;
  if (t.includes("15,000") || t.includes("15000")) return 2;
  if (t.includes("under")) return 1;
  return 0; // "I'd want to see the plan first": undecided, not unable
}

/**
 * The desk's chip for an answer in today's shape: the label as she gave it,
 * thousands shortened to "k". Null for any other answer, which keeps the chip
 * the desk always showed for it.
 */
export function budgetChip(b: string | null | undefined): string | null {
  const label = String(b ?? "").replace(/\s+/g, " ").trim();
  return budgetRangeBand(label) ? label.replace(/,000\b/g, "k") : null;
}
