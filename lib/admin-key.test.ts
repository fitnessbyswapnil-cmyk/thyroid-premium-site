import test from "node:test";
import assert from "node:assert/strict";
import { adminKeyMatches } from "./admin-key.ts";

// The desk key comparison (SEC-04). Made-up keys only: nothing here is, or
// resembles, a real one.
const KEY = "test-only-desk-key-7f3a";

test("the same key is accepted", () => {
  assert.equal(adminKeyMatches(KEY, KEY), true);
  assert.equal(adminKeyMatches("k", "k"), true, "a one-character key still compares");
});

test("same length, one character different, is refused", () => {
  assert.equal(adminKeyMatches("test-only-desk-key-7f3b", KEY), false, "last character");
  assert.equal(adminKeyMatches("Test-only-desk-key-7f3a", KEY), false, "first character, by case only");
  assert.equal(adminKeyMatches("test-only-desk_key-7f3a", KEY), false, "a middle character");
});

test("a different length is refused, including a key that only starts or ends the same", () => {
  assert.equal(adminKeyMatches(KEY.slice(0, -1), KEY), false, "one short");
  assert.equal(adminKeyMatches(`${KEY}a`, KEY), false, "one long");
  assert.equal(adminKeyMatches(`${KEY}\u0000`, KEY), false, "padding with the byte the loop treats as missing");
  assert.equal(adminKeyMatches(KEY, `${KEY}\u0000`), false, "and the other way round");
  assert.equal(adminKeyMatches(` ${KEY}`, KEY), false, "nothing is trimmed");
});

test("an empty or missing expected key always refuses: there is no fallback", () => {
  assert.equal(adminKeyMatches(KEY, ""), false);
  assert.equal(adminKeyMatches(KEY, undefined), false);
  assert.equal(adminKeyMatches(KEY, null), false);
  assert.equal(adminKeyMatches("", ""), false, "two empties are not a match");
  assert.equal(adminKeyMatches(undefined, undefined), false);
});

test("an empty or missing given key is refused", () => {
  assert.equal(adminKeyMatches("", KEY), false);
  assert.equal(adminKeyMatches(null, KEY), false, "no x-admin-key header at all");
  assert.equal(adminKeyMatches(undefined, KEY), false);
});

test("keys outside ASCII compare by their bytes", () => {
  assert.equal(adminKeyMatches("clé-de-test-é", "clé-de-test-é"), true);
  assert.equal(adminKeyMatches("clé-de-test-e", "clé-de-test-é"), false);
});
