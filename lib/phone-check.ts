/**
 * lib/phone-check.ts: is this a number WhatsApp can reach her on? (QZ-04)
 *
 * ONE RULE, BOTH SIDES. The quiz gate (app/decode/DecodeQuiz.tsx) and the
 * route it posts to (app/api/quiz-lead/route.ts) both call isIndianMobile, so
 * the browser and the server can never disagree about which numbers pass.
 *
 * The rule: ten digits, the first one 6 to 9 (every Indian mobile series), and
 * not one digit ten times over. It cannot know the number is HERS; it only
 * stops the slips and the keyboard-mashing that used to pass as "10 digits".
 *
 * Pure, and imports nothing, so the quiz can read it without pulling server
 * code into the browser bundle.
 */

const INDIAN_MOBILE = /^[6-9]\d{9}$/;
const ONE_DIGIT_REPEATED = /^(\d)\1{9}$/;

/** True only for ten digits starting 6 to 9 that are not all the same digit. */
export function isIndianMobile(digits: string): boolean {
  return typeof digits === "string" && INDIAN_MOBILE.test(digits) && !ONE_DIGIT_REPEATED.test(digits);
}

/**
 * What she typed, as bare digits: spaces, dashes and a "+" are dropped, and a
 * leading 91 comes off a twelve-digit number. Nothing else is repaired: the
 * result is checked with isIndianMobile, never assumed to pass it.
 */
export function indianMobileDigits(raw: unknown): string {
  const digits = (typeof raw === "string" || typeof raw === "number" ? String(raw) : "").replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
}

/**
 * Why a number was refused, for a log line. A category only, never the
 * number: "" (it passes), "empty", "length", "prefix" or "repeated".
 */
export function phoneProblem(digits: string): "" | "empty" | "length" | "prefix" | "repeated" {
  if (isIndianMobile(digits)) return "";
  if (!digits) return "empty";
  if (digits.length !== 10) return "length";
  if (ONE_DIGIT_REPEATED.test(digits)) return "repeated";
  return "prefix";
}

/**
 * How long the result screen offers "Change it" beside her number, counted
 * from the moment she submitted the gate.
 *
 * Her result message is queued and goes out WELCOME_DELAY_MINUTES after the
 * quiz (lib/welcome-plan.ts). A number corrected before then replaces the one
 * in her row, so the one message goes to the right phone. After that the
 * message has gone and a correction could not bring it back, so the control
 * is withdrawn rather than promise a message that will not come. A test holds
 * this at least two minutes inside that delay; the constant lives here, not
 * there, so the quiz does not pull the reminder planner into the browser.
 */
export const NUMBER_CHANGE_WINDOW_MINUTES = 8;

/**
 * Her number shown back to her: the first two digits, six "x", the last two.
 * "" for anything that is not a passing number, so a half-typed or refused
 * number is never drawn.
 */
export function maskIndianMobile(digits: string): string {
  return isIndianMobile(digits) ? `${digits.slice(0, 2)}xxxxxx${digits.slice(-2)}` : "";
}
