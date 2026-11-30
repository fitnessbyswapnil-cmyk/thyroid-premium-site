/**
 * The webhook's signature check, both ways: a body Meta signed with the App
 * Secret passes, anything else is refused, and nothing changes until the
 * secret is set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyMetaSignature, signatureGate, signatureModeOf } from "./wa-signature.ts";

const SECRET = "test-app-secret-not-real";
// Meta's real deliveries carry no spaces; the point is that these exact bytes are what is signed.
const RAW = '{"object":"whatsapp_business_account","entry":[{"changes":[{"value":{"messages":[{"from":"919800000001","id":"wamid.A","type":"text","text":{"body":"Hi"}}]}}]}]}';
const sign = (raw: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`;

test("a body signed with the App Secret is ok", () => {
  assert.equal(verifyMetaSignature(RAW, sign(RAW), SECRET), "ok");
  // Meta's header is lower-case hex; upper-case is the same digest.
  assert.equal(verifyMetaSignature(RAW, sign(RAW).toUpperCase().replace("SHA256=", "sha256="), SECRET), "ok");
});

test("a wrong signature is bad: another secret, or a body changed by one byte", () => {
  assert.equal(verifyMetaSignature(RAW, sign(RAW, "a-different-apps-secret"), SECRET), "bad");
  assert.equal(verifyMetaSignature(RAW.replace("Hi", "Ho"), sign(RAW), SECRET), "bad");
  // Re-serialised JSON is not the body Meta signed.
  const reserialised = JSON.stringify(JSON.parse(RAW), null, 1);
  assert.equal(verifyMetaSignature(reserialised, sign(RAW), SECRET), "bad");
});

test("with the secret set, a missing or malformed header is missing, never a throw", () => {
  for (const h of [null, undefined, "", "sha256=", "sha1=abc", "sha256=zz", `sha256=${"a".repeat(63)}`, `sha256=${"a".repeat(66)}`, "garbage"]) {
    assert.equal(verifyMetaSignature(RAW, h, SECRET), "missing", String(h));
  }
});

test("with no secret nothing is checked, whatever the header says", () => {
  for (const secret of [undefined, null, "", "   "]) {
    assert.equal(verifyMetaSignature(RAW, sign(RAW), secret), "unchecked");
    assert.equal(verifyMetaSignature(RAW, null, secret), "unchecked");
    assert.equal(verifyMetaSignature(RAW, "sha256=bad", secret), "unchecked");
  }
});

test("the gate: enforce refuses bad and missing with 401; unset secret passes with one log line", () => {
  assert.deepEqual(signatureGate("ok", "enforce"), { reject: false, trusted: true, log: "" });
  assert.equal(signatureGate("bad", "enforce").reject, true);
  assert.equal(signatureGate("missing", "enforce").reject, true);
  assert.equal(signatureGate("bad", "enforce").trusted, false);
  const unset = signatureGate("unchecked", "enforce");
  assert.equal(unset.reject, false);
  assert.equal(unset.trusted, true);
  assert.equal(unset.log, "[wa-webhook] signature not checked (WHATSAPP_APP_SECRET unset)");
});

test("report mode: a mismatch is logged and processed, but never trusted to fire a Meta event", () => {
  for (const v of ["bad", "missing"] as const) {
    const g = signatureGate(v, "report");
    assert.equal(g.reject, false);
    assert.equal(g.trusted, false);
    assert.match(g.log, /report-only/);
  }
  assert.equal(signatureGate("ok", "report").trusted, true);
  assert.equal(signatureModeOf("report"), "report");
  assert.equal(signatureModeOf(" REPORT "), "report");
  for (const v of [undefined, "", "off", "enforce", "log"]) assert.equal(signatureModeOf(v), "enforce");
});
