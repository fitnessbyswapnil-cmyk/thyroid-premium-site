/**
 * The 60-minute call has a fee (CALL_FEE in app/lib/pricing.ts). Nothing a
 * /decode visitor reads, on the pages or on WhatsApp, calls the call, the
 * session or the consultation free, and the amount is typed in one file only.
 *
 * The code is parsed, not searched as raw text: only words that reach a reader
 * are checked (text on the page, attributes such as alt, and strings), so
 * comments, imports, class names, addresses and logs are left out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import { CALL_FEE, CALL_FEE_TEXT } from "../app/lib/pricing.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Every source file under a folder, sub-folders included, tests left out. */
const sourcesUnder = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "test-support" ? [] : sourcesUnder(p);
    return /\.(tsx?|mjs|js|gs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });

const parse = (source: string) => ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const parseFile = (p: string) =>
  p.endsWith(".tsx") ? parse(read(p)) : ts.createSourceFile("x.ts", read(p), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const squash = (s: string) => s.replace(/&nbsp;|\u2060/g, " ").replace(/&middot;/g, "·").replace(/\s+/g, " ").trim();
/** An address, a class name or an id: nobody reads it as words. */
const isCode = (s: string) => !/\s/.test(s) && /[/_:?=&-]/.test(s);
/** A string or a template as text, with "…" for each value put into it. */
const textOf = (n: ts.Node): string | null =>
  ts.isStringLiteralLike(n)
    ? n.text
    : ts.isTemplateExpression(n)
      ? n.head.text + n.templateSpans.map((s) => `…${s.literal.text}`).join("")
      : null;

/** The words a source file puts in front of a reader. */
function wordsIn(tree: ts.SourceFile): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const said = squash(s);
    if (said && !isCode(said)) out.add(said);
  };
  // One element's words in one piece, so a tag in the middle hides nothing.
  const inside = (n: ts.JsxElement | ts.JsxFragment): string =>
    n.children
      .map((c) => {
        if (ts.isJsxText(c)) return c.text;
        if (ts.isJsxElement(c) || ts.isJsxFragment(c)) return inside(c);
        return ts.isJsxExpression(c) && c.expression ? (textOf(c.expression) ?? "…") : "";
      })
      .join("");
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isJsxAttribute(n) && /^(className|href|src|id|name|style|key|data-.+)$/.test(n.name.getText(tree))) return;
    if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText(tree))) return;
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) add(inside(n));
    const said = textOf(n);
    if (said !== null) add(said);
    ts.forEachChild(n, visit);
  };
  visit(tree);
  return [...out];
}

// The words that may stay, each about something other than the price of the call.
const ALLOWED = [
  /^You only want a free consultation or a diet chart$/, // "This is not for you if"
  /\b(?:are|is) (?:also |still )?free for \d+ minutes\b/gi, // someone at home has the time
  /\bfree times?\b/gi, // a time in his calendar
  /\bfree help\b/gi, // a client's story, for a woman who is not offered a call
  /\bfree t[34]\b/gi, // a blood test
  /^\[free nudge\]$/, // the mark on a logged message, in his own inbox
];
const SAYS_FREE = /\bfree\b|\bno card\b|\bnothing to pay\b|\bno (?:cost|charge)\b|\bcosts? nothing\b|\bcomplimentary\b|₹\s*0\b/i;
const saysFree = (said: string) => SAYS_FREE.test(ALLOWED.reduce((s, ok) => s.replace(ok, " "), said));

/** Each line that says free, once: the shortest piece that holds it. */
const freeLines = (words: string[]) => {
  const bad = words.filter(saysFree);
  return bad.filter((w) => !bad.some((other) => other !== w && w.includes(other)));
};

const PAGES = ["app/decode", "app/schedule", "app/session-booked", "app/booking-confirmed", "app/payment-success"];
const PAGE_FILES = [...PAGES.flatMap(sourcesUnder), "app/components/legal/LegalFooter.tsx"];
const MESSAGE_FILES = [
  "lib/whatsapp.ts",
  "lib/reminder-plan.ts",
  "lib/draft-message.ts",
  "lib/waiting-nudge.ts",
  "lib/next-action.ts",
  "lib/pay-link-reply.ts",
  "lib/pay-step.ts",
  "lib/session-booked-view.ts",
];

test("no page from /decode to the booked call says the call is free", () => {
  for (const must of [
    "app/decode/page.tsx",
    "app/decode/layout.tsx",
    "app/decode/DecodeQuiz.tsx",
    "app/decode/quiz/page.tsx",
    "app/schedule/ScheduleClient.tsx",
    "app/session-booked/page.tsx",
    "app/booking-confirmed/page.tsx",
    "app/payment-success/page.tsx",
  ]) {
    assert.ok(PAGE_FILES.includes(must), `${must} must be read`);
  }
  assert.deepEqual(PAGE_FILES.flatMap((f) => freeLines(wordsIn(parseFile(f))).map((w) => `${f}: ${w}`)), []);
});

test("those pages draw no shared section that says free", () => {
  // The homepage keeps its own words, so a section it shares is held here by
  // where it is drawn. Data taken from its file (a named import) is fine.
  const sections = sourcesUnder("app/components").filter((f) => f.endsWith(".tsx") && freeLines(wordsIn(parseFile(f))).length > 0);
  assert.ok(sections.includes("app/components/CallAgenda.tsx"), "the check finds the homepage's own sections");
  for (const f of PAGE_FILES) {
    for (const section of sections) {
      const drawn = new RegExp(`(?:import\\s+(?!type\\b)\\w+[^;]*?from\\s*|import\\(\\s*)["'][^"']*/${basename(section, ".tsx")}["']`);
      assert.doesNotMatch(read(f), drawn, `${f} draws ${section}`);
    }
  }
});

test("no message or screen text kept in lib says the call is free", () => {
  assert.deepEqual(MESSAGE_FILES.flatMap((f) => freeLines(wordsIn(parseFile(f))).map((w) => `${f}: ${w}`)), []);
});

test("no template document of a message still sent says the call is free", () => {
  const docs = ["docs/templates", "docs/templates/approved"].flatMap((dir) =>
    readdirSync(join(root, dir)).filter((f) => f.endsWith(".md")).map((f) => `${dir}/${f}`),
  );
  assert.ok(docs.length > 10, "the documents were read");
  // The message itself: the exact body and the filled-in sample.
  const message = (doc: string) => [
    ...[...doc.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]),
    [...doc.matchAll(/^> ?(.*)$/gm)].map((m) => m[1]).join(" "),
  ];
  assert.deepEqual(docs.flatMap((f) => freeLines(message(read(f)).map(squash)).map((w) => `${f}: ${w}`)), []);
});

test("the amount is typed in app/lib/pricing.ts and nowhere else in the code", () => {
  assert.equal(CALL_FEE, 199);
  assert.equal(CALL_FEE_TEXT, "₹199");
  const AMOUNT = /(?<![\d.,])199(?![\d]|[.,]\d)/;
  const typed = (tree: ts.SourceFile) => {
    let found = false;
    const visit = (n: ts.Node): void => {
      if (ts.isNumericLiteral(n) || ts.isJsxText(n) || ts.isStringLiteralLike(n)) found ||= AMOUNT.test(n.text);
      if (ts.isTemplateExpression(n)) found ||= AMOUNT.test(textOf(n) ?? "");
      ts.forEachChild(n, visit);
    };
    visit(tree);
    return found;
  };
  // A dated Terms or refund text states the amount she accepted, so it is a
  // document here; lib/legal/legal.test.ts holds it equal to CALL_FEE.
  const LEGAL_TEXT = /^lib\/legal\/(?:terms|refund)-v\d+-\d+\.ts$/;
  const files = [...sourcesUnder("app"), ...sourcesUnder("lib"), ...sourcesUnder("scripts"), "custom-worker.js"].filter((f) => !LEGAL_TEXT.test(f));
  assert.deepEqual(files.filter((f) => AMOUNT.test(read(f)) && typed(parseFile(f))), ["app/lib/pricing.ts"]);
  // The check itself, both ways.
  for (const bad of ["const fee = 199;", "<p>Pay ₹199 now</p>", 'const t = "&#8377;199";', "const t = `Pay ₹199, ${name}`;", "pay(199.00)"]) {
    assert.ok(typed(parse(bad)), bad);
  }
  for (const fine of ["// the ₹199 call\nconst a = 1;", "const n = 1990;", 'const s = "1,199 women";', "const p = 2.199;"]) {
    assert.ok(!typed(parse(fine)), fine);
  }
});

test("the reader of words tells a free call from the words that may stay", () => {
  const lines = (source: string) => freeLines(wordsIn(parse(source)));
  for (const bad of [
    "<p>Book your <strong>free</strong> call</p>",
    "<img alt='Free session' />",
    '<Card ctaLabel="Book my free session" />',
    'const q = { a: "The first 60-minute call is free." };',
    "const m = `Hi ${name}, a reminder of your free call.`;",
    "<span>Free</span>",
    "<p>One to one. No card.</p>",
    "<div aria-label='Free call times' />",
  ]) {
    assert.equal(lines(bad).length, 1, bad);
  }
  for (const fine of [
    "// the free call\n<p>Book your call</p>",
    "<p>{/* free call */}Book your call</p>",
    'const a = ["You only want a free consultation or a diet chart"];',
    "<p>Pick a slot when they are also free for 15 minutes.</p>",
    "<p>No free time today</p>",
    'fetch("/api/free-times");',
    '<p className="free call">Hello</p>',
    'console.error("the free call", e);',
    "<p>I rebuild it with you at no extra cost.</p>",
  ]) {
    assert.deepEqual(lines(fine), [], fine);
  }
});
