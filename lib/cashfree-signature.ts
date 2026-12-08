/**
 * lib/cashfree-signature.ts — PURE. Did this webhook POST really come from
 * Cashfree?
 *
 * Cashfree signs `timestamp + rawBody` (timestamp = the x-webhook-timestamp
 * header) with HMAC-SHA256 and sends the base64 digest as x-webhook-signature.
 *
 * TWO SECRETS, ONE RULE. Cashfree registers Payment Gateway, Payment Link and
 * Payment Form webhooks on separate tabs, and each may issue its own signing
 * secret: CASHFREE_WEBHOOK_SECRET (gateway) and CASHFREE_LINK_WEBHOOK_SECRET
 * (link / form). An event is accepted only if a secret that is actually set
 * verifies it. Either secret may verify any channel, as before. With neither
 * set there is nothing to check with and the verdict is 'unconfigured'.
 *
 * The secrets are passed in by the route, read inside the handler, so this
 * file reads no environment. The compare is constant-time (lib/webhook-gate).
 */
import { createHmac } from "node:crypto";
import { safeEqual, secretIsSet } from "./webhook-gate.ts";

export type CashfreeSignatureResult = "valid" | "mismatch" | "unconfigured";

export type CashfreeSecrets = {
  /** CASHFREE_WEBHOOK_SECRET */
  gateway?: string | null;
  /** CASHFREE_LINK_WEBHOOK_SECRET */
  link?: string | null;
};

export function verifyCashfreeSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  secrets: CashfreeSecrets,
): CashfreeSignatureResult {
  const configured = [...new Set([secrets.gateway, secrets.link].filter(secretIsSet))];
  if (configured.length === 0) return "unconfigured";
  if (!signature) return "mismatch";
  const verified = configured.some((secret) => {
    const computed = createHmac("sha256", secret).update(timestamp + rawBody).digest("base64");
    return safeEqual(computed, signature);
  });
  return verified ? "valid" : "mismatch";
}
