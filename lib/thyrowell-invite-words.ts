/**
 * lib/thyrowell-invite-words.ts — PURE, and safe to import from a client
 * component.
 *
 * Every sentence the owner reads around "Send ThyroWell invite", the shape of
 * an invite as the desk sees it, and the one rule for which card carries the
 * button. One copy, so the card and the tests say the same thing.
 *
 * The server half is lib/thyrowell-invite.ts. It reaches D1 and signs
 * requests, and must stay out of the dashboard bundle; this file imports
 * nothing.
 */

/** unset or anything else is "off". */
export type InviteMode = "off" | "owner" | "on";

/**
 * pending    queued, waiting out its 15 minutes (or a retry).
 * created    ThyroWell made her account. Whether a mail went to her is
 *            ThyroWell's own setting, so this word never claims one did.
 * exists     ThyroWell already had her.
 * cancelled  he cancelled it while it was pending.
 * failed     stopped; `reason` says why.
 */
export type InviteStatus = "pending" | "created" | "exists" | "cancelled" | "failed";

/** An invite as the desk shows it. No email, no name, no phone. */
export type InviteView = {
  id: string;
  leadId: string;
  status: InviteStatus;
  /** Epoch ms: not sent before this. */
  sendAfter: number;
  /** Epoch ms it reached an end state, or null while pending. */
  doneAt: number | null;
  /** A code from INVITE_REASONS when failed, otherwise "". */
  reason: string;
};

export const INVITE_WORDS = {
  button: "Send ThyroWell invite",
  emailLabel: "Her email",
  formLine: "She gets an email with a link to set up her ThyroWell account.",
  queue: "Send in 15 minutes",
  close: "Close",
  cancel: "Cancel",
  exists: "She already has a ThyroWell account.",
  noEmail: "Add her email first.",
  cancelled: "Invite cancelled.",
  rowMismatch: "This row changed. Refresh and try again.",
  /** The switch is on and the address or the shared secret is not set. */
  notSetUp: "ThyroWell invites are not set up yet.",
  /** The switch was turned off after the page loaded. */
  switchedOff: "ThyroWell invites are switched off.",
  /** No row with her number carries a lead id. */
  notFound: "No sheet row was found for this number.",
  /** Owner-only mode, and the row is not his own. */
  ownerOnly: "Owner-only mode: only your own test row can be invited.",
  /** The sheet or the store did not answer. Nothing was queued. */
  unavailable: "Could not reach the sheet. Nothing was queued. Try again.",
  testTitle: "ThyroWell invite: your own test",
  testLine: "Owner-only mode. Enter the number on your own test row.",
  testPhoneLabel: "Your test number",
} as const;

/** `Invite goes out at {time}.` The Cancel button follows it. */
export const pendingLine = (time: string) => `Invite goes out at ${time}.`;

/**
 * After ThyroWell answered "created". It does not say a mail was sent: in two
 * of ThyroWell's own settings nothing is mailed until he sends her login link
 * from there.
 */
export const createdLine = (date: string) =>
  `Her ThyroWell account was made ${date}. Her login link goes out from ThyroWell.`;

/**
 * Why an invite stopped: the code kept in the store → the words inside
 * "Invite failed: {reason}. Try again.". Codes only are stored and logged,
 * never ThyroWell's answer.
 */
export const INVITE_REASONS: Record<string, string> = {
  row_moved: "Row moved",
  no_name: "her row has no name",
  unauthorized: "ThyroWell did not accept the secret",
  refused_invalid: "ThyroWell did not accept her details",
  refused_conflict: "her email or phone is on another ThyroWell account",
  refused_owner_only: "ThyroWell is set to your test addresses only",
  refused: "ThyroWell refused it",
  gave_up: "ThyroWell did not answer",
  busy: "ThyroWell has reached its daily limit",
  timed_out: "it waited more than a day",
  unexpected: "ThyroWell gave an answer this desk does not know",
};

export const failedLine = (reason: string) =>
  `Invite failed: ${INVITE_REASONS[reason] ?? INVITE_REASONS.unexpected}. Try again.`;

const IST = "Asia/Kolkata";
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
const dateOf = (ms: number) => new Date(ms).toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short" });

/** The one line under the button for an invite in any state. */
export function inviteLine(v: InviteView): string {
  switch (v.status) {
    case "pending":
      return pendingLine(timeOf(v.sendAfter));
    case "created":
      return createdLine(dateOf(v.doneAt ?? v.sendAfter));
    case "exists":
      return INVITE_WORDS.exists;
    case "cancelled":
      return INVITE_WORDS.cancelled;
    default:
      // ThyroWell said her email is missing: the fix is his, on this card.
      return v.reason === "no_email" ? INVITE_WORDS.noEmail : failedLine(v.reason);
  }
}

/** What the desk says for an error code the invite routes answer with. */
export function inviteErrorText(code: string | undefined, httpStatus: number): string {
  switch (code) {
    case "row_mismatch":
      return INVITE_WORDS.rowMismatch;
    case "no_email":
      return INVITE_WORDS.noEmail;
    case "owner_only":
      return INVITE_WORDS.ownerOnly;
    case "not_configured":
      return INVITE_WORDS.notSetUp;
    case "lead_not_found":
      return INVITE_WORDS.notFound;
    case "sheet_unavailable":
    case "no_ledger":
      return INVITE_WORDS.unavailable;
    default:
      return httpStatus === 404 ? INVITE_WORDS.switchedOff : `HTTP ${httpStatus}`;
  }
}

/** An invite in one of these states is the answer; a new one is not queued over it. */
export const isLiveInvite = (v: InviteView | null | undefined): v is InviteView =>
  !!v && (v.status === "pending" || v.status === "created" || v.status === "exists");

/** The same shape ThyroWell checks. Deliberately simple: one @, a dot after it, no spaces. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const looksLikeEmail = (s: string) => {
  const e = String(s ?? "").trim();
  return e.length <= 254 && EMAIL.test(e);
};

/**
 * Is a programme sale recorded for her? The card's steps strip shows
 * "Onboard" only when lib/next-action's `won` fact holds (its `show` rule), so
 * the button reads that and no second definition of a sale exists.
 * lib/thyrowell-invite.test.ts holds the two together.
 */
export const SALE_STEP_KEY = "onboard";
export const saleRecorded = (card: { steps: readonly { key: string }[] }): boolean =>
  card.steps.some((s) => s.key === SALE_STEP_KEY);
