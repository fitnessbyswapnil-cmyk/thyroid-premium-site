import test from "node:test";
import assert from "node:assert/strict";
import { adminKeyMatches, deskKeyRole, duetMayUse, DUET_KEY_MIN_LENGTH, DUET_MARK_KINDS } from "./admin-key.ts";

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

// The Duet key (DUET_DESK_KEY). Made-up keys only, one repeated letter.
const OWNER = "o".repeat(30);
const DUET = "d".repeat(30);

test("the owner key is the owner whatever the Duet key is", () => {
  assert.equal(deskKeyRole(OWNER, OWNER, DUET), "owner");
  assert.equal(deskKeyRole(OWNER, OWNER, ""), "owner");
  assert.equal(deskKeyRole(OWNER, OWNER, undefined), "owner");
});

test("the Duet key is Duet, and a wrong key is nobody", () => {
  assert.equal(deskKeyRole(DUET, OWNER, DUET), "duet");
  assert.equal(deskKeyRole("x".repeat(30), OWNER, DUET), null);
  assert.equal(deskKeyRole("", OWNER, DUET), null);
  assert.equal(deskKeyRole(null, OWNER, DUET), null);
});

test("a short Duet key, or one equal to the owner key, opens nothing as Duet", () => {
  const short = "d".repeat(DUET_KEY_MIN_LENGTH - 1);
  assert.equal(deskKeyRole(short, OWNER, short), null);
  assert.equal(deskKeyRole("d".repeat(DUET_KEY_MIN_LENGTH), OWNER, "d".repeat(DUET_KEY_MIN_LENGTH)), "duet");
  // Same string set for both: it is the owner key, never the narrower Duet one.
  assert.equal(deskKeyRole(OWNER, OWNER, OWNER), "owner");
});

test("with no owner key set, the Duet key still opens only as Duet", () => {
  assert.equal(deskKeyRole(DUET, "", DUET), "duet");
  assert.equal(deskKeyRole(DUET, undefined, DUET), "duet");
});

test("Duet may call only its listed routes", () => {
  for (const ok of [
    ["GET", "/api/admin/today"],
    ["get", "/api/admin/today/"],
    ["GET", "/api/admin/messages"],
    ["POST", "/api/admin/messages"],
    ["POST", "/api/admin/send-template"],
    ["POST", "/api/admin/waiting-nudge"],
    ["POST", "/api/admin/thank-you"],
    ["POST", "/api/admin/journey-mark"],
  ]) assert.equal(duetMayUse(ok[0], ok[1]), true, ok.join(" "));
  for (const no of [
    ["POST", "/api/admin/mark"],
    ["POST", "/api/admin/call-outcome"],
    ["POST", "/api/admin/confirm-sale"],
    ["POST", "/api/admin/record-sale"],
    ["GET", "/api/admin/payment-links"],
    ["POST", "/api/admin/onboarding"],
    ["POST", "/api/admin/automation"],
    ["GET", "/api/admin/dashboard"],
    ["POST", "/api/admin/media-pass"],
    ["POST", "/api/admin/today"],
    ["DELETE", "/api/admin/messages"],
    ["GET", "/api/cron/payment-reminder"],
    ["GET", "/api/admin/today/../mark"],
  ]) assert.equal(duetMayUse(no[0], no[1]), false, no.join(" "));
});

test("Duet may record Done, Skip and its own sends, never onboarding or a summary", () => {
  for (const k of ["desk_done", "desk_skip", "followup_1", "followup_2", "followup_3", "thank_you_sent"]) assert.ok(DUET_MARK_KINDS.has(k), k);
  for (const k of ["onboarded", "summary_sent", "precall_sent", "notes_made"]) assert.ok(!DUET_MARK_KINDS.has(k), k);
});
