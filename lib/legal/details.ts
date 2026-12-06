/**
 * The values that fill the [square-bracket] placeholders in the two policy
 * texts (Terms of Service v1.0 and the No-Refund Policy v1.0) and in the
 * legal footer. Supplied by the owner on 6-Dec-2026; the policy wording
 * itself is never edited, only these blanks are filled.
 *
 * A value of `null` means "delete this bracket and its text": the developer
 * instructions allow that for the optional ones.
 *
 * lib/legal/legal.test.ts fails while any value is still TODO, so nothing
 * with a bracket left in it can be deployed.
 */
export const LEGAL_VERSION = "1.0";

export const LEGAL_DETAILS = {
  /** [DD Month YYYY]: Effective Date and Last Updated. */
  effectiveDate: "1 January 2025",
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
