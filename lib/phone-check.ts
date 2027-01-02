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
