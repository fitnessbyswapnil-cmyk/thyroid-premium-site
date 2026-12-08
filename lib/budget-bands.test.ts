/**
 * lib/budget-bands.ts: the one place a budget answer is read (QZ-02).
 * Run: `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUDGET_LABELS,
  BUDGET_OPTIONS,
  DECIDE_ON_CALL,
  LEGACY_BUDGET_BANDS,
  budgetBand,
  budgetChip,
  budgetOptionsFor,
  budgetRangeBand,
  budgetRank,
  rupeeLabel,
} from "./budget-bands.ts";
import { PROGRAMME_PRICE, programmePrice } from "./offer.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";

// ── The options she is offered ──────────────────────────────────────────────

test("at today's price the options are the approved words, in the approved order", () => {
  // The words from the 8-Dec-2026 plan. They are true for a price of 25,000;
  // the price in lib/offer.ts is held to that here, so a price change fails
  // this test and the options are looked at again, on purpose.
  assert.equal(PROGRAMME_PRICE, 25000);
  assert.deepEqual(BUDGET_LABELS, [
    "Up to ₹15,000",
    "₹15,000 to ₹20,000",
    "₹20,000 to ₹30,000",
    "More than ₹30,000",
    "I'll decide on the call",
    "Not right now",
  ]);
  assert.deepEqual(BUDGET_OPTIONS.map((o) => o.band), ["low", "mid", "high", "high", "decide", "none"]);
  assert.deepEqual(budgetOptionsFor(25000), [...BUDGET_OPTIONS]);
});

test("the options are built from the price in lib/offer.ts, not typed", () => {
  assert.deepEqual(BUDGET_OPTIONS, budgetOptionsFor(PROGRAMME_PRICE));
  // The price sits inside the third option, whatever the price is.
  for (const price of [20000, 25000, 30000, 40000, 60000]) {
    const labels = budgetOptionsFor(price).map((o) => o.label);
    const [, from, to] = /^₹([\d,]+) to ₹([\d,]+)$/.exec(labels[2]) ?? [];
    const n = (s: string) => Number(s.replace(/,/g, ""));
    assert.ok(n(from) < price && price <= n(to), `${price} is inside "${labels[2]}"`);
    // Each option starts where the one before it stops.
    assert.equal(labels[0], `Up to ${labels[1].split(" to ")[0]}`);
    assert.equal(labels[1].split(" to ")[1], labels[2].split(" to ")[0]);
    assert.equal(labels[3], `More than ${labels[2].split(" to ")[1]}`);
    // The two answers with no figure never move.
    assert.deepEqual(labels.slice(4), [DECIDE_ON_CALL, NURTURE_MONEY_ANSWER]);
  }
  // A different price gives different options: nothing is frozen at today's.
  assert.notDeepEqual(budgetOptionsFor(40000).map((o) => o.label), [...BUDGET_LABELS]);
});

test("'Not right now' is the last option, and is the money gate's own constant", () => {
  assert.equal(BUDGET_LABELS.at(-1), NURTURE_MONEY_ANSWER);
  assert.equal(BUDGET_OPTIONS.at(-1)?.band, "none");
});

test("a rupee label is written the way the price is everywhere else on the site", () => {
  assert.equal(rupeeLabel(PROGRAMME_PRICE), programmePrice());
  assert.equal(rupeeLabel(999), "₹999");
  assert.equal(rupeeLabel(15000), "₹15,000");
  assert.equal(rupeeLabel(150000), "₹1,50,000");
  assert.equal(rupeeLabel(1250000), "₹12,50,000");
});

// ── Reading a stored answer ─────────────────────────────────────────────────

test("every old label and every new label maps to the right band", () => {
  const WANT: Record<string, string> = {
    // Stored on rows written before 9-Dec-2026.
    "I can invest ₹50,000": "high",
    "I can invest ₹30,000": "high",
    "I can invest ₹15,000": "mid",
    // Offered since.
    "More than ₹30,000": "high",
    "₹20,000 to ₹30,000": "high",
    "₹15,000 to ₹20,000": "mid",
    "Up to ₹15,000": "low",
    // In both.
    "I'll decide on the call": "decide",
    "Not right now": "none",
  };
  for (const [label, band] of Object.entries(WANT)) assert.equal(budgetBand(label), band, label);
  // The retired options are listed word for word, and are no longer offered.
  assert.deepEqual(Object.keys(LEGACY_BUDGET_BANDS), ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000"]);
  for (const old of Object.keys(LEGACY_BUDGET_BANDS)) assert.ok(!BUDGET_LABELS.includes(old), old);
  // And every option offered today reads back as the band it was built for.
  for (const o of BUDGET_OPTIONS) assert.equal(budgetBand(o.label), o.band, o.label);
});

test("the substring trap: labels that share a figure are still told apart", () => {
  // "Up to ₹15,000" and "₹15,000 to ₹20,000" both contain 15,000;
  // "₹15,000 to ₹20,000" and "₹20,000 to ₹30,000" both contain 20,000;
  // "₹20,000 to ₹30,000" and "More than ₹30,000" both contain 30,000, as does
  // the old "I can invest ₹30,000".
  assert.equal(budgetBand("Up to ₹15,000"), "low");
  assert.equal(budgetBand("₹15,000 to ₹20,000"), "mid");
  assert.equal(budgetBand("₹20,000 to ₹30,000"), "high");
  assert.equal(budgetBand("I can invest ₹15,000"), "mid");
});

test("an unknown label is 'unknown', never 'high': only a whole label is read", () => {
  for (const junk of [
    "", "   ", null, undefined,
    "15,000", "₹15,000", "30,000", "50,000",
    "I can invest ₹40,000",
    "I can invest ₹30,000 or more",
    "Maybe I can invest ₹50,000",
    "Up to ₹15,000 maybe",
    "about ₹20,000 to ₹30,000",
    "More than ₹30,000!!",
    "More than enough",
    "Not right now, maybe later",
    "I'll decide on the call if it is cheap",
    "Up to ₹abc",
  ]) {
    assert.equal(budgetBand(junk as string), "unknown", String(junk));
  }
});

test("a label is matched whatever the sheet did to its casing, spacing or apostrophe", () => {
  assert.equal(budgetBand("  up to ₹15,000 "), "low");
  assert.equal(budgetBand("₹15,000  TO  ₹20,000"), "mid");
  assert.equal(budgetBand("MORE THAN ₹30,000"), "high");
  assert.equal(budgetBand(" i can invest ₹30,000 "), "high");
  assert.equal(budgetBand("I’ll decide on the call"), "decide");
  assert.equal(budgetBand(" NOT RIGHT NOW "), "none");
});

test("a range stored under an earlier price is read by its own figures against today's price", () => {
  // If the price moves, the options move with it, but rows already stored
  // keep the old words. They are read by what they say.
  assert.equal(budgetRangeBand("₹24,000 to ₹36,000"), "high", "reaches the price");
  assert.equal(budgetRangeBand("₹18,000 to ₹24,000"), "mid", "reaches four fifths of it");
  assert.equal(budgetRangeBand("Up to ₹18,000"), "low");
  assert.equal(budgetRangeBand("More than ₹36,000"), "high");
  // The same words against another price.
  assert.equal(budgetRangeBand("₹20,000 to ₹30,000", 40000), "low");
  assert.equal(budgetRangeBand("₹20,000 to ₹30,000", 30000), "high");
  // Not a range at all.
  for (const other of ["I can invest ₹30,000", "I'll decide on the call", "Not right now", "", null, undefined]) {
    assert.equal(budgetRangeBand(other as string), null, String(other));
  }
});

// ── The desk ────────────────────────────────────────────────────────────────

test("the desk ranks every answer it ranked before exactly as before", () => {
  // Read off the dashboard's own function before it moved here.
  const BEFORE: Record<string, number> = {
    "I can invest ₹50,000": 3,
    "I can invest ₹30,000": 3,
    "I can invest ₹15,000": 2,
    "I'll decide on the call": 0,
    "Not right now": 0,
    "₹20,000 or more": 3,
    "20000 or more": 3,
    "₹10,000 to ₹20,000": 2,
    "Under ₹10,000": 1,
    "under 10000": 1,
    "I'd want to see the plan first": 0,
    "": 0,
  };
  for (const [label, rank] of Object.entries(BEFORE)) assert.equal(budgetRank(label), rank, label || "(blank)");
  assert.equal(budgetRank(null), 0);
  assert.equal(budgetRank(undefined), 0);
});

test("the desk ranks today's options by band, and shows them as she gave them", () => {
  assert.deepEqual(BUDGET_OPTIONS.map((o) => budgetRank(o.label)), [1, 2, 3, 3, 0, 0]);
  assert.deepEqual(BUDGET_OPTIONS.map((o) => budgetChip(o.label)), [
    "Up to ₹15k", "₹15k to ₹20k", "₹20k to ₹30k", "More than ₹30k", null, null,
  ]);
  // An answer in any other shape keeps the chip the desk always showed.
  for (const old of ["I can invest ₹30,000", "₹20,000 or more", "", null, undefined]) {
    assert.equal(budgetChip(old as string), null, String(old));
  }
});

test("the desk reads the budget through this file, and keeps no rule of its own", () => {
  const desk = readFileSync(join(import.meta.dirname, "..", "app/admin/AnalyticsDashboard.tsx"), "utf8");
  assert.match(desk, /import \{ budgetChip, budgetRank \} from "@\/lib\/budget-bands";/);
  assert.doesNotMatch(desk, /function budgetRank\(/);
});

test("every reader of the budget answer reads it here", () => {
  const lib = (f: string) => readFileSync(join(import.meta.dirname, f), "utf8");
  assert.match(lib("ideal-client.ts"), /import \{ budgetBand \} from "\.\/budget-bands\.ts";/);
  assert.match(lib("lead-scoring.ts"), /import \{ budgetBand, type BudgetBand \} from "\.\/budget-bands\.ts";/);
  assert.match(lib("lead-score.ts"), /import \{ budgetRangeBand \} from "\.\/budget-bands\.ts";/);
  assert.match(lib("fit-route.ts"), /import \{ budgetBand \} from "\.\/budget-bands\.ts";/);
});
