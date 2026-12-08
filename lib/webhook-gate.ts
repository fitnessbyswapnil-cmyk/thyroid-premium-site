/**
 * lib/webhook-gate.ts — PURE. One rule for the four webhook routes
 * (WhatsApp, Cal.com, Fathom, Cashfree): what a signature verdict means for
 * the HTTP answer.
 *
 *   valid         0    go on and process the delivery
 *   invalid       401  signed, but not with our secret (or not signed at all)
 *   unconfigured  503  the worker has no secret to check with
 *
 * A 503 is retried by the sender, so nothing is lost: once the secret is set
 * on the Cloudflare worker the retries land and are processed normally. Each
 * route answers the refusal as the first thing after reading the raw body,
 * before any send, any write and any after() job (WA-07).
 */
import { timingSafeEqual } from "node:crypto";

/**
 * "mismatch" is the word the Cal.com, Fathom and Cashfree verifiers already
 * use for a signature that does not verify. It means the same as "invalid".
 */
export type WebhookVerdict = "valid" | "invalid" | "mismatch" | "unconfigured";

/** 0 = go on. Anything else is the status to answer with, and nothing runs. */
export type RefusalStatus = 0 | 401 | 503;

export function refusalStatus(verdict: WebhookVerdict): RefusalStatus {
  if (verdict === "valid") return 0;
  if (verdict === "unconfigured") return 503;
  // "invalid", "mismatch", and anything a future caller passes by mistake.
  return 401;
}

/** A secret counts as set only when something other than white space is in it. */
export function secretIsSet(secret: string | null | undefined): secret is string {
  return typeof secret === "string" && secret.trim() !== "";
}

/**
 * Compare two strings in constant time. False when the lengths differ, and
 * false when either side is empty: an empty signature never equals anything.
 */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (!a || !b) return false;
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  // timingSafeEqual throws on unequal lengths.
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}
