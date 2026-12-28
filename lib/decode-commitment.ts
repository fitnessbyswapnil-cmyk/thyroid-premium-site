/**
 * lib/decode-commitment.ts
 *
 * The /decode quiz's commitment follow-up. "No, I need to discuss it" to the
 * decision question says that someone at home has a say in the money. ONE more
 * question then appears in that question's place: "Can you bring them onto the
 * call for 15 minutes?" It is asked once (partnerAskedAfter).
 *
 * From 24 to 28-Dec-2026 the budget question offered a second such answer,
 * "Yes, after I discuss it at home", and the follow-up came after whichever of
 * the two she gave first. The quiz no longer offers it (lib/budget-answers.ts).
 * It is still read here, so the answers of a page loaded before the change are
 * stored as that page asked them.
 *
 * WHY IT EXISTS: the point is not the data, it is that reading the question
 * sets the expectation that the decision-maker joins the call. "I need to
 * discuss it with my spouse" is the commonest way a good call dies, and the
 * cheapest thing that can be done about it is to raise the idea before she
 * ever reaches the call, in her own words, at the moment she has just admitted
 * the decision is shared.
 *
 * It GATES NOTHING. All three answers continue to the same free booking step,
 * and a woman who decides on her own never sees the question at all. The one
 * who says she will come alone is first asked to talk at home, under her score
 * (talksAtHomeFirst); one tap there shows her the same call times.
 *
 * Pure and side-effect free, so the quiz, the sheet writer and the lead score
 * all agree on one set of strings rather than three copies that can drift.
 */

import { BUDGET_DISCUSS } from "./budget-answers.ts";

/** The decision question's "the decision is mine" option, verbatim from the quiz. */
export const DECIDES_ALONE = "Yes, I decide on my own";

/** Sheet header for the answer. Appended by header name, never by index. */
export const PARTNER_ON_CALL_HEADER = "Partner On Call";

/** The follow-up, asked in the place of the question before it, so the count does not rise. */
export const PARTNER_ON_CALL_QUESTION = "Can you bring them onto the call for 15 minutes?";

/**
 * The three answers, with the short value each is stored as. The sheet holds
 * yes / unsure / no (or empty when she decides alone) rather than the full
 * sentence, so a later wording change cannot orphan the column.
 */
export const PARTNER_ON_CALL_OPTIONS = [
  { value: "yes", label: "Yes, I can bring them" },
  { value: "unsure", label: "Not sure, I will try" },
  { value: "no", label: "No, I will come alone" },
] as const;

export type PartnerOnCall = (typeof PARTNER_ON_CALL_OPTIONS)[number]["value"];

/**
 * True when she has answered the decision question with something other than
 * "I decide on my own". Unanswered is false: she has not said the decision is
 * shared, so there is nobody to ask about yet.
 */
export function needsPartnerQuestion(decision: string | null | undefined): boolean {
  const d = (decision ?? "").toString().trim();
  return d !== "" && d !== DECIDES_ALONE;
}

/** The answers the follow-up depends on. Only one budget answer counts, from
 *  before 28-Dec-2026: BUDGET_DISCUSS. */
export type PartnerInputs = { budget?: string | null; decision?: string | null };

/**
 * The question (by id) the follow-up comes straight after, or null when it is
 * not asked. None of the budget answers offered now calls for it, so it comes
 * after the decision question. "budget" is for BUDGET_DISCUSS, offered until
 * 28-Dec-2026: the budget question comes first in the quiz, so with that answer
 * it was asked there and the decision question did not ask it again.
 */
export function partnerAskedAfter(a: PartnerInputs): "budget" | "decision" | null {
  if ((a.budget ?? "").toString().trim() === BUDGET_DISCUSS) return "budget";
  return needsPartnerQuestion(a.decision) ? "decision" : null;
}

/**
 * Her answers after one more tap. Her follow-up answer (`partner`) belongs to
 * the place it was asked in. When a changed answer moves the follow-up, or
 * means it is not asked at all, that answer is dropped, and she is asked again
 * where it now belongs.
 */
export function withAnswer(prev: Record<string, string>, id: string, value: string): Record<string, string> {
  const next = { ...prev, [id]: value };
  if (partnerAskedAfter(next) !== partnerAskedAfter(prev)) delete next.partner;
  return next;
}

/**
 * Accepts either the stored value or the full option label, in any casing, so
 * a row written by an older build still reads back. Anything unrecognised
 * becomes "" rather than being guessed at.
 */
export function normalizePartnerOnCall(v: string | null | undefined): PartnerOnCall | "" {
  const s = (v ?? "").toString().trim().toLowerCase();
  if (!s) return "";
  const byValue = PARTNER_ON_CALL_OPTIONS.find((o) => o.value === s);
  if (byValue) return byValue.value;
  const byLabel = PARTNER_ON_CALL_OPTIONS.find((o) => o.label.toLowerCase() === s);
  return byLabel ? byLabel.value : "";
}

/**
 * What belongs in the Partner On Call column for one lead. Empty when she
 * decides on her own, because she was never shown the question and a "no" there
 * would read as a refusal she never made. A woman who said she will discuss it
 * at home (BUDGET_DISCUSS, before 28-Dec-2026) was asked, so her answer is kept
 * even when she then said she decides on her own.
 */
export function partnerOnCallValue(
  asked: PartnerInputs,
  answer: string | null | undefined,
): PartnerOnCall | "" {
  if (!partnerAskedAfter(asked)) return "";
  return normalizePartnerOnCall(answer);
}

/**
 * Does her score screen ask her to talk at home before it shows the call
 * times? Only when she can book, her stored follow-up answer is "No, I will
 * come alone", and she has not yet asked for the times.
 */
export function talksAtHomeFirst(o: {
  canBook: boolean;
  asked: PartnerInputs;
  answer: string | null | undefined;
  talked: boolean;
}): boolean {
  return o.canBook && !o.talked && partnerOnCallValue(o.asked, o.answer) === "no";
}
