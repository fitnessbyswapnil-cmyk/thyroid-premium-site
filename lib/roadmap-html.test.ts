/**
 * lib/roadmap-html.test.ts — the pieces of her roadmap page: the week strip,
 * the extras, and the price with the link for exactly that price.
 * Run: node --test --experimental-strip-types lib/roadmap-html.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { roadmapView, weekStrip } from "./roadmap-html.ts";
import { COPY, ROADMAP_EXTRAS } from "./roadmap-copy.ts";

const LINKS = { "15000": "https://payments.cashfree.com/links/aaaaaaaaaa", "30000": "https://payments.cashfree.com/links/bbbbbbbbbb" };
const CALL_AT = Date.UTC(2026, 11, 12, 13);

test("the strip: plans 1, 2, 3 in weeks 1, 5, 9; reviews in even weeks; a check-in every week", () => {
  const [plans, reviews, checkins] = weekStrip();
  assert.equal(plans.cells.length, 12);
  assert.deepEqual(
    plans.cells.filter((c) => c.mark !== null).map((c) => [c.week, c.mark]),
    [[1, "1"], [5, "2"], [9, "3"]],
  );
  assert.deepEqual(reviews.cells.filter((c) => c.mark !== null).map((c) => c.week), [2, 4, 6, 8, 10, 12]);
  assert.equal(checkins.cells.filter((c) => c.mark !== null).length, 12);
});

test("the price carries the link for exactly that price; no link, no button", () => {
  const v = roadmapView({ price: 30000, extras: [], callAt: CALL_AT, links: LINKS });
  assert.equal(v.price.amount, "₹30,000");
  assert.equal(v.price.payLabel, "Pay ₹30,000");
  assert.equal(v.price.payUrl, LINKS["30000"]);
  assert.equal(roadmapView({ price: 20000, extras: [], callAt: CALL_AT, links: LINKS }).price.payUrl, null);
  assert.equal(roadmapView({ price: 30000, extras: [], callAt: CALL_AT, links: {} }).price.payUrl, null);
  assert.equal(v.price.instalment, null);
  assert.equal(v.prepared, "Prepared after our call on 12 December");
});

test("extras: only the ones named, each once, in their fixed words; none means the standard list alone", () => {
  const v = roadmapView({ price: 15000, extras: ["app_access", "indian_meals", "app_access"], callAt: null, links: LINKS });
  assert.deepEqual(v.get.extras, [ROADMAP_EXTRAS.app_access, ROADMAP_EXTRAS.indian_meals]);
  assert.deepEqual(v.get.standard, COPY.getStandard);
  assert.deepEqual(roadmapView({ price: 15000, extras: [], callAt: null, links: LINKS }).get.extras, []);
});

test("the page is private and prints: noindex, no referrer, 404 without a page, print styles, links to the Terms", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/r/[token]/page.tsx"), "utf8");
  assert.match(page, /robots: \{ index: false, follow: false/);
  assert.match(page, /referrer: "no-referrer"/);
  assert.match(page, /if \(!v\) notFound\(\)/);
  assert.match(page, /@media print\{/);
  assert.match(page, /\.rm-dl\{display:none\}/);
  assert.ok(page.includes('href="/terms-of-service"') && page.includes('href="/refund-policy"'));
  assert.doesNotMatch(page, /revalidate/);
  const button = readFileSync(join(import.meta.dirname, "..", "app/r/[token]/PrintButton.tsx"), "utf8");
  assert.match(button, /^"use client";/);
  assert.match(button, /window\.print\(\)/);
});
