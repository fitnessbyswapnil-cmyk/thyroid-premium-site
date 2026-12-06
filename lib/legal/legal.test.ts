/**
 * The two policy texts and their filler.
 *
 * The first test is the deploy guard and FAILS on purpose while any value in
 * lib/legal/details.ts is still "TODO": a page with "TODO" or a [bracket] in
 * it must never go live. The rest prove the filler itself with made-up
 * values, so they pass whatever details.ts holds.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { LEGAL_VERSION } from "./details.ts";
import { fillLegal, missingLegalDetails, type LegalDetails } from "./fill.ts";
import { TERMS_V1_0_MD, meta as termsMeta } from "./terms-v1-0.ts";
import { REFUND_V1_0_MD, meta as refundMeta } from "./refund-v1-0.ts";

const DOCS = [
  ["Terms of Service v1.0", TERMS_V1_0_MD],
  ["No-Refund Policy v1.0", REFUND_V1_0_MD],
] as const;

/** Every value distinctive, multi-word, punctuated, and one with "$" patterns
 *  that String.replace would have expanded. «» appear nowhere in the texts. */
const FAKE: LegalDetails = {
  effectiveDate: "«9 March 2031»",
  udyam: "«UDYAM-MH-26-0001234»",
  address: "«Flat 4, Sai Heights, Baner Road»",
  email: "«owner@example.test»",
  whatsapp: "«+91 90000 00000»",
  grievanceOfficer: "«Test Officer»",
  paymentAccount: "«pay@upi / Test Name $& $1 $$»",
  namedPersonnel: "«Asha Rao, Assistant Coach»",
  storageTools: "«WhatsApp Business and Google Drive»",
  taxes: "«inclusive of GST at 18%»",
  reonboardingCharge: "«2,500»",
  nonClientRetention: "«six (6) months»",
  copyrightYear: "«2031»",
};

/** The owner's values (6-Dec). */
const OWNER: LegalDetails = {
  effectiveDate: "1 January 2025",
  udyam: "UDYAM-MH-07-0124667",
  address: null,
  email: "fitnessbyswapnil@gmail.com",
  whatsapp: null,
  grievanceOfficer: "Swapnil Umbarkar",
  paymentAccount: null,
  namedPersonnel: null,
  storageTools: "WhatsApp Business, Google Drive and Google Sheets, Client Application",
  taxes: "inclusive of applicable taxes",
  reonboardingCharge: null,
  nonClientRetention: "twelve (12) months",
  copyrightYear: "2026",
};

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Equal word lists, or a failure that shows where they part. */
function assertSameWords(actual: string[], expected: string[], label: string) {
  const n = Math.min(actual.length, expected.length);
  let i = 0;
  while (i < n && actual[i] === expected[i]) i++;
  if (i === n && actual.length === expected.length) return;
  const at = (w: string[]) => w.slice(Math.max(0, i - 8), i + 8).join(" ");
  assert.fail(`${label}: words differ at word ${i}\n  source: …${at(expected)}…\n  output: …${at(actual)}…`);
}

test("(a) DEPLOY GUARD: every legal detail is filled in and no [bracket] is left", () => {
  const missing = missingLegalDetails();
  assert.deepEqual(
    missing,
    [],
    `lib/legal/details.ts still has "TODO" for: ${missing.join(", ")}. ` +
      `The legal pages would publish placeholder text; fill these before deploying.`,
  );
  for (const [name, md] of DOCS) {
    const left = fillLegal(md).match(/.{0,30}[[\]].{0,30}/g);
    assert.equal(left, null, `${name} still has a bracket after filling:\n  ${left?.join("\n  ")}`);
  }
});

test("(b) filling changes only the placeholders: every other word of the source stays, in order", () => {
  // Source side: a placeholder becomes a space, the same as a value on the
  // output side, except the words a filled bracket keeps by design ("and
  // named personnel:", "A re-onboarding charge of ₹ … shall apply.") and the
  // bracketed URLs, which keep the URL.
  const stripSource = (md: string) =>
    md
      .split("[A re-onboarding charge of ₹[Amount] shall apply.]").join("A re-onboarding charge of ₹ shall apply.")
      .split("[and named personnel: Name, Role]").join("and named personnel:  ")
      .replace(/\[(https?:\/\/[^\s\]]+)\]/g, "$1")
      .replace(/\[[^[\]]*\]/g, " ");
  const stripOutput = (out: string) => out.replace(/«[^«»]*»/g, " ");

  const used = new Set<string>();
  for (const [name, md] of DOCS) {
    const out = fillLegal(md, FAKE);
    assert.doesNotMatch(out, /[[\]]/, `${name}: a bracket survived the fill`);
    assertSameWords(words(stripOutput(out)), words(stripSource(md)), name);
    for (const [k, v] of Object.entries(FAKE)) if (v && out.includes(v)) used.add(k);
  }
  // Every value reaches the text, except the footer-only copyright year.
  const unused = Object.keys(FAKE).filter((k) => !used.has(k) && k !== "copyrightYear");
  assert.deepEqual(unused, [], `values never placed in either text: ${unused.join(", ")}`);

  // The specific placements the brief asks for.
  const terms = fillLegal(TERMS_V1_0_MD, FAKE);
  const refund = fillLegal(REFUND_V1_0_MD, FAKE);
  assert.equal(terms.split(FAKE.effectiveDate).length - 1, 3, "Terms: Effective Date, Last Updated and 'v1.0 dated'");
  assert.equal(refund.split(FAKE.effectiveDate).length - 1, 2, "Refund: Effective Date and Last Updated");
  assert.match(terms, /published at https:\/\/swapnilumbarkarfitness\.in\/refund-policy, which/);
  assert.match(refund, /published at https:\/\/swapnilumbarkarfitness\.in\/terms-of-service \(the/);
  assert.ok(refund.includes("A re-onboarding charge of ₹«2,500» shall apply."));
  assert.ok(terms.includes("limited to the Company and named personnel: «Asha Rao, Assistant Coach». Data"));
  assert.ok(terms.includes("payment page, «inclusive of GST at 18%»."));
  assert.ok(terms.includes("«pay@upi / Test Name $& $1 $$»"), "a $ in a value is kept as typed");
  assert.ok(refund.includes("in writing to WhatsApp «+91 90000 00000» or email «owner@example.test»."));
  assert.equal(fillLegal("© [YYYY] Heal Thyroid with Swapnil", FAKE), "© «2031» Heal Thyroid with Swapnil");
});

test("(c) null values delete their bracket and its joining words, leaving no stray punctuation", () => {
  const variants: [string, LegalDetails][] = [
    ["owner values", OWNER],
    ["every optional value null", { ...OWNER, taxes: null }],
    ["every optional value empty", { ...OWNER, address: "", paymentAccount: " ", whatsapp: "", namedPersonnel: " ", taxes: "", reonboardingCharge: "" }],
  ];
  for (const [label, d] of variants) {
    for (const [name, md] of DOCS) {
      const out = fillLegal(md, d);
      const where = `${name}, ${label}`;
      assert.doesNotMatch(out, /[[\]]/, `${where}: a bracket is left`);
      assert.doesNotMatch(out, / {2}|, \.|,\.| \.| ,|\.\.|· ·|·\s*$|^\s*·/m, `${where}: stray punctuation or a double space`);
      assert.doesNotMatch(out, /Phone:|WhatsApp:|WhatsApp\s+or\b|to WhatsApp\b|₹\s/, `${where}: an orphan WhatsApp/phone/₹ fragment`);
      assert.doesNotMatch(out, /[ \t]$/m, `${where}: a line ends in a space`);
    }
  }

  const terms = fillLegal(TERMS_V1_0_MD, OWNER);
  const refund = fillLegal(REFUND_V1_0_MD, OWNER);
  // WhatsApp: none, anywhere (the owner's choice).
  assert.ok(refund.includes("13.1 Requests under this Policy shall be made in writing to email fitnessbyswapnil@gmail.com.\n"));
  assert.ok(terms.includes("Name: Swapnil Umbarkar\nEmail: fitnessbyswapnil@gmail.com\nHours: Monday to Saturday"));
  assert.ok(terms.includes("Swapnil Umbarkar\nMumbai, Maharashtra, India\nEmail: fitnessbyswapnil@gmail.com\nWebsite: https://swapnilumbarkarfitness.in"));
  assert.ok(terms.includes("having his principal place of business at Mumbai, Maharashtra, India (the"));
  assert.ok(refund.endsWith("Swapnil Umbarkar · Mumbai, Maharashtra, India · fitnessbyswapnil@gmail.com\n"));
  // No "Pune" anywhere (owner, 6-Dec: the business is in Mumbai).
  assert.doesNotMatch(terms + refund, /Pune/);
  assert.ok(terms.includes("mediator in Mumbai, in person or online"));
  assert.ok(terms.includes("the courts at Mumbai, Maharashtra shall have exclusive jurisdiction."));
  // Payment link only: no account named in 12.2.
  assert.ok(terms.includes("12.2 Payment shall be made only through the Company's official payment link. The Company"));
  assert.ok(fillLegal(TERMS_V1_0_MD, { ...OWNER, address: "Flat 4" }).includes("business at Flat 4, Mumbai, Maharashtra"));
  assert.doesNotMatch(terms + refund, /\+91|X{5}/, "no phone number or its mask");
  // Named personnel and the re-onboarding sentence: gone, sentence intact.
  assert.ok(terms.includes("limited to the Company. Data is stored on WhatsApp Business"));
  assert.ok(refund.includes("complete the Health Declaration before the transfer takes effect.\n"));
  assert.doesNotMatch(refund, /re-onboarding/);
  // Taxes kept, then taxes null.
  assert.ok(terms.includes("on the payment page, inclusive of applicable taxes.\n"));
  assert.ok(fillLegal(TERMS_V1_0_MD, { ...OWNER, taxes: null }).includes("on the payment page.\n"));
  // Dates and the acceptance clause.
  assert.ok(terms.includes("**Effective Date:** 1 January 2025\n**Last Updated:** 1 January 2025\n"));
  assert.ok(terms.includes("(v1.0 dated 1 January 2025)"));
  // An amount given with its own rupee sign is not doubled.
  for (const amount of ["2,000", "₹2,000", "Rs. 2,000", " 2,000 "]) {
    assert.ok(
      fillLegal(REFUND_V1_0_MD, { ...OWNER, reonboardingCharge: amount }).includes(
        "before the transfer takes effect. A re-onboarding charge of ₹2,000 shall apply.\n",
      ),
      `amount ${JSON.stringify(amount)}`,
    );
  }
});

test("(d) versions, paths and the frozen v1.0 texts", () => {
  assert.deepEqual(
    { ...termsMeta },
    { title: "Terms of Service", pageTitle: "Terms of Service | Heal Thyroid with Swapnil", version: "1.0", path: "/terms-of-service" },
  );
  assert.deepEqual(
    { ...refundMeta },
    { title: "No-Refund Policy", pageTitle: "No-Refund Policy | Heal Thyroid with Swapnil", version: "1.0", path: "/refund-policy" },
  );
  // The version each text states about itself matches its meta and the current version.
  for (const [name, md, m] of [
    ["Terms", TERMS_V1_0_MD, termsMeta],
    ["Refund", REFUND_V1_0_MD, refundMeta],
  ] as const) {
    assert.equal(md.match(/^\*\*Version:\*\* (.+)$/m)?.[1], m.version, `${name}: Version line`);
    assert.equal(m.version, LEGAL_VERSION, `${name}: LEGAL_VERSION in details.ts`);
  }
  assert.ok(TERMS_V1_0_MD.includes(`(v${termsMeta.version} dated [DD Month YYYY])`), "Terms acceptance clause names v1.0");
  // Each text links the other at the path its page is served on.
  assert.ok(TERMS_V1_0_MD.includes(`[https://swapnilumbarkarfitness.in${refundMeta.path}]`));
  assert.ok(REFUND_V1_0_MD.includes(`[https://swapnilumbarkarfitness.in${termsMeta.path}]`));
  // Byte-for-byte the owner's files of 6-Dec-2026 (terms-of-service_1.md,
  // refund-policy_1.md), with the one change he asked for the same day:
  // every "Pune" is "Mumbai" (business address, mediation in 24.2, courts in
  // 24.3). Clients are bound by the version they accepted: a new version is
  // a new file, never an edit here.
  const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
  assert.equal(sha(TERMS_V1_0_MD), "44be2c66ee2b95ba35e6ec85ad0ac37b5ea1c182d7ef9df5e5ae7cf738ab7434", "Terms v1.0 text changed");
  assert.equal(sha(REFUND_V1_0_MD), "31d3d456cb8bda202180ba2f6889107b983b9e136bd7c5ff7892d5091d2e0856", "Refund v1.0 text changed");
});
