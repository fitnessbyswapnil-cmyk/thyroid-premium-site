/**
 * "Can invest: …" on the owner's desk (28-Dec-2026, his words: show her range
 * on my desk).
 *
 * Her card (app/admin/JourneyCard.tsx, on Today and Pipeline) and her row in
 * Aaj's Calls (app/admin/Aaj.tsx) are RENDERED here, as lib/score-screen.test.ts
 * does, from a card lib/next-action builds. The line is her own answer, word
 * for word, whichever quiz she took; a woman who gave none has no line.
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
const { Calls } = (await import(
  asModule("app/admin/Aaj.tsx", (source) => {
    assert.match(source, /\nfunction Calls\(/, "Aaj's Calls list was not found; rewrite this, do not delete it");
    return `${source}\nexport { Calls };\n`;
  })
)) as { Calls: FC<Record<string, unknown>> };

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
