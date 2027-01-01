/**
 * The call offer (app/components/CallOffer.tsx) and the 4 book covers
 * (BookCover.tsx), RENDERED and read: the owner's words, their order, the
 * amount taken from CALL_FEE_TEXT, each book named once for a screen reader, the
 * pictures of the books, and a stylesheet that stands on its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CALL_FEE, CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { BOOKS, type BookKey } from "./books.ts";
import { HER_QUESTIONS } from "./her-question.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const requireFromRoot = createRequire(join(root, "package.json"));
const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

/** A .tsx file as a module node can load. Fonts and stylesheets are stand-ins, and so is the price when `fee` is given. */
function asModule(file: string, fee?: string): string {
  const resolve = (spec: string): string => {
    if (spec === "next/font/local") return stub('export default () => ({ variable: "face", className: "face" });');
    if (spec.endsWith(".css")) return stub("");
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    if (fee && /\/lib\/pricing$/.test(spec)) return stub(`export const CALL_FEE_TEXT = ${JSON.stringify(fee)};`);
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(root.length + 1), fee) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(read(file), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q}`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

type OfferProps = {
  heading?: "h1" | "h2"; step?: boolean; time?: string; onChange?: () => void; question?: string; first?: BookKey; books?: boolean;
  noReport?: boolean; over?: boolean; light?: boolean; id?: string;
};
const { default: CallOffer } = (await import(asModule("app/components/CallOffer.tsx"))) as {
  default: FC<OfferProps & { children?: ReactNode }>;
};

const FORM = "[the form]";
const TIME = "Tuesday, 5 January, 7:00 PM";
const ASK = HER_QUESTIONS[0].ask;
const PICKED: OfferProps = { heading: "h1", step: true, time: TIME, onChange: () => {}, question: ASK, first: "stuck" };
const CALL = [
  "1-to-1 call with me",
  "60 minutes, on Google Meet",
  "I read your report with you",
  "You get your Root Cause Map",
  "You know if my coaching fits you",
];
const LAST = "After the call, you decide. The 3-month coaching is separate.";
const draw = (props: OfferProps = {}) => renderToStaticMarkup(createElement(CallOffer, props, FORM));
/** The words on the page. */
const words = (html: string) =>
  html.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The tags of the book pictures, in order. */
const pictures = (html: string) => html.match(/<img[^>]*src="\/books\/[^>]*>/g) ?? [];
/** Width and height from the header of a webp file: one with a clear background (VP8X), or a plain one (VP8). */
const webpSize = (file: string) => {
  const b = readFileSync(join(root, file));
  return b.toString("latin1", 12, 16) === "VP8X"
    ? [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]
    : [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
};

const CSS = read("app/decode/premium/call-offer.css").replace(/\/\*[\s\S]*?\*\//g, "");

test("with a time: step, time, question, call, books, form, small print, last line", () => {
  const book = (key: BookKey) => { const b = BOOKS.find((x) => x.key === key)!; return [b.title, b.line]; };
  assert.equal(
    words(draw(PICKED)),
    [
      "Step 3 of 3",
      TIME,
      "Change",
      "This time is yours once you pay.",
      "We start with your question:",
      ASK,
      ...CALL,
      "The 4 books, yours to keep",
      "Start with this one tonight",
      ...book("stuck"),
      ...book("report"),
      ...book("kitchen"),
      ...book("diary"),
      FORM,
      "The PDF books open as soon as you pay.",
      LAST,
    ].join(" "),
  );
  const html = draw(PICKED);
  assert.ok(html.indexOf("co-points") < html.indexOf('class="co-stage"'), "the picture stands after the call");
  assert.ok(html.indexOf('class="co-stage"') < html.indexOf("The 4 books, yours to keep"));
});

test("without a time the old title stands on top, and the fee comes back if no time suits her", () => {
  assert.equal(
    words(draw()),
    [
      `${CALL_FEE_TEXT} gets you the 60-minute call and 4 PDF books`,
      "The books explain thyroid. The call explains yours.",
      ...CALL,
      "The 4 books, yours to keep",
      ...BOOKS.flatMap((b) => [b.title, b.line]),
      FORM,
      `The PDF books open as soon as you pay. If no time suits you, I return your ${CALL_FEE_TEXT} and the books stay yours.`,
      LAST,
    ].join(" "),
  );
  assert.ok(words(draw({ question: ASK })).includes(`The call explains yours. We start with your question: ${ASK} 1-to-1 call`));
});

test("books off: no picture of them, no list and no word about them", () => {
  for (const time of [undefined, TIME]) {
    const html = draw({ ...PICKED, time, books: false });
    assert.doesNotMatch(words(html), /book(?! my)|PDF|tonight/i);
    assert.deepEqual(pictures(html), []);
    assert.ok(words(html).endsWith(LAST));
  }
  assert.equal(
    words(draw({ books: false })),
    ["Your 60-minute call with me", ...CALL, FORM, `If no time suits you, I return your ${CALL_FEE_TEXT}.`, LAST].join(" "),
  );
  assert.ok(words(draw({ ...PICKED, books: false })).endsWith(`${FORM} ${LAST}`));
});

test("the book that fits her question stands first and alone has the mark", () => {
  for (const { book } of HER_QUESTIONS) {
    const html = draw({ first: book });
    const files = pictures(html).slice(1).map((tag) => tag.match(/src="([^"]+)"/)?.[1]);
    assert.equal(new Set(files).size, BOOKS.length, "each book once");
    assert.equal(html.split("Start with this one tonight").length, 2);
    assert.ok(words(html).includes(`Start with this one tonight ${BOOKS.find((b) => b.key === book)!.title}`));
    assert.match(html, /<ul class="co-books"><li><img[^>]*><div><p class="co-first">/);
  }
  assert.doesNotMatch(draw(), /co-first|tonight/);
});

test("a woman with no report yet reads about tests, not about her report", () => {
  const text = words(draw({ noReport: true }));
  assert.ok(text.includes("I tell you which tests to ask your doctor about"));
  assert.ok(!text.includes("I read your report with you"));
});

test("no pay button any more: only the form is left", () => {
  const html = draw({ ...PICKED, over: true });
  assert.equal(words(html), FORM);
  assert.doesNotMatch(html, /<svg|<img/);
});

test("on a light page the offer is as dark as anywhere, and once over it leaves no dark ground", () => {
  assert.match(draw({ light: true, over: true }), /<section class="co co-over co-light /);
  assert.match(CSS, /\.co\.co-over\.co-light \{\s*--co-ground: transparent;\s*--co-ink: #241f1a;/);
  assert.equal(CSS.match(/co-light/g)?.length, 1, "no other rule reads it");
});

test("the amount is read from CALL_FEE_TEXT, never typed", async () => {
  for (const file of ["app/components/CallOffer.tsx", "app/components/BookCover.tsx"]) {
    assert.ok(!read(file).includes("₹"), `${file} types a price`);
    assert.doesNotMatch(read(file), /\b199\b/, `${file} types the fee`);
  }
  // With another price, every amount she reads is that price and no other word moves.
  const OTHER = "₹4321";
  const { default: Other } = (await import(asModule("app/components/CallOffer.tsx", OTHER))) as { default: typeof CallOffer };
  for (const props of [{}, { books: false }, { noReport: true }, { question: ASK }, PICKED, { ...PICKED, books: false }]) {
    const now = words(draw(props));
    assert.equal(words(renderToStaticMarkup(createElement(Other, props, FORM))), now.replaceAll(CALL_FEE_TEXT, OTHER));
    // The fee as a bare number. "1-to-1" is the name of the call.
    const rest = now.replaceAll(CALL_FEE_TEXT, "").replaceAll("1-to-1", "");
    assert.doesNotMatch(rest, new RegExp(`\\b${CALL_FEE}\\b`));
  }
});

test("her time is the heading of the page, once and masked, and her question is masked too", () => {
  const html = draw(PICKED);
  assert.match(html, /<h1 class="co-clock" data-clarity-mask="true">.*7:00 PM.*<\/h1>/);
  assert.equal(html.split("7:00 PM").length, 2);
  assert.equal(html.match(/<h1/g)?.length, 1);
  assert.match(html, /<p class="co-question" data-clarity-mask="true">Why does my weight/);
  for (const time of [undefined, ""]) assert.doesNotMatch(draw({ ...PICKED, time }), /co-time|This time is yours|Change/);
  assert.doesNotMatch(draw({ time: TIME }), /co-step|co-ask|<button/);
});

test("Change is a real button, looks like a link and is tall enough to tap", () => {
  const button = draw(PICKED).match(/<button[^>]*>/)?.[0] ?? "";
  assert.match(button, /type="button"/);
  assert.match(button, /text-decoration:underline/);
  assert.match(CSS, /\.co-change \{[^}]*min-height: 44px;/);
});

test("the title is an h2, or the h1 of a page that has no other", () => {
  assert.match(draw(), /<h2 class="co-title">/);
  assert.doesNotMatch(draw(), /<h1/);
  assert.equal(draw({ heading: "h1" }).match(/<h1 class="co-title">/g)?.length, 1);
});

test("words with a number and a hyphen are not cut at the end of a line", () => {
  const html = draw();
  for (const w of ["60-minute", "4 PDF", "2-minute", "3-month"]) assert.ok(html.includes(`<span class="co-keep">${w}</span>`), w);
});

test("each book is named once: the pictures say nothing to a screen reader", () => {
  const html = draw({ id: "next-step" });
  assert.match(html, /<section[^>]*id="next-step"/);
  assert.doesNotMatch(html, /aria-label|role="img"|<svg/);
  const books = pictures(html);
  assert.equal(books.length, 1 + BOOKS.length);
  for (const tag of books) assert.match(tag, /alt=""/);
});

test("each book shows its own picture, at the file's real size", () => {
  const FILES: Record<string, string> = {
    report: "book-read-your-thyroid-report.webp",
    stuck: "book-why-your-weight-is-stuck.webp",
    kitchen: "book-roti-rice-and-thyroid.webp",
    diary: "book-7-day-energy-diary.webp",
  };
  const [set = "", ...covers] = pictures(draw());
  assert.match(set, /class="co-stage" src="\/books\/books-set\.webp"/);
  assert.deepEqual(covers.map((tag) => tag.match(/src="\/books\/([^"]+)"/)?.[1]), BOOKS.map((b) => FILES[b.key]));
  for (const tag of [set, ...covers]) {
    const said = [Number(tag.match(/width="(\d+)"/)?.[1]), Number(tag.match(/height="(\d+)"/)?.[1])];
    assert.deepEqual(said, webpSize(`public${tag.match(/src="([^"]+)"/)?.[1]}`), tag);
  }
});

test("the pictures are 92px wide in the offer, 72px beside the form on a computer and 132px after payment, and only these two components load them", () => {
  assert.match(CSS, /\.co-books \.cvr \{\s*flex: none;\s*width: 92px;\s*height: auto;\s*\}/);
  assert.match(CSS, /\.co-books \.cvr \{\s*width: 72px;\s*\}/);
  assert.match(read("app/components/book-shelf.css"), /\.shelf \.cvr \{\s*width: 132px;\s*height: auto;\s*\}/);
  const files = readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|css)$/.test(f));
  assert.deepEqual(
    files.filter((f) => /\/books\/[\w-]+\.webp/.test(read(`app/${f}`))).sort(),
    ["components/BookCover.tsx", "components/CallOffer.tsx"],
  );
});

test("his photo is a file that exists, with its size given", () => {
  const img = draw().match(/<img class="co-photo"[^>]*>/)?.[0] ?? "";
  assert.match(img, /width="64"/);
  assert.match(img, /height="64"/);
  assert.ok(existsSync(join(root, "public", img.match(/src="([^"]+)"/)?.[1] ?? "missing")));
});

test("the stylesheet stands on its own, and its yellow is only the pay button's", () => {
  assert.ok(!/var\(--(n|dp)-/.test(CSS), "it reads a colour that only /decode sets");
  for (const [, selector] of CSS.replace(/@font-face\s*\{[^}]*\}/g, "").matchAll(/([^{};]+)\{/g)) {
    if (selector.trim().startsWith("@media")) continue;
    for (const part of selector.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^\.co\b/, `not scoped: ${part.trim()}`);
  }
  assert.equal(CSS.match(/#ffd75e/gi)?.length, 1);
  assert.match(CSS, /--pay-bg:\s*#ffd75e/);
  for (const [, px] of CSS.matchAll(/font-size:\s*(\d+)px/g)) assert.ok(Number(px) >= 15, `${px}px is too small`);
});
