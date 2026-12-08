/**
 * /api/cal-webhook's signature check and what the route answers for each
 * verdict, both ways (WP-B3, WA-07): a body Cal.com signed with the webhook
 * secret goes on to the Schedule path; anything else is refused before it,
 * 401 for a wrong or missing signature and 503 when the worker has no secret.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyCalSignature } from "./cal-signature.ts";
import { refusalStatus } from "./webhook-gate.ts";

const SECRET = "cal-webhook-secret-not-real";
// Made-up booking. The exact bytes are what is signed.
const RAW = '{"triggerEvent":"BOOKING_CREATED","payload":{"uid":"uid_test_1","attendees":[{"name":"Test Lead","email":"lead@example.com"}]}}';
const sign = (raw: string, secret = SECRET) => createHmac("sha256", secret).update(raw, "utf8").digest("hex");

test("cal: a correctly signed request passes (verdict valid, status 0)", () => {
  const verdict = verifyCalSignature(RAW, sign(RAW), SECRET);
  assert.equal(verdict, "valid");
  assert.equal(refusalStatus(verdict), 0);
});

test("cal: a wrong signature is refused with 401", () => {
  const cases: Array<[string, string]> = [
    [RAW, sign(RAW, "another-secret")], // signed with a different secret
    [RAW.replace("uid_test_1", "uid_test_2"), sign(RAW)], // body changed after signing
    [JSON.stringify(JSON.parse(RAW), null, 1), sign(RAW)], // re-serialised JSON is not the signed body
    [RAW, sign(RAW).toUpperCase()], // Cal.com sends lower-case hex; nothing else is accepted
    [RAW, sign(RAW).slice(0, 63)], // short: must be a clean mismatch, not a throw
    [RAW, sign(RAW) + "0"],
    [RAW, "garbage"],
  ];
  for (const [body, signature] of cases) {
    const verdict = verifyCalSignature(body, signature, SECRET);
    assert.equal(verdict, "mismatch", signature.slice(0, 12));
    assert.equal(refusalStatus(verdict), 401);
  }
});

test("cal: an unsigned request is refused with 401 when the secret is set", () => {
  for (const signature of ["", null, undefined]) {
    const verdict = verifyCalSignature(RAW, signature, SECRET);
    assert.equal(verdict, "mismatch");
    assert.equal(refusalStatus(verdict), 401);
  }
});

test("cal: no CAL_WEBHOOK_SECRET is refused with 503, whatever the signature header says", () => {
  for (const secret of [undefined, null, "", "   "]) {
    for (const signature of [sign(RAW), sign(RAW, ""), "", "garbage"]) {
      const verdict = verifyCalSignature(RAW, signature, secret);
      assert.equal(verdict, "unconfigured", JSON.stringify(secret));
      assert.equal(refusalStatus(verdict), 503);
    }
  }
});

test("cal: the secret is used exactly as set (no trimming), so a valid request is verified as before", () => {
  const padded = " padded-secret-not-real ";
  assert.equal(verifyCalSignature(RAW, sign(RAW, padded), padded), "valid");
  assert.equal(verifyCalSignature(RAW, sign(RAW, padded.trim()), padded), "mismatch");
});
