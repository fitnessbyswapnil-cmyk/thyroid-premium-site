/**
 * The policy texts, every version, and their filler.
 *
 * The first test is the deploy guard and FAILS on purpose while any value in
 * lib/legal/details.ts is still "TODO": a page with "TODO" or a [bracket] in
 * it must never go live. The rest prove the filler itself with made-up
 * values, so they pass whatever details.ts holds.
 *
 * Version 1.0 is frozen: its two SHA-256 values in test (d) never change.
 * Version 1.1 (WP-A11) is a copy of 1.0 with a short, listed set of changes;
 * test (e) rebuilds it from 1.0 so nothing else can differ.
 * Version 1.2 is a copy of 1.1 with the call fee; test (h) rebuilds it from
 * 1.1.
 * Version 1.3 is a copy of 1.2 with the line about the four PDF books; test
 * (j) rebuilds it from 1.2.
 * Version 1.4, the current one, is a copy of 1.3 with a new clause 15.3; test
 * (k) rebuilds it from 1.3, and test (i) holds its amount, hours and days to
 * the code.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LEGAL_DETAILS, LEGAL_EFFECTIVE_DATES, LEGAL_VERSION, legalDetailsFor, type LegalVersion } from "./details.ts";
import { fillLegal, missingLegalDetails, type LegalDetails } from "./fill.ts";
import { TERMS_V1_0_MD, meta as termsMeta } from "./terms-v1-0.ts";
import { REFUND_V1_0_MD, meta as refundMeta } from "./refund-v1-0.ts";
import { TERMS_V1_1_MD, meta as termsMeta11 } from "./terms-v1-1.ts";
import { REFUND_V1_1_MD, meta as refundMeta11 } from "./refund-v1-1.ts";
import { TERMS_V1_2_MD, meta as termsMeta12 } from "./terms-v1-2.ts";
import { REFUND_V1_2_MD, meta as refundMeta12 } from "./refund-v1-2.ts";
import { TERMS_V1_3_MD, meta as termsMeta13 } from "./terms-v1-3.ts";
import { REFUND_V1_3_MD, meta as refundMeta13 } from "./refund-v1-3.ts";
import { TERMS_V1_4_MD, meta as termsMeta14 } from "./terms-v1-4.ts";
import { REFUND_V1_4_MD, meta as refundMeta14 } from "./refund-v1-4.ts";
import { CALL_FEE, CALL_FEE_TEXT } from "../../app/lib/pricing.ts";
import { BOOKINGS_PER_FEE, DAY_MS, FEE_VALID_MS, FREE_CHANGE_MS, HOUR_MS } from "../call-fee.ts";

/** Every published text, by version. A new version adds a line here. */
const VERSIONS: Record<string, { terms: string; refund: string; termsMeta: { version: string; path: string }; refundMeta: { version: string; path: string } }> = {
  "1.0": { terms: TERMS_V1_0_MD, refund: REFUND_V1_0_MD, termsMeta, refundMeta },
  "1.1": { terms: TERMS_V1_1_MD, refund: REFUND_V1_1_MD, termsMeta: termsMeta11, refundMeta: refundMeta11 },
  "1.2": { terms: TERMS_V1_2_MD, refund: REFUND_V1_2_MD, termsMeta: termsMeta12, refundMeta: refundMeta12 },
  "1.3": { terms: TERMS_V1_3_MD, refund: REFUND_V1_3_MD, termsMeta: termsMeta13, refundMeta: refundMeta13 },
  "1.4": { terms: TERMS_V1_4_MD, refund: REFUND_V1_4_MD, termsMeta: termsMeta14, refundMeta: refundMeta14 },
};

const DOCS = [
  ["Terms of Service v1.0", TERMS_V1_0_MD],
  ["No-Refund Policy v1.0", REFUND_V1_0_MD],
  ["Terms of Service v1.1", TERMS_V1_1_MD],
  ["No-Refund Policy v1.1", REFUND_V1_1_MD],
  ["Terms of Service v1.2", TERMS_V1_2_MD],
  ["No-Refund Policy v1.2", REFUND_V1_2_MD],
  ["Terms of Service v1.3", TERMS_V1_3_MD],
  ["No-Refund Policy v1.3", REFUND_V1_3_MD],
  ["Terms of Service v1.4", TERMS_V1_4_MD],
  ["No-Refund Policy v1.4", REFUND_V1_4_MD],
] as const;

const root = join(import.meta.dirname, "..", "..");
const readSource = (p: string) => readFileSync(join(root, p), "utf8");
/** "1.2" is served from, and stored in, files named "v1-2". */
const slugOf = (version: string) => `v${version.replace(".", "-")}`;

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
  // Every version that has an Effective Date is one a page can serve: filled
  // with its own date, it must leave no bracket. The current version must be
  // one of them.
  const dated = Object.keys(LEGAL_EFFECTIVE_DATES) as LegalVersion[];
  assert.ok(dated.includes(LEGAL_VERSION as LegalVersion), `LEGAL_VERSION ${LEGAL_VERSION} has no Effective Date`);
  for (const version of dated) {
    const v = VERSIONS[version];
    assert.ok(v, `version ${version} has a date in details.ts and no text in this test's VERSIONS`);
    assert.match(LEGAL_EFFECTIVE_DATES[version], /^[1-9]\d? [A-Z][a-z]+ 20\d\d$/, `version ${version}: the date reads "D Month YYYY"`);
    for (const [name, md] of [[`Terms of Service v${version}`, v.terms], [`No-Refund Policy v${version}`, v.refund]] as const) {
      const left = fillLegal(md, legalDetailsFor(version)).match(/.{0,30}[[\]].{0,30}/g);
      assert.equal(left, null, `${name} still has a bracket after filling:\n  ${left?.join("\n  ")}`);
    }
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
  assert.equal(fillLegal(TERMS_V1_1_MD, FAKE).split(FAKE.effectiveDate).length - 1, 3, "Terms v1.1: the same three places");
  assert.equal(fillLegal(REFUND_V1_1_MD, FAKE).split(FAKE.effectiveDate).length - 1, 2, "Refund v1.1: the same two places");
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
  // No "Pune" anywhere (owner, 6-Dec: the business is in Mumbai). Every
  // version: v1.1 keeps the v1.0 wording here.
  assert.doesNotMatch(terms + refund, /Pune/);
  const terms11 = fillLegal(TERMS_V1_1_MD, OWNER);
  const refund11 = fillLegal(REFUND_V1_1_MD, OWNER);
  assert.doesNotMatch(terms11 + refund11, /Pune/);
  assert.ok(terms11.includes("having his principal place of business at Mumbai, Maharashtra, India (the"), "v1.1: Mumbai, no street address");
  assert.ok(terms11.includes("the courts at Mumbai, Maharashtra shall have exclusive jurisdiction."));
  assert.ok(terms11.includes("12.2 Payment shall be made only through the Company's official payment link. The Company"), "v1.1: payment link only");
  assert.ok(refund11.includes(`13.1 Requests under this Policy shall be made in writing to email ${OWNER.email}.\n`), "v1.1: no WhatsApp number");
  assert.doesNotMatch(terms11 + refund11, /\+91|X{5}|WhatsApp:/, "v1.1: no phone number, its mask or a WhatsApp contact line");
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
  // The version each text states about itself matches its meta and the
  // file it lives in, for every version.
  for (const [version, v] of Object.entries(VERSIONS)) {
    for (const [name, md, m] of [
      ["Terms", v.terms, v.termsMeta],
      ["Refund", v.refund, v.refundMeta],
    ] as const) {
      assert.equal(m.version, version, `${name} v${version}: meta.version`);
      assert.equal(md.match(/^\*\*Version:\*\* (.+)$/m)?.[1], version, `${name} v${version}: Version line`);
      assert.equal((md.match(/^\*\*Version:\*\*/gm) ?? []).length, 1, `${name} v${version}: one Version line`);
    }
    assert.ok(v.terms.includes(`(v${version} dated [DD Month YYYY])`), `Terms v${version}: the acceptance clause names its own version`);
    assert.equal((v.terms.match(/\(v\d+\.\d+ dated /g) ?? []).length, 1, `Terms v${version}: and no other`);
    assert.equal(v.termsMeta.path, "/terms-of-service");
    assert.equal(v.refundMeta.path, "/refund-policy");
  }
  // The current version is one of them, so the pages and the acceptance
  // record name a text that exists. 1.4 since clause 15.3 says when each book opens.
  assert.equal(LEGAL_VERSION, "1.4");
  assert.ok(VERSIONS[LEGAL_VERSION], `LEGAL_VERSION ${LEGAL_VERSION} has no text`);
  assert.equal(LEGAL_DETAILS.effectiveDate, LEGAL_EFFECTIVE_DATES[LEGAL_VERSION as LegalVersion], "LEGAL_DETAILS carries the current version's date");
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
  // Version 1.1 (WP-A11), the text the lawyer approved. Once v1.1 is live these
  // two values never change again.
  assert.equal(sha(TERMS_V1_1_MD), "3355f3de99aaa820abecbbc065b53ef6ed8d83dc18c163ceab8f82f79b9c3c97", "Terms v1.1 text changed");
  assert.equal(sha(REFUND_V1_1_MD), "3f26c1b2b777fc1418b941c8c47cf6d9b1fa995b1512fa00ab63b08bbc0a7b32", "Refund v1.1 text changed");
  // Version 1.2 (the call fee), the text women accepted from 29 December 2026.
  assert.equal(sha(TERMS_V1_2_MD), "1164cc3ff7ce38ada2b9463bf73861427786d86a1736e5dac5f49d326cd23c94", "Terms v1.2 text changed");
  assert.equal(sha(REFUND_V1_2_MD), "924cf5967dcb1a001b23196d56df8898cd41d91b745a39a612abf83d0da81db5", "Refund v1.2 text changed");
});

test("(e) version 1.1 is version 1.0 with a listed set of changes, and nothing else", () => {
  const swapOnce = (text: string, from: string, to: string) => {
    assert.equal(text.split(from).length - 1, 1, `expected exactly once in v1.0: ${from.slice(0, 60)}`);
    return text.replace(from, () => to);
  };

  // Terms: the version number in its two places, and the new clause 15.4
  // after 15.3. Clauses 15.1 to 15.3 stand as they were.
  const clause153 =
    "15.3 Testimonials and case studies reflect individual experiences and are not a representation of typical or assured results.\n";
  const clause154 =
    '15.4 The Company makes this promise to the Client: "Follow the plan and log it: your meals, your walks, your weekly check-in. ' +
    "If you do that for 12 weeks and have not lost at least 5 kg, I coach you for 4 more weeks at no cost. " +
    'No refund, no fine print beyond this. Your medicine and dose stay with your doctor."\n';
  let terms = TERMS_V1_0_MD;
  terms = swapOnce(terms, "**Version:** 1.0\n", "**Version:** 1.1\n");
  terms = swapOnce(terms, "(v1.0 dated [DD Month YYYY])", "(v1.1 dated [DD Month YYYY])");
  terms = swapOnce(terms, clause153, `${clause153}\n${clause154}`);
  assert.equal(TERMS_V1_1_MD, terms, "Terms v1.1 differs from v1.0 somewhere else");
  for (const kept of [
    "15.1 Outcomes depend on individual factors",
    "15.2 The Company does not guarantee any specific outcome, including any amount of weight or fat loss",
    "**All Fees are final and non-refundable.**",
    "6.4 The Program is intended to be followed alongside, and not in place of, care from the Client's medical practitioner.",
  ]) {
    assert.ok(TERMS_V1_1_MD.includes(kept), `Terms v1.1 keeps: ${kept}`);
  }

  // No-Refund Policy: the version number, the new clause 9.4, and the old
  // 9.4 renumbered 9.5 with its words unchanged. Clause 3 stands as it was:
  // no refund for change of mind.
  const old94 =
    "9.4 The remedies in this Clause 9 are the Client's sole and exclusive contractual remedies for delay or non-delivery, subject to Clause 14.\n";
  const new94 =
    "9.4 Notwithstanding Clause 3.1, if the Company is unable to deliver the Program for reasons not attributable to the Client, " +
    "the Client shall receive a pro-rata refund of the Fee for the part of the Program not delivered, or an extension of the Program Term.\n";
  let refund = REFUND_V1_0_MD;
  refund = swapOnce(refund, "**Version:** 1.0\n", "**Version:** 1.1\n");
  refund = swapOnce(refund, old94, `${new94}\n${old94.replace("9.4 ", "9.5 ")}`);
  assert.equal(REFUND_V1_1_MD, refund, "Refund v1.1 differs from v1.0 somewhere else");
  for (const kept of [
    "3.1 **All Fees paid are final and non-refundable, in whole or in part, under all circumstances.**",
    "(a) change of mind;",
    "(h) non-attainment of any expected or desired result;",
    "9.3 If the Company is unable to continue the Program for reasons not attributable to the Client",
  ]) {
    assert.ok(REFUND_V1_1_MD.includes(kept), `Refund v1.1 keeps: ${kept}`);
  }

  // Neither version writes a results-tied instalment or a refundable token.
  for (const [name, md] of DOCS) {
    assert.doesNotMatch(md, /\brefundable token\b|results gate|pay the rest (only )?after/i, name);
    assert.doesNotMatch(md.replace(/non-refundable/g, ""), /refundable/i, `${name}: "refundable" only ever as "non-refundable"`);
  }
  // No price of the Program is typed in a policy text: the Fee is the one in
  // the Client Program Agreement or on the payment page. The call fee is the
  // only figure, from version 1.2 on.
  for (const [name, md] of DOCS) {
    const text = /v1\.[234]$/.test(name) ? md.split(FEE_IN_TEXT).join("") : md;
    assert.doesNotMatch(text.replace("₹[Amount]", ""), /₹|Rs\.?\s?\d|\d{2},\d{3}/, `${name}: no rupee figure in the text`);
  }
});

test("(f) each version is filled with its own Effective Date, on its own page", () => {
  // The date belongs to the version. Version 1.0 says "1 January 2025" for
  // good: that is what its clients accepted.
  assert.equal(LEGAL_EFFECTIVE_DATES["1.0"], "1 January 2025");
  const v10 = fillLegal(TERMS_V1_0_MD, legalDetailsFor("1.0"));
  assert.ok(v10.includes("**Version:** 1.0\n**Effective Date:** 1 January 2025\n**Last Updated:** 1 January 2025\n"));
  assert.ok(v10.includes("(v1.0 dated 1 January 2025)"));
  assert.ok(fillLegal(REFUND_V1_0_MD, legalDetailsFor("1.0")).includes("**Effective Date:** 1 January 2025\n**Last Updated:** 1 January 2025\n"));
  // Version 1.1 is filled with its own date, in the same places, and names
  // itself in the acceptance clause.
  const date11 = LEGAL_EFFECTIVE_DATES["1.1"];
  const v11 = fillLegal(TERMS_V1_1_MD, legalDetailsFor("1.1"));
  assert.ok(v11.includes(`**Version:** 1.1\n**Effective Date:** ${date11}\n**Last Updated:** ${date11}\n`));
  assert.ok(v11.includes(`(v1.1 dated ${date11})`));
  assert.ok(!v11.includes("1 January 2025"), "v1.1 never carries v1.0's date");
  assert.ok(fillLegal(REFUND_V1_1_MD, legalDetailsFor("1.1")).includes(`**Version:** 1.1\n**Effective Date:** ${date11}\n**Last Updated:** ${date11}\n`));
  // A later version takes effect later. It can never be dated before the
  // day its text was prepared (9 December 2026).
  const day = (d: string) => Date.parse(`${d} UTC`);
  assert.ok(Number.isFinite(day(date11)), `"${date11}" does not read as a date`);
  assert.ok(day(date11) > day(LEGAL_EFFECTIVE_DATES["1.0"]), "v1.1 takes effect after v1.0");
  assert.ok(day(date11) >= day("9 December 2026"), "v1.1 cannot take effect before its text existed");
  // legalDetailsFor changes the date and nothing else.
  for (const version of Object.keys(LEGAL_EFFECTIVE_DATES) as LegalVersion[]) {
    assert.deepEqual(legalDetailsFor(version), { ...LEGAL_DETAILS, effectiveDate: LEGAL_EFFECTIVE_DATES[version] });
  }

  // The reading component fills with the version it is handed, and each page
  // hands it the version of the text it imports.
  const doc = readSource("app/components/legal/LegalDocument.tsx");
  assert.match(doc, /fillLegal\(md, legalDetailsFor\(version\)\)/);
  assert.doesNotMatch(doc, /fillLegal\(md\)/, "never the default (current) date");
  const current = slugOf(LEGAL_VERSION);
  assert.equal(current, "v1-4");
  const pages: [string, "terms" | "refund", string][] = [
    ["app/terms-of-service/page.tsx", "terms", current],
    ["app/refund-policy/page.tsx", "refund", current],
    ["app/terms-of-service/v1-0/page.tsx", "terms", "v1-0"],
    ["app/refund-policy/v1-0/page.tsx", "refund", "v1-0"],
    ["app/terms-of-service/v1-1/page.tsx", "terms", "v1-1"],
    ["app/refund-policy/v1-1/page.tsx", "refund", "v1-1"],
    ["app/terms-of-service/v1-2/page.tsx", "terms", "v1-2"],
    ["app/refund-policy/v1-2/page.tsx", "refund", "v1-2"],
    ["app/terms-of-service/v1-3/page.tsx", "terms", "v1-3"],
    ["app/refund-policy/v1-3/page.tsx", "refund", "v1-3"],
    ["app/terms-of-service/v1-4/page.tsx", "terms", "v1-4"],
    ["app/refund-policy/v1-4/page.tsx", "refund", "v1-4"],
  ];
  for (const [file, kind, slug] of pages) {
    const src = readSource(file);
    const constant = `${kind.toUpperCase()}_${slug.toUpperCase().replace("-", "_")}_MD`;
    assert.ok(
      src.includes(`import { ${constant}, meta } from "@/lib/legal/${kind}-${slug}";`),
      `${file} reads its text and its meta from lib/legal/${kind}-${slug}`,
    );
    assert.ok(src.includes(`md={${constant}}`), `${file} renders ${constant}`);
    assert.ok(src.includes("version={meta.version}"), `${file} fills with its own version's date`);
    assert.equal((src.match(/_MD\b/g) ?? []).length, 2, `${file} names one text only`);
  }
});

test("(g) earlier versions stay readable: their own address, their own date, linked from the current page", () => {
  // Clients who accepted v1.0 to v1.3 are bound by it. Each text stays at its own
  // address, and the page the footer links to shows the way there.
  for (const [main, other, title, otherTitle] of [
    ["terms-of-service", "refund-policy", "Terms of Service", "No-Refund Policy"],
    ["refund-policy", "terms-of-service", "No-Refund Policy", "Terms of Service"],
  ] as const) {
    const cur = readSource(`app/${main}/page.tsx`);
    const copy = readSource(`app/${main}/v1-4/page.tsx`);

    // The current page: canonical is itself, and it links every earlier version.
    assert.match(cur, /canonicalPath: meta\.path,/, `${main}: canonical is the main URL`);
    for (const [slug, version] of [["v1-3", "1.3"], ["v1-2", "1.2"], ["v1-1", "1.1"], ["v1-0", "1.0"]]) {
      assert.ok(
        cur.includes(`{ lead: "Earlier version:", href: \`\${meta.path}/${slug}\`, label: "Version ${version} (archived copy)" }`),
        `${main}: links its v${version} copy`,
      );
    }
    assert.ok(!cur.includes("archivedNote"), `${main}: the current page is not marked archived`);

    // Each earlier copy: a different text from the main URL, so its canonical
    // is its own path; it points to the same version of the other policy,
    // and back to the current page.
    const earlier = ["1.0", "1.1", "1.2", "1.3"].map((version) => {
      const slug = slugOf(version);
      const old = readSource(`app/${main}/${slug}/page.tsx`);
      const code = old.replace(/^\s*\/\/.*$/gm, "");
      const meta = other === "refund-policy" ? "refundMeta" : "termsMeta";
      assert.ok(old.includes(`canonicalPath: \`\${meta.path}/${slug}\`,`), `${main}/${slug}: canonical is its own path`);
      assert.ok(old.includes(`archivedNote="Version ${version} (archived copy)"`), `${main}/${slug}: says what it is`);
      assert.ok(
        old.includes(`seeAlso={{ href: \`\${${meta}.path}/${slug}\`, label: \`\${${meta}.title} (Version ${version})\` }}`),
        `${main}/${slug}: see also the v${version} ${otherTitle}`,
      );
      assert.ok(
        old.includes('otherVersion={{ lead: "Current version:", href: meta.path, label: meta.title }}'),
        `${main}/${slug}: links the current ${title}`,
      );
      assert.deepEqual([...new Set(code.match(/v1-\d/g))], [slug], `${main}/${slug}: nothing of another version in it`);
      return old;
    });

    // The v1.4 copy: the same text as the main page while v1.4 is current,
    // so its canonical is the main URL.
    assert.match(copy, /canonicalPath: meta\.path,/, `${main}/v1-4: canonical is the main URL while current`);
    assert.match(copy, /seeAlso=\{\{ href: `\$\{(?:terms|refund)Meta\.path\}\/v1-4`,/, `${main}/v1-4: see also the v1.4 ${otherTitle}`);
    assert.deepEqual([...new Set(copy.replace(/^\s*\/\/.*$/gm, "").match(/v1-\d/g))], ["v1-4"], `${main}/v1-4: nothing of another version in it`);

    // All static: the text never changes per request.
    for (const src of [cur, ...earlier, copy]) {
      assert.match(src, /export const dynamic = "force-static";/);
      assert.doesNotMatch(src, /revalidate\s*=/, "no ISR on the Workers free plan");
    }
  }
  // The reading component draws one line for each other version it is given.
  const doc = readSource("app/components/legal/LegalDocument.tsx");
  assert.match(doc, /\{\[otherVersion \?\? \[\]\]\.flat\(\)\.map\(\(v\) => \(\s*<p key=\{v\.href\} className="legal-doc__see-also">\s*\{v\.lead\} <a href=\{v\.href\}>\{v\.label\}<\/a>\s*<\/p>\s*\)\)\}/);
  // Every version with a date has its own address.
  for (const version of Object.keys(LEGAL_EFFECTIVE_DATES)) {
    for (const main of ["terms-of-service", "refund-policy"]) {
      assert.ok(readSource(`app/${main}/${slugOf(version)}/page.tsx`).length > 0, `app/${main}/${slugOf(version)}/page.tsx`);
    }
  }
});

// The v1.1 Effective Date is the day the owner chose, 9 December 2026
// (LEG-08), and the lawyer has read and approved the v1.1 text. This replaces
// the todo that stood here while both were open.
test("the v1.1 Effective Date is 9 December 2026, and v1.0 keeps its own (LEG-08)", () => {
  assert.equal(LEGAL_EFFECTIVE_DATES["1.1"], "9 December 2026");
  assert.equal(LEGAL_EFFECTIVE_DATES["1.0"], "1 January 2025");
});

/** The call fee as versions 1.2 to 1.4 state it, typed out: a published text keeps its figures when the code's change. */
const FEE_IN_TEXT = "₹199";
/** The rules of the call fee, the same words in both texts. */
const FEE_RULES =
  "(a) covers one Consultation and stays valid for thirty (30) days from payment, until that Consultation has been held;\n" +
  "(b) allows the User to change the time, or to cancel and book once more, up to twelve (12) hours before the Consultation;\n" +
  "(c) is not returned if the User cancels later than that, cancels a second time, or does not attend; and\n" +
  "(d) is returned in full if the Company cancels or misses the Consultation, or if no available time suits the User.\n";

test("(h) version 1.2 is version 1.1 with the call fee, and nothing else", () => {
  const swapOnce = (text: string, from: string, to: string) => {
    assert.equal(text.split(from).length - 1, 1, `expected exactly once in v1.1: ${from.slice(0, 60)}`);
    return text.replace(from, () => to);
  };
  const clause55 = "5.5 The Company may reschedule or cancel a Consultation by notice to the User.\n";
  let terms = TERMS_V1_1_MD;
  terms = swapOnce(terms, "**Version:** 1.1\n", "**Version:** 1.2\n");
  terms = swapOnce(terms, "(v1.1 dated [DD Month YYYY])", "(v1.2 dated [DD Month YYYY])");
  terms = swapOnce(
    terms,
    "means the free introductory consultation call offered by the Company to prospective Clients.",
    "means the 60-minute introductory consultation call offered by the Company to prospective Clients for the Call Fee stated in Clause 5.1.",
  );
  terms = swapOnce(terms, "## 5. Free Consultation\n", "## 5. Consultation and Call Fee\n");
  terms = swapOnce(
    terms,
    "5.1 The Consultation is offered free of charge and without obligation to purchase the Program.\n",
    `5.1 The Consultation costs ${FEE_IN_TEXT} (the "**Call Fee**"), paid once before the User picks a time, and is without obligation to purchase the Program. ` +
      "The Call Fee is separate from the Fee for the Program, and Clause 13 does not apply to it.\n",
  );
  terms = swapOnce(terms, clause55, `${clause55}\n5.6 The Call Fee:\n${FEE_RULES}`);
  assert.equal(TERMS_V1_2_MD, terms, "Terms v1.2 differs from v1.1 somewhere else");

  const clause14 =
    "Nothing in this Policy shall exclude, restrict or limit any right of the Client that cannot be excluded under Applicable Law.\n";
  let refund = REFUND_V1_1_MD;
  refund = swapOnce(refund, "**Version:** 1.1\n", "**Version:** 1.2\n");
  refund = swapOnce(
    refund,
    clause14,
    `${clause14}\n---\n\n## 15. Call Fee for the Consultation\n\n` +
      `15.1 The Call Fee of ${FEE_IN_TEXT} for the 60-minute Consultation is separate from the Fee for the Program. Clauses 3 to 11 concern the Program and do not apply to the Call Fee.\n\n` +
      `15.2 The Call Fee:\n${FEE_RULES}`,
  );
  assert.equal(REFUND_V1_2_MD, refund, "Refund v1.2 differs from v1.1 somewhere else");
});

test("(i) the current version states today's call fee, says free nowhere, and keeps the Program's no-refund rule", () => {
  // The amount, the days and the hours are typed in the two texts. When one
  // of them changes in the code, both texts need a new version.
  assert.equal(CALL_FEE_TEXT, FEE_IN_TEXT);
  assert.equal(FEE_VALID_MS / DAY_MS, 30);
  assert.equal(FREE_CHANGE_MS / HOUR_MS, 12);
  assert.equal(BOOKINGS_PER_FEE, 2, "the first booking, and once more after an early cancel");
  const { terms, refund } = VERSIONS[LEGAL_VERSION];
  for (const [name, md] of [["Terms", terms], ["Refund", refund]] as const) {
    assert.deepEqual(md.match(/₹\d[\d,]*/g), [`₹${CALL_FEE}`], `${name}: the call fee, once`);
    assert.doesNotMatch(md, /\bfree\b/i, `${name}: nothing is called free`);
    assert.ok(md.includes(FEE_RULES), `${name}: the rules of the call fee`);
  }
  const clause3 = (md: string) => md.slice(md.indexOf("## 3. No-Refund Policy"), md.indexOf("## 4. "));
  assert.ok(clause3(REFUND_V1_1_MD).length > 500);
  assert.equal(clause3(refund), clause3(REFUND_V1_1_MD));
  assert.equal(LEGAL_EFFECTIVE_DATES["1.2"], "29 December 2026");
});

test("(j) version 1.3 is version 1.2 with the line about the four PDF books, and nothing else", () => {
  const swapOnce = (text: string, from: string, to: string) => {
    assert.equal(text.split(from).length - 1, 1, `expected exactly once in v1.2: ${from.slice(0, 60)}`);
    return text.replace(from, () => to);
  };
  // Terms: the version number in its two places. The declaration names one
  // version for both texts, so the Terms move with the No-Refund Policy.
  let terms = TERMS_V1_2_MD;
  terms = swapOnce(terms, "**Version:** 1.2\n", "**Version:** 1.3\n");
  terms = swapOnce(terms, "(v1.2 dated [DD Month YYYY])", "(v1.3 dated [DD Month YYYY])");
  assert.equal(TERMS_V1_3_MD, terms, "Terms v1.3 differs from v1.2 somewhere else");

  // No-Refund Policy: the version number, and clause 15.3 at the end of
  // section 15. "When" keeps the line true with the books switch on or off.
  const clause153 =
    "15.3 When the four PDF books are part of the Call Fee, they come with it once it is paid, and they stay with the User if the Call Fee is returned.\n";
  let refund = REFUND_V1_2_MD;
  refund = swapOnce(refund, "**Version:** 1.2\n", "**Version:** 1.3\n");
  refund = swapOnce(refund, FEE_RULES, `${FEE_RULES}\n${clause153}`);
  assert.equal(REFUND_V1_3_MD, refund, "Refund v1.3 differs from v1.2 somewhere else");

  // A later version takes effect later.
  const day = (d: string) => Date.parse(`${d} UTC`);
  assert.ok(day(LEGAL_EFFECTIVE_DATES["1.3"]) > day(LEGAL_EFFECTIVE_DATES["1.2"]), "v1.3 takes effect after v1.2");
});

test("(k) version 1.4 is version 1.3 with a new clause 15.3, and nothing else", () => {
  const swapOnce = (text: string, from: string, to: string) => {
    assert.equal(text.split(from).length - 1, 1, `expected exactly once in v1.3: ${from.slice(0, 60)}`);
    return text.replace(from, () => to);
  };
  // Terms: the version number in its two places, as for 1.3.
  let terms = TERMS_V1_3_MD;
  terms = swapOnce(terms, "**Version:** 1.3\n", "**Version:** 1.4\n");
  terms = swapOnce(terms, "(v1.3 dated [DD Month YYYY])", "(v1.4 dated [DD Month YYYY])");
  assert.equal(TERMS_V1_4_MD, terms, "Terms v1.4 differs from v1.3 somewhere else");

  // No-Refund Policy: the version number, and the owner's clause 15.3.
  let refund = REFUND_V1_3_MD;
  refund = swapOnce(refund, "**Version:** 1.3\n", "**Version:** 1.4\n");
  refund = swapOnce(
    refund,
    "15.3 When the four PDF books are part of the Call Fee, they come with it once it is paid, and they stay with the User if the Call Fee is returned.\n",
    "15.3 When the four PDF books are part of the Call Fee, the first opens once a time for the Consultation is booked, and the other three open after the Consultation. If the Call Fee is returned, or is not used within thirty (30) days, all four open and stay with the User.\n",
  );
  assert.equal(REFUND_V1_4_MD, refund, "Refund v1.4 differs from v1.3 somewhere else");

  assert.equal(LEGAL_EFFECTIVE_DATES["1.3"], "30 December 2026");
  assert.equal(LEGAL_EFFECTIVE_DATES["1.4"], "2 January 2027");
});
