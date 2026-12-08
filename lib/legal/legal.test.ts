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

/** Every published text, by version. A new version adds a line here. */
const VERSIONS: Record<string, { terms: string; refund: string; termsMeta: { version: string; path: string }; refundMeta: { version: string; path: string } }> = {
  "1.0": { terms: TERMS_V1_0_MD, refund: REFUND_V1_0_MD, termsMeta, refundMeta },
  "1.1": { terms: TERMS_V1_1_MD, refund: REFUND_V1_1_MD, termsMeta: termsMeta11, refundMeta: refundMeta11 },
};

const DOCS = [
  ["Terms of Service v1.0", TERMS_V1_0_MD],
  ["No-Refund Policy v1.0", REFUND_V1_0_MD],
  ["Terms of Service v1.1", TERMS_V1_1_MD],
  ["No-Refund Policy v1.1", REFUND_V1_1_MD],
] as const;

const root = join(import.meta.dirname, "..", "..");
const readSource = (p: string) => readFileSync(join(root, p), "utf8");
/** "1.1" is served from, and stored in, files named "v1-1". */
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
  // record name a text that exists. 1.1 since WP-A11 ("1.0" until then).
  assert.equal(LEGAL_VERSION, "1.1");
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
  // Version 1.1 (WP-A11), as built for the lawyer to read. When the lawyer's
  // wording goes in, these two values and test (e) change in that same
  // commit, on purpose; after v1.1 is live they never change again.
  assert.equal(sha(TERMS_V1_1_MD), "3355f3de99aaa820abecbbc065b53ef6ed8d83dc18c163ceab8f82f79b9c3c97", "Terms v1.1 text changed");
  assert.equal(sha(REFUND_V1_1_MD), "3f26c1b2b777fc1418b941c8c47cf6d9b1fa995b1512fa00ab63b08bbc0a7b32", "Refund v1.1 text changed");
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
  // No price is typed in a policy text: the Fee is the one in the Client
  // Program Agreement or on the payment page.
  for (const [name, md] of DOCS) {
    assert.doesNotMatch(md.replace("₹[Amount]", ""), /₹|Rs\.?\s?\d|\d{2},\d{3}/, `${name}: no rupee figure in the text`);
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
  assert.equal(current, "v1-1");
  const pages: [string, "terms" | "refund", string][] = [
    ["app/terms-of-service/page.tsx", "terms", current],
    ["app/refund-policy/page.tsx", "refund", current],
    ["app/terms-of-service/v1-0/page.tsx", "terms", "v1-0"],
    ["app/refund-policy/v1-0/page.tsx", "refund", "v1-0"],
    ["app/terms-of-service/v1-1/page.tsx", "terms", "v1-1"],
    ["app/refund-policy/v1-1/page.tsx", "refund", "v1-1"],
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

test("(g) version 1.0 stays readable: its own address, its own date, linked from the current page", () => {
  // WP-A11. Clients who accepted v1.0 are bound by v1.0. Their text stays at
  // /terms-of-service/v1-0 and /refund-policy/v1-0, and the page the footer
  // links to shows the way there.
  for (const [main, other, title, otherTitle] of [
    ["terms-of-service", "refund-policy", "Terms of Service", "No-Refund Policy"],
    ["refund-policy", "terms-of-service", "No-Refund Policy", "Terms of Service"],
  ] as const) {
    const cur = readSource(`app/${main}/page.tsx`);
    const old = readSource(`app/${main}/v1-0/page.tsx`);
    const copy = readSource(`app/${main}/v1-1/page.tsx`);

    // The current page: canonical is itself, and it links the earlier version.
    assert.match(cur, /canonicalPath: meta\.path,/, `${main}: canonical is the main URL`);
    assert.ok(
      cur.includes('otherVersion={{ lead: "Earlier version:", href: `${meta.path}/v1-0`, label: "Version 1.0 (archived copy)" }}'),
      `${main}: links its v1.0 copy`,
    );
    assert.ok(!cur.includes("archivedNote"), `${main}: the current page is not marked archived`);

    // The v1.0 copy: now a different text from the main URL, so its canonical
    // is its own path; it points to the same version of the other policy,
    // and back to the current page.
    assert.match(old, /canonicalPath: `\$\{meta\.path\}\/v1-0`,/, `${main}/v1-0: canonical is its own path`);
    assert.ok(old.includes('archivedNote="Version 1.0 (archived copy)"'), `${main}/v1-0: says what it is`);
    assert.match(old, /seeAlso=\{\{ href: `\$\{(?:terms|refund)Meta\.path\}\/v1-0`, label: `\$\{(?:terms|refund)Meta\.title\} \(Version 1\.0\)` \}\}/, `${main}/v1-0: see also the v1.0 ${otherTitle}`);
    assert.ok(
      old.includes('otherVersion={{ lead: "Current version:", href: meta.path, label: meta.title }}'),
      `${main}/v1-0: links the current ${title}`,
    );
    assert.ok(old.includes(`@/lib/legal/${other === "refund-policy" ? "refund" : "terms"}-v1-0`), `${main}/v1-0: reads only v1.0 files`);
    assert.ok(!/v1-1/.test(old.replace(/^\s*\/\/.*$/gm, "")), `${main}/v1-0: nothing of v1.1 in it`);

    // The v1.1 copy: the same text as the main page while v1.1 is current,
    // so its canonical is the main URL.
    assert.match(copy, /canonicalPath: meta\.path,/, `${main}/v1-1: canonical is the main URL while current`);
    assert.match(copy, /seeAlso=\{\{ href: `\$\{(?:terms|refund)Meta\.path\}\/v1-1`,/, `${main}/v1-1: see also the v1.1 ${otherTitle}`);
    assert.ok(!/v1-0/.test(copy.replace(/^\s*\/\/.*$/gm, "")), `${main}/v1-1: nothing of v1.0 in it`);

    // All static: the text never changes per request.
    for (const src of [cur, old, copy]) {
      assert.match(src, /export const dynamic = "force-static";/);
      assert.doesNotMatch(src, /revalidate\s*=/, "no ISR on the Workers free plan");
    }
  }
  // The reading component draws the extra line only when it is given one.
  const doc = readSource("app/components/legal/LegalDocument.tsx");
  assert.match(doc, /\{otherVersion \? \(\s*<p className="legal-doc__see-also">\s*\{otherVersion\.lead\} <a href=\{otherVersion\.href\}>\{otherVersion\.label\}<\/a>\s*<\/p>\s*\) : null\}/);
  // Every version with a date has its own address.
  for (const version of Object.keys(LEGAL_EFFECTIVE_DATES)) {
    for (const main of ["terms-of-service", "refund-policy"]) {
      assert.ok(readSource(`app/${main}/${slugOf(version)}/page.tsx`).length > 0, `app/${main}/${slugOf(version)}/page.tsx`);
    }
  }
});

// Shown on every run until it is done. LEGAL_EFFECTIVE_DATES["1.1"] in
// lib/legal/details.ts holds the day the v1.1 text was prepared. In the commit
// that is merged, after the lawyer has read v1.1: set it to the day v1.1 goes
// live, and delete this todo.
test.todo("the v1.1 Effective Date is the day v1.1 goes live, and the lawyer has read the v1.1 text (WP-A11, LEG-08, OWN-60)");
