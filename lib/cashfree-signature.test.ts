/**
 * /api/cashfree-webhook's signature check and what the route answers for each
 * verdict, both ways (WP-B3, WA-07). The rule: an event is accepted only if a
 * secret that is actually set verifies it. Two secrets can be set (gateway,
 * and link / form); with neither set the route answers 503.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyCashfreeSignature } from "./cashfree-signature.ts";
import { refusalStatus } from "./webhook-gate.ts";

const GATEWAY = "cashfree-gateway-secret-not-real";
const LINK = "cashfree-link-secret-not-real";
const TS = "1788000000000";
// Made-up payment.
const RAW = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"order_test_1","order_amount":1},"payment":{"payment_status":"SUCCESS"}}}';
const sign = (secret: string, raw = RAW, ts = TS) => createHmac("sha256", secret).update(ts + raw).digest("base64");

test("cashfree: a request signed with the gateway secret passes (valid, status 0)", () => {
  for (const secrets of [{ gateway: GATEWAY }, { gateway: GATEWAY, link: LINK }, { gateway: GATEWAY, link: "" }, { gateway: GATEWAY, link: GATEWAY }]) {
    const verdict = verifyCashfreeSignature(RAW, TS, sign(GATEWAY), secrets);
    assert.equal(verdict, "valid");
    assert.equal(refusalStatus(verdict), 0);
  }
});

test("cashfree: a request signed with the link secret passes when that secret is set", () => {
  assert.equal(verifyCashfreeSignature(RAW, TS, sign(LINK), { gateway: GATEWAY, link: LINK }), "valid");
  // The link secret alone is enough to verify its own events.
  assert.equal(verifyCashfreeSignature(RAW, TS, sign(LINK), { link: LINK }), "valid");
  assert.equal(verifyCashfreeSignature(RAW, TS, sign(LINK), { gateway: "", link: LINK }), "valid");
});

test("cashfree: a secret that is not set never verifies anything", () => {
  // Signed with the link secret, but only the gateway secret is set.
  assert.equal(verifyCashfreeSignature(RAW, TS, sign(LINK), { gateway: GATEWAY }), "mismatch");
  // Only the link secret is set: a gateway-signed, unsigned or wrongly signed event is refused, not waved through.
  for (const signature of [sign(GATEWAY), "", "garbage"]) {
    const verdict = verifyCashfreeSignature(RAW, TS, signature, { link: LINK });
    assert.equal(verdict, "mismatch", signature.slice(0, 8));
    assert.equal(refusalStatus(verdict), 401);
  }
});

test("cashfree: a wrong or missing signature is refused with 401", () => {
  const secrets = { gateway: GATEWAY, link: LINK };
  const cases: Array<[string, string, string]> = [
    [RAW, TS, sign("some-other-secret")],
    [RAW.replace("order_test_1", "order_test_2"), TS, sign(GATEWAY)], // body changed after signing
    [RAW, "1788000000001", sign(GATEWAY)], // timestamp is part of what is signed
    [RAW, TS, sign(GATEWAY).slice(0, -2)], // short: a clean mismatch, not a throw
    [RAW, TS, sign(GATEWAY) + "A"],
    [RAW, TS, ""], // unsigned
    [RAW, "", ""],
  ];
  for (const [body, ts, signature] of cases) {
    const verdict = verifyCashfreeSignature(body, ts, signature, secrets);
    assert.equal(verdict, "mismatch", signature.slice(0, 8));
    assert.equal(refusalStatus(verdict), 401);
  }
});

test("cashfree: no secret set is refused with 503, whatever the signature header says", () => {
  for (const secrets of [{}, { gateway: "" }, { gateway: undefined, link: undefined }, { gateway: null, link: null }, { gateway: "  ", link: "" }]) {
    for (const signature of [sign(GATEWAY), sign(""), "", "garbage"]) {
      const verdict = verifyCashfreeSignature(RAW, TS, signature, secrets);
      assert.equal(verdict, "unconfigured", JSON.stringify(secrets));
      assert.equal(refusalStatus(verdict), 503);
    }
  }
});
