/**
 * lib/webhook-gate: the one rule the four webhook routes share (WP-B3, WA-07).
 * A valid signature goes on; a wrong one is 401; no secret on the worker is
 * 503. And safeEqual, the constant-time compare the verifiers use.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { refusalStatus, safeEqual, secretIsSet } from "./webhook-gate.ts";

test("refusalStatus: valid goes on, invalid is 401, unconfigured is 503", () => {
  assert.equal(refusalStatus("valid"), 0);
  assert.equal(refusalStatus("invalid"), 401);
  assert.equal(refusalStatus("unconfigured"), 503);
});

test("refusalStatus: 'mismatch', the verifiers' own word for invalid, is 401 too", () => {
  assert.equal(refusalStatus("mismatch"), 401);
});

test("refusalStatus: only 'valid' ever goes on; an unknown verdict is refused", () => {
  for (const v of ["", "ok", "VALID", "unchecked", undefined, null]) {
    // @ts-expect-error a verdict the type does not allow must still be refused
    assert.notEqual(refusalStatus(v), 0, String(v));
  }
});

test("safeEqual is true for equal strings", () => {
  assert.equal(safeEqual("abc123", "abc123"), true);
  assert.equal(safeEqual("a".repeat(64), "a".repeat(64)), true);
  // Multi-byte text compares by bytes, not by code units.
  assert.equal(safeEqual("ключ-é", "ключ-é"), true);
});

test("safeEqual is false for different strings of the same length", () => {
  assert.equal(safeEqual("abc123", "abc124"), false);
  assert.equal(safeEqual("Abc123", "abc123"), false);
  assert.equal(safeEqual("a".repeat(63) + "b", "a".repeat(64)), false);
});

test("safeEqual is false for different lengths, and never throws", () => {
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("abcd", "abc"), false);
  // Same number of characters, different number of bytes.
  assert.equal(safeEqual("é", "e"), false);
});

test("safeEqual is false for empty, on either side or both", () => {
  assert.equal(safeEqual("", ""), false);
  assert.equal(safeEqual("", "abc"), false);
  assert.equal(safeEqual("abc", ""), false);
  // @ts-expect-error a missing header must compare false, not throw
  assert.equal(safeEqual(undefined, "abc"), false);
  // @ts-expect-error
  assert.equal(safeEqual("abc", null), false);
});

test("secretIsSet: only a string with something other than white space in it", () => {
  assert.equal(secretIsSet("s3cret-not-real"), true);
  for (const v of [undefined, null, "", " ", "\n\t "]) assert.equal(secretIsSet(v), false, JSON.stringify(v));
});
