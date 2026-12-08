/**
 * lib/cal-signature.ts — PURE. Did this webhook POST really come from Cal.com?
 *
 * Cal.com signs the RAW request body with HMAC-SHA256, keyed with the secret
 * entered on its webhook, and sends the hex digest as `x-cal-signature-256`.
 * The worker's CAL_WEBHOOK_SECRET must equal that secret.
 *
 * - rawBody must be the exact bytes received (await req.text()), NOT a
 *   re-serialised parse: re-stringifying changes key order and white space
 *   and breaks the HMAC.
 * - The secret is passed in by the route, read inside the handler, so this
 *   file reads no environment and a secret change needs no cold start.
 * - The compare is constant-time and length-checked (lib/webhook-gate), so a
 *   malformed header is a clean 'mismatch', never a throw.
 *
 * What the route does with the verdict is lib/webhook-gate's refusalStatus:
 * 'unconfigured' is answered 503 and 'mismatch' 401, both before anything is
 * sent or written.
 */
import { createHmac } from "node:crypto";
import { safeEqual, secretIsSet } from "./webhook-gate.ts";

export type CalSignatureResult = "valid" | "mismatch" | "unconfigured";

export function verifyCalSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string | null | undefined,
): CalSignatureResult {
  if (!secretIsSet(secret)) return "unconfigured";
  if (!signature) return "mismatch";
  const computed = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return safeEqual(computed, signature) ? "valid" : "mismatch";
}
