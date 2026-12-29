/**
 * "Can invest: …" on the owner's desk (28-Dec-2026, his words: show her range
 * on my desk).
 *
 * Her card (app/admin/JourneyCard.tsx, on Today and Pipeline) and her row in
 * Aaj's Calls (app/admin/Aaj.tsx) are RENDERED here, as lib/score-screen.test.ts
 * does, from a card lib/next-action builds. The line is her own answer, word
 * for word, whichever quiz she took; a woman who gave none has no line.
 *
 * The call fee is drawn here too: its cards, and on a call the fee behind it
 * with her quiz score and answers.
 *
 * Every name and number here is made up. Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { ANSWER_LABELS } from "./duet-desk.ts";
import type { LeadAnswers } from "./lead-score-100.ts";
import { buildCard, type CardFacts, type ClientCard } from "./next-action.ts";
import type { FeeDeskCard } from "./fee-desk.ts";
import { LIGHT } from "../app/admin/tokens.ts";

const root = join(import.meta.dirname, "..");

// ── Drawing the two screens ─────────────────────────────────────────────────

/** An app/ file as a module node can load, with the app/ files it imports. lib/ files load as they are. */
function asModule(file: string, change: (source: string) => string = (source) => source): string {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    const path = found.slice(root.length + 1);
    return path.startsWith("app/") ? asModule(path) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(change(readFileSync(join(root, file), "utf8")), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q};`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

const { default: JourneyCard } = (await import(asModule("app/admin/JourneyCard.tsx"))) as { default: FC<Record<string, unknown>> };
const { Calls, Needs } = (await import(
  asModule("app/admin/Aaj.tsx", (source) => {
    assert.match(source, /\nfunction Calls\(/, "Aaj's Calls list was not found; rewrite this, do not delete it");
    assert.match(source, /\nfunction Needs\(/, "Aaj's Needs list was not found; rewrite this, do not delete it");
    return `${source}\nexport { Calls, Needs };\n`;
  })
)) as { Calls: FC<Record<string, unknown>>; Needs: FC<Record<string, unknown>> };
const { FeeCards } = (await import(asModule("app/admin/CallFee.tsx"))) as { FeeCards: FC<Record<string, unknown>> };

// Mon 28 Dec 2026, 14:00 IST; her call is at 6 pm.
const NOW = Date.parse("2026-12-28T08:30:00Z");
const CALL_AT = "2026-12-28T12:30:00.000Z";

/** A woman with a call today, and the answers on her sheet row. */
function cardWith(answers: LeadAnswers | null): ClientCard {
  const facts: CardFacts = {
    key: "p:9999900001", name: "Test Lead", phone: "9999900001", email: "test.lead@example.com",
    stage: "booked", reached: {}, firstLeadAt: "2026-12-27T08:30:00.000Z",
    booking: { uid: "bk_test_0001", startAt: CALL_AT, createdAt: "2026-12-27T08:40:00.000Z", cancelled: false },
    call: null, won: false, agreedButUnpaid: false, report: null, marks: {},
    inbox: { lastIn: 0, lastOut: 0, lastManualOut: 0, lastFailed: 0, lastReminder: 0 },
    action: null, queueIndex: -1, draft: null, payLink: null, templates: { followups: false, reminder: false }, paidAsk: null, badge: null, answers,
  };
  return buildCard(facts, NOW);
}

const SCREENS: [string, (card: ClientCard) => string][] = [
  ["her card", (card) => renderToStaticMarkup(createElement(JourneyCard, { t: LIGHT, ink: LIGHT, card, hooks: { adminKey: "test-key", onChanged() {} }, nowMs: NOW }))],
  ["her row in Aaj's Calls", (card) => renderToStaticMarkup(createElement(Calls, { t: LIGHT, calls: [card], nowMs: NOW }))],
];

/** Every piece of text on the screen, in order. */
const texts = (html: string) =>
  html.replace(/<[^>]+>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split("\n").map((s) => s.trim()).filter(Boolean);
const moneyLines = (html: string) => texts(html).filter((s) => /invest/i.test(s));

// ── What he sees ────────────────────────────────────────────────────────────

const OLD_ANSWERS = [BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS, "I can invest ₹30,000", "I'll decide on the call"];

for (const [where, draw] of SCREENS) {
  test(`${where}: her money answer is one line, word for word, new and old alike`, () => {
    assert.equal(BUDGET_RANGES.length, 3);
    for (const budget of [...BUDGET_ANSWERS, ...OLD_ANSWERS]) {
      const html = draw(cardWith({ budget }));
      assert.ok(texts(html).includes("Test Lead"), "the screen was not drawn");
      assert.deepEqual(moneyLines(html), [`Can invest: ${budget}`]);
    }
  });

  test(`${where}: nothing when she gave no money answer`, () => {
    for (const answers of [null, {}, { budget: "" }, { timing: "This week", city: "Pune" }]) {
      const html = draw(cardWith(answers));
      assert.ok(texts(html).includes("Test Lead"), "the screen was not drawn");
      assert.deepEqual(moneyLines(html), []);
    }
  });
}

test("the desk and the Duet page use the same words for it", () => {
  assert.equal(new Map(ANSWER_LABELS).get("budget"), "Can invest");
});

// ── The call fee ────────────────────────────────────────────────────────────

const HOOKS = { adminKey: "test-key", onChanged() {} };
const drawCard = (card: ClientCard, nowMs = NOW) => renderToStaticMarkup(createElement(JourneyCard, { t: LIGHT, ink: LIGHT, card, hooks: HOOKS, nowMs }));
const buttons = (html: string) => [...html.matchAll(/<(button|a)\b[\s\S]*?<\/\1>/g)].map((m) => texts(m[0]).join(" "));
const PAID = { kind: "paid", text: "Call fee: paid \u20b9199" } as const;

for (const [where, draw] of SCREENS) {
  test(`${where}: before the call it shows the fee, her quiz score and her answers`, () => {
    const html = draw({ ...cardWith({ timing: "This week", city: "Pune", budget: BUDGET_TWO_PARTS }), thyroidScore: 72, fee: PAID });
    const seen = texts(html);
    for (const line of [PAID.text, "Quiz score: 72 of 100", "Her quiz answers", "This week", "Pune"]) assert.ok(seen.includes(line), `${line} in ${seen.join(" | ")}`);
  });

  test(`${where}: with none of them on record, no line and no box`, () => {
    const html = draw(cardWith(null));
    assert.doesNotMatch(html, /Call fee|Quiz score|Her quiz answers|<details/);
  });
}

/** One card as lib/fee-desk makes it. */
const FEE_CARD: FeeDeskCard = {
  key: "fee:fee_test_1:no_time_suits", kind: "no_time_suits", name: "Test Woman", phone: "9000000001", leadId: "dq_1766900000000_aaaaaa",
  orderId: "fee_test_1", title: "No open time suits her", why: "She paid and no time suits her.", note: "Make the refund in Cashfree, order fee_test_1.",
  wa: "https://wa.me/919000000001", at: "2026-12-28T08:00:00.000Z",
  buttons: [
    { label: "I refunded it", body: { action: "refunded", orderId: "fee_test_1" }, main: true },
    { label: "Done (I added a time)", body: { action: "ack", table: "fee", id: "fee_test_1", kind: "no_time_suits" } },
  ],
};

const FEE_LISTS: [string, (cards: FeeDeskCard[]) => string][] = [
  ["Aaj's Needs you", (cards) => renderToStaticMarkup(createElement(Needs, { t: LIGHT, needs: cards.map((fee) => ({ kind: "fee", key: fee.key, fee })), all: true, setAll() {}, onAnswered() {}, hooks: HOOKS, nowMs: NOW }))],
  ["Today", (cards) => renderToStaticMarkup(createElement(FeeCards, { t: LIGHT, cards, hooks: HOOKS }))],
];
for (const [where, draw] of FEE_LISTS) {
  test(`${where}: a fee card has her name, what happened, the order and its buttons`, () => {
    const html = draw([FEE_CARD]);
    const seen = texts(html);
    for (const line of ["Test Woman: No open time suits her", FEE_CARD.why, FEE_CARD.note]) assert.ok(seen.includes(line), line);
    assert.deepEqual(buttons(html), ["Open WhatsApp", "I refunded it", "Done (I added a time)"]);
    assert.ok(html.includes(`href="${FEE_CARD.wa}"`));
    // No row of hers was found: the card still stands, with no name and no chat.
    const nobody = draw([{ ...FEE_CARD, name: "", phone: "", wa: "" }]);
    assert.ok(texts(nobody).includes("No open time suits her"));
    assert.deepEqual(buttons(nobody), ["I refunded it", "Done (I added a time)"]);
  });
}
test("Today draws nothing when no fee needs him", () => {
  assert.equal(renderToStaticMarkup(createElement(FeeCards, { t: LIGHT, cards: [], hooks: HOOKS })), "");
});

test("her card: Let her book without the fee, for a woman with a lead id and no fee behind a coming call", () => {
  const LABEL = "Let her book without the fee";
  const her = { ...cardWith(null), leadId: "dq_1766900000000_aaaaaa" };
  const has = (card: ClientCard, nowMs?: number) => buttons(drawCard(card, nowMs)).includes(LABEL);
  assert.equal(has(her), true);
  assert.equal(has({ ...her, fee: { kind: "none", text: "Call fee: not paid" } }), true);
  assert.equal(has(cardWith(null)), false, "no lead id");
  assert.equal(has({ ...her, fee: PAID }), false, "her fee covers the call");
  assert.equal(has({ ...her, fee: PAID }, Date.parse(CALL_AT) + 86_400_000), true, "the call is over: her next one can be let in");
});

test("I missed this call: only on a call that is over and has used its fee, on her card and in Needs you", () => {
  const LABEL = "I missed this call";
  const card = { ...cardWith(null), fee: { ...PAID, missedOrderId: "fee_test_1" } };
  const needs = (c: ClientCard) => buttons(renderToStaticMarkup(createElement(Needs, { t: LIGHT, needs: [{ kind: "outcome", key: "outcome:1", card: c }], all: true, setAll() {}, onAnswered() {}, hooks: HOOKS, nowMs: NOW })));
  assert.ok(buttons(drawCard(card)).includes(LABEL));
  assert.deepEqual(needs(card), ["Joined", "No-show", LABEL]);
  assert.ok(!buttons(drawCard({ ...card, fee: PAID })).includes(LABEL));
  assert.deepEqual(needs({ ...card, fee: PAID }), ["Joined", "No-show"]);
});
