/**
 * No-Refund, Cancellation & Program Deferment Policy, version 1.4: when each
 * of the four PDF books opens. A copy of version 1.3
 * (lib/legal/refund-v1-3.ts, never edited) with exactly these changes, and
 * nothing else:
 *
 *   1. "**Version:** 1.3" reads 1.4.
 *   2. Clause 15.3: the first book opens once a time is booked, the other
 *      three after the Consultation, and all four if the Call Fee is returned
 *      or not used in its thirty days.
 *
 * The rules of the Call Fee (15.2) stay word for word those of clause 5.6 of
 * the Terms (lib/legal/terms-v1-4.ts).
 *
 * The amount is typed here, not read from app/lib/pricing.ts: a version
 * someone accepted must not change when the price does. legal.test.ts holds it
 * equal to CALL_FEE, so a new amount needs a new version (refund-v1-5.ts).
 *
 * The Effective Date is not in this text: lib/legal/fill.ts fills the
 * [DD Month YYYY] blanks from lib/legal/details.ts, per version.
 *
 * Once this version is live it is frozen like the earlier ones: clients are
 * bound by the version they accepted. legal.test.ts compares it with version
 * 1.3, so no other difference can slip in.
 *
 * String.raw, and the text has no backtick, backslash or "${", so the
 * literal is the file's bytes with nothing escaped or interpreted.
 */
export const meta = {
  title: "No-Refund Policy",
  pageTitle: "No-Refund Policy | Heal Thyroid with Swapnil",
  version: "1.4",
  path: "/refund-policy",
} as const;

export const REFUND_V1_4_MD = String.raw`# No-Refund, Cancellation & Program Deferment Policy

**Heal Thyroid with Swapnil**
**Version:** 1.4
**Effective Date:** [DD Month YYYY]
**Last Updated:** [DD Month YYYY]

This Policy forms an integral part of the Terms of Service published at [https://swapnilumbarkarfitness.in/terms-of-service] (the "**Terms**"). Capitalised terms not defined in this Policy have the meaning given to them in the Terms.

**By submitting any form, booking or attending a consultation, or making any payment, you confirm that you have read, understood and agreed to this Policy.**

---

## 1. Scope

1.1 This Policy applies to every Program purchased on or after the Effective Date, whether paid in full or in instalments.

1.2 By accepting the Terms before payment, the Client expressly acknowledges and agrees to this Policy.

---

## 2. Definitions

- **"Deferment"** means a temporary suspension of the Program Term at the Client's written request under Clause 7.
- **"Extension"** means an addition of time to the Program Term under Clause 8.
- **"Validity Period"** means six (6) months from the Commencement Date, or nine (9) months where a Medical Deferment has been granted, within which the Program Term must be completed.

---

## 3. No-Refund Policy

3.1 **All Fees paid are final and non-refundable, in whole or in part, under all circumstances.** No refund, partial refund, pro-rata refund, cash credit or adjustment shall be made.

3.2 Without limiting Clause 3.1, no refund shall be made on account of:
(a) change of mind;
(b) personal, family, work or travel commitments;
(c) festivals, fasting or social events;
(d) relocation;
(e) dissatisfaction with the Program's approach, style or methodology;
(f) non-adherence to the plans;
(g) inactivity or non-response;
(h) non-attainment of any expected or desired result;
(i) discontinuation by the Client; or
(j) termination under Clause 19.1 of the Terms.

3.3 Instalments falling due under the Payment Schedule form part of the Fee and remain payable notwithstanding any discontinuation by the Client.

3.4 The Client's remedies are limited to those set out in Clauses 5 to 11 of this Policy, which are provided in place of any refund.

---

## 4. Basis of the No-Refund Policy

The Program is personalised from enrolment. On acceptance of payment, the Company reserves dedicated one-to-one coaching capacity for the Client for the full Program Term, reviews the Client's Health Declaration and reports, and prepares individual plans that cannot be reassigned to any other person. The Fee reflects this commitment of time and capacity, which is incurred irrespective of the extent to which the Client subsequently uses the Program.

---

## 5. Cancellation Before the Commencement Date

5.1 No refund is available after payment, including before the Commencement Date.

5.2 The Client may, by written request, defer the Commencement Date once, by up to sixty (60) days from the date of payment.

---

## 6. Discontinuation After the Commencement Date

6.1 The Client may discontinue the Program at any time by written notice to the Company.

6.2 Upon discontinuation, all unused Deliverables lapse and no refund or credit is due. Before discontinuing, the Client may elect a Deferment under Clause 7 or a Program Transfer under Clause 11.

---

## 7. Program Deferment (Pause)

7.1 The Client may request a Deferment in writing at least two (2) days before it is to begin. Deferments operate prospectively and shall not be backdated.

7.2 The Client is entitled to a maximum of two (2) Deferments, not exceeding four (4) weeks in aggregate.

7.3 **Medical Deferment:** Upon submission of a certificate from a registered medical practitioner, the Client may defer the Program for up to eight (8) weeks in aggregate, in addition to the limit in Clause 7.2.

7.4 No Deliverables are due during a Deferment. WhatsApp support during a Deferment is limited to arranging resumption.

7.5 **Inactivity:** Where the Client does not submit a check-in or respond for fourteen (14) consecutive days without a Deferment request, the Program Term continues to run. Time lost to inactivity is not added to the Program Term.

7.6 The Program Term, including all Deferments, must be completed within the Validity Period. Any portion not used within the Validity Period lapses without refund.

---

## 8. Program Extension

8.1 **Company delay:** Where any Deliverable is dispatched after the timeline in Clause 8 of the Terms, the Program Term shall be extended automatically by the period of delay, day for day.

8.2 **Client request:** The Client may request one Extension of up to two (2) weeks for a genuine reason. Such a request shall not be unreasonably refused.

---

## 9. Service Remediation

9.1 If the Company fails to provide a Deliverable within the applicable timeline, the Client may notify the Company in writing.

9.2 The Company shall, within five (5) Working Days of such notice:
(a) provide the outstanding Deliverable; and
(b) extend the Program Term under Clause 8.1, together with one (1) additional complimentary week.

9.3 If the Company is unable to continue the Program for reasons not attributable to the Client, the Company shall, at its option, provide the remaining Program Term through a qualified substitute coach, or defer the Program until the Company is able to resume, with the Validity Period extended accordingly.

9.4 Notwithstanding Clause 3.1, if the Company is unable to deliver the Program for reasons not attributable to the Client, the Client shall receive a pro-rata refund of the Fee for the part of the Program not delivered, or an extension of the Program Term.

9.5 The remedies in this Clause 9 are the Client's sole and exclusive contractual remedies for delay or non-delivery, subject to Clause 14.

---

## 10. Plan Modification and Rescheduling

10.1 The Client is entitled to up to two (2) modifications per plan (including food substitutions, meal timing, and festival, fasting and travel adaptations), delivered within three (3) Working Days of the request.

10.2 Scheduled calls may be rescheduled with at least twelve (12) hours' notice.

---

## 11. Program Transfer

11.1 The Client may, once, transfer the unused portion of the Program Term to another adult individual nominated in writing, before the end of week four (4) of the Program Term.

11.2 The transferee must accept the Terms and complete the Health Declaration before the transfer takes effect. [A re-onboarding charge of ₹[Amount] shall apply.]

11.3 A transfer is not convertible into cash and may not be further transferred.

---

## 12. Excess or Duplicate Payments

Any amount received in excess of the Fee, or received twice for the same instalment, does not form part of the Fee and shall be returned to the original payment source within seven (7) Working Days of verification. This Clause does not create any right to a refund of the Fee.

---

## 13. Requests and Grievances

13.1 Requests under this Policy shall be made in writing to WhatsApp [+91 XXXXX XXXXX] or email [email@domain].

13.2 The Company shall acknowledge each request within forty-eight (48) hours and communicate its decision within seven (7) Working Days.

13.3 Grievances shall be addressed to the Grievance Officer named in Clause 24.1 of the Terms.

---

## 14. Statutory Rights

Nothing in this Policy shall exclude, restrict or limit any right of the Client that cannot be excluded under Applicable Law.

---

## 15. Call Fee for the Consultation

15.1 The Call Fee of ₹199 for the 60-minute Consultation is separate from the Fee for the Program. Clauses 3 to 11 concern the Program and do not apply to the Call Fee.

15.2 The Call Fee:
(a) covers one Consultation and stays valid for thirty (30) days from payment, until that Consultation has been held;
(b) allows the User to change the time, or to cancel and book once more, up to twelve (12) hours before the Consultation;
(c) is not returned if the User cancels later than that, cancels a second time, or does not attend; and
(d) is returned in full if the Company cancels or misses the Consultation, or if no available time suits the User.

15.3 When the four PDF books are part of the Call Fee, the first opens once a time for the Consultation is booked, and the other three open after the Consultation. If the Call Fee is returned, or is not used within thirty (30) days, all four open and stay with the User.

---

**Heal Thyroid with Swapnil** · Swapnil Umbarkar · [Full Address], Mumbai, Maharashtra, India · [email@domain]
`;
