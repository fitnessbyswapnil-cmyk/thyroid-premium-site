/**
 * The call offer (app/components/CallOffer.tsx), RENDERED and read: the owner's words, their order, her
 * question only when it is known, no amount of its own, each book named once for a
 * screen reader, the pictures of the books, and a stylesheet that stands on its own.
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

type OfferProps = {
  heading?: "h1" | "h2"; time?: string; asked?: string; first?: BookKey; books?: boolean;
  noReport?: boolean; over?: boolean; light?: boolean; id?: string;
};
const { default: CallOffer } = (await import(asModule("app/components/CallOffer.tsx"))) as {
  default: FC<OfferProps & { children?: ReactNode }>;
};

const FORM = "[the form]";
const TIME = "Tuesday, 5 January, 7:00 PM";
const PICKED: OfferProps = { heading: "h1", time: TIME, first: "back" };
const TITLE = "After this call, you stop guessing.";
const WITH_REPORT = ["A report you cannot read", "You know what your numbers mean"];
const NO_REPORT = ["Not sure which test you need", "You know which tests to ask your doctor about"];
const change = (report = WITH_REPORT) => [
  "Today", "After our call",
  "One more diet to try", "You know what to fix first",
  ...report,
  "Blaming yourself", "You know why it stopped working",
];
const CALL = [
  "60 minutes, 1-to-1 with me",
  "On Google Meet. Your Root Cause Map is yours to keep, even if you never join my coaching.",
];
const NEXT = ["What happens next", "Pay for your call", "Pick your day and time", "We talk for 60 minutes"];
const BOOKS_HEADING = "With your call: 4 PDF books";
/** Over the pay button: the same words beside the 4 covers, small. */
const ROW = BOOKS_HEADING;
const BOOKS_LINE = "They open on your phone. The first one opens when your time is booked. The other 3 open after our call.";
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

test("without a time: the title, today beside after the call, the call, what happens next, the small covers, the form, the books by name", () => {
  assert.equal(
    words(draw()),
    [TITLE, ...change(), ...CALL, ...NEXT, ROW, FORM, BOOKS_HEADING, BOOKS_LINE, ...BOOKS.map((b) => b.title)].join(" "),
  );
});

test("her question is known: word for word and masked, above the heading", () => {
  for (const { ask } of HER_QUESTIONS) {
    const html = draw({ asked: ask });
    assert.ok(words(html).startsWith(`You asked ${ask} ${TITLE} Today`), words(html));
    assert.ok(html.includes(`<p class="co-asked" data-clarity-mask="true">${ask}</p>`), ask);
    assert.equal(html.split(ask).length, 2, "once");
    assert.match(html, /<h2 class="co-title">/);
  }
});

test("her question is not known: the heading stands first, and no question is shown", () => {
  for (const asked of [undefined, ""]) {
    const html = draw({ asked });
    assert.ok(words(html).startsWith(`${TITLE} Today`), words(html));
    assert.doesNotMatch(html, /You asked|co-asked|data-clarity-mask/);
    for (const { ask } of HER_QUESTIONS) assert.ok(!html.includes(ask), ask);
  }
});

test("today beside after the call: a real table with two column heads and three rows", () => {
  for (const noReport of [false, true]) {
    const html = draw({ noReport });
    assert.equal(html.match(/<table/g)?.length, 1);
    const [, head = "", body = ""] = html.match(/<table[^>]*><thead>(.*)<\/thead><tbody>(.*)<\/tbody><\/table>/) ?? [];
    assert.equal(head, '<tr><th scope="col">Today</th><th scope="col">After our call</th></tr>');
    const rows = [...body.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<td>(.*?)<\/td>/g)].map(([, cell]) => cell));
    assert.deepEqual(rows, [
      ["One more diet to try", "You know what to fix first"],
      noReport ? NO_REPORT : WITH_REPORT,
      ["Blaming yourself", "You know why it stopped working"],
    ]);
  }
});

test("the pay button stands between the small covers and the books in full: head, table, photo, what happens next, covers, form, books", () => {
  for (const props of [{}, { asked: HER_QUESTIONS[0].ask }, { noReport: true }]) {
    const html = draw(props);
    const at = ['class="co-head"', "<table", 'class="co-photo"', NEXT[0], 'class="co-row"', FORM, `>${BOOKS_HEADING}`, 'class="co-stage"', BOOKS[0].title].map((part) => html.indexOf(part));
    assert.ok(!at.includes(-1), String(at));
    assert.deepEqual(at, [...at].sort((a, b) => a - b));
  }
});

test("what happens next: three numbered steps, and none once her time is kept or nothing is offered", () => {
  assert.match(draw(), /<h3 class="co-sub">What happens next<\/h3><ol role="list"><li>Pay for your call<\/li><li>Pick your day and time<\/li><li>We talk for 60 minutes<\/li><\/ol>/);
  for (const props of [PICKED, { ...PICKED, books: false }, { over: true }]) assert.ok(!words(draw(props)).includes(NEXT[0]));
});

test("with a time the server keeps for her: that time in place of her question and the title", () => {
  const all = [
    TIME, "This time is yours once you pay.", ...change(), ...CALL, ROW, FORM, BOOKS_HEADING, BOOKS_LINE,
    "Before Your Weight Comes Back Again", "I Eat So Little. Nobody Believes Me.", "How Many More Mondays?", "Report Says Normal. Body Says No.",
  ].join(" ");
  for (const asked of [undefined, HER_QUESTIONS[0].ask]) assert.equal(words(draw({ ...PICKED, asked })), all);
});

test("books off: no picture of them, no list and no word about them", () => {
  for (const time of [undefined, TIME]) {
    const html = draw({ ...PICKED, time, books: false });
    assert.doesNotMatch(words(html), /book|PDF/i);
    assert.deepEqual(pictures(html), []);
  }
  assert.equal(
    words(draw({ books: false })),
    [TITLE, ...change(), ...CALL, ...NEXT, FORM].join(" "),
  );
});

test("the book that fits her question stands first, and each is there once", () => {
  for (const { key, title } of BOOKS) {
    const text = words(draw({ first: key }));
    assert.ok(text.includes(`${BOOKS_HEADING} ${BOOKS_LINE} ${title}`));
    for (const b of BOOKS) assert.equal(text.split(b.title).length, 2, b.title);
  }
});

test("a woman with no report yet reads about tests, not about her report", () => {
  const text = words(draw({ noReport: true }));
  assert.ok(text.includes(change(NO_REPORT).join(" ")), text);
  for (const cell of WITH_REPORT) assert.ok(!text.includes(cell), cell);
  for (const cell of NO_REPORT) assert.ok(!words(draw()).includes(cell), cell);
});

test("no pay button any more: only the form is left", () => {
  const html = draw({ ...PICKED, over: true });
  assert.equal(words(html), FORM);
  assert.doesNotMatch(html, /<svg|<img|<table/);
});

test("one dark look on every page: there is no light offer, and once over it keeps its colours", () => {
  assert.match(draw({ over: true }), /<section class="co co-over /);
  assert.match(CSS, /--co-ground: #0b0b0c;/);
  assert.doesNotMatch(CSS + read("app/components/CallOffer.tsx"), /co-light|\blight\b/);
});

test("the offer names no amount, typed or read: the pay step says it", () => {
  for (const file of ["app/components/CallOffer.tsx", "app/components/BookCover.tsx"]) {
    assert.ok(!read(file).includes("₹"), `${file} types a price`);
    assert.doesNotMatch(read(file), /\b199\b/, `${file} types the fee`);
  }
  assert.doesNotMatch(read("app/components/CallOffer.tsx"), /CALL_FEE|lib\/pricing/);
  for (const props of [{}, { books: false }, { noReport: true }, { asked: HER_QUESTIONS[0].ask }, PICKED, { ...PICKED, books: false }]) {
    const now = words(draw(props));
    assert.ok(!now.includes("₹") && !now.includes(CALL_FEE_TEXT), now);
    // The fee as a bare number. "1-to-1" is the name of the call.
    assert.doesNotMatch(now.replaceAll("1-to-1", ""), new RegExp(`\\b${CALL_FEE}\\b`));
  }
});

test("her time is the heading of the page, once and masked", () => {
  const html = draw(PICKED);
  assert.match(html, /<h1 class="co-clock" data-clarity-mask="true">.*7:00 PM.*<\/h1>/);
  assert.equal(html.split("7:00 PM").length, 2);
  assert.equal(html.match(/<h1/g)?.length, 1);
  for (const time of [undefined, ""]) assert.doesNotMatch(draw({ ...PICKED, time }), /co-time|This time is yours/);
  assert.doesNotMatch(draw({ time: TIME }), /<button/);
});

test("the title is an h2, or the h1 of a page that has no other", () => {
  assert.match(draw(), /<h2 class="co-title">/);
  assert.doesNotMatch(draw(), /<h1/);
  assert.equal(draw({ heading: "h1" }).match(/<h1 class="co-title">/g)?.length, 1);
});

test("words with a number and a hyphen are not cut at the end of a line", () => {
  const html = draw();
  assert.ok(html.includes('<span class="co-keep">1-to-1</span>'));
  for (const part of ["Tuesday,", "5 January,", "7:00 PM"]) assert.ok(draw(PICKED).includes(`<span class="co-keep">${part}</span>`), part);
});

test("under the button the books are one picture at the file's real size, and it says nothing to a screen reader", () => {
  const html = draw({ id: "next-step" });
  assert.match(html, /<section[^>]*id="next-step"/);
  assert.doesNotMatch(html, /aria-label|role="img"|<svg/);
  const set = pictures(html).at(-1) ?? "";
  assert.equal(pictures(html).length, BOOKS.length + 1);
  assert.match(set, /class="co-stage" src="\/books\/books-set\.webp"/);
  assert.match(set, /alt=""/);
  const said = [Number(set.match(/width="(\d+)"/)?.[1]), Number(set.match(/height="(\d+)"/)?.[1])];
  assert.deepEqual(said, webpSize("public/books/books-set.webp"));
});

test("over the button: the 4 covers small, her book first, without a word for a screen reader, and hidden beside the books on desktop", () => {
  for (const { key, title } of BOOKS) {
    const row = draw({ first: key }).match(/<div class="co-covers">(.*?)<\/div>/)?.[1] ?? "";
    const covers = row.match(/<img class="cvr"[^>]*>/g) ?? [];
    assert.equal(covers.length, 4);
    assert.ok(covers.every((c) => c.includes('alt=""')));
    assert.equal(new Set(covers).size, 4);
    const file = covers[0]?.match(/\/books\/book-([\w-]+)\.webp/)?.[1] ?? "missing";
    assert.ok(title.toLowerCase().replace(/[^a-z]+/g, "-").startsWith(file), `${title}: ${file}`);
  }
  assert.match(CSS, /@media \(min-width: 960px\) \{\s*\.co-row \{\s*display: none;/);
  for (const props of [{ books: false }, { over: true }]) assert.doesNotMatch(draw(props), /co-row/);
});

test("only these two components load the pictures of the books, 132px wide after payment", () => {
  assert.match(read("app/components/book-shelf.css"), /\.shelf \.cvr \{\s*width: 132px;\s*height: auto;\s*\}/);
  const files = readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|css)$/.test(f));
  assert.deepEqual(
    files.filter((f) => /\/books\/[\w-]+\.webp/.test(read(`app/${f}`))).sort(),
    ["components/BookCover.tsx", "components/CallOffer.tsx"],
  );
});

test("his photo is a file that exists, with its size given", () => {
  const img = draw().match(/<img class="co-photo"[^>]*>/)?.[0] ?? "";
  assert.match(img, /width="58"/);
  assert.match(img, /height="58"/);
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
