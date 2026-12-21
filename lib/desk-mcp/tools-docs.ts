/**
 * lib/desk-mcp/tools-docs.ts — PURE. The desk connection's papers: her Drive
 * folder and notes Doc, the pre-call and summary PDFs, her report's numbers,
 * the onboarding letter and the ThyroWell invite.
 *
 * Each tool sends its route what the website's own button sends
 * (app/admin/RowTools, PrecallTools, Letters, ThyroWellInvite).
 *
 * The two PDFs are made and saved in her folder, never sent: `send` is always
 * false. The pre-call PDF reads its markers from her notes Doc, as the
 * website does when every marker row is left empty.
 *
 * Her starting-point answers stay on the website: letter_prefill says only
 * whether she gave any, and the letter prints what he types.
 *
 * report_markers only reads: her blood report's numbers, found by her phone,
 * passed on as GET /api/admin/report-markers answers them:
 *   { status: "verified" | "needs_check" | "queued" | "none", reason,
 *     markers: [{ name, value, unit, low, high, reportDate }] }
 */
import type { Args, DeskTool, Refusal, Schema } from "./types.ts";
import { LETTER_MAX_BODY, LETTER_MAX_SENDER_NAME, LETTER_MAX_SUBJECT } from "../drive.ts";
import { MAX_STATUS_IDS } from "../onboarding-send.ts";
import { INVITE_WORDS, inviteErrorText } from "../thyrowell-invite-words.ts";

/** The From name on a letter's email, as app/admin/Letters.tsx sends it (a test holds the two equal). */
export const SENDER_NAME = "Swapnil Umbarkar";

/** Ten digits or more, with an optional + and the spaces, dashes or brackets people type. */
const PHONE: Schema = { type: "string", description: "Her phone: 10 digits, or +91 and 10 digits", pattern: "^\\+?([ ()-]*[0-9]){10,15}$", maxLength: 24 };
const NAME: Schema = { type: "string", description: "Her name, or \"\"", maxLength: 120 };
const WHEN: Schema = { type: "string", description: "When her call starts, as an ISO time. It dates the paper; left out means today", maxLength: 40 };
const DAY: Schema = { type: "string", description: "YYYY-MM-DD, or \"\"", pattern: "^([0-9]{4}-[0-9]{2}-[0-9]{2})?$" };
/** The id the PDF route gives a letter: lib/onboarding-letter letterId. */
const LETTER_ID: Schema = { type: "string", pattern: "^ol_[0-9]{10}_[0-9]{8}$", description: "letterId from letter_pdf" };

const text = (description: string, maxLength = 200): Schema => ({ type: "string", description, maxLength });
/** An object that holds exactly these fields, all of them. */
const whole = (properties: Record<string, Schema>, description?: string): Schema => ({
  type: "object",
  ...(description ? { description } : {}),
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
const input = (properties: Record<string, Schema>, required: string[]): DeskTool["input"] => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});

/** lib/onboarding-letter LetterInput. What each field must hold is buildLetter's to say. */
const LETTER_INPUT = whole(
  {
    letterDate: DAY,
    client: whole({ name: text("Her full name"), phone: text("Her phone, 10 digits", 40), email: text("Her email, or \"\"", 254), location: text("Her city, or \"\"") }),
    programme: whole({
      name: text("The programme's name on the letter"),
      fee: { type: "number", description: "The fee in rupees", minimum: 0 },
      startDate: DAY,
      months: { type: "integer", description: "Length in months", minimum: 0, maximum: 60 },
    }),
    payments: {
      type: "array",
      maxItems: 20,
      items: whole({
        ref: text("The payment's reference, or \"\""),
        date: DAY,
        amount: { type: "number", description: "Rupees", minimum: 0 },
        source: { type: "string", enum: ["cashfree", "site", "manual"] },
        checked: { type: "boolean", description: "Confirmed with Cashfree" },
      }),
    },
    balanceDueDate: DAY,
    balanceLabel: text("What the balance is called, \"\" for the usual words"),
    checkInWeekday: { type: "integer", description: "0 = Sunday, 6 = Saturday", minimum: 0, maximum: 6 },
    firstCheckIn: DAY,
    firstReview: DAY,
    startingPoint: whole({
      show: { type: "boolean", description: "Print the starting-point box" },
      goal: text("Her goal", 500),
      stuck: text("Weight stuck for", 500),
      tried: text("What she has tried", 500),
      pattern: text("What happens when she tries", 500),
    }),
    note: text("A line from him, or \"\"", 2000),
  },
  "The letter's form: every field is sent, \"\" / 0 / [] where empty",
);

const str = (v: unknown) => String(v ?? "").trim();
const digits10 = (v: unknown) => str(v).replace(/\D/g, "").slice(-10);
const phoneOf = (a: Args) => str(a.phone);
const refuse = (error: string, hint: string): Refusal => ({ ok: false, error, hint });

/** { name, phone, when } as her card sends it, or why her call's time cannot be used. */
function hers(a: Args): { name: string; phone: string; when: string } | Refusal {
  const when = str(a.when);
  if (when && !Number.isFinite(Date.parse(when))) return refuse("bad_when", "Her call's time could not be read. Refresh the desk and try again.");
  return { name: str(a.name), phone: digits10(a.phone), when };
}

/** One of the two PDFs about her call: made and saved, not sent. */
const makePdf = (route: "precall" | "summary") => (a: Args) => {
  const who = hers(a);
  return "ok" in who ? who : { route, method: "POST" as const, body: { ...who, send: false } };
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Prefill without her quiz answers: the empty starting-point box, and whether she gave any. */
function prefillShape(data: unknown): unknown {
  const d = obj(data);
  const sp = obj(d.startingPoint);
  return {
    found: d.found,
    client: d.client,
    startingPoint: { show: false, goal: "", stuck: "", tried: "", pattern: "" },
    hasStartingPoint: ["goal", "stuck", "tried", "pattern"].some((k) => str(sp[k]) !== ""),
    payments: d.payments,
    checks: d.checks,
    feeHint: d.feeHint,
  };
}

/** The invite route's errors in the words its own screen uses. not_found is the route's answer while invites are switched off. */
const INVITE_HINTS: Readonly<Record<string, string>> = Object.fromEntries(
  ["row_mismatch", "no_email", "owner_only", "not_configured", "lead_not_found", "sheet_unavailable", "no_ledger", "not_found"].map((code) => [code, inviteErrorText(code, 404)]),
);

export const DOC_TOOLS: readonly DeskTool[] = [
  {
    name: "call_notes",
    title: "Open her call notes",
    description: "Opens the Google Doc for her call's notes, made if there is none yet. Answers its link.",
    input: input({ name: NAME, phone: PHONE, when: WHEN }, ["name", "phone"]),
    writes: true,
    to: (a) => {
      const who = hers(a);
      return "ok" in who ? who : { route: "call-notes", method: "POST", body: who };
    },
  },
  {
    name: "client_folder",
    title: "Open her Drive folder",
    description: "Her folder in Google Drive, made if she has none yet. Answers its link.",
    input: input({ phone: PHONE, name: NAME }, ["phone", "name"]),
    writes: true,
    to: (a) => ({ route: "client-folder", method: "GET", query: { phone: digits10(a.phone), name: str(a.name) } }),
  },
  {
    name: "make_precall_pdf",
    title: "Make her pre-call PDF",
    description: "Makes the pre-call PDF from her quiz and the marker table in her notes Doc, and saves it in her Drive folder. Sends nothing to her.",
    input: input({ name: NAME, phone: PHONE, when: WHEN }, ["name", "phone"]),
    writes: true,
    to: makePdf("precall"),
  },
  {
    name: "make_summary_pdf",
    title: "Make her summary PDF",
    description: "Makes her consultation summary PDF from her notes Doc, and saves it in her Drive folder. Sends nothing to her.",
    input: input({ name: NAME, phone: PHONE, when: WHEN }, ["name", "phone"]),
    writes: true,
    to: makePdf("summary"),
  },
  {
    name: "report_markers",
    title: "Her report's numbers",
    description:
      "Read-only. Her blood report's numbers, found by her phone number. status is verified, needs_check (reason says why), queued or none; markers holds name, value, unit, low, high and reportDate, and is empty unless verified.",
    input: input({ phone: PHONE }, ["phone"]),
    writes: false,
    to: (a) => ({ route: "report-markers", method: "GET", query: { phone: digits10(a.phone) } }),
  },
  {
    name: "letter_prefill",
    title: "Start her onboarding letter",
    description: "What the website knows for her onboarding letter: her contact details, and her payments checked with Cashfree.",
    input: input({ phone: PHONE }, ["phone"]),
    writes: false,
    to: (a) => ({ route: "onboarding/prefill", method: "GET", query: { phone: digits10(a.phone) } }),
    shape: prefillShape,
  },
  {
    name: "letter_payment",
    title: "Check a payment",
    description: "Looks up one Cashfree payment by its order or link reference. A good answer holds the payment; not_found, not_paid and bad_ref come back as errors.",
    input: input({ ref: { type: "string", description: "The Cashfree reference", minLength: 1, maxLength: 200 } }, ["ref"]),
    writes: false,
    to: (a) => ({ route: "onboarding/cashfree", method: "GET", query: { ref: str(a.ref) } }),
    hints: {
      bad_ref: "This is not a Cashfree reference. Copy it again from Cashfree.",
      not_found: "Cashfree has no payment with that reference.",
      not_paid: "Cashfree says that payment is not paid.",
      failed: "Cashfree could not confirm it just now. Try again in a minute.",
    },
  },
  {
    name: "letter_pdf",
    title: "Make her onboarding letter",
    description: "Makes the two-page onboarding letter PDF and saves it in her Drive folder. Sends nothing to her.",
    input: input({ input: LETTER_INPUT }, ["input"]),
    writes: true,
    to: (a) => ({ route: "onboarding/pdf", method: "POST", body: { input: a.input } }),
  },
  {
    name: "letter_send",
    title: "Email her onboarding letter",
    description: "Emails the letter PDF to her from his Gmail. Ask him first, showing the address and the subject. A number on the do-not-message list is refused unless byHand is true: he saw her address and the letter and pressed Send himself. STOP still applies. Only when he asks for this himself.",
    input: input(
      {
        letterId: LETTER_ID,
        phone: PHONE,
        fileId: text("fileId from letter_pdf"),
        to: text("Her email address", 254),
        subject: text("The email's subject", LETTER_MAX_SUBJECT),
        textBody: text("The email as plain text", LETTER_MAX_BODY),
        htmlBody: text("The email as HTML", LETTER_MAX_BODY),
        name: { type: "string", description: "His sender name, not hers", enum: [SENDER_NAME], maxLength: LETTER_MAX_SENDER_NAME },
        resend: { type: "boolean", description: "true only when he chose to send a letter again" },
        byHand: { type: "boolean", description: "true only when he saw her address and the letter and pressed Send himself" },
      },
      ["letterId", "phone", "fileId", "to", "subject", "textBody", "htmlBody", "name"],
    ),
    writes: true,
    reaches: phoneOf,
    hints: { no_answer: "It is not clear whether this email went. Look in Sent in Gmail before you press again." },
    to: (a) => {
      const phone = digits10(a.phone);
      if (str(a.letterId).split("_")[1] !== phone) {
        return refuse("wrong_client", "This letter was made for another number. Make her letter again, then send.");
      }
      return {
        route: "onboarding/send",
        method: "POST",
        body: {
          letterId: a.letterId,
          phone,
          fileId: a.fileId,
          to: str(a.to),
          subject: a.subject,
          textBody: a.textBody,
          htmlBody: a.htmlBody,
          name: a.name,
          resend: a.resend === true,
        },
      };
    },
  },
  {
    name: "letter_status",
    title: "Was the letter sent",
    description: "When each of these letters was last emailed. A letter that is not in the answer was never sent.",
    input: input({ ids: { type: "array", items: LETTER_ID, maxItems: MAX_STATUS_IDS } }, ["ids"]),
    writes: false,
    to: (a) => ({ route: "onboarding/send", method: "GET", query: { ids: (a.ids as string[]).join(",") } }),
  },
  {
    name: "thyrowell_status",
    title: "ThyroWell invites",
    description: "Whether ThyroWell invites are switched on and set up and, with leadId, her latest invite.",
    input: input({ leadId: text("Her lead id", 64) }, []),
    writes: false,
    to: (a) => ({ route: "thyrowell-invite", method: "GET", query: { leadId: str(a.leadId) || undefined } }),
    hints: INVITE_HINTS,
  },
  {
    name: "thyrowell_find",
    title: "Find her for an invite",
    description: "Her sheet row, email and latest invite, for the ThyroWell invite form.",
    input: input({ phone: PHONE }, ["phone"]),
    writes: false,
    to: (a) => ({ route: "thyrowell-invite", method: "POST", body: { find: { phone: digits10(a.phone) } } }),
    hints: INVITE_HINTS,
  },
  {
    name: "thyrowell_invite",
    title: "Invite her to ThyroWell",
    description: "Queues her ThyroWell invite. It goes out 15 minutes later and can be cancelled until then. Only when he asks for this himself.",
    input: input(
      {
        row: { type: "integer", description: "row from thyrowell_find", minimum: 2, maximum: 100000 },
        leadId: text("leadId from thyrowell_find", 64),
        last4: { type: "string", description: "last4 from thyrowell_find", pattern: "^[0-9]{4}$" },
        email: text("Her email address", 254),
        phone: PHONE,
      },
      ["row", "leadId", "last4", "email", "phone"],
    ),
    writes: true,
    reaches: phoneOf,
    hints: { ...INVITE_HINTS, no_answer: "It is not clear whether her invite was queued. Reload and check before you press again." },
    // The route goes by the row, lead id and last four digits. The phone is
    // for the no-message list, so it has to be the same woman's.
    to: (a) =>
      digits10(a.phone).slice(-4) !== a.last4
        ? refuse("row_mismatch", "This row changed. Refresh and try again.")
        : { route: "thyrowell-invite", method: "POST", body: { row: a.row, leadId: a.leadId, last4: a.last4, email: str(a.email) } },
  },
  {
    name: "thyrowell_cancel",
    title: "Cancel her ThyroWell invite",
    description: "Cancels a ThyroWell invite that has not gone out yet. cancelled is false when it was too late.",
    input: input({ id: { type: "string", description: "The invite's id", minLength: 1, maxLength: 64 } }, ["id"]),
    writes: true,
    to: (a) => ({ route: "thyrowell-invite", method: "DELETE", body: { id: str(a.id) } }),
    hints: { not_found: INVITE_WORDS.switchedOff },
  },
];
