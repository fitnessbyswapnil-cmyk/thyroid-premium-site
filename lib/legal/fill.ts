/**
 * Fills the [square-bracket] placeholders in the two policy texts (and in
 * the footer and consent strings that reuse them) from LEGAL_DETAILS. The
 * policy wording around a placeholder is never touched: each rule below
 * matches one exact bracket as it appears in the owner's files, so nothing
 * can reach across from one bracket to the next.
 *
 * The distinct brackets in the two v1.0 texts (6-Dec-2026), and what fills
 * each. The v1.1, v1.2 and v1.3 texts carry the same brackets and no new one:
 *   [DD Month YYYY]                     effectiveDate (Effective Date, Last
 *                                       Updated and "v1.0 dated ..."). Each
 *                                       version has its own date: a page
 *                                       passes legalDetailsFor(its version)
 *   [UDYAM-MH-XX-XXXXXXX]               udyam
 *   [Full Address]                      address; null deletes it with its
 *                                       comma ("Mumbai, Maharashtra, India")
 *   [email@domain]                      email
 *   [+91 XXXXX XXXXX]                   whatsapp; null (the owner's choice,
 *                                       6-Dec: no WhatsApp number anywhere)
 *                                       deletes each of its three uses with
 *                                       the words that lead into it:
 *                                         Terms 24.1 the whole "Phone:" line,
 *                                         Terms 27 " · WhatsApp: ...",
 *                                         Refund 13.1 "WhatsApp ... or "
 *                                       ("in writing to email <email>.")
 *   [Name]                              grievanceOfficer
 *   [UPI ID / Account Name]             paymentAccount; null deletes
 *                                       " or official account [..]" (12.2)
 *   [and named personnel: Name, Role]   " and named personnel: <namedPersonnel>",
 *                                       or deleted with its space when null
 *   [WhatsApp Business, Google Workspace, Client Application]
 *                                       storageTools
 *   [inclusive of applicable taxes]     ", <taxes>", or deleted with its comma
 *                                       when null
 *   [A re-onboarding charge of ₹[Amount] shall apply.]
 *                                       "A re-onboarding charge of ₹<amount>
 *                                       shall apply.", or the whole sentence
 *                                       deleted with its space when null
 *   [twelve (12) months]                nonClientRetention
 *   [https://swapnilumbarkarfitness.in/terms-of-service]
 *   [https://swapnilumbarkarfitness.in/refund-policy]
 *                                       the bare URL, which the Markdown
 *                                       renderer links
 * plus [YYYY] (copyrightYear), which only the footer uses.
 *
 * A bracket not listed here is left as it is, so legal.test.ts sees it.
 */
import { LEGAL_DETAILS } from "./details.ts";

/**
 * What the filler needs. Spelled out rather than `typeof LEGAL_DETAILS` so the
 * optional ones accept null whichever way details.ts happens to type them.
 */
export type LegalDetails = {
  effectiveDate: string;
  udyam: string;
  address: string | null;
  email: string;
  whatsapp: string | null;
  grievanceOfficer: string;
  paymentAccount: string | null;
  namedPersonnel: string | null;
  storageTools: string;
  taxes: string | null;
  reonboardingCharge: string | null;
  nonClientRetention: string;
  copyrightYear: string;
};

/** split/join rather than replaceAll: a "$" in a value must stay a "$". */
const swap = (text: string, from: string, to: string) => text.split(from).join(to);

/** null, and an empty value too, means "delete this optional bracket". */
const absent = (v: string | null): v is null => v === null || v.trim() === "";

/** Tolerates "₹2,000" or "Rs 2000" for the amount, so the text never reads "₹₹". */
const amountOnly = (v: string) => v.replace(/^\s*(₹|Rs\.?|INR)\s*/i, "").trim();

/** Tolerates the value being given as the whole phrase rather than just the names. */
const personnelOnly = (v: string) => v.replace(/^\s*and named personnel:\s*/i, "").trim();

export function fillLegal(md: string, d: LegalDetails = LEGAL_DETAILS): string {
  let s = md;

  // The nested one first, as a whole: its inner [Amount] belongs to it.
  s = swap(
    s,
    " [A re-onboarding charge of ₹[Amount] shall apply.]",
    absent(d.reonboardingCharge)
      ? ""
      : ` A re-onboarding charge of ₹${amountOnly(d.reonboardingCharge)} shall apply.`,
  );

  // The optional ones, each with the punctuation that joins it to its sentence.
  s = swap(s, ", [inclusive of applicable taxes]", absent(d.taxes) ? "" : `, ${d.taxes.trim()}`);
  s = swap(
    s,
    " [and named personnel: Name, Role]",
    absent(d.namedPersonnel) ? "" : ` and named personnel: ${personnelOnly(d.namedPersonnel)}`,
  );

  // Bracketed URLs become bare URLs.
  s = s.replace(/\[(https?:\/\/[^\s\]]+)\]/g, (_, url: string) => url);

  // The plain swaps.
  s = swap(s, "[DD Month YYYY]", d.effectiveDate);
  s = swap(s, "[UDYAM-MH-XX-XXXXXXX]", d.udyam);
  // No street address (the owner's choice, 6-Dec): each use reads
  // "[Full Address], Mumbai, ...", so the bracket goes with its comma and the
  // text reads "Mumbai, Maharashtra, India".
  s = absent(d.address) ? swap(s, "[Full Address], ", "") : swap(s, "[Full Address]", d.address.trim());
  s = swap(s, "[email@domain]", d.email);
  if (absent(d.whatsapp)) {
    // Each use by name, so a new one is left bracketed for the test to catch
    // rather than silently dropped mid-sentence.
    s = swap(s, "\nPhone: [+91 XXXXX XXXXX]", "");
    s = swap(s, " · WhatsApp: [+91 XXXXX XXXXX]", "");
    s = swap(s, "WhatsApp [+91 XXXXX XXXXX] or ", "");
  } else {
    s = swap(s, "[+91 XXXXX XXXXX]", d.whatsapp.trim());
  }
  s = swap(s, "[Name]", d.grievanceOfficer);
  // Payment link only (the owner's choice, 6-Dec): Terms 12.2 then reads
  // "only through the Company's official payment link."
  s = absent(d.paymentAccount)
    ? swap(s, " or official account [UPI ID / Account Name]", "")
    : swap(s, "[UPI ID / Account Name]", d.paymentAccount.trim());
  s = swap(s, "[WhatsApp Business, Google Workspace, Client Application]", d.storageTools);
  s = swap(s, "[twelve (12) months]", d.nonClientRetention);
  s = swap(s, "[YYYY]", d.copyrightYear);

  return s;
}

/** The LEGAL_DETAILS keys still set to "TODO". Empty means ready to publish. */
export function missingLegalDetails(d: LegalDetails = LEGAL_DETAILS): string[] {
  return Object.entries(d)
    .filter(([, v]) => v === "TODO")
    .map(([k]) => k);
}
