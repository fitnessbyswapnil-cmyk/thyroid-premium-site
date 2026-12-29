import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { LEGAL_DETAILS } from "@/lib/legal/details";

export const metadata: Metadata = {
  title: "Privacy Policy | Swapnil Umbarkar Fitness",
  description:
    "What I collect, why, who processes it, and how you can have it deleted.",
  robots: { index: true, follow: true },
};

// Static legal page. Meta's app review requires a reachable Privacy Policy URL
// (and a data-deletion instructions URL — the #data-deletion anchor below
// serves as both). Deliberately zero client JS and zero tracking beyond the
// global layout, so it loads instantly and never interferes with the funnel.
//
// EVERY SENTENCE HERE IS A PROMISE. A row in the table and a company in the
// list are printed only when the code does what they say; lib/site-hygiene
// .test.ts pins them. The contact comes from lib/legal/details, the same
// values the Terms print, so the two cannot drift apart.

const SECTION = "mx-auto max-w-2xl px-6";
const H2 = "mt-10 mb-3 text-xl font-semibold text-[#241f1a]";
const P = "mb-4 leading-relaxed text-[#423b33]";
const LI = "mb-2 leading-relaxed text-[#423b33]";
const STRONG = "text-[#241f1a]";

// Link colour is an inline style on purpose: the unlayered `a { color:
// inherit; text-decoration: none }` in globals.css outranks Tailwind's colour
// and underline classes. #b01030 on the page's white ground is 7.1:1.
const LINK: CSSProperties = {
  color: "#b01030",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
};

// One row per kind of data. On a phone each row stacks (what, why, where);
// from the `sm` breakpoint it is a three-column table.
const COLLECTED: { what: string; detail: string; why: string; where: string }[] = [
  {
    what: "Assessment answers",
    detail:
      "Your answers about thyroid diagnosis, medication, symptoms and related lifestyle questions, and the score computed from them.",
    why: "To show you your Thyroid Score and to prepare for your consultation.",
    where: "My Google Sheet.",
  },
  {
    what: "Name and WhatsApp number",
    detail: "The name and number you submit with the assessment.",
    why: "To send you your result and to message you about your booking and programme, including a reminder if you started a booking and did not finish it.",
    where: "My Google Sheet, and WhatsApp (Meta), which delivers the messages.",
  },
  {
    what: "Email address",
    detail: "The email you give when you book a consultation.",
    why: "To book your consultation and to reach you about it.",
    where: "Cal.com, and my Google Sheet.",
  },
  {
    what: "Messages, blood reports and photos",
    detail: "What you send me on WhatsApp, such as blood test results.",
    why: "To answer you and to prepare for your consultation.",
    where:
      "WhatsApp (Meta) delivers them. Messages are kept in my Google Sheet, and a copy of each report or photo in my Google Drive.",
  },
  {
    what: "Call recordings and notes",
    detail:
      "A consultation may be recorded. I also write notes about the call.",
    why: "So I can go back to what you told me and prepare your summary and plan.",
    where:
      "Fathom holds the recording and transcript, only when a call is recorded. My notes are in my Google Drive, and a short record of each recorded call in my Google Sheet.",
  },
  {
    what: "Payment details",
    detail: "What you enter when you pay the call fee or for the coaching programme.",
    why: "To take your payment and confirm it.",
    where:
      "Cashfree Payments holds them. I never see or store your card number, UPI PIN or banking credentials. Cashfree tells me the amount, the status and a payment reference, which I keep in my Google Sheet and my Cloudflare database.",
  },
  {
    what: "Page analytics",
    detail:
      "Pages you view, ad clicks, your IP address and browser type, collected with cookies and similar technologies.",
    why: "To see how the site is used, to measure my ads and to keep bots out.",
    where: "Google Analytics, Microsoft Clarity, Meta and Cloudflare.",
  },
];

const TH = "pb-2 pr-4 text-left align-bottom text-sm font-semibold text-[#241f1a]";
const TD = "block pb-1 align-top text-sm leading-relaxed text-[#423b33] sm:table-cell sm:py-3 sm:pr-4";
// The column name, shown inside the cell only while the rows are stacked.
const CELL_LABEL = "font-semibold text-[#241f1a] sm:hidden";

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-[#ffffff] py-16 text-[#423b33]">
      <div className={SECTION}>
        <h1 className="mb-2 text-3xl font-bold text-[#241f1a]">Privacy Policy</h1>
        <p className="mb-8 text-sm text-[#857c6d]">Last updated: 8 December 2026</p>

        <p className={P}>
          This website (swapnilumbarkarfitness.in) is run by me, Swapnil
          Umbarkar. It offers a thyroid health assessment, a consultation
          booking, and a coaching programme. This page explains what I
          collect, why, who processes it for me, and how you can have it
          deleted.
        </p>
        <p className={P}>This service is for adults aged 18 or older.</p>

        <h2 className={H2}>What I collect and why</h2>
        <table className="w-full border-collapse">
          <thead className="hidden sm:table-header-group">
            <tr>
              <th scope="col" className={TH}>What</th>
              <th scope="col" className={TH}>Why</th>
              <th scope="col" className={TH}>Where it is kept</th>
            </tr>
          </thead>
          <tbody>
            {COLLECTED.map((row) => (
              <tr
                key={row.what}
                className="block border-t border-[#e6e0d6] py-3 sm:table-row sm:py-0"
              >
                <th
                  scope="row"
                  className="block pb-1 text-left align-top text-sm font-normal leading-relaxed text-[#423b33] sm:table-cell sm:w-[34%] sm:py-3 sm:pr-4"
                >
                  <strong className={STRONG}>{row.what}</strong>
                  <span className="block">{row.detail}</span>
                </th>
                <td className={TD}>
                  <span className={CELL_LABEL}>Why: </span>
                  {row.why}
                </td>
                <td className={`${TD} sm:pr-0`}>
                  <span className={CELL_LABEL}>Where it is kept: </span>
                  {row.where}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={`${P} mt-6`}>
          I do not sell your personal information to anyone.
        </p>

        <h2 className={H2}>Who processes it for me</h2>
        <p className={P}>
          I use a small number of companies to run this site and my coaching:
        </p>
        <ul className="list-disc pl-5">
          <li className={LI}>
            <strong className={STRONG}>Cloudflare</strong>: website hosting,
            database and bot protection.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Google</strong>: Sheets and Drive
            storage of leads, messages and the reports you send; Google
            Analytics and Tag Manager for site analytics.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Microsoft Clarity</strong>: site usage
            analytics.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Meta</strong>: WhatsApp Business
            Platform messages and advertising measurement.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Cal.com</strong>: consultation
            scheduling.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Cashfree Payments</strong>: the call fee and
            coaching programme payments.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Fathom</strong>: call recording and
            notes, only when a call is recorded.
          </li>
          <li className={LI}>
            <strong className={STRONG}>Anthropic</strong>: its AI assistant,
            Claude, reads the lab values from a blood report you send me,
            after I have told you on WhatsApp that it does, and the transcript
            of a recorded call, only when I have switched call analysis on.
          </li>
        </ul>

        <h2 className={H2}>Retention</h2>
        <p className={P}>
          I keep your information for as long as needed to provide the
          services above and to meet legal and accounting obligations, after
          which it is deleted.
        </p>

        <h2 id="data-deletion" className={H2}>
          Your rights &amp; data deletion
        </h2>
        <p className={P}>
          You can ask me to delete your data at any time. You can also ask to
          see or correct the personal information I hold about you. Contact
          me using either channel below and include the WhatsApp number or
          email you used on this site:
        </p>
        <ul className="list-disc pl-5">
          <li className={LI}>
            Email: {LEGAL_DETAILS.grievanceOfficer},{" "}
            <a href={`mailto:${LEGAL_DETAILS.email}`} style={LINK}>
              {LEGAL_DETAILS.email}
            </a>
            , with the subject &ldquo;Delete my data&rdquo;.
          </li>
          <li className={LI}>
            WhatsApp: message &ldquo;DELETE&rdquo; to +91&nbsp;79784&nbsp;60386.
          </li>
        </ul>
        <p className={P}>
          I will confirm and complete the deletion within 30 days, except for
          records I am legally required to retain (such as payment records).
        </p>

        <h2 className={H2}>Messaging consent</h2>
        <p className={P}>
          By submitting the assessment with your WhatsApp number, you agree to
          receive WhatsApp messages from me about your score, booking and
          programme. Reply &ldquo;STOP&rdquo; at any time and I will stop
          messaging you.
        </p>

        <h2 className={H2}>Contact and complaints</h2>
        <p className={P}>
          Questions or complaints: {LEGAL_DETAILS.grievanceOfficer},{" "}
          <a href={`mailto:${LEGAL_DETAILS.email}`} style={LINK}>
            {LEGAL_DETAILS.email}
          </a>
          . I reply within 48 hours.
        </p>
        <p className={P}>
          If I update this policy, the date at the top changes.
        </p>
      </div>
    </main>
  );
}
