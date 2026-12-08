/**
 * The webhook's signature check, both ways: a body Meta signed with the App
 * Secret passes, anything else is refused, and with no secret on the worker
 * every delivery is refused with 503 until it is set (WA-07).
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

test("the gate lets a correctly signed delivery through, trusted, in both modes", () => {
  assert.deepEqual(signatureGate("ok", "enforce"), { reject: false, trusted: true, log: "", status: 0 });
  assert.deepEqual(signatureGate("ok", "report"), { reject: false, trusted: true, log: "[wa-webhook] signature ok (report-only mode)", status: 0 });
  // End to end: the secret is set and the signature is good.
  for (const mode of ["enforce", "report"] as const) {
    const g = signatureGate(verifyMetaSignature(RAW, sign(RAW), SECRET), mode);
    assert.equal(g.reject, false, mode);
    assert.equal(g.trusted, true, mode);
    assert.equal(g.status, 0, mode);
  }
});

test("the gate refuses with 503 when WHATSAPP_APP_SECRET is not set, in enforce and in report mode", () => {
  for (const mode of ["enforce", "report"] as const) {
    assert.deepEqual(
      signatureGate("unchecked", mode),
      { reject: true, trusted: false, log: "[wa-webhook] refused: WHATSAPP_APP_SECRET is not set", status: 503 },
      mode,
    );
    // End to end: no secret, whatever the header says, even a well-formed one.
    for (const secret of [undefined, null, "", "   "]) {
      for (const header of [sign(RAW), null, "sha256=bad"]) {
        const g = signatureGate(verifyMetaSignature(RAW, header, secret), mode);
        assert.equal(g.reject, true);
        assert.equal(g.trusted, false);
        assert.equal(g.status, 503);
      }
    }
  }
});

test("the gate: with the secret set, enforce refuses a bad or missing signature with 401", () => {
  for (const v of ["bad", "missing"] as const) {
    const g = signatureGate(v, "enforce");
    assert.equal(g.reject, true);
    assert.equal(g.trusted, false);
    assert.equal(g.status, 401);
    assert.equal(g.log, `[wa-webhook] signature ${v}: refused with 401`);
  }
  // End to end: signed with another app's secret, and not signed at all.
  assert.equal(signatureGate(verifyMetaSignature(RAW, sign(RAW, "a-different-apps-secret"), SECRET), "enforce").status, 401);
  assert.equal(signatureGate(verifyMetaSignature(RAW, null, SECRET), "enforce").status, 401);
});

test("the gate never rejects without a status, and never gives a status without rejecting", () => {
  for (const v of ["ok", "bad", "missing", "unchecked"] as const) {
    for (const mode of ["enforce", "report"] as const) {
      const g = signatureGate(v, mode);
      assert.equal(g.reject, g.status !== 0, `${v}/${mode}`);
      if (g.reject) assert.equal(g.trusted, false, `${v}/${mode}: a refused delivery is never trusted`);
    }
  }
});

test("report mode: a mismatch is logged and processed, but never trusted to fire a Meta event", () => {
  for (const v of ["bad", "missing"] as const) {
    const g = signatureGate(v, "report");
    assert.equal(g.reject, false);
    assert.equal(g.status, 0);
    assert.equal(g.trusted, false);
    assert.match(g.log, /report-only/);
  }
  assert.equal(signatureGate("ok", "report").trusted, true);
  assert.equal(signatureModeOf("report"), "report");
  assert.equal(signatureModeOf(" REPORT "), "report");
  for (const v of [undefined, "", "off", "enforce", "log"]) assert.equal(signatureModeOf(v), "enforce");
});
