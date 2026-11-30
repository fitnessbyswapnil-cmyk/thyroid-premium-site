/**
 * lib/wa-signature.ts — PURE. Did this webhook POST really come from Meta?
 *
 * Meta signs every webhook delivery with the App Secret of the app that holds
 * the subscription: the header X-Hub-Signature-256 is "sha256=" followed by
 * the hex HMAC-SHA256 of the RAW request body. Until this existed the route
 * trusted any caller, so anyone who found the URL could write rows into the
 * Messages tab and fire ReportReceived to Meta for any phone number.
 *
 * SAFE TO SHIP BEFORE THE SECRET IS SET
 * With WHATSAPP_APP_SECRET unset nothing is enforced: the verdict is
 * "unchecked" and the route logs one line and carries on exactly as before.
 * The check starts the moment the owner sets the secret, and
 * WHATSAPP_SIGNATURE_MODE=report makes it log-only, so the very first real
 * message can prove the secret right before anything is refused.
 *
 * THE BODY MUST BE THE RAW BYTES
 * Meta signs what it sent. Re-serialising parsed JSON changes spacing, key
 * order and escapes, and the HMAC no longer matches. The route reads
 * req.text() once and hands that exact string here and to JSON.parse.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * ok: signed with this secret. bad: signed, but not with this secret.
 * missing: the secret is set and the header is absent or malformed.
 * unchecked: no secret configured, so nothing could be checked.
 */
export type SignatureVerdict = "ok" | "bad" | "missing" | "unchecked";

const HEADER_SHAPE = /^sha256=([0-9a-f]{64})$/i;

export function verifyMetaSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string | null | undefined,
): SignatureVerdict {
  const key = String(secret ?? "").trim();
  if (!key) return "unchecked";
  const m = HEADER_SHAPE.exec(String(header ?? "").trim());
  if (!m) return "missing";
  const expected = createHmac("sha256", key).update(rawBody, "utf8").digest();
  const given = Buffer.from(m[1], "hex");
  // timingSafeEqual throws on unequal lengths. The regex already pins the
  // header to 32 bytes, but the check stays so a future change cannot turn a
  // short header into a thrown 500 instead of a 401.
  if (given.length !== expected.length) return "bad";
  return timingSafeEqual(given, expected) ? "ok" : "bad";
}

/** "report" only when asked for exactly; anything else enforces. */
export type SignatureMode = "enforce" | "report";

export function signatureModeOf(raw: string | null | undefined): SignatureMode {
  return String(raw ?? "").trim().toLowerCase() === "report" ? "report" : "enforce";
}

export type SignatureGate = {
  /** Answer 401 and process nothing. */
  reject: boolean;
  /** May this body fire Meta events (ReportReceived) or record a STOP? Only a proven or unchecked one. */
  trusted: boolean;
  /** One log line for this request, or "" when there is nothing worth saying. */
  log: string;
};

/**
 * What the route does with a verdict. A mismatch in report mode is processed
 * (stored, so nothing is lost while the secret is being proved) but is not
 * trusted, so it can never fire a Meta event or put a number on the opt-out
 * list.
 */
export function signatureGate(verdict: SignatureVerdict, mode: SignatureMode): SignatureGate {
  switch (verdict) {
    case "ok":
      return { reject: false, trusted: true, log: mode === "report" ? "[wa-webhook] signature ok (report-only mode)" : "" };
    case "unchecked":
      return { reject: false, trusted: true, log: "[wa-webhook] signature not checked (WHATSAPP_APP_SECRET unset)" };
    case "bad":
    case "missing":
      return mode === "report"
        ? { reject: false, trusted: false, log: `[wa-webhook] signature ${verdict} (report-only mode, request still processed, no Meta event, no opt-out)` }
        : { reject: true, trusted: false, log: `[wa-webhook] signature ${verdict}: refused with 401` };
  }
}
