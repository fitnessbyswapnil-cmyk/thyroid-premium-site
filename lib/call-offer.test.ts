/**
 * The call offer (app/components/CallOffer.tsx), RENDERED and read: the owner's words, their order, her
 * question only when it is known, no amount of its own, and a stylesheet that stands on its own.
 * The sliding covers (app/components/BookSlides.tsx) are RUN on a hand-moved clock.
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
import { BOOKS, type Book, type BookKey } from "./books.ts";
import { HER_QUESTIONS } from "./her-question.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const requireFromRoot = createRequire(join(root, "package.json"));
const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

/** A .tsx file as a module node can load. Stylesheets are stand-ins, and so is `react` when one is given. */
function asModule(file: string, react?: string): string {
  const resolve = (spec: string): string => {
    if (spec === "react" && react) return react;
    if (spec.endsWith(".css")) return stub("");
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(root.length + 1), react) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(read(file), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q}`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

type OfferProps = {
  heading?: "h1" | "h2"; time?: string; asked?: string; first?: BookKey; books?: boolean; over?: boolean;
};
const { default: CallOffer } = (await import(asModule("app/components/CallOffer.tsx"))) as {
  default: FC<OfferProps & { children?: ReactNode }>;
};

const FORM = "[the form]";
const TIME = "Tuesday, 5 January, 7:00 PM";
const PICKED: OfferProps = { heading: "h1", time: TIME, first: "back" };
const ASK = HER_QUESTIONS[1].ask;
const ANSWER = "We answer it on your 60-minute call.";
const ON_CALL = "On your 60-minute call";
const TITLE = "We find what to fix first.";
const KEPT = "This time is yours once you pay.";
const WITH_BOOKS = "4 PDF books come with your call";
/** Every way the offer is drawn while she can pay. */
const SCREENS: OfferProps[] = [
  {}, { heading: "h1" }, { books: false }, ...HER_QUESTIONS.map(({ ask, book }) => ({ asked: ask, first: book })),
  { asked: ASK, books: false }, PICKED, { ...PICKED, asked: ASK }, { ...PICKED, books: false },
];
const draw = (props: OfferProps = {}) => renderToStaticMarkup(createElement(CallOffer, props, FORM));
/** The words on the page. */
const words = (html: string) =>
  html.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The tags of the book pictures, in order. */
const pictures = (html: string) => html.match(/<img[^>]*src="\/books\/[^>]*>/g) ?? [];
/** The file of a cover starts with the title of its book. */
const isCoverOf = ({ title }: Book, tag = "") => {
  const file = tag.match(/src="\/books\/book-([\w-]+)\.webp"/)?.[1] ?? "missing";
  return title.toLowerCase().replace(/[^a-z]+/g, "-").startsWith(file);
};
/** Width and height from the header of a webp file: one with a clear background (VP8X), or a plain one (VP8). */
const webpSize = (file: string) => {
  const b = readFileSync(join(root, file));
  return b.toString("latin1", 12, 16) === "VP8X"
    ? [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]
    : [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
};

const plain = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const CSS = plain(read("app/decode/premium/call-offer.css"));

/** The rules of a stylesheet in their order, each with the @media it stands in ("" for none). */
type Rule = { media: string; selector: string; set: Record<string, string> };
const rulesOf = (css: string): Rule[] => {
  const all: Rule[] = [];
  const add = (text: string, media: string) => {
    for (const [, selector, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const set = Object.fromEntries(body.split(";").map((d) => d.trim()).filter(Boolean)
        .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
      all.push({ media, selector: selector.trim().replace(/\s+/g, " "), set });
    }
  };
  let from = 0;
  for (const block of css.matchAll(/@media ([^{]+)\{((?:[^{}]+\{[^{}]*\})*)\s*\}/g)) {
    add(css.slice(from, block.index), "");
    add(block[2], block[1].trim());
    from = block.index + block[0].length;
  }
  add(css.slice(from), "");
  return all;
};
const RULES = rulesOf(CSS.replace(/@font-face\s*\{[^}]*\}/g, ""));
/** The one rule with this selector. */
const rule = (selector: string, media = ""): Record<string, string> => {
  const found = RULES.filter((r) => r.selector === selector && r.media === media);
  assert.equal(found.length, 1, `${media} ${selector}`);
  return found[0].set;
};

test("her question is not known: what the call does, the books, the pay step, and nothing else", () => {
  for (const asked of [undefined, ""]) {
    const html = draw({ asked });
    assert.equal(words(html), [ON_CALL, TITLE, WITH_BOOKS, FORM].join(" "));
    assert.doesNotMatch(html, /data-clarity-mask|“/);
    for (const { ask } of HER_QUESTIONS) assert.ok(!html.includes(ask), ask);
  }
});

test("her question is known: word for word and masked, above the heading that answers it", () => {
  for (const { ask, book } of HER_QUESTIONS) {
    const html = draw({ asked: ask, first: book });
    assert.equal(words(html), [`“${ask}”`, ANSWER, WITH_BOOKS, FORM].join(" "));
    assert.ok(html.includes(`<p class="co-asked" data-clarity-mask="true">“${ask}”</p>`), ask);
    assert.equal(html.split(ask).length, 2, "once");
  }
});

test("with a time the server keeps for her: that time in place of her question and the title", () => {
  for (const asked of [undefined, ASK]) {
    assert.equal(words(draw({ ...PICKED, asked })), [KEPT, TIME, WITH_BOOKS, FORM].join(" "));
  }
  for (const time of [undefined, ""]) assert.ok(!words(draw({ ...PICKED, time })).includes(KEPT));
});

test("her time is the heading of the page, once and masked", () => {
  const html = draw(PICKED);
  assert.match(html, /<h1 class="co-title" data-clarity-mask="true">.*7:00 PM.*<\/h1>/);
  assert.equal(html.split("7:00 PM").length, 2);
  assert.doesNotMatch(draw({ time: TIME }), /<button/);
});

test("from the top: the heading, the covers, the line about them, the pay step", () => {
  for (const props of SCREENS) {
    const html = draw(props);
    const parts = ['class="co-head"', 'class="co-asked"', 'class="co-title"', ...(props.books === false ? [] : ['class="co-slides"', 'class="co-with"']), 'class="co-form"', FORM];
    const at = parts.map((part) => html.indexOf(part));
    assert.ok(!at.includes(-1), String(at));
    assert.deepEqual(at, [...at].sort((a, b) => a - b));
    for (const part of parts) assert.equal(html.split(part).length, 2, `${part}: once`);
  }
});

test("books off: no picture of them, and no word about them", () => {
  for (const props of SCREENS) {
    const html = draw({ ...props, books: false });
    assert.doesNotMatch(words(html), /book|PDF/i);
    assert.doesNotMatch(html, /<img|co-slide|co-with/);
  }
  assert.equal(words(draw({ books: false })), [ON_CALL, TITLE, FORM].join(" "));
});

test("no pay button any more: only what the pay step says is left", () => {
  for (const props of SCREENS) {
    const html = draw({ ...props, over: true });
    assert.equal(words(html), FORM);
    assert.doesNotMatch(html, /<svg|<img|<h[1-6]|data-clarity-mask/);
  }
});

test("the title is an h2, or the h1 of a page that has no other, and the only heading", () => {
  for (const props of SCREENS) {
    const tag = props.heading ?? "h2";
    assert.deepEqual(draw(props).match(/<h[1-6][^>]*>/g)?.map((h) => h.replace(' data-clarity-mask="true"', "")), [`<${tag} class="co-title">`]);
  }
});

test("words with a number and a hyphen are not cut at the end of a line, and her time only after a comma", () => {
  for (const html of [draw(), draw({ asked: ASK })]) assert.ok(html.includes('<span class="co-keep">60-minute</span>'));
  for (const part of ["Tuesday,", "5 January,", "7:00 PM"]) assert.ok(draw(PICKED).includes(`<span class="co-keep">${part}</span>`), part);
  assert.equal(rule(".co-keep")["white-space"], "nowrap");
});

test("the offer names no amount, typed or read: the pay step says it", () => {
  for (const name of ["CallOffer", "BookSlides", "BookCover"]) {
    const source = read(`app/components/${name}.tsx`);
    assert.ok(!source.includes("₹"), `${name} types a price`);
    assert.doesNotMatch(source, /\b199\b/, `${name} types the fee`);
    assert.doesNotMatch(source, /CALL_FEE|lib\/pricing/, `${name} reads the fee`);
  }
  for (const props of SCREENS) {
    const now = words(draw(props));
    assert.ok(!now.includes("₹") && !now.includes(CALL_FEE_TEXT), now);
    // The fee as a bare number.
    assert.doesNotMatch(now, new RegExp(`\\b${CALL_FEE}\\b`));
  }
});

test("no long dash, no exclamation mark, no promise and no free call", () => {
  for (const props of SCREENS) assert.doesNotMatch(words(draw(props)), /[—–!]|\b(free|cure|heal|guarantee|diagnos|kg)/i);
});

// ── The covers ──────────────────────────────────────────────────────────────

test("the 4 covers load at once, her book in front, and a screen reader passes over all of them", () => {
  for (const book of BOOKS) {
    const html = draw({ first: book.key });
    const [, slides = ""] = html.match(/<div class="co-slides" aria-hidden="true">(.*)<\/div><p class="co-with">/) ?? [];
    const covers = pictures(slides);
    assert.equal(covers.length, BOOKS.length);
    assert.equal(pictures(html).length, BOOKS.length, "no other picture of them");
    assert.equal(new Set(covers).size, BOOKS.length);
    for (const c of covers) {
      assert.match(c, /class="cvr"/);
      assert.match(c, /loading="eager"/);
      assert.match(c, /alt=""/);
    }
    assert.deepEqual([...slides.matchAll(/data-at="(\w+)"/g)].map(([, at]) => at), ["front", "right", "back", "left"]);
    assert.ok(isCoverOf(book, covers[0]), `${book.title}: ${covers[0]}`);
    // The others keep their order behind it.
    BOOKS.filter((b) => b !== book).forEach((b, n) => assert.ok(isCoverOf(b, covers[n + 1]), b.title));
  }
  assert.ok(isCoverOf(BOOKS[0], pictures(draw())[0]), "no question: the first book");
});

/** BookSlides with a stand-in for React's two hooks and a clock that `after` moves. */
const SLIDES_REACT = stub(["useState", "useEffect"].map((h) => `export const ${h} = (...a) => globalThis.__slides.${h}(...a);`).join(""));
const { default: BookSlides } = (await import(asModule("app/components/BookSlides.tsx", SLIDES_REACT))) as {
  default: (p: { shelf: readonly Book[] }) => ReactNode;
};

class Slides {
  hidden = false;
  timers = new Map<number, { run: () => void; every: number; next: number }>();
  private now = 0; private ids = 0; private front: unknown; private started = false; private stop: unknown; private html = "";
  private due: (() => unknown) | null = null;
  private reduced: boolean;
  constructor(reduced = false) { this.reduced = reduced; this.within(() => {}); }
  useState(first: unknown) {
    this.front ??= first;
    return [this.front, (v: unknown) => { this.front = typeof v === "function" ? v(this.front) : v; }];
  }
  useEffect(run: () => unknown, deps: unknown[]) {
    assert.deepEqual(deps, []);
    if (!this.started) this.due = run;
    this.started = true;
  }
  /** Runs `act` in this browser, then draws. */
  private within(act: () => void) {
    const g = globalThis as Record<string, unknown>;
    const names = ["window", "document", "__slides"];
    const kept = names.map((k) => [k, g[k]] as const);
    const asked = (q: string) => { assert.equal(q, "(prefers-reduced-motion: reduce)"); return { matches: this.reduced }; };
    g.window = {
      matchMedia: asked,
      setInterval: (run: () => void, every: number) => { this.timers.set(++this.ids, { run, every, next: this.now + every }); return this.ids; },
      clearInterval: (id: number) => { this.timers.delete(id); },
    };
    g.document = { hidden: this.hidden };
    g.__slides = this;
    try {
      act();
      this.html = renderToStaticMarkup(BookSlides({ shelf: BOOKS }));
      const first = this.due;
      this.due = null;
      if (first) this.stop = first();
    } finally {
      for (const [k, v] of kept) if (v === undefined) delete g[k]; else g[k] = v;
    }
  }
  after(ms: number) {
    this.within(() => {
      const end = this.now + ms;
      for (;;) {
        const due = [...this.timers.values()].filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        this.now = due.next; due.next += due.every;
        due.run();
      }
      this.now = end;
    });
  }
  leave() { this.within(() => (this.stop as () => void)()); }
  /** The book in each place. */
  get places() {
    const at = [...this.html.matchAll(/data-at="(\w+)">(<img[^>]*>)/g)].map(([, place, img]) => [place, BOOKS.find((b) => isCoverOf(b, img))?.key]);
    assert.equal(at.length, BOOKS.length);
    return Object.fromEntries(at) as Record<string, BookKey>;
  }
}
/** The places when the n-th book is in front. */
const withFront = (n: number) => Object.fromEntries(["front", "right", "back", "left"].map((place, k) => [place, BOOKS[(n + k) % BOOKS.length].key]));

test("the next cover comes to the front every 2.6 seconds, round and round", () => {
  const s = new Slides();
  assert.deepEqual(s.places, withFront(0));
  s.after(2599);
  assert.deepEqual(s.places, withFront(0));
  s.after(1);
  assert.deepEqual(s.places, withFront(1));
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
    s.after(2600);
    assert.deepEqual(s.places, withFront(n));
  }
  assert.equal(s.timers.size, 1, "one clock");
});

test("the covers stand still with reduced motion, and while the tab is hidden", () => {
  const still = new Slides(true);
  still.after(60_000);
  assert.deepEqual(still.places, withFront(0));
  assert.equal(still.timers.size, 0);

  const s = new Slides();
  s.after(2600);
  s.hidden = true;
  s.after(60_000);
  assert.deepEqual(s.places, withFront(1));
  s.hidden = false;
  s.after(2600);
  assert.deepEqual(s.places, withFront(2), "on from where they stood");

  assert.equal(rule(".co-slide", "(prefers-reduced-motion: reduce)").transition, "none");
});

test("the clock of the covers ends with them", () => {
  const s = new Slides();
  s.leave();
  assert.equal(s.timers.size, 0);
});

test("one cover in front, one on each side, and the one behind is not seen", () => {
  const places = Object.fromEntries(["front", "right", "left", "back"].map((at) => [at, rule(`.co-slide[data-at="${at}"]`)]));
  assert.equal(places.front.transform, undefined);
  assert.match(places.right.transform, /^translateX\(\d+px\)/);
  assert.match(places.left.transform, /^translateX\(-\d+px\)/);
  assert.equal(places.back.opacity, "0");
  const z = (at: string) => Number(places[at]["z-index"]);
  assert.ok(z("front") > z("right") && z("right") === z("left") && z("left") > z("back"));
  assert.equal(rule(".co-slides").overflow, "hidden", "nothing makes the page scroll sideways");
});

test("only one component names the pictures of the books, at the files' real size, 132px wide after payment", () => {
  assert.match(read("app/components/book-shelf.css"), /\.shelf \.cvr \{\s*width: 132px;\s*height: auto;\s*\}/);
  const files = readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|css)$/.test(f));
  assert.deepEqual(files.filter((f) => /\/books\/[\w-]+\.webp/.test(read(`app/${f}`))), ["components/BookCover.tsx"]);
  // The 4 covers and no other picture: the big one of all four is gone.
  const named = pictures(draw()).map((c) => c.match(/\/books\/([\w-]+\.webp)/)?.[1] ?? "missing");
  assert.deepEqual(readdirSync(join(root, "public/books")).filter((f) => !f.startsWith(".")).sort(), named.sort());
  for (const c of pictures(draw())) {
    const said = [Number(c.match(/width="(\d+)"/)?.[1]), Number(c.match(/height="(\d+)"/)?.[1])];
    assert.deepEqual(said, webpSize(`public${c.match(/src="([^"]+)"/)?.[1]}`), c);
  }
});

// ── The stylesheet ──────────────────────────────────────────────────────────

test("the stylesheet stands on its own, and its yellow is only the pay button's", () => {
  assert.ok(!/var\(--(n|dp)-/.test(CSS), "it reads a colour that only /decode sets");
  assert.ok(RULES.length > 20, "the rules are read");
  for (const { selector } of RULES) {
    for (const part of selector.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^\.co\b/, `not scoped: ${part.trim()}`);
  }
  assert.equal(CSS.match(/#ffd75e/gi)?.length, 1);
  const pay = rule(".co-form");
  assert.deepEqual([pay["--pay-bg"], pay["--pay-on"], pay["--pay-soft"]], ["#ffd75e", "#0b0b0c", "#b5aea1"]);
  for (const [, px] of CSS.matchAll(/font-size:\s*(\d+)px/g)) assert.ok(Number(px) >= 15, `${px}px is too small`);
});

test("one dark look on every page: there is no light offer, and once over it keeps its colours", () => {
  assert.match(draw(), /<section class="co">/);
  assert.match(draw({ over: true }), /<section class="co co-over">/);
  assert.equal(rule(".co.co").background, "#0b0b0c");
  assert.doesNotMatch(CSS + read("app/components/CallOffer.tsx"), /co-light|\blight\b/);
});

test("one column, 480px at most, on every screen", () => {
  assert.equal(rule(".co-in")["max-width"], "480px");
  assert.equal(rule(".co-in")["margin-inline"], "auto");
  assert.doesNotMatch(CSS, /grid-template|float:|columns?:/);
});

test("the pay part stays at the bottom edge, and Other ways to pay hangs 50px under it", () => {
  const form = rule(".co-form");
  assert.equal(form.position, "sticky");
  assert.equal(form.bottom, "0");
  assert.match(form.padding, /env\(safe-area-inset-bottom\)/);
  assert.deepEqual(rule(".co-form:has(.pay-more)"), { bottom: "-50px" });
  // What hangs under the edge is the closed line itself, which is as high.
  assert.equal(rule(".co-form .pay-more summary")["min-height"], "50px");
  assert.match(read("app/schedule/PayStep.tsx"), /<details className="pay-more">\s*<summary>/);
});

test("the pay part stands in its own place when it is open, asks her something, holds a field, is over, or the screen is short", () => {
  const still = RULES.filter((r) => r.selector.includes(".co-form") && r.set.position === "static");
  const why = still.filter((r) => !r.media).map((r) => r.selector).join(", ");
  for (const part of ["details[open]", "[data-ask]", "input"]) {
    assert.ok([...why.matchAll(/\.co-form:has\(((?:[^()]|\([^()]*\))*)\)/g)].some(([, list]) => list.split(",").some((p) => p.trim() === part)), part);
  }
  assert.ok(why.split(/,(?![^(]*\))/).some((p) => p.trim() === ".co-over .co-form"), why);
  assert.equal(rule(".co-form", "(max-height: 520px)").position, "static");
  // The same weight or more, and later, so each wins over the sticky rule.
  const sticky = RULES.findIndex((r) => r.set.position === "sticky");
  assert.equal(RULES.filter((r) => r.set.position === "sticky").length, 1);
  for (const r of still) assert.ok(RULES.indexOf(r) > sticky, r.selector);
  assert.match(read("app/schedule/PayStep.tsx"), /<p data-ask\b/, "the thyroid question says that it asks");
});

test("nothing around the pay part stops it from staying at the edge", () => {
  for (const { selector, set } of RULES) {
    if (selector !== ".co-slides") assert.ok(!Object.keys(set).some((k) => k.startsWith("overflow")), selector);
  }
  // With overflow on both html and body, the body would scroll in its place.
  const sheets = readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));
  for (const f of sheets) {
    assert.doesNotMatch(plain(read(`app/${f}`)), /(?:^|[},])\s*html(?:[:.[][^{},]*)?\s*(?:,[^{}]*)?\{[^{}]*overflow/, f);
  }
});

test("the stand-ins for the wide letters that the pages after the payment use are still here", () => {
  const afterPay = read("app/components/after-pay.css");
  const faces = [...CSS.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => body);
  for (const name of ["Cover Arial", "Cover Roboto"]) {
    assert.ok(afterPay.includes(`"${name}"`), name);
    const face = faces.find((body) => body.includes(`font-family: "${name}"`)) ?? "";
    assert.match(face, /src: local\(/, name);
    // Letters and digits only: the rupee sign always comes from Inter.
    assert.match(face, /unicode-range: U\+0020-007E;/, name);
  }
});
