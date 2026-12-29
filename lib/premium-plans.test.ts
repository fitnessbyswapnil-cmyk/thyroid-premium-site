/**
 * /premium-plans and its quiz at /premium-plans/start/<plan>, held to the
 * owner's rules: the words they may never show, one home for prices and links,
 * true client figures, what each plan holds, and the goal line that never
 * stands without its note.
 *
 * How: the page's own files are read as text, and its components are RENDERED
 * with react-dom/server, so a line that is imported but never shown fails.
 * Node cannot load .tsx, .css or an import without its extension, so the hooks
 * below resolve those the way the build does; next/image and next/font/local
 * are replaced by small stand-ins.
 *
 * Each rule is a function that returns the problems it finds. Beside every
 * check on the real page, a bad value goes through the same function, so a
 * rule that stopped working fails here too.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAGE = join(ROOT, "app/premium-plans");
const PUBLIC = join(ROOT, "public");

/* ── Loading the page's modules ───────────────────────────────────────── */

type Resolved = { url: string; shortCircuit?: boolean };
type Loaded = { format: string; source: string; shortCircuit?: boolean };
type Hooks = {
  resolve: (spec: string, context: { parentURL?: string }, next: (spec: string, context: object) => Resolved) => Resolved;
  load: (url: string, context: object, next: (url: string, context: object) => Loaded) => Loaded;
};
const requireHere = createRequire(import.meta.url);
const nodeModule = requireHere("node:module") as { registerHooks: (hooks: Hooks) => void };

const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const REACT = pathToFileURL(requireHere.resolve("react")).href;
const STUBS: Record<string, string> = {
  "next/image": stub(
    `import React from ${JSON.stringify(REACT)}; export default ({ src, alt }) => React.createElement("img", { src: typeof src === "string" ? src : src.src, alt });`,
  ),
  "next/font/local": stub(`export default () => ({ variable: "", className: "", style: {} });`),
};
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

nodeModule.registerHooks({
  resolve(spec, context, next) {
    if (spec in STUBS) return { url: STUBS[spec], shortCircuit: true };
    if (spec.endsWith(".css")) return { url: stub(""), shortCircuit: true };
    if (/^next\/[\w/-]+$/.test(spec)) return next(`${spec}.js`, context);
    const base = spec.startsWith("@/")
      ? join(ROOT, spec.slice(2))
      : spec.startsWith(".") && context.parentURL?.startsWith(pathToFileURL(join(ROOT, "app")).href)
        ? fileURLToPath(new URL(spec, context.parentURL))
        : null;
    const file = base && [base, `${base}.ts`, `${base}.tsx`].find(isFile);
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(spec, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const source = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
});

const plans = await import("../app/premium-plans/plans.ts");
const results = await import("../app/premium-plans/results.ts");
const copy = await import("../app/premium-plans/copy.ts");
const quiz = await import("../app/premium-plans/start/quiz.ts");
const quizWords = await import("../app/premium-plans/start/words.ts");
type Plan = (typeof plans.PLANS)[number];
type Result = (typeof results.RESULTS)[number];

/** The HTML of one component under app/premium-plans. */
async function html(file: string): Promise<string> {
  const mod = (await import(pathToFileURL(join(PAGE, file)).href)) as { default: FC };
  return renderToStaticMarkup(createElement(mod.default));
}
/** The quiz page of one plan: the page.tsx under start/, whatever its folder is named. */
const quizPages = () => walk(join(PAGE, "start")).filter((f) => /[\\/]page\.tsx$/.test(f));
async function quizHtml(p: Plan): Promise<string> {
  const [file] = quizPages();
  assert.ok(file, "no page under app/premium-plans/start");
  const mod = (await import(pathToFileURL(file).href)) as { default: (props: object) => unknown };
  const param = relative(PAGE, file).match(/\[(\w+)\]/)?.[1];
  assert.ok(param, "the quiz page has no plan in its path");
  const page = await mod.default({ params: Promise.resolve({ [param]: p.id }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(page as Parameters<typeof renderToStaticMarkup>[0]);
}
const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Tags gone, spaces collapsed, as a reader sees it. Tags leave nothing behind, so "<b>₹</b>5" reads "₹5". */
const visible = (markup: string) => decode(markup.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/* ── The page's files ─────────────────────────────────────────────────── */

const walk = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
    : [];
const textsIn = (folder: string) =>
  walk(join(ROOT, folder))
    .filter((f) => /\.(tsx?|css|json|md|svg|txt)$/.test(f))
    .map((path) => ({ name: relative(ROOT, path), text: readFileSync(path, "utf8") }));
const files = textsIn("app/premium-plans");

/** The .css files a page file imports from outside the page's folder. */
const cssFromOutside = (name: string, text: string) =>
  [...text.matchAll(/import\s*(?:[^"'`;]*?\bfrom\s*)?(?:\(\s*|url\(\s*)?["']?([^"'()\s;]+\.css)\b/g)]
    .map((m) => m[1])
    .filter((path) => {
      const full = path.startsWith("@/") ? join(ROOT, path.slice(2)) : path.startsWith(".") ? join(ROOT, dirname(name), path) : null;
      return !full || relative(PAGE, full).startsWith("..");
    });

/** The import paths of a file that lead into one folder of the repo, type imports included. */
const importsFrom = (name: string, text: string, folder: string) =>
  [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["']([^"'\n]+)["']|\burl\(\s*["']?([^"')\s]+)/g)]
    .map((m) => m[1] ?? m[2])
    .filter((path) => {
      const full = path.startsWith("@/") ? path.slice(2) : path.startsWith(".") ? join(dirname(name), path) : path;
      return `${full}/`.startsWith(`${folder}/`);
    });

/** A file without its comments. */
const codeOf = (name: string, text: string) =>
  /\.tsx?$/.test(name)
    ? ts.transpileModule(text, {
        fileName: name,
        compilerOptions: { removeComments: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
      }).outputText
    : text.replace(/\/\*[\s\S]*?\*\//g, "");

/** True when a file's code, not its comments, holds a path that starts with this page's address. */
const linksTo = (name: string, text: string, address: string) => new RegExp(`${address}(?![\\w-])`).test(codeOf(name, text));

/** The visitor tracking or lasting storage that a file's code uses. data-clarity-mask only hides what was typed, so it may stay. */
const measuresIn = (name: string, text: string): string[] =>
  codeOf(name, text).match(/dataLayer|gtag|fbq|\bclarity\b(?!-mask)|sendBeacon|document\.cookie|localStorage/g) ?? [];

/* ── The rules ────────────────────────────────────────────────────────── */

/** Short words match only on their own, so "tshirt" and "part3" pass. */
const alone = (word: string) => new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`, "i");
/** "thyroid" also covers hypothyroid, "Heal Thyroid" and his Instagram handle. */
const BANNED: readonly RegExp[] = [
  /thyroid/i, /hashimoto/i, /pcod/i, /pcos/i, /hormon/i, /l\.\s?e\.\s?a\.\s?n/i, /\/decode(?![a-z0-9])/i,
  alone("tsh"), alone("t3"), alone("t4"),
];
/** --t1 to --t4 are the shared look's text colours. */
const withoutColourTokens = (text: string) => text.replace(/(?<![\w-])--t[1-4](?![\w-])/g, "--");
const bannedIn = (text: string) => BANNED.flatMap((re) => withoutColourTokens(text).match(re)?.[0] ?? []);

/** Every amount the plans can show, as a number. */
const amounts = [
  ...new Set([...plans.PLANS.flatMap((p) => [p.regular, p.launch, plans.saving(p)]), plans.EXTRA_FOR_PRO]),
];
/** A plan amount in any spelling (5900, 5,900, 5_900), a rupee sign with a figure, or a payment or WhatsApp link. */
function typedPriceOrLink(text: string): string[] {
  const figures = amounts.map((n) => String(n).replace(/(\d{3})$/, "[,_ ]?$1"));
  const rules = [
    new RegExp(`(?<![\\d#.,])(?:${figures.join("|")})(?![\\d])`, "g"),
    /(?:₹|&#8377;|\\u20b9|\bRs\.?)\s*\{?\s*\d[\d,]*/gi,
    /cashfree\.com|wa\.me|(?:api|web)\.whatsapp\.com|whatsapp:\/\//gi,
  ];
  // The SVG namespace holds a year, never an amount.
  const own = text.replaceAll("http://www.w3.org/2000/svg", "");
  return rules.flatMap((re) => own.match(re) ?? []);
}
/** Every rupee amount a reader sees. The grouping ends it, so "₹7,900" beside "3 months" is not one number. */
const shownAmounts = (text: string) => [...text.matchAll(/₹\s*(\d{1,2}(?:,\d{2})*,\d{3}|\d+)/g)].map((m) => m[1]);

const wrongLoss = (list: readonly Result[]) =>
  list.filter((r) => Math.abs(r.before - r.after - r.lost) > 1e-9 || r.lost <= 0).map((r) => r.name);

function wrongOrder(list: readonly Pick<Result, "sex">[]): string[] {
  const men = list.filter((r) => r.sex === "man").length;
  const problems: string[] = [];
  if (men <= list.length - men) problems.push(`${men} men, ${list.length - men} women`);
  if (list.slice(0, men).some((r) => r.sex !== "man")) problems.push("a woman's card stands before a man's");
  return problems;
}

/** True only when the path exists in this exact spelling: the server's disk tells A from a, this Mac's does not. */
function onDisk(path: string): boolean {
  let dir = PUBLIC;
  for (const part of decodeURIComponent(path).split("/").filter(Boolean)) {
    if (!existsSync(dir) || !statSync(dir).isDirectory() || !readdirSync(dir).includes(part)) return false;
    dir = join(dir, part);
  }
  return isFile(dir);
}
const imagePaths = (text: string) => [...text.matchAll(/["'(](\/[^"'()<>\n]+\.(?:jpe?g|png|webp|avif|svg|gif))["')]/gi)].map((m) => m[1]);

/** A call, a consultation or 1-to-1 coaching. */
const CALL = /\b(?:calls?|calling|zoom|google meet|consultations?|one[- ]to[- ]one|1[- ]?(?:to|on|:)[- ]?1)\b/i;
/** The same, a chat, or coaching by message. */
const CONTACT = new RegExp(`${CALL.source}|\\b(?:whats\\s?app|chat with me|message me)\\b`, "i");
const contactIn = (text: string) => text.match(CONTACT)?.[0] ?? null;
const callIn = (text: string) => text.match(CALL)?.[0] ?? null;
/** An answer may say where the client photos come from; that is not something this plan gives. */
const PHOTO_SOURCE = "The client photos here are from 1-to-1 coaching, not from these two plans.";
const faqPromises = (items: readonly { q: string; a: string }[]) =>
  items
    .filter(({ q, a }) => contactIn(a.replace(PHOTO_SOURCE, "")) || (contactIn(q) && !/^No\b/.test(a)))
    .map(({ q }) => q);

/** A goal figure in any spelling, or Pro's top end with the 3 months. */
const GOAL_FIGURE = /\b(?:10\s*(?:to|-|–|—)\s*12|5\s*(?:to|-|–|—)\s*6)\s*kgs?\b|\b1[0-2]\s*kgs?\s+in\s+(?:3|three)\s+months\b/i;
const goalAlone = (text: string) => GOAL_FIGURE.test(text) && !text.includes(copy.GOAL_NOTE);

/** Every string in a module's exports. A FAQ item is one text: its answer opens under its question. */
function strings(value: unknown, path: string): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (typeof value !== "object" || value === null) return [];
  if ("q" in value && "a" in value) return [{ path, text: `${value.q} ${value.a}` }];
  return Object.entries(value).flatMap(([key, v]) => strings(v, `${path}.${key}`));
}

/** The words plans.ts and quiz.ts build inside functions. */
const builtWords = [
  ...plans.PLANS.flatMap((p) => [true, false].map((live): Plan => ({ ...p, live }))).flatMap((p) => [plans.planButton(p), plans.payButton(p), plans.payLine(p)]),
  ...quiz.allProblems({}).map((p) => p.message),
];
/** Every text in plans.ts, copy.ts, quiz.ts and the quiz's words.ts. */
const allWords = [
  ...strings({ ...plans }, "plans"), ...strings({ ...copy }, "copy"), ...strings({ ...quiz }, "quiz"),
  ...strings({ ...quizWords }, "words"), ...strings(builtWords, "built"),
];

/** Pressure to buy that the sale's real last day does not need. */
const PRESSURE = /only today|today only|hurry|last chance|count\s?down|(?:seats?|spots?|slots?) left|selling (?:out|fast)|limited (?:time|seats?|spots?)/i;

/* ── 1. Words ─────────────────────────────────────────────────────────── */

test("no banned word in any file of the page, its file names or its image names", () => {
  assert.ok(files.length > 20, "the page's files were not found");
  for (const { name, text } of files) assert.deepEqual(bannedIn(text), [], name);
  for (const path of [...walk(PAGE), ...walk(join(PUBLIC, "premium-plans"))]) {
    const name = relative(ROOT, path);
    assert.deepEqual(bannedIn(name), [], name);
  }
});

test("no banned word in the rendered page, shared components included", async () => {
  assert.deepEqual(bannedIn(decode(await html("page.tsx"))), []);
});

test("no banned word in the rendered quiz page, or in any text of the page and the quiz", async () => {
  for (const p of plans.PLANS) assert.deepEqual(bannedIn(decode(await quizHtml(p))), [], p.name);
  for (const { path, text } of allWords) assert.deepEqual(bannedIn(text), [], path);
});

test("the word check catches each banned word, import lines included", () => {
  for (const bad of [
    "Thyroid", "hypothyroid", "THYROID", "Heal Thyroid", "@heal_thyroid_x", "Hashimoto's", "PCOD", "pcos", "hormones", "hormonal",
    "L.E.A.N.", 'href="/decode"', "/decode/quiz", "TSH", "tsh-level", "my_tsh", "T3", "T3/T4", "t4.", "pp--t3", ".pp-t4",
  ]) assert.notDeepEqual(bannedIn(bad), [], bad);
  for (const fine of ["tshirt", "part3", "T30", "theme-decode", "decode-card", "color: var(--t3);", "--t3: #5e524d;"]) {
    assert.deepEqual(bannedIn(fine), [], fine);
  }
  for (const caught of [
    'import "../decode/premium/base.css";', 'import {\n  A,\n} from "@/app/decode/A";', '@import "../decode/x.css";',
    'import Thyroid from "./x";', 'import A from "./x"; // thyroid', 'export const TITLE = "Thyroid plans";', 'const href = "/decode";',
  ]) assert.notDeepEqual(bannedIn(caught), [], caught);
});

test("the page imports no .css file from outside its own folder", () => {
  const styled = files.filter(({ name }) => /\.(tsx?|css)$/.test(name));
  assert.ok(styled.some(({ text }) => text.includes('import "./css/look/base.css";')), "the page's own copies are not imported");
  for (const { name, text } of styled) assert.deepEqual(cssFromOutside(name, text), [], name);

  const layout = "app/premium-plans/layout.tsx";
  for (const bad of [
    'import "../decode/premium/base.css";', "import '@/app/decode/premium/night.css';", 'import s from "../x.module.css";',
    '@import "../decode/premium/page.css";', "@import url(../x.css);", 'await import("../x.css");', 'import "some-package/x.css";',
  ]) assert.equal(cssFromOutside(layout, bad).length, 1, bad);
  assert.equal(cssFromOutside("app/premium-plans/css/look/base.css", '@import "../../../decode/premium/base.css";').length, 1);
  for (const fine of ['import "./css/look/base.css";', 'import "@/app/premium-plans/premium-plans.css";', 'import A from "../decode/A";']) {
    assert.deepEqual(cssFromOutside(layout, fine), [], fine);
  }
});

/* ── Apart from /decode ───────────────────────────────────────────────── */

test("no file of the page imports from app/decode", () => {
  const found = files.flatMap(({ name, text }) => importsFrom(name, text, "app/decode").map((path) => `${name}: ${path}`));

  const page = "app/premium-plans/page.tsx";
  for (const bad of [
    'import A from "@/app/decode/A";', "import '../decode/a.css';", 'import type { T } from "../decode/t";', 'export { A } from "../decode/A";',
    'import {\n  A,\n} from "../decode/A";', 'const A = await import("../decode/A");', 'require("../decode/A");', "@import url(../decode/a.css);",
  ]) assert.equal(importsFrom(page, bad, "app/decode").length, 1, bad);
  assert.equal(importsFrom("app/premium-plans/sections/Coach.tsx", 'import { C } from "../../decode/c";', "app/decode").length, 1);
  for (const fine of ['import A from "./decode/A";', 'import A from "@/app/decoder/A";', 'import React from "react";', "// from app/decode"]) {
    assert.deepEqual(importsFrom(page, fine, "app/decode"), [], fine);
  }

  assert.deepEqual(found, []);
});

test("/decode, the booking pages and this page neither import nor link to each other", () => {
  const others = ["app/decode", "app/session-booked", "app/booking-confirmed", "app/assessment"].flatMap(textsIn);
  for (const folder of ["app/decode/", "app/session-booked/", "app/booking-confirmed/"]) {
    assert.ok(others.some(({ name }) => name.startsWith(folder)), `${folder} was not found`);
  }
  for (const { name, text } of others) {
    assert.deepEqual(importsFrom(name, text, "app/premium-plans"), [], name);
    assert.equal(linksTo(name, text, "/premium-plans"), false, `${name} links to /premium-plans`);
  }
  for (const { name, text } of files) assert.equal(linksTo(name, text, "/decode"), false, `${name} links to /decode`);

  const other = "app/decode/page.tsx";
  assert.equal(importsFrom(other, 'import { PLANS } from "../premium-plans/plans";', "app/premium-plans").length, 1);
  for (const bad of [
    'const a = <a href="/premium-plans">Plans</a>;', 'const to = "/premium-plans/start/pro";', "const to = `${SITE}/premium-plans?x=1`;",
    'const to = "https://www.swapnilumbarkarfitness.in/premium-plans#plans"; // a link',
  ]) assert.equal(linksTo(other, bad, "/premium-plans"), true, bad);
  assert.equal(linksTo("app/decode/a.css", '.a { background: url("/premium-plans/a.jpg"); }', "/premium-plans"), true);
  for (const fine of [
    "// the look of /premium-plans\nconst a = 1;", "const a = <p>{/* as on /premium-plans */}Hi</p>;", 'const to = "/premium-plans-old";',
  ]) assert.equal(linksTo(other, fine, "/premium-plans"), false, fine);
  assert.equal(linksTo("app/decode/a.css", "/* the look of\n   /premium-plans */ .a { color: red; }", "/premium-plans"), false);
});

test("no file of the page measures a visitor or keeps anything after the visit", () => {
  const found = files.flatMap(({ name, text }) => measuresIn(name, text).map((what) => `${name}: ${what}`));

  const page = "app/premium-plans/page.tsx";
  for (const bad of [
    "(w.dataLayer ??= []).push({});", 'window["dataLayer"];', 'gtag("event", "x");', 'window.fbq?.("track", "Lead");', 'window.clarity("set", "a", "b");',
    'navigator.sendBeacon("/x");', 'document.cookie = "a=1";', 'localStorage.setItem("a", "1");', 'const a = <p data-clarity-unmask="true" />;',
  ]) assert.equal(measuresIn(page, bad).length, 1, bad);
  for (const fine of ['const a = <p data-clarity-mask="true" />;', 'sessionStorage.setItem("a", "1");', "// no dataLayer here\nconst a = 1;"]) {
    assert.deepEqual(measuresIn(page, fine), [], fine);
  }

  assert.deepEqual(found, []);
});

test("a plan button is a plain link and nothing more", async () => {
  const { default: PlanLink } = (await import(pathToFileURL(join(PAGE, "PlanLink.tsx")).href)) as {
    default: FC<{ plan: Plan; className: string; children?: string }>;
  };
  for (const plan of plans.PLANS) {
    assert.equal(
      renderToStaticMarkup(createElement(PlanLink, { plan, className: "cta-button" }, "Pick")),
      `<a href="${plans.planHref(plan)}" class="cta-button" data-plan-button="${plan.id}" style="text-decoration:none">Pick</a>`,
    );
  }
  assert.doesNotMatch(readFileSync(join(PAGE, "PlanLink.tsx"), "utf8"), /use client|onClick|location/);
});

/* ── 2. Prices and links ──────────────────────────────────────────────── */

test("plan amounts, payment links and WhatsApp links are typed only in plans.ts", () => {
  for (const { name, text } of files) {
    if (name.endsWith("premium-plans/plans.ts")) continue;
    assert.deepEqual(typedPriceOrLink(text), [], name);
  }
});

test("the rendered page shows only plans.ts amounts and opens only plans.ts links", async () => {
  const page = await html("page.tsx");
  const known = new Set([...amounts, ...plans.PLANS.map(plans.perDay)].map(plans.digits));
  const shown = shownAmounts(visible(page));
  assert.ok(shown.length > 0, "no price on the page");
  assert.deepEqual(shown.filter((n) => !known.has(n)), []);
  const outside = [...page.matchAll(/href="(https?:[^"]*)"/g)].map((m) => decode(m[1]));
  assert.ok(outside.length > 0, "no link to ask a question");
  assert.deepEqual(outside.filter((href) => href !== plans.QUESTION_LINK), [], "the page itself opens no payment form");
  for (const p of plans.PLANS) {
    const buttons = [...page.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]).filter((a) => a.includes(`data-plan-button="${p.id}"`));
    assert.ok(buttons.length > 0, `no button for ${p.name}`);
    for (const a of buttons) assert.ok(a.includes(`href="${plans.planHref(p)}"`), `${p.name}: ${a}`);
  }
});

test("the payment link is used only by the quiz, after its questions", async () => {
  const users = files.filter(({ name, text }) => /\bpayHref\b|\.cashfree\b/.test(text) && !name.endsWith("premium-plans/plans.ts"));
  assert.ok(users.length > 0, "nothing opens the payment");
  for (const { name } of users) assert.match(name, /premium-plans\/start\//, name);
  const known = new Set([...amounts, ...plans.PLANS.map(plans.perDay)].map(plans.digits));
  for (const p of plans.PLANS) {
    const page = await quizHtml(p);
    const [noScript = ""] = page.match(/<noscript>[\s\S]*?<\/noscript>/) ?? [];
    assert.ok(!page.replace(noScript, "").includes("cashfree.com"), "the first screen holds no payment link");
    // Without JavaScript there are no questions, so the health line stands by the link.
    if (noScript.includes("cashfree.com")) assert.ok(visible(noScript).includes(copy.WHO.doctor), "no health line by the link");
    assert.deepEqual(shownAmounts(visible(page)).filter((n) => !known.has(n)), []);
  }
});

test("the price check catches every way of typing one", () => {
  const { launch, cashfree } = plans.PLANS[0];
  for (const bad of [
    String(launch), plans.digits(launch), String(launch).replace(/(\d{3})$/, "_$1"), `value: ${launch},`, "₹499", "₹ 66", "₹{499}", "Rs. 499",
    cashfree, "https://wa.me/910000000000", "https://api.whatsapp.com/send", `xmlns='http://www.w3.org/2000/svg' data-price='${launch}'`,
  ]) assert.notDeepEqual(typedPriceOrLink(bad), [], bad);
  for (const fine of ['<span className="pp-rs">₹</span>', `#${launch}aa`, `1${launch}`, "12px 24px", "Pay on Cashfree.", "xmlns='http://www.w3.org/2000/svg'"]) {
    assert.deepEqual(typedPriceOrLink(fine), [], fine);
  }
  assert.deepEqual(shownAmounts("₹7,9003 months ₹66 a day ₹1,00,000 ₹ 5900"), ["7,900", "66", "1,00,000", "5900"]);
});

/* ── 3. The sums ──────────────────────────────────────────────────────── */

test("regular minus launch is the saving, and the day price is the launch price over 90 days", async () => {
  const page = await html("sections/Plans.tsx");
  for (const p of plans.PLANS) {
    assert.equal(plans.saving(p), p.regular - p.launch, p.name);
    assert.ok(plans.saving(p) > 0, `${p.name}: the launch price must be lower`);
    assert.ok(Math.abs(plans.perDay(p) - p.launch / 90) <= 0.5, p.name);
    const card = visible(cardOf(page, p));
    for (const [what, n] of [["regular", p.regular], ["launch", p.launch], ["saving", plans.saving(p)], ["per day", plans.perDay(p)]] as const) {
      assert.match(card, new RegExp(`₹${plans.digits(n)}(?![\\d,])`), `${p.name}: the ${what} amount is not on its card`);
    }
  }
  // Worked by hand, on copies, so a price change does not break these.
  const sums = (regular: number, launch: number) => {
    const p: Plan = { ...plans.PLANS[0], regular, launch };
    return [plans.saving(p), plans.perDay(p)];
  };
  assert.deepEqual(sums(8000, 5900), [2100, 66]);
  assert.deepEqual(sums(10000, 7900), [2100, 88]);
  assert.notDeepEqual(sums(8000, 5800), [2100, 66]);
});

/** One plan's card out of the rendered section. */
function cardOf(page: string, p: Plan): string {
  const card = page.split(/(?=<article\b)/).find((part) => part.startsWith("<article") && part.includes(`>${p.name}</h3>`));
  assert.ok(card, `no card for ${p.name}`);
  return card.slice(0, card.indexOf("</article>"));
}

/* ── What each plan holds ─────────────────────────────────────────────── */

const ONLY_PRO = ["abs", "demos", "fatLoss", "muscle", "recipes", "review"];
/** Problems in the two plans' facility rows. */
function wrongRows(list: readonly Plan[]): string[] {
  const all = Object.keys(plans.FACILITIES).sort();
  return list.flatMap((p) => {
    const named = p.rows.map((r) => r.facility as string).sort();
    const missing = p.rows.filter((r) => r.value === false).map((r) => r.facility as string).sort();
    const problems: string[] = [];
    if (named.join() !== all.join()) problems.push(`${p.name}: does not name each facility once`);
    if (missing.join() !== (p.id === "pro" ? "" : ONLY_PRO.join())) problems.push(`${p.name}: not included: ${missing.join() || "nothing"}`);
    return problems;
  });
}

test("Pro has every facility; the Fat Loss Plan has four: diet, workout, grocery list and tracker", async () => {
  assert.deepEqual(Object.keys(plans.FACILITIES).sort(), [
    "abs", "demos", "diet", "fatLoss", "grocery", "muscle", "recipes", "review", "tracker", "workout",
  ]);
  assert.deepEqual(plans.PLANS.map((p) => p.id), ["pro", "plan"]);
  assert.deepEqual(wrongRows(plans.PLANS), []);
  assert.deepEqual(plans.BASIC.rows.filter((r) => r.value).map((r) => r.facility), ["diet", "workout", "grocery", "tracker"]);
  // Both plans give one diet plan and one workout plan for each month.
  for (const kind of ["diet", "workout"] as const) {
    assert.equal(plans.FACILITIES[kind].label, `${plans.MONTHS} ${kind} plans for ${plans.MONTHS} months`);
    for (const p of plans.PLANS) assert.equal(p.rows.find((r) => r.facility === kind)?.value, "Included", p.name);
  }

  // The page's own list marks the same facilities as Pro only.
  assert.deepEqual(copy.INSIDE.cards.filter((c) => c.pro).map((c) => c.icon as string).sort(), ONLY_PRO);
  for (const card of copy.INSIDE.cards) assert.ok(card.icon in plans.FACILITIES, card.icon);

  const page = await html("sections/Plans.tsx");
  for (const p of plans.PLANS) {
    for (const row of p.rows) {
      const line = page.split("<tr>").find((tr) => tr.includes(`>${plans.FACILITIES[row.facility].label}<`)) ?? "";
      const cell = visible(line.match(new RegExp(`<td class="pp-table__${p.id}">[\\s\\S]*?</td>`))?.[0] ?? "");
      const expected = row.value === false ? "Not included" : row.value.split(", ")[0];
      assert.equal(cell, expected, `${p.name}: ${row.facility} in the table`);
    }
  }

  const [pro, basic] = plans.PLANS;
  assert.equal(wrongRows([{ ...pro, rows: pro.rows.slice(1) }]).length, 1);
  assert.equal(wrongRows([{ ...basic, rows: pro.rows }]).length, 1);
  assert.equal(wrongRows([{ ...pro, rows: basic.rows }]).length, 1);
});

/* ── 4 and 5. Client results ──────────────────────────────────────────── */

test("before minus after is the kilos lost, for every client", () => {
  assert.ok(results.RESULTS.length > 0);
  assert.deepEqual(wrongLoss(results.RESULTS), []);
  const [r] = results.RESULTS;
  assert.deepEqual(wrongLoss([{ ...r, lost: r.lost + 1 }]), [r.name]);
});

test("more men than women on the wall, and the men come first", async () => {
  assert.deepEqual(wrongOrder(results.RESULTS), []);
  const wall = visible(await html("sections/ResultsWall.tsx"));
  const at = results.RESULTS.map((r) => wall.indexOf(r.name));
  assert.ok(at.every((n) => n >= 0), "a client is missing from the wall");
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "the wall is not in the order of results.ts");

  const [man, woman] = [{ sex: "man" }, { sex: "woman" }] as const;
  assert.equal(wrongOrder([man, woman]).length, 1);
  assert.equal(wrongOrder([man, woman, man]).length, 1);
});

/* ── 6. Not typical ───────────────────────────────────────────────────── */

test("the 'not a typical result' line shows on the wall", async () => {
  assert.match(results.NOT_TYPICAL, /not a typical result/);
  assert.ok(visible(await html("sections/ResultsWall.tsx")).includes(results.NOT_TYPICAL));
  assert.ok(!visible(await html("sections/WorkOn.tsx")).includes(results.NOT_TYPICAL), "the check must be able to fail");
});

/* ── The first screen ─────────────────────────────────────────────────── */

test("the hero shows no client photo, no price and no mention of the two plans", async () => {
  const hero = await html("sections/Hero.tsx");
  assert.deepEqual(imagePaths(decode(hero)).filter((path) => path.startsWith("/premium-plans/")), []);
  assert.doesNotMatch(visible(hero), /₹|2 plans|two plans/i);
  assert.ok(visible(hero).includes(copy.HERO.whose), "the hero says whose goal it is");
});

/* ── 7. Images ────────────────────────────────────────────────────────── */

test("every image the page uses is on disk, in the same spelling", async () => {
  const used = new Set([
    ...results.RESULTS.flatMap((r) => [r.beforeImg, r.afterImg]),
    ...results.CHATS.map((c) => c.img),
    ...imagePaths(decode(await html("page.tsx"))),
    ...files.flatMap(({ text }) => imagePaths(text)),
  ]);
  assert.ok(used.has(results.RESULTS[0].beforeImg));
  assert.deepEqual([...used].filter((path) => !onDisk(path)), [], "missing under public/");

  assert.equal(onDisk(results.RESULTS[0].beforeImg), true);
  assert.equal(onDisk(results.RESULTS[0].beforeImg.replace("nehamia", "Nehamia")), false);
  assert.equal(onDisk("/premium-plans/results/nobody.jpg"), false);
  assert.deepEqual(imagePaths(`url("/a/b.webp") src='/c d.jpeg' "/x.css"`), ["/a/b.webp", "/c d.jpeg"]);
});

/* ── 8. No calls, no WhatsApp coaching ────────────────────────────────── */

test("the Fat Loss Plan and the FAQ promise no call and no WhatsApp coaching", async () => {
  const basic = plans.BASIC;
  assert.equal(basic.id, "plan");
  const card = visible(cardOf(await html("sections/Plans.tsx"), basic));
  assert.equal(contactIn(card), null);
  assert.deepEqual(faqPromises(copy.FAQ.items), []);
  assert.ok(copy.FAQ.items.some(({ q, a }) => /\bcalls?\b/i.test(q) && /^No\b/.test(a)), "the FAQ must say there are no calls");

  for (const bad of ["Weekly call with me", "WhatsApp support", "Chat with me", "A Zoom review", "1-to-1 coaching", "Free consultation"]) {
    assert.ok(contactIn(bad), bad);
  }
  assert.deepEqual(faqPromises([{ q: "Do I get calls with you?", a: "Yes, one a week." }]), ["Do I get calls with you?"]);
  assert.deepEqual(faqPromises([{ q: "What do I get?", a: "A plan, and I am on WhatsApp all day." }]), ["What do I get?"]);
});

test("no text of the page or the quiz promises a call or 1-to-1 coaching", async () => {
  /** A FAQ that asks about calls and answers "No." is the one place that may name them. */
  const noAnswers = new Set(copy.FAQ.items.filter(({ a }) => /^No\b/.test(a)).map(({ q, a }) => `${q} ${a}`));
  const promised = (texts: { path: string; text: string }[]) =>
    texts.filter(({ text }) => !noAnswers.has(text) && callIn(text.replace(PHOTO_SOURCE, ""))).map(({ path }) => path);
  assert.ok(allWords.length > 150);
  assert.ok(allWords.some(({ path }) => path.startsWith("quiz.QUESTIONS")) && allWords.some(({ path }) => path.startsWith("built")));
  assert.deepEqual(promised(allWords), []);
  for (const p of plans.PLANS) assert.equal(callIn(visible(await quizHtml(p))), null, p.name);

  for (const bad of ["A call every month", "Free consultation", "1-to-1 coaching", "One-to-one help", "Zoom review"]) {
    assert.deepEqual(promised([{ path: "bad", text: bad }]), ["bad"], bad);
  }
});

test("the method has one step for each letter of its name", async () => {
  assert.equal(copy.METHOD.steps.map(({ letter }) => letter).join(""), copy.HERO.method.split(" ")[0].replaceAll(".", ""));
  for (const { letter, h } of copy.METHOD.steps) assert.ok(h.startsWith(letter), h);
  const section = visible(await html("sections/Method.tsx"));
  for (const { h, p } of copy.METHOD.steps) assert.ok(section.includes(h) && section.includes(p), h);
});

/* ── The goal line ────────────────────────────────────────────────────── */

test("the goal figure never stands without its note", async () => {
  assert.deepEqual(copy.GOALS, { pro: "10 to 12 kg", plan: "5 to 6 kg" });
  assert.equal(copy.GOAL_KG, copy.GOALS.pro);
  assert.match(copy.GOAL_NOTE, /not a guarantee/);
  // These hold the bare figures by design; the components that use them are checked below.
  const bare = /^copy\.(?:GOAL_KG|GOALS_LINE|GOALS\.\w+)$/;
  const texts = [...allWords.filter(({ path }) => !bare.test(path)), ...strings({ ...results }, "results")];
  assert.ok(texts.length > 100);
  assert.deepEqual(texts.filter(({ text }) => goalAlone(text)).map(({ path }) => path), []);

  for (const { name, text } of files) {
    if (name.endsWith("premium-plans/copy.ts")) continue;
    assert.doesNotMatch(text, GOAL_FIGURE, `${name}: the figure comes from copy.ts`);
    if (/\b(?:GOAL_KG|GOALS|GOALS_LINE)\b/.test(text)) assert.match(text, /\{GOAL_NOTE\}/, `${name} shows a goal without GOAL_NOTE`);
  }

  const section = await html("sections/Plans.tsx");
  for (const p of plans.PLANS) {
    const card = visible(cardOf(section, p));
    assert.ok(card.includes(`Goal: lose ${copy.GOALS[p.id]} in ${plans.MONTHS} months`), `${p.name}: its goal is not on its card`);
  }
  assert.equal(goalAlone(visible(section)), false, "the plans show the note");

  const hero = await html("sections/Hero.tsx");
  assert.ok(visible(hero).includes(copy.GOAL_KG), "the hero shows the goal");
  assert.equal(goalAlone(visible(hero)), false, "the hero shows the note");
  assert.match(visible(hero), new RegExp(`${copy.HERO.method}\\s*${copy.GOAL_NOTE}`), "the note comes straight after the headline");

  for (const bad of ["Lose 10 to 12 kg", "Lose 5-6 kg", "10-12 kg down", "Lose 12 kg in 3 months"]) assert.ok(goalAlone(bad), bad);
  assert.equal(goalAlone(`Lose 10 to 12 kg. ${copy.GOAL_NOTE}`), false);
  const [asked] = strings([{ q: "Will I lose 10 to 12 kg?", a: "Yes." }], "faq");
  assert.ok(goalAlone(asked.text), "a question whose answer lacks the note");
});

/* ── The quiz ─────────────────────────────────────────────────────────── */

test("the quiz asks 12 to 15 questions, and the page says how many", async () => {
  const count = quiz.QUESTIONS.length;
  assert.ok(count >= 12 && count <= 15, `${count} questions`);
  assert.equal(new Set(quiz.QUESTIONS.map((q) => q.id)).size, count, "two questions share an id");
  assert.equal(quiz.QUESTIONS.at(-1)?.kind, "contact", "contact details come last");
  assert.ok(visible(await html("sections/HowItStarts.tsx")).includes(String(count)), "the page does not say how many");
});

test("no question or option of the quiz holds the goal figure", () => {
  const goalIn = (value: unknown) => strings(value, "quiz").filter(({ text }) => GOAL_FIGURE.test(text)).map(({ text }) => text);
  assert.deepEqual(goalIn(quiz.QUESTIONS), []);
  assert.deepEqual(goalIn([{ options: ["Up to 5 kg", copy.GOAL_KG] }]), [copy.GOAL_KG]);
});

/* ── The launch date ──────────────────────────────────────────────────── */

test("the New Year sale is named with its last day, and its words leave the page with it", async () => {
  assert.equal(plans.SALE_NAME, "New Year sale");
  assert.ok(plans.LAUNCH_LINE.startsWith(plans.SALE_NAME));
  const cards = await html("sections/Plans.tsx");
  assert.ok(visible(cards).includes(plans.LAUNCH_LINE), "the plans do not show the sale's last day");
  for (const p of plans.PLANS) assert.ok(visible(cardOf(cards, p)).includes(plans.SALE_NAME), `${p.name}: the sale is not named`);
  const users = files.filter(({ name, text }) => name.endsWith(".tsx") && /\b(?:LAUNCH_LINE|SALE_NAME)\b/.test(text));
  assert.ok(users.length > 0);
  for (const { name, text } of users) assert.match(text, /<LaunchOnly>/, `${name} shows the sale outside LaunchOnly`);
});

test("no pressure words and no countdown", async () => {
  const shown = [visible(await html("page.tsx")), ...(await Promise.all(plans.PLANS.map(async (p) => visible(await quizHtml(p)))))];
  for (const text of [...shown, ...allWords.map((w) => w.text)]) assert.doesNotMatch(text, PRESSURE);
  for (const bad of ["Only today", "Hurry", "3 seats left", "Countdown", "Limited time"]) assert.match(bad, PRESSURE);
});

test("the launch price ends with 31 January 2027 in India", () => {
  assert.equal(plans.launchEndsOn, "2027-01-31");
  // 23:59:59 in India is 18:29:59 UTC.
  const lastSecond = Date.UTC(2027, 0, 31, 18, 29, 59);
  assert.equal(plans.isLaunchOn(lastSecond), true);
  assert.equal(plans.isLaunchOn(lastSecond + 999), true);
  assert.equal(plans.isLaunchOn(lastSecond + 1000), false);
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  assert.ok(plans.LAUNCH_LINE.includes(day.format(lastSecond)), "the date shown is the date used");
});

/* ── Links ────────────────────────────────────────────────────────────── */

test("a plan button opens that plan's quiz", () => {
  for (const p of plans.PLANS) {
    for (const live of [true, false]) assert.equal(plans.planHref({ ...p, live }), `/premium-plans/start/${p.id}`);
    assert.ok(plans.planButton(p).includes(p.name) && plans.planButton(p).includes(plans.rupees(p.launch)));
  }
  assert.match(plans.planLine, /questions first/);
});

test("the payment button opens Cashfree when live, and WhatsApp with the plan's name when not", () => {
  for (const p of plans.PLANS) {
    assert.equal(p.live, true, `${p.name} is live`);
    const live: Plan = { ...p, live: true };
    const off: Plan = { ...p, live: false };
    assert.equal(plans.payHref(live), p.cashfree);
    assert.equal(new URL(p.cashfree).origin, "https://payments.cashfree.com");
    assert.ok(p.cashfree.endsWith(`-${p.launch}`), `${p.name}: the form's name holds another amount`);
    assert.match(plans.payButton(live), /Cashfree/);
    assert.ok(plans.payButton(live).includes(plans.rupees(p.launch)));
    assert.doesNotMatch(plans.payLine(live), /WhatsApp/);

    const chat = new URL(plans.payHref(off));
    assert.equal(chat.origin + chat.pathname, "https://wa.me/919104393630");
    assert.ok(chat.searchParams.get("text")?.includes(p.name), p.name);
    for (const words of [plans.payButton(off), plans.payLine(off)]) {
      assert.match(words, /WhatsApp/);
      assert.doesNotMatch(words, /Cashfree/);
    }
  }
  assert.equal(new Set(plans.PLANS.map((p) => p.cashfree)).size, plans.PLANS.length, "each plan has its own form");
});

/* ── Search engines ───────────────────────────────────────────────────── */

test("the page and the quiz are noindex and not in the sitemap", async () => {
  const { metadata } = await import(pathToFileURL(join(PAGE, "layout.tsx")).href);
  assert.deepEqual(metadata.robots, { index: false, follow: false });
  // The quiz sits under this layout. A page or layout of its own may only repeat the rule.
  assert.ok(quizPages().length > 0, "no quiz page");
  for (const { name, text } of files.filter((f) => /premium-plans\/start\/.*(?:page|layout)\.tsx$/.test(f.name))) {
    if (/\brobots\b/.test(text)) assert.match(text, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/, name);
  }
  const sitemap = (await import("../app/sitemap.ts")).default().map((entry) => entry.url);
  assert.ok(sitemap.length > 0);
  const listed = (urls: string[]) => urls.filter((url) => url.includes("premium-plans"));
  assert.deepEqual(listed(sitemap), []);
  assert.equal(listed([...sitemap, "https://www.swapnilumbarkarfitness.in/premium-plans"]).length, 1);
});
