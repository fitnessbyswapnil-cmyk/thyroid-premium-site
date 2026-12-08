/**
 * lib/terms-agree.ts: the pure rules of her "I AGREE" to the Terms before the
 * payment link (LEG-04). Each rule is held both ways: what counts, and what
 * must not.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AGREE_PHRASES,
  PRE_PAYMENT_SOURCE,
  TERMS_ASK_LABEL,
  TERMS_PAGE_PATH,
  TERMS_PAGE_URL,
  hasPrePaymentAcceptance,
  isAgreeInbound,
  isAgreeMessage,
  normaliseAgree,
  termsAskNote,
  termsAskText,
  type AcceptanceLookupRow,
} from "./terms-agree.ts";
import { LEGAL_EFFECTIVE_DATES, LEGAL_VERSION } from "./legal/details.ts";
import { cleanSource } from "./legal/acceptance.ts";
import { PRODUCTION_HOST } from "./tracking-host.ts";

const root = join(import.meta.dirname, "..");
const src = (p: string) => readFileSync(join(root, p), "utf8");

// ── Her reply, both ways ────────────────────────────────────────────────────

test("I AGREE counts: any case, a full stop, extra spaces, a leading yes", () => {
  for (const yes of ["I AGREE", "i agree", " I agree. ", "Yes I agree", "yes, I agree", "I  AGREE!", "\"I AGREE\"", "I agree 👍"]) {
    assert.equal(isAgreeMessage(yes), true, `counts: ${JSON.stringify(yes)}`);
  }
  // The ask reads "Reply I AGREE to the Terms ...": those five words back are the same answer.
  for (const yes of ["I AGREE to the Terms", "i agree to the terms.", "Yes, I agree to the Terms"]) {
    assert.equal(isAgreeMessage(yes), true, `counts: ${JSON.stringify(yes)}`);
  }
});

test("anything else is a woman talking, never an acceptance", () => {
  for (const no of [
    "ok",
    "agree?",
    "I don't agree",
    "I agree to nothing",
    "",
    "   ",
    "I agree to pay later?",
    "I agree?",
    "I agree to the terms?",
    "agree",
    "agreed",
    "yes",
    "I do not agree",
    "I agree to pay later",
    "I agree but I have a question",
    "I agree to the terms of the other coach",
    "do I agree",
    "STOP",
  ]) {
    assert.equal(isAgreeMessage(no), false, `does not count: ${JSON.stringify(no)}`);
  }
  assert.equal(isAgreeMessage(null), false);
  assert.equal(isAgreeMessage(undefined), false);
});

test("the phrases are whole messages in the normalised form, and there are only these", () => {
  assert.deepEqual([...AGREE_PHRASES].sort(), ["i agree", "i agree to the terms", "yes i agree", "yes i agree to the terms"]);
  for (const p of AGREE_PHRASES) assert.equal(normaliseAgree(p), p);
  assert.equal(normaliseAgree("  I   AGREE. "), "i agree");
  assert.equal(normaliseAgree("I don't agree"), "i dont agree");
});

test("only her typed text is read: a button, a list reply or a caption is never an acceptance", () => {
  assert.equal(isAgreeInbound({ text: { body: "I AGREE" } }), true);
  assert.equal(isAgreeInbound({ text: { body: "I agree to nothing" } }), false);
  assert.equal(isAgreeInbound({}), false);
  const tap = { button: { text: "I AGREE", payload: "I AGREE" } } as { text?: { body?: string } };
  assert.equal(isAgreeInbound(tap), false);
  const reply = { interactive: { button_reply: { id: "i agree", title: "I AGREE" } } } as { text?: { body?: string } };
  assert.equal(isAgreeInbound(reply), false);
  const file = { type: "image", image: { id: "m1", caption: "I AGREE" } } as { text?: { body?: string } };
  assert.equal(isAgreeInbound(file), false);
});

// ── The record, both ways ───────────────────────────────────────────────────

const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);
const LEAD = "dq_1796220933529_ixdcsg";
const OLDER = Object.keys(LEGAL_EFFECTIVE_DATES).find((v) => v !== LEGAL_VERSION);
const row = (o: Partial<AcceptanceLookupRow> = {}): AcceptanceLookupRow => ({
  lead_id: null,
  phone_key: KEY,
  terms_version: LEGAL_VERSION,
  terms_accepted: 1,
  source: PRE_PAYMENT_SOURCE,
  ...o,
});

test("hasPrePaymentAcceptance: true for a pre_payment row of the current version, by phone key or by lead id", () => {
  assert.equal(hasPrePaymentAcceptance([row()], { phoneKey: KEY }, LEGAL_VERSION), true);
  assert.equal(hasPrePaymentAcceptance([row()], { phoneKey: KEY }), true, "the version defaults to the one in force");
  assert.equal(hasPrePaymentAcceptance([row({ phone_key: null, lead_id: LEAD })], { leadId: LEAD }), true);
  assert.equal(hasPrePaymentAcceptance([row({ source: "decode_quiz" }), row()], { phoneKey: KEY }), true, "one good row among others is enough");
});

test("hasPrePaymentAcceptance: false for an older version, another form's row, another woman, or nobody", () => {
  assert.ok(OLDER, "an earlier Terms version exists to test against");
  assert.equal(hasPrePaymentAcceptance([row({ terms_version: OLDER })], { phoneKey: KEY }), false, "an older version does not count");
  assert.equal(hasPrePaymentAcceptance([row()], { phoneKey: KEY }, OLDER), false, "nor does the current row answer for another version");
  for (const source of ["quiz", "decode_quiz", "schedule_page", "", null]) {
    assert.equal(hasPrePaymentAcceptance([row({ source })], { phoneKey: KEY }), false, `source ${String(source)} does not count`);
  }
  assert.equal(hasPrePaymentAcceptance([row({ terms_accepted: 0 })], { phoneKey: KEY }), false);
  assert.equal(hasPrePaymentAcceptance([row()], { phoneKey: OTHER_KEY }), false, "another woman's row");
  assert.equal(hasPrePaymentAcceptance([row({ lead_id: LEAD })], { leadId: "dq_1796220933530_zzzzzz" }), false);
  assert.equal(hasPrePaymentAcceptance([row({ phone_key: null })], {}), false, "nobody asked about: never true");
  assert.equal(hasPrePaymentAcceptance([row({ phone_key: null, lead_id: null })], { phoneKey: "", leadId: "" }), false, "empty never matches empty");
  assert.equal(hasPrePaymentAcceptance([], { phoneKey: KEY }), false);
});

test("the source value is one lib/legal/acceptance keeps", () => {
  assert.equal(PRE_PAYMENT_SOURCE, "pre_payment");
  assert.equal(cleanSource(PRE_PAYMENT_SOURCE), PRE_PAYMENT_SOURCE);
});

// ── The ask ─────────────────────────────────────────────────────────────────

test("the ask is the approved sentence with the Terms page in place of (link), and nothing else", () => {
  assert.equal(termsAskText(), `Reply I AGREE to the Terms ${TERMS_PAGE_URL} and I will send your payment link`);
  assert.equal(TERMS_PAGE_URL, `https://${PRODUCTION_HOST}${TERMS_PAGE_PATH}`);
  const t = termsAskText();
  assert.doesNotMatch(t, /₹|\brs\b|\d{4,}/i, "no amount");
  assert.doesNotMatch(t, /cashfree|cfre\.in/i, "no payment link");
  assert.doesNotMatch(t, /\(link\)/);
});

test("the Terms page in the ask is the page that shows the version in force", () => {
  // The version file is found from LEGAL_VERSION, never typed: a new version
  // without its page fails here.
  const slug = LEGAL_VERSION.replace(".", "-");
  const versionFile = `lib/legal/terms-v${slug}.ts`;
  assert.ok(existsSync(join(root, versionFile)), `${versionFile} exists`);
  const meta = src(versionFile);
  assert.match(meta, new RegExp(`version: "${LEGAL_VERSION.replace(".", "\\.")}"`));
  assert.ok(meta.includes(`path: "${TERMS_PAGE_PATH}"`), "the version file names the same path");
  const page = src(`app${TERMS_PAGE_PATH}/page.tsx`);
  assert.ok(page.includes(`from "@/lib/legal/terms-v${slug}"`), "the page at that path serves the current version's text");
});

test("the words on his card: the button, and the line under it for each case", () => {
  assert.equal(TERMS_ASK_LABEL, "Ask her to accept the Terms");
  assert.equal(termsAskNote({ asked: false, windowOpen: true }), "Her payment link shows here after she replies I AGREE.");
  assert.equal(termsAskNote({ asked: true, windowOpen: true }), "You have asked her. Her payment link shows here after she replies I AGREE.");
  assert.equal(
    termsAskNote({ asked: false, windowOpen: false }),
    "Her payment link shows here after she replies I AGREE. Her 24-hour window is shut, so this opens WhatsApp on your phone. Her I AGREE is recorded only when it reaches the business number.",
  );
  for (const o of [{ asked: false, windowOpen: true }, { asked: true, windowOpen: false }]) {
    assert.doesNotMatch(termsAskNote(o), /₹|—/);
  }
});

test("lib/terms-agree is pure: it imports only the version constant and the host name", () => {
  const imports = src("lib/terms-agree.ts").split("\n").filter((l) => /^import\b/.test(l));
  assert.deepEqual(imports, [
    'import { LEGAL_VERSION } from "./legal/details.ts";',
    'import { PRODUCTION_HOST } from "./tracking-host.ts";',
  ]);
  assert.doesNotMatch(src("lib/terms-agree.ts"), /["']1\.\d["']/, "the Terms version is never typed here");
});
