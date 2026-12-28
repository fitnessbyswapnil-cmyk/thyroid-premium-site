/**
 * lib/sale-words.ts — PURE, and safe to import from a client component.
 *
 * The words the owner reads when he saves a programme sale (DATA-01): the
 * "Record only" tick, what it means, and what happened after the save. One
 * copy, so the sale form on a card (app/admin/JourneyCard) and the old-sale
 * form on Pipeline say the same thing, and a test can pin them.
 *
 * The statuses and errors named here are the ones /api/admin/mark and
 * /api/admin/record-sale answer with (lib/record-only-sale, lib/leads-mark).
 * They are spelled out again as plain strings because those modules are
 * server-only and must stay out of the dashboard bundle;
 * lib/record-only-sale.test.ts holds the two copies together.
 */
import { ROW_CHANGED_ERROR, ROW_CHANGED_WORDS } from "./mark-identity.ts";
import { NO_QUIZ_ROW_ERROR, NO_QUIZ_ROW_MESSAGE } from "./sale-place.ts";

export const SALE_WORDS = {
  /** The tick under the date field. */
  tick: "Record only. Do not send to Meta.",
  /** Under the tick when the date is older than 7 days: the tick is on and locked. */
  tickLocked: "This sale is more than 7 days old. It will be saved here and not sent to Meta.",
  /** Under the tick when he turned it on for a recent sale. */
  tickOn: "Saved here only. Meta will not learn from this sale.",
  savedRecordOnly: "Saved. Not sent to Meta.",
  savedSent: "Saved and sent to Meta.",
  /** The server answered sale_too_old_for_meta. */
  tooOld: 'This sale is more than 7 days old. Tick "Record only" to save it.',
  /** The server answered paid_at_required, or the date field is empty. */
  dateRequired: "Pick the date she paid.",
  amountLabel: "Full agreed price (₹)",
  /** Under the amount field on every sale form: one sale is one amount, however she pays (TRK-06). */
  amountHelp: "Type the whole programme price she agreed to, even if she pays in parts.",
  oldSaleTitle: "Record an old sale",
  oldSaleButton: "Save, do not send to Meta",
  // The old-sale form's own labels and refusals. The guide gives the title and
  // the button; these few are added so each field and each refusal has words.
  oldSalePhoneLabel: "Phone (10 digits)",
  oldSaleNameLabel: "Name",
  oldSaleDateLabel: "Paid on",
  oldSalePhone: "Enter her 10-digit phone number.",
  oldSaleName: "Enter her name.",
  oldSaleAmount: "Enter the full agreed price.",
  oldSaleExists: "A sale is already saved for this number.",
} as const;

/** What to tell him for a save the server refused. "" = no words for this error; show the status. */
export function saleRefusalText(error: string | undefined): string {
  if (error === "sale_too_old_for_meta") return SALE_WORDS.tooOld;
  if (error === "paid_at_required") return SALE_WORDS.dateRequired;
  if (error === "phone_invalid") return SALE_WORDS.oldSalePhone;
  if (error === "name_required") return SALE_WORDS.oldSaleName;
  if (error === "amount_invalid") return SALE_WORDS.oldSaleAmount;
  if (error === "sale_already_recorded") return SALE_WORDS.oldSaleExists;
  // The row is not the one the desk read (lib/mark-identity). Nothing was saved.
  if (error === ROW_CHANGED_ERROR) return ROW_CHANGED_WORDS;
  // Her row has no quiz behind it: the sale is marked in the CRM (lib/sale-place). Nothing was saved.
  if (error === NO_QUIZ_ROW_ERROR) return NO_QUIZ_ROW_MESSAGE;
  return "";
}

/**
 * What to tell him after a save that worked, from `meta.status` in the reply.
 * "" = say nothing (the sale was already with Meta from an earlier save).
 */
export function saleSavedText(status: string | undefined): string {
  if (status === "record_only") return SALE_WORDS.savedRecordOnly;
  if (status === "sent") return SALE_WORDS.savedSent;
  if (status === "already_sent") return "";
  if (status === "in_flight") return "Saved. Meta has not confirmed this sale yet. It is sent again on its own. There is nothing more to do.";
  if (status === "given_up_on_other_row") return "Saved. This sale was tried earlier from her other row, Meta did not take it, and it will not be sent again.";
  return `Saved to the sheet, but Meta did not accept the sale (${status ?? "no answer"}).`;
}
