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
import { BOOKS } from "./books.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const requireFromRoot = createRequire(join(root, "package.json"));
const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

/** A .tsx file as a module node can load. Fonts and stylesheets are stand-ins. */
function asModule(file: string): string {
  const resolve = (spec: string): string => {
    if (spec === "next/font/local") return stub('export default () => ({ variable: "face", className: "face" });');
    if (spec.endsWith(".css")) return stub("");
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(root.length + 1)) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(read(file), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q}`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

type OfferProps = { heading?: "h1" | "h2"; time?: string; noReport?: boolean; over?: boolean; light?: boolean; id?: string };
const { default: CallOffer } = (await import(asModule("app/components/CallOffer.tsx"))) as {
  default: FC<OfferProps & { children?: ReactNode }>;
};

const FORM = "[the form]";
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

test("the offer says the owner's words, in his order, with the form before the small print", () => {
  assert.equal(
    words(draw()),
    [
      `${CALL_FEE_TEXT} gets you the 60-minute call and 4 PDF books`,
      "The books explain thyroid. The call explains yours.",
      "1-to-1 call with me",
      "60 minutes, on Google Meet",
      "I read your report with you",
      "You get your Root Cause Map",
      "You know if my coaching fits you",
      "The 4 books, yours to keep",
      ...BOOKS.flatMap((b) => [b.title, b.line]),
      FORM,
      `The books open as soon as you pay. If no time suits you, I return your ${CALL_FEE_TEXT} and the books stay yours.`,
      "3-month coaching is separate.",
    ].join(" "),
  );
});

test("a woman with no report yet reads about tests, not about her report", () => {
  const text = words(draw({ noReport: true }));
  assert.ok(text.includes("I tell you which tests to ask your doctor about"));
  assert.ok(!text.includes("I read your report with you"));
});

test("no pay button any more: only the form is left", () => {
  const html = draw({ over: true, time: "Tue, 5 Jan, 7:00 pm" });
  assert.equal(words(html), FORM);
  assert.doesNotMatch(html, /<svg|<img/);
});

test("on a light page the offer is as dark as anywhere, and once over it leaves no dark ground", () => {
  assert.match(draw({ light: true, over: true }), /<section class="co co-over co-light /);
  assert.match(CSS, /\.co\.co-over\.co-light \{\s*--co-ground: transparent;\s*--co-ink: #241f1a;/);
  assert.equal(CSS.match(/co-light/g)?.length, 1, "no other rule reads it");
});

test("the amount is read from CALL_FEE_TEXT, never typed", () => {
  for (const file of ["app/components/CallOffer.tsx", "app/components/BookCover.tsx"]) {
    assert.ok(!read(file).includes("₹"), `${file} types a price`);
    assert.ok(!new RegExp(`\\b${CALL_FEE}\\b`).test(read(file)), `${file} types the fee`);
  }
});

test("the time she picked stands above the heading, once and masked; without one there is no such line", () => {
  const html = draw({ time: "Tue, 5 Jan, 7:00 pm" });
  assert.ok(words(html).startsWith(`Your call time: Tue, 5 Jan, 7:00 pm ${CALL_FEE_TEXT} gets you`));
  assert.equal(html.split("7:00 pm").length, 2);
  assert.match(html, /<p class="co-time" data-clarity-mask="true">[^/]*7:00 pm/);
  for (const time of [undefined, ""]) assert.doesNotMatch(draw({ time }), /co-time|Your call time/);
});

test("the title is an h2, or the h1 of a page that has no other", () => {
  assert.match(draw(), /<h2 class="co-title">/);
  assert.doesNotMatch(draw(), /<h1/);
  assert.equal(draw({ heading: "h1" }).match(/<h1 class="co-title">/g)?.length, 1);
});

test("words with a number and a hyphen are not cut at the end of a line", () => {
  const html = draw();
  for (const w of ["60-minute", "4 PDF", "2-minute"]) assert.ok(html.includes(`<span class="co-keep">${w}</span>`), w);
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

test("the pictures are 92px wide in the offer and 132px after payment, and only these two components load them", () => {
  assert.match(CSS, /\.co-books \.cvr \{\s*flex: none;\s*width: 92px;\s*height: auto;\s*\}/);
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
