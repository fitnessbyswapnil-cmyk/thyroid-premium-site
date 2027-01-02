/**
 * The site-wide legal footer (app/components/legal/LegalFooter.tsx), checked by
 * RENDERING it, not by reading its source. JSX drops the space at a line break
 * next to a tag, so "agree to our" + <a> can lose its space in a way no
 * source-text check sees; the rendered text cannot hide that.
 *
 * How: TypeScript (already a dev dependency) turns the .tsx into JavaScript,
 * its imports are pointed at real files (next/navigation at a stub that
 * returns the path under test), and react-dom/server renders it to HTML.
 *
 * What it holds: the §2 notice word for word, every link's href, new-tab
 * links carrying rel="noopener" (mailto excepted), Email and year read from
 * LEGAL_DETAILS rather than typed, and no footer on the operator tools.
 * /decode, its quiz and /premium-plans carry one short line of the same links instead of the
 * full footer; the full one is checked on "/" and "/privacy".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LEGAL_DETAILS } from "./details.ts";

const root = join(import.meta.dirname, "../..");
const requireFromRoot = createRequire(join(root, "package.json"));

/** The spec's §2 notice, exactly as developer-instructions §2 prints it. */
const NOTICE =
  "By using this website, submitting a form, booking or attending a consultation, or making a payment, " +
  "you agree to our Terms of Service and No-Refund Policy. " +
  "Heal Thyroid with Swapnil offers lifestyle coaching only and does not provide medical treatment.";

const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

/** Points an import of the transpiled component at a URL node can load from a data: module. */
function resolveSpecifier(spec: string): string {
  if (spec === "next/navigation") return stub("export const usePathname = () => globalThis.__legalFooterPath;");
  if (spec.startsWith("@/")) {
    const file = join(root, spec.slice(2));
    return pathToFileURL(/\.tsx?$/.test(file) ? file : `${file}.ts`).href;
  }
  if (spec.startsWith(".")) throw new Error(`LegalFooter.tsx: use an @/ import, not ${spec}`);
  return pathToFileURL(requireFromRoot.resolve(spec)).href;
}

async function loadFooter(): Promise<FC> {
  const source = readFileSync(join(root, "app/components/legal/LegalFooter.tsx"), "utf8");
  const js = ts
    .transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolveSpecifier(spec)}${q}`);
  const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
  return mod.default;
}

const Footer = await loadFooter();
const render = (pathname: string) => {
  (globalThis as { __legalFooterPath?: string }).__legalFooterPath = pathname;
  return renderToStaticMarkup(createElement(Footer));
};

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
/** The visible text of the <p> with this class: tags gone, whitespace collapsed as a browser would. */
function paragraph(html: string, cls: string): string {
  const inner = html.match(new RegExp(`<p class="${cls}">([\\s\\S]*?)</p>`))?.[1];
  assert.ok(inner !== undefined, `no <p class="${cls}"> in the footer`);
  return decode(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}
const links = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, text]) => ({
    text: decode(text).trim(),
    href: decode(attrs.match(/href="([^"]*)"/)?.[1] ?? ""),
    target: attrs.match(/target="([^"]*)"/)?.[1],
    rel: attrs.match(/rel="([^"]*)"/)?.[1],
    label: attrs.match(/aria-label="([^"]*)"/)?.[1],
  }));

const PUBLIC = ["/", "/decode", "/decode/quiz", "/premium-plans", "/privacy", "/terms-of-service", "/refund-policy",
  "/session-booked", "/booking-confirmed", "/payment-success", "/administrator", "/crm-guide"];
const INTERNAL = ["/admin", "/admin/today", "/crm", "/crm/x", "/inbox", "/inbox/thread",
  "/quiz-lab", "/quiz-lab/casefile", "/quiz-lab/consultation", "/quiz-lab/signature"];
/** Pages the full footer's wording is checked on, and pages with the short line. */
const FULL = ["/", "/privacy"];
const SHORT = ["/decode", "/premium-plans", "/premium-plans/x"];
/** Where she pays, under her score. */
const PAYS = "/decode/quiz";

test("the notice reads exactly as §2 of the developer instructions", () => {
  for (const p of FULL) assert.equal(paragraph(render(p), "legal-footer__notice"), NOTICE, p);
});

test("the links row is Terms · No-Refund · Privacy · Contact, with the right hrefs", () => {
  for (const p of FULL) {
    const html = render(p);
    assert.equal(
      paragraph(html, "legal-footer__links"),
      "Terms of Service · No-Refund Policy · Privacy Policy · Contact",
      p,
    );
    const row = html.match(/<p class="legal-footer__links">([\s\S]*?)<\/p>/)![1];
    assert.deepEqual(
      links(row).map(({ text, href }) => [text, href]),
      [
        ["Terms of Service", "/terms-of-service"],
        ["No-Refund Policy", "/refund-policy"],
        ["Privacy Policy", "/privacy"],
        ["Contact", `mailto:${LEGAL_DETAILS.email}`],
      ],
      p,
    );
  }
});

test("the notice links to the two policies", () => {
  for (const p of FULL) {
    const notice = render(p).match(/<p class="legal-footer__notice">([\s\S]*?)<\/p>/)![1];
    assert.deepEqual(
      links(notice).map(({ text, href }) => [text, href]),
      [
        ["Terms of Service", "/terms-of-service"],
        ["No-Refund Policy", "/refund-policy"],
      ],
      p,
    );
  }
});

test("every page link opens a new tab with rel=noopener; the mailto does not", () => {
  for (const [p, count] of [["/", 6], ["/privacy", 6], ["/decode", 4], ["/decode/quiz", 4], ["/premium-plans", 4]] as const) {
    const all = links(render(p));
    assert.equal(all.length, count, p);
    for (const l of all) {
      if (l.href.startsWith("mailto:")) {
        assert.equal(l.target, undefined, "Contact (mailto) must not open a new tab");
        assert.equal(l.rel, undefined);
      } else {
        assert.equal(l.target, "_blank", l.text);
        assert.equal(l.rel, "noopener", l.text);
      }
    }
  }
});

test("the copyright line takes its year from LEGAL_DETAILS", () => {
  for (const p of FULL) {
    assert.equal(
      paragraph(render(p), "legal-footer__copy"),
      `© ${LEGAL_DETAILS.copyrightYear} Heal Thyroid with Swapnil · Swapnil Umbarkar · Mumbai, Maharashtra, India`,
      p,
    );
  }
});

test("/decode and /premium-plans get one short line: Terms · Refunds · Privacy · Contact", () => {
  for (const p of SHORT) {
    const html = render(p);
    assert.equal(paragraph(html, "legal-footer__links"), "Terms · Refunds · Privacy · Contact", p);
    assert.deepEqual(
      links(html).map(({ text, href, label }) => [text, href, label]),
      [
        ["Terms", "/terms-of-service", "Terms of Service"],
        ["Refunds", "/refund-policy", "Refunds: No-Refund Policy"],
        ["Privacy", "/privacy", "Privacy Policy"],
        ["Contact", `mailto:${LEGAL_DETAILS.email}`, undefined],
      ],
      p,
    );
    for (const { text, label } of links(html)) {
      if (label) assert.ok(label.includes(text), `${p}: the name "${label}" must contain the word shown, "${text}"`);
    }
  }
});

test("the quiz says what she accepts by paying above the same four links, only while the payment is on the page", () => {
  const html = render(PAYS);
  const sentence = '<p class="legal-footer__pay">By paying you accept the Terms and refund policy.</p>';
  assert.ok(html.includes(sentence));
  assert.equal(html.replace(sentence, ""), render("/decode"), "and nothing else differs");
  for (const p of [...SHORT, ...FULL]) assert.ok(!render(p).includes("legal-footer__pay"), p);
  const css = readFileSync(join(root, "app/legal.css"), "utf8");
  assert.match(css, /body:not\(:has\(\.co-form\)\) \.legal-footer__pay \{\s*display: none;/);
  // .co-form is the box the pay step stands in.
  assert.match(readFileSync(join(root, "app/components/CallOffer.tsx"), "utf8"), /<div className="co-form">\{children\}<\/div>/);
});

test("the short line is all there is: no notice, no copyright line", () => {
  for (const p of SHORT) {
    const html = render(p);
    assert.equal(html.match(/<p[ >]/g)?.length, 1, p);
    assert.doesNotMatch(html, /legal-footer__notice|legal-footer__copy|By using this website|©/, p);
  }
});

test("only whole path segments get the short line; look-alike paths keep the full footer", () => {
  const full = render("/");
  for (const p of ["/decode-x", "/decode-x/quiz", "/decoder", "/x/decode",
    "/premium-plans-x", "/premium-plans-x/y", "/premium-plansx", "/x/premium-plans"]) assert.equal(render(p), full, p);
  assert.equal(render("/decode/quiz/x"), render(PAYS));
  assert.equal(render("/decode/quizzes"), render("/decode"));
  assert.equal(render("/premium-plans/x"), render("/decode"));
});

test("email and year are never typed into the component", () => {
  const source = readFileSync(join(root, "app/components/legal/LegalFooter.tsx"), "utf8");
  assert.doesNotMatch(source, /mailto:[a-z0-9._%+-]+@/i, "the Contact address must come from LEGAL_DETAILS.email");
  assert.doesNotMatch(source, /©\s*20\d\d/, "the year must come from LEGAL_DETAILS.copyrightYear");
});

test("every public page gets exactly one footer", () => {
  for (const p of PUBLIC) {
    const html = render(p);
    assert.equal(html.match(/class="legal-footer"/g)?.length, 1, p);
  }
});

test("the operator tools and the quiz-lab drafts get none", () => {
  for (const p of INTERNAL) assert.equal(render(p), "", p);
});
