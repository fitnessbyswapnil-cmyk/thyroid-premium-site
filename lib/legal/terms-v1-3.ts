/**
 * Terms of Service, version 1.3. A copy of version 1.2
 * (lib/legal/terms-v1-2.ts, never edited) with exactly one change, and
 * nothing else:
 *
 *   1. "**Version:** 1.2" reads 1.3, and the acceptance declaration at the
 *      end reads "(v1.3 dated ...)".
 *
 * The declaration names one version for the Terms and the No-Refund Policy
 * together, and the acceptance record stores one version for both, so the two
 * texts always move together. What is new in 1.3 is in the No-Refund Policy
 * (lib/legal/refund-v1-3.ts, clause 15.3).
 *
 * The amount is typed here, not read from app/lib/pricing.ts: a version
 * someone accepted must not change when the price does. legal.test.ts holds it
 * equal to CALL_FEE, so a new amount needs a new version (terms-v1-4.ts).
 *
 * The Effective Date is not in this text: lib/legal/fill.ts fills the
 * [DD Month YYYY] blanks from lib/legal/details.ts, per version.
 *
 * Once this version is live it is frozen like the earlier ones: clients are
 * bound by the version they accepted. legal.test.ts compares it with version
 * 1.2, so no other difference can slip in.
 *
 * String.raw, and the text has no backtick, backslash or "${", so the
 * literal is the file's bytes with nothing escaped or interpreted.
 */
export const meta = {
  title: "Terms of Service",
  pageTitle: "Terms of Service | Heal Thyroid with Swapnil",
  version: "1.3",
  path: "/terms-of-service",
} as const;

export const TERMS_V1_3_MD = String.raw`# Terms of Service

**Heal Thyroid with Swapnil**
**Version:** 1.3
**Effective Date:** [DD Month YYYY]
**Last Updated:** [DD Month YYYY]

These Terms of Service ("**Terms**") constitute a legally binding agreement between **Swapnil Umbarkar**, proprietor of "**Heal Thyroid with Swapnil**", Udyam Registration No. [UDYAM-MH-XX-XXXXXXX], having his principal place of business at [Full Address], Mumbai, Maharashtra, India (the "**Company**", "**we**", "**us**", "**our**") and any person who accesses the Website, submits a form, books or attends a consultation, or enrols in the Program (the "**Client**", "**User**", "**you**", "**your**").

**By accessing the Website, submitting any form, booking or attending a consultation, or making any payment, you confirm that you have read, understood and agreed to these Terms and to our No-Refund, Cancellation & Program Deferment Policy. If you do not agree, you must not use the Website or our services.**

---

## 1. Definitions and Interpretation

1.1 In these Terms, unless the context otherwise requires:

- **"Applicable Law"** means all laws in force in India, including the Consumer Protection Act, 2019, the Consumer Protection (E-Commerce) Rules, 2020, the Indian Contract Act, 1872, the Information Technology Act, 2000, and the Digital Personal Data Protection Act, 2023 and the rules made thereunder.
- **"Client Program Agreement"** means the enrolment document issued to the Client before payment, recording the Client's details, the Fee and the Payment Schedule.
- **"Commencement Date"** means the earlier of (a) the date on which the Onboarding Call is held, or (b) the date on which the first Diet Plan or Workout Plan is dispatched to the Client.
- **"Consultation"** means the 60-minute introductory consultation call offered by the Company to prospective Clients for the Call Fee stated in Clause 5.1.
- **"Deliverables"** means the services listed in Clause 8.
- **"Fee"** means the total consideration for the Program stated in the Client Program Agreement or on the payment page, whether payable in full or in instalments.
- **"Health Declaration"** means the Company's health and lifestyle questionnaire completed by the Client.
- **"Payment Schedule"** means the dates and amounts of instalments, where the Fee is payable in instalments.
- **"Platform"** means the Website, the Company's WhatsApp Business account, email, client application, payment pages and any other channel used to deliver the Program.
- **"Policy"** means the Company's No-Refund, Cancellation & Program Deferment Policy published at [https://swapnilumbarkarfitness.in/refund-policy], which forms an integral part of these Terms.
- **"Program"** means the Company's 3-month one-to-one lifestyle coaching program described in Clause 6.
- **"Program Term"** means twelve (12) weeks from the Commencement Date, as extended under the Policy.
- **"Registered Contact"** means the WhatsApp number and email address provided by the Client at enrolment.
- **"Website"** means https://swapnilumbarkarfitness.in, its sub-domains, landing pages and forms.
- **"Working Day"** means Monday to Saturday, excluding public holidays notified by the Company in advance.

1.2 Headings are for convenience only and do not affect interpretation. Words in the singular include the plural and vice versa. "Including" means "including without limitation".

---

## 2. Acceptance and Applicability

2.1 These Terms apply to every use of the Website and the Consultation, and to every Program purchased on or after the Effective Date. Programs purchased before the Effective Date remain governed by the terms agreed at the time of purchase.

2.2 In addition to Clause 2.1, acceptance of these Terms and the Policy for the Program shall be recorded **before payment** by one or more of the following:
(a) ticking the unticked acceptance checkbox on the payment form or Website;
(b) replying "I agree" on WhatsApp to the Client Program Agreement; or
(c) signing the Client Program Agreement.

2.3 The Company may decline to accept payment until acceptance under Clause 2.2 has been recorded.

---

## 3. Eligibility

3.1 The Client must be at least eighteen (18) years of age and competent to contract under the Indian Contract Act, 1872.

3.2 The Company may, at its sole discretion, decline any enrolment before accepting payment.

---

## 4. Use of the Website

4.1 Content on the Website, social media and other channels of the Company is provided for general information and education only. It is not medical advice and must not be relied upon as such.

4.2 The User shall not misuse the Website, submit false information, attempt unauthorised access, or copy, scrape or reproduce its content for commercial purposes.

4.3 The Website may contain links to third-party websites. The Company is not responsible for their content, policies or practices.

4.4 Information submitted through any form on the Website is processed in accordance with Clause 21.

---

## 5. Consultation and Call Fee

5.1 The Consultation costs ₹199 (the "**Call Fee**"), paid once before the User picks a time, and is without obligation to purchase the Program. The Call Fee is separate from the Fee for the Program, and Clause 13 does not apply to it.

5.2 The Consultation is an assessment of lifestyle habits and suitability for the Program. It is **not a medical consultation**. Any discussion of reports shared by the User is for lifestyle-coaching context only and does not constitute a diagnosis, interpretation for treatment purposes, or medical opinion.

5.3 Any recommendation made during the Consultation regarding the Program is not a promise of any specific result.

5.4 By booking or attending the Consultation, the User agrees to these Terms and consents to the processing of information shared for the purpose of the Consultation.

5.5 The Company may reschedule or cancel a Consultation by notice to the User.

5.6 The Call Fee:
(a) covers one Consultation and stays valid for thirty (30) days from payment, until that Consultation has been held;
(b) allows the User to change the time, or to cancel and book once more, up to twelve (12) hours before the Consultation;
(c) is not returned if the User cancels later than that, cancels a second time, or does not attend; and
(d) is returned in full if the Company cancels or misses the Consultation, or if no available time suits the User.

---

## 6. Nature of the Program: Lifestyle Program Only

6.1 The Program is a **lifestyle modification and wellness coaching program** covering nutrition habits, physical activity, sleep and daily routine. It is **not** a medical, clinical, therapeutic or dietetic treatment.

6.2 The Company is not a medical practitioner, hospital or clinic. The Company does **not** diagnose, treat, cure, reverse, put into remission or manage any thyroid disorder, autoimmune condition or other disease, and makes **no claim, express or implied,** that the Program will do so.

6.3 The Company does not prescribe, alter, recommend or advise on any medication, supplement dosage, medication timing or medical test. Any reference to a test or a doctor in any plan or communication is a suggestion to consult the Client's own registered medical practitioner.

6.4 The Program is intended to be followed alongside, and not in place of, care from the Client's medical practitioner. **The Client shall not start, stop or change any medication or dosage without the advice of her medical practitioner.**

6.5 Names, titles or descriptions used for plans, content or marketing (including any reference to "thyroid") describe the audience for whom the Program is designed and do not constitute a claim of any medical outcome.

---

## 7. Health Declaration and Client Representations

7.1 Before the Commencement Date, the Client shall complete the Health Declaration truthfully and completely, disclosing all medical conditions, medications, supplements, pregnancy or lactation, injuries, surgeries and restrictions advised by any medical practitioner.

7.2 The Client shall notify the Company in writing within three (3) days of any change to the information disclosed.

7.3 The Company may require written clearance from the Client's medical practitioner before the Commencement Date or at any time during the Program Term.

7.4 The Client represents and warrants that all information provided is true, complete and not misleading, and acknowledges that the Company relies on such information in designing the Program.

---

## 8. Program Structure and Deliverables

8.1 Subject to the Client's compliance with Clause 10, the Company shall provide the following during the Program Term:

| Deliverable | Timeline |
|---|---|
| Onboarding consultation call (45–60 minutes) | Within seven (7) days of the later of payment and receipt of the Health Declaration |
| Diet Plan 1 and Workout Plan 1 | Within five (5) Working Days of the Onboarding Call and receipt of baseline measurements |
| Diet Plan 2 and Workout Plan 2 | Week 5 |
| Diet Plan 3 and Workout Plan 3 | Week 9 |
| Weekly check-in review (written feedback) | Weeks 1 to 12 |
| Bi-weekly progress review (call or written) | Weeks 2, 4, 6, 8, 10 and 12 |
| Plan modifications on request | Up to two (2) per plan, within three (3) Working Days |
| One-to-one WhatsApp support | During the Program Term, within the Support Window |
| Client community access | During the Program Term |

8.2 Diet Plans and Workout Plans are personalised to the Client and cannot be reassigned or reused.

8.3 Minor edits to an existing plan constitute a plan modification and not a new plan.

---

## 9. Deemed Delivery

9.1 A plan, guide, review or written communication is deemed delivered when dispatched to the Client's Registered Contact.

9.2 A call is deemed delivered when held, or when the Client fails to attend without giving at least twelve (12) hours' prior notice.

9.3 A weekly check-in is deemed delivered when the Company responds to the Client's check-in, or when the Client does not submit a check-in for that week.

---

## 10. Client Obligations

The Client shall:
(a) complete the Health Declaration and intake form;
(b) submit measurements and progress photographs when requested;
(c) follow the plans to the best of her ability;
(d) submit the weekly check-in by Sunday, 9:00 pm IST;
(e) respond to the Company's communications within three (3) days;
(f) attend scheduled calls or reschedule with at least twelve (12) hours' notice; and
(g) inform her medical practitioner that she is following a lifestyle program.

---

## 11. Support Window and Service Standards

11.1 WhatsApp support is available Monday to Saturday, 10:00 am to 7:00 pm IST (the "**Support Window**").

11.2 The Company shall respond to messages received within the Support Window within one (1) Working Day. Messages received outside the Support Window are deemed received at the start of the next Support Window.

11.3 Calls are by prior appointment only.

11.4 Remedies for delay are set out exclusively in the Policy.

---

## 12. Fees, Payment and Instalments

12.1 The Fee is stated in Indian Rupees in the Client Program Agreement or on the payment page, [inclusive of applicable taxes].

12.2 Payment shall be made only through the Company's official payment link or official account [UPI ID / Account Name]. The Company is not responsible for any payment made to any other person or account.

12.3 Where the Fee is payable in instalments, each instalment shall be paid on or before its due date under the Payment Schedule. All instalments together constitute the Fee and remain payable irrespective of the Client's use or discontinuation of the Program.

12.4 If any instalment remains unpaid for more than seven (7) days after its due date, the Company may suspend the Program until payment is received. The suspended period shall be added to the Program Term upon payment.

12.5 An invoice or receipt shall be issued for every payment.

---

## 13. No Refund

**All Fees are final and non-refundable.** Cancellation, deferment, extension, transfer and remediation are governed exclusively by the Policy.

---

## 14. Payment Disputes and Chargebacks

14.1 The Client shall raise any concern regarding a payment or the Program with the Grievance Officer under Clause 24 before initiating any dispute with a bank or payment provider.

14.2 Upon any dispute or chargeback, the Company may furnish records of acceptance and delivery to the bank or payment provider, and may suspend the Program until the dispute is closed.

14.3 Where a chargeback is decided in the Company's favour, the Program shall resume and the suspended period shall be added to the Program Term.

---

## 15. No Guarantee of Results

15.1 Outcomes depend on individual factors, including medical history, medication, adherence, sleep, stress and genetics, which are outside the Company's control.

15.2 The Company does not guarantee any specific outcome, including any amount of weight or fat loss, any change in laboratory values or medication dosage, or any improvement in any medical condition.

15.3 Testimonials and case studies reflect individual experiences and are not a representation of typical or assured results.

15.4 The Company makes this promise to the Client: "Follow the plan and log it: your meals, your walks, your weekly check-in. If you do that for 12 weeks and have not lost at least 5 kg, I coach you for 4 more weeks at no cost. No refund, no fine print beyond this. Your medicine and dose stay with your doctor."

---

## 16. Assumption of Risk

Physical activity and dietary change carry inherent risk. The Client shall stop any activity causing pain, dizziness or discomfort, inform the Company, and consult her medical practitioner. The Client participates voluntarily and at her own risk, subject to Applicable Law.

---

## 17. Limitation of Liability

17.1 To the maximum extent permitted by Applicable Law, the Company shall not be liable for any indirect, incidental, special or consequential loss, or for any loss arising from:
(a) information withheld or misstated by the Client;
(b) the Client's failure to follow medical advice; or
(c) any change made to medication without medical advice.

17.2 To the maximum extent permitted by Applicable Law, the Company's aggregate liability in connection with the Website, the Consultation and the Program shall not exceed the Fee actually received from the Client.

---

## 18. Indemnity

The Client shall indemnify and hold harmless the Company against any claim, loss, damage or cost arising from any false or incomplete Health Declaration, breach of these Terms, or unauthorised use of the Company's materials.

---

## 19. Suspension and Termination

19.1 The Company may suspend or terminate the Program with immediate effect by written notice if the Client:
(a) is abusive, threatening or harassing towards the Company, its personnel or community members;
(b) has provided false, incomplete or misleading health information;
(c) shares, publishes or sells the Company's materials; or
(d) fails to pay any instalment within fifteen (15) days of a written reminder.

19.2 On termination under Clause 19.1, the entire Fee is forfeited and any unpaid instalment becomes immediately payable.

19.3 If the Company is unable to continue the Program for reasons not attributable to the Client, the Company shall, at its option, provide the remaining Program Term through a qualified substitute coach, or by deferment, in accordance with the Policy.

19.4 The Client may discontinue the Program at any time by written notice. Discontinuation does not entitle the Client to any refund or credit.

---

## 20. Intellectual Property

All content on the Website and all plans, guides, videos, templates and materials provided in the Program are the intellectual property of the Company. They are licensed to the Client for personal, non-commercial use during the Program Term only. Copying, distribution, publication or resale is strictly prohibited.

---

## 21. Data Protection and Confidentiality

21.1 The Company processes personal data, including health information, measurements, reports, photographs and check-ins, solely for the purposes of the Consultation and delivery of the Program, on the basis of the consent given by the User.

21.2 Access to personal data is limited to the Company [and named personnel: Name, Role]. Data is stored on [WhatsApp Business, Google Workspace, Client Application]. The Company does not sell personal data.

21.3 The Company shall not disclose any personal data to any third party, including any medical practitioner or expert, without the User's prior written consent for that specific disclosure, save as required by law.

21.4 Personal data shall be retained for three (3) years after the end of the Program Term (or, for Users who do not enrol, for [twelve (12) months] after the Consultation), or longer if required by law, and shall thereafter be erased.

21.5 The User may request access, correction or erasure of personal data, or withdraw consent, by writing to the Grievance Officer. Withdrawal of consent during the Program Term makes further delivery impossible and shall be treated as discontinuation under Clause 19.4.

21.6 The Company shall implement reasonable security safeguards and shall notify the User of any personal data breach affecting her, in accordance with Applicable Law.

---

## 22. Testimonials and Publicity

The Company shall not use the Client's name, photographs, measurements, results or testimonial in any marketing without the Client's separate, specific written consent, which may be refused or withdrawn without any effect on the Program.

---

## 23. Force Majeure

Neither party shall be liable for delay or failure caused by events beyond its reasonable control, including natural disasters, epidemics, government action, or failure of internet or telecommunication services. Affected Deliverables shall be provided within a reasonable time after the event ceases, and the Program Term shall be extended accordingly.

---

## 24. Grievance Redressal, Governing Law and Dispute Resolution

24.1 **Grievance Officer**
Name: [Name]
Email: [email@domain]
Phone: [+91 XXXXX XXXXX]
Hours: Monday to Saturday, 10:00 am to 7:00 pm IST

Every grievance shall be acknowledged within forty-eight (48) hours and redressed within one (1) month of receipt.

24.2 Any dispute shall first be referred to the Grievance Officer. If unresolved within one (1) month, either party may refer it to mediation by a mutually agreed mediator in Mumbai, in person or online, with each party bearing its own costs and sharing the mediator's fee equally.

24.3 These Terms are governed by the laws of India. Subject to Clause 24.4, the courts at Mumbai, Maharashtra shall have exclusive jurisdiction.

24.4 **Nothing in these Terms or the Policy shall exclude, restrict or limit any right of the User that cannot be excluded under Applicable Law, including the right to approach the National Consumer Helpline or a Consumer Disputes Redressal Commission.**

---

## 25. Amendments

The Company may amend these Terms by publishing a new version with a new Effective Date on the Website. Amendments apply only to Programs purchased after the new Effective Date.

---

## 26. General

26.1 **Severability:** If any provision is held invalid or unenforceable, it shall be enforced to the maximum extent permissible, and the remaining provisions shall continue in full force and effect.

26.2 **Entire Agreement:** These Terms, the Policy and the Client Program Agreement constitute the entire agreement between the parties regarding the Program and supersede all prior representations, whether oral or written.

26.3 **Waiver:** No failure or delay in exercising any right shall operate as a waiver of that right.

26.4 **Notices:** Notices to the Client shall be sent to the Registered Contact. Notices to the Company shall be sent to [email@domain].

26.5 **Assignment:** The Client may not assign her rights except as permitted under the Policy (Program Transfer).

---

## 27. Contact

**Heal Thyroid with Swapnil**
Swapnil Umbarkar
[Full Address], Mumbai, Maharashtra, India
Email: [email@domain] · WhatsApp: [+91 XXXXX XXXXX]
Website: https://swapnilumbarkarfitness.in

---

**Acceptance declaration (used on payment forms and the Client Program Agreement):**

> I have read and agree to the Terms of Service and No-Refund Policy (v1.3 dated [DD Month YYYY]) before making payment. I understand that all fees are final and non-refundable.
`;
