/**
 * The values that fill the [square-bracket] placeholders in the policy texts
 * (Terms of Service and the No-Refund Policy, every version) and in the legal
 * footer. Supplied by the owner on 6-Dec-2026; the policy wording itself is
 * never edited, only these blanks are filled.
 *
 * A value of `null` means "delete this bracket and its text": the developer
 * instructions allow that for the optional ones.
 *
 * lib/legal/legal.test.ts fails while any value is still TODO, so nothing
 * with a bracket left in it can be deployed.
 */
export const LEGAL_VERSION = "1.4";

/**
 * The Effective Date of each published version, keyed by its version number.
 *
 * A version's date never changes once that version is live: a client accepted
 * "v1.0 dated 1 January 2025", and her archived copy must go on saying so
 * after a newer version is current. So the date belongs to the version, not
 * to the site, and each page fills its text with its own version's date
 * (legalDetailsFor below). A new version adds a line here; it never edits one.
 */
export const LEGAL_EFFECTIVE_DATES = {
  "1.0": "1 January 2025",
  // Version 1.1 takes effect on 9 December 2026 (owner decision, LEG-08).
  // The lawyer has read and approved the v1.1 text. lib/legal/legal.test.ts pins it.
  "1.1": "9 December 2026",
  // Version 1.2: the call fee.
  "1.2": "29 December 2026",
  // Version 1.3: the four PDF books. The day it goes live.
  "1.3": "30 December 2026",
  // Version 1.4: when each PDF book opens (clause 15.3). The day it goes live.
  "1.4": "2 January 2027",
} as const;

export type LegalVersion = keyof typeof LEGAL_EFFECTIVE_DATES;

export const LEGAL_DETAILS = {
  /** [DD Month YYYY]: Effective Date and Last Updated, of the CURRENT version. */
  effectiveDate: LEGAL_EFFECTIVE_DATES[LEGAL_VERSION] as string,
  /** [UDYAM-MH-XX-XXXXXXX] */
  udyam: "UDYAM-MH-07-0124667",
  /** [Full Address]: the text before ", Mumbai, Maharashtra, India". null = no street address (owner, 6-Dec). */
  address: null as string | null,
  /** [email@domain]: business and grievance email. */
  email: "fitnessbyswapnil@gmail.com",
  /** [+91 XXXXX XXXXX]: business WhatsApp. null = no number anywhere (owner, 6-Dec). */
  whatsapp: null as string | null,
  /** [Name]: Grievance Officer. */
  grievanceOfficer: "Swapnil Umbarkar",
  /** [UPI ID / Account Name]: the official payment account. null = payment link only (owner, 6-Dec). */
  paymentAccount: null as string | null,
  /** [and named personnel: Name, Role]; null deletes the bracket. */
  namedPersonnel: null as string | null,
  /** [WhatsApp Business, Google Workspace, Client Application] */
  storageTools: "WhatsApp Business, Google Drive and Google Sheets, Client Application",
  /** [inclusive of applicable taxes]; null deletes it. */
  taxes: "inclusive of applicable taxes" as string | null,
  /** [A re-onboarding charge of ₹[Amount] shall apply.]; null deletes the sentence, else the amount in rupees. */
  reonboardingCharge: null as string | null,
  /** [twelve (12) months]: data retention for people who do not enrol. */
  nonClientRetention: "twelve (12) months",
  /** [YYYY]: copyright year in the footer. */
  copyrightYear: "2026",
};

/**
 * The details to fill one version's text with: everything above, with that
 * version's own Effective Date. Every policy page passes its text's version,
 * so an archived copy keeps the date it was accepted under.
 */
export function legalDetailsFor(version: LegalVersion) {
  return { ...LEGAL_DETAILS, effectiveDate: LEGAL_EFFECTIVE_DATES[version] as string };
}
