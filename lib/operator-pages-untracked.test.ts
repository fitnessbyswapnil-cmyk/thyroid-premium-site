import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClarityTagger } from "../app/lib/clarity.ts";
import { INTERNAL_PATHS, PRODUCTION_HOST, UNTRACKED_PATHS, inlineHostGuard, isInternalPath, isPlansPath, isUntrackedPath } from "./tracking-host.ts";

// The operator pages (/admin, /crm, /inbox) show client names, numbers and
// health conversations. GTM's container fires Clarity's session recorder and
// the Meta pixel on every page it loads on, so no tracking snippet may run
// there. The plans page and its questions (/premium-plans) are untracked in the
// same way. Everything else on the production host keeps tracking exactly as
// before. Both directions are checked by RUNNING the code, not by reading it.

const root = join(import.meta.dirname, "..");
const FUNNEL = ["/", "/decode", "/decode/quiz", "/webinar", "/webinar/confirmed", "/privacy", "/payment", "/booking-confirmed"];
const OPERATOR = ["/admin", "/admin/", "/admin/today", "/crm", "/crm/x", "/inbox", "/inbox/thread", "/map/AAAA", "/r/AAAA", "/r"];
const PLANS = ["/premium-plans", "/premium-plans/", "/premium-plans/start/pro", "/premium-plans/start/plan", "/premium-plans/no-such-page"];
const UNTRACKED = [...OPERATOR, ...PLANS];
const LOOKALIKES = ["/premium-plans-old", "/premium", "/decode/premium-plans", "/administrator", "/admins", "/crm-guide", "/inboxes", "/decode/admin", "/maps", "/refund-policy", "/robots.txt", "/decode/r/AAAA"];

type Loc = { hostname: string; pathname?: string };
const passes = (loc: Loc) =>
  (new Function("location", `${inlineHostGuard()} return true;`) as (l: Loc) => boolean | undefined)(loc) === true;

test("the guard stops every tracking snippet on the operator pages and the plans pages", () => {
  for (const pathname of UNTRACKED) assert.equal(passes({ hostname: PRODUCTION_HOST, pathname }), false, pathname);
});

test("the guard still lets the funnel pages, and look-alike paths, track", () => {
  for (const pathname of [...FUNNEL, ...LOOKALIKES]) assert.equal(passes({ hostname: PRODUCTION_HOST, pathname }), true, pathname);
});

test("off the production host nothing tracks, operator page or not", () => {
  for (const pathname of ["/decode", "/admin", "/premium-plans"]) {
    assert.equal(passes({ hostname: "localhost", pathname }), false);
    assert.equal(passes({ hostname: "thyroid-funnel.workers.dev", pathname }), false);
  }
});

test("isUntrackedPath and the inline guard agree on every path", () => {
  for (const pathname of [...FUNNEL, ...UNTRACKED, ...LOOKALIKES]) {
    assert.equal(isUntrackedPath(pathname), !passes({ hostname: PRODUCTION_HOST, pathname }), pathname);
  }
  assert.equal(isUntrackedPath(undefined), false);
});

test("untracked is the operator list plus the plans page, and the plans page is not an operator page", () => {
  assert.deepEqual([...UNTRACKED_PATHS], [...INTERNAL_PATHS, "/premium-plans"]);
  for (const p of PLANS) assert.deepEqual([isPlansPath(p), isInternalPath(p)], [true, false], p);
  for (const p of OPERATOR) assert.deepEqual([isPlansPath(p), isInternalPath(p)], [false, true], p);
  for (const p of [...FUNNEL, ...LOOKALIKES]) assert.deepEqual([isPlansPath(p), isInternalPath(p)], [false, false], p);
  assert.deepEqual([isPlansPath(undefined), isInternalPath(undefined)], [false, false]);
  assert.ok(existsSync(join(root, "app/premium-plans/page.tsx")), "a rename would leave the page tracked");
});

// /crm has no page of its own since OPS-03: next.config.ts sends it to the
// Pipeline tab of /admin. It is still an operator path, so it stays on the
// list and stays untracked (the OPERATOR cases above run it).
const REDIRECTED_OPERATOR_PATHS: Record<string, string> = { "/crm": "/admin#pipeline" };
// The private client pages have no page of their own, only one per token.
const TOKEN_PAGES = new Set(["/map", "/r"]);

test("every operator path is a real page or a redirect to one, so a rename cannot leave one tracked", () => {
  const config = readFileSync(join(root, "next.config.ts"), "utf8");
  for (const path of INTERNAL_PATHS) {
    if (TOKEN_PAGES.has(path)) {
      assert.ok(existsSync(join(root, "app", path, "[token]", "page.tsx")), `app${path}/[token]/page.tsx`);
      continue;
    }
    const to = REDIRECTED_OPERATOR_PATHS[path];
    if (!to) {
      assert.ok(existsSync(join(root, "app", path, "page.tsx")), `app${path}/page.tsx`);
      continue;
    }
    assert.ok(config.includes(`{ source: "${path}", destination: "${to}", permanent: false }`), `${path} redirects to ${to}`);
    assert.equal(existsSync(join(root, "app", path)), false, `app${path} holds no screen of its own`);
    assert.equal(isInternalPath(to.split("#")[0]), true, `${path} lands on an operator page`);
    assert.ok(existsSync(join(root, "app", to.split("#")[0], "page.tsx")), `${to} is a real page`);
  }
});

test("/crm is still an operator path: on the list, and untracked with or without a sub-path", () => {
  assert.ok((INTERNAL_PATHS as readonly string[]).includes("/crm"));
  for (const pathname of ["/crm", "/crm/x"]) {
    assert.equal(isInternalPath(pathname), true, pathname);
    assert.equal(passes({ hostname: PRODUCTION_HOST, pathname }), false, pathname);
  }
});

// The GTM snippets, read out of GTM.tsx and filled in the way React fills them.
// Only the guard and the container's own id are substituted; the loader host is
// whatever the file says, so the tests below run the URL that actually ships.
const gtmTsx = readFileSync(join(root, "app/components/tracking/GTM.tsx"), "utf8");
const fill = (template: string) =>
  template
    .replaceAll("${inlineHostGuard()}", inlineHostGuard())
    .replaceAll("${GTM_ID}", "GTM-TEST");
const scriptTemplate = gtmTsx.match(/__html: `(\(function\(\)\{\$\{inlineHostGuard\(\)\}[\s\S]*?)`,/)?.[1];

// Google's own host. The Stape host (lime.) the container used to load from was
// cancelled and now answers 404 behind a self-signed certificate.
const GTM_LOADER = "https://www.googletagmanager.com/gtm.js?id=GTM-TEST";

/** Runs the real snippet; returns the src of every script it inserted, and the dataLayer. */
function runGtmSnippet(loc: Loc) {
  assert.ok(scriptTemplate, "GTM.tsx no longer builds its snippet around inlineHostGuard()");
  const code = fill(scriptTemplate);
  assert.doesNotMatch(code, /\$\{/, "an unfilled placeholder is left in the snippet");
  const inserted: string[] = [];
  const first = { parentNode: { insertBefore: (el: { src: string }) => inserted.push(el.src) } };
  const document = { getElementsByTagName: () => [first], createElement: () => ({}) };
  const window: Record<string, unknown> = {};
  new Function("window", "document", "location", code)(window, document, loc);
  return { inserted, dataLayer: window.dataLayer };
}

test("the GTM snippet as written loads the container on funnel pages and never on operator or plans pages", () => {
  const loadsGtm = (pathname: string) => {
    const { inserted } = runGtmSnippet({ hostname: PRODUCTION_HOST, pathname });
    return inserted.length === 1 && inserted[0] === GTM_LOADER;
  };
  for (const p of FUNNEL) assert.equal(loadsGtm(p), true, `GTM must still load on ${p}`);
  for (const p of UNTRACKED) assert.equal(loadsGtm(p), false, `GTM must not load on ${p}`);
});

test("on the production host the container loads from googletagmanager.com, never the Stape host", () => {
  assert.ok(scriptTemplate);
  const code = fill(scriptTemplate);
  assert.ok(!code.includes("lime."), "the generated GTM snippet still names the cancelled Stape host");
  const { inserted, dataLayer } = runGtmSnippet({ hostname: PRODUCTION_HOST, pathname: "/decode" });
  assert.deepEqual(inserted, [GTM_LOADER]);
  assert.ok(Array.isArray(dataLayer) && dataLayer.length === 1, "gtm.start is pushed once before the loader");
});

test("off the production host, and on operator and plans pages, the snippet loads nothing and leaves no dataLayer", () => {
  const blocked: Loc[] = [
    { hostname: "localhost", pathname: "/decode" },
    { hostname: "thyroid-funnel.workers.dev", pathname: "/decode" },
    { hostname: "thyroid-premium-site-git-main.vercel.app", pathname: "/" },
    { hostname: "swapnilumbarkarfitness.in", pathname: "/decode" },
    { hostname: PRODUCTION_HOST, pathname: "/admin" },
    { hostname: PRODUCTION_HOST, pathname: "/crm/x" },
    { hostname: PRODUCTION_HOST, pathname: "/inbox" },
    { hostname: PRODUCTION_HOST, pathname: "/premium-plans" },
    { hostname: PRODUCTION_HOST, pathname: "/premium-plans/start/pro" },
  ];
  for (const loc of blocked) {
    const { inserted, dataLayer } = runGtmSnippet(loc);
    assert.deepEqual(inserted, [], `${loc.hostname}${loc.pathname} must not load GTM`);
    assert.equal(dataLayer, undefined, `${loc.hostname}${loc.pathname} must not start a dataLayer`);
  }
});

// The no-JS iframe, rendered for real: usePathname answers during prerendering,
// so what this returns for a path is what that page's HTML carries.
async function loadNoScript(): Promise<FC> {
  const stub = "data:text/javascript,export const usePathname = () => globalThis.__noScriptPath;";
  const fromRoot = createRequire(join(root, "package.json"));
  const url = (spec: string) =>
    spec === "next/navigation" ? stub
    : spec.startsWith("@/") ? pathToFileURL(join(root, `${spec.slice(2)}.ts`)).href
    : pathToFileURL(fromRoot.resolve(spec)).href;
  const js = ts
    .transpileModule(readFileSync(join(root, "app/components/tracking/GTMNoScript.tsx"), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${url(spec)}${q}`);
  const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
  return mod.GTMNoScript;
}

test("the no-JS iframe is in the HTML of funnel pages, from googletagmanager.com, and of no operator or plans page", async () => {
  const NoScript = await loadNoScript();
  const html = (pathname: string) => {
    (globalThis as { __noScriptPath?: string }).__noScriptPath = pathname;
    return renderToStaticMarkup(createElement(NoScript));
  };
  for (const p of [...FUNNEL, ...LOOKALIKES]) {
    assert.match(html(p), /^<noscript><iframe src="https:\/\/www\.googletagmanager\.com\/ns\.html\?id=GTM-[A-Z0-9]+" /, p);
  }
  for (const p of UNTRACKED.filter((path) => !path.endsWith("/no-such-page"))) assert.equal(html(p), "", p);
});

test("the root layout mounts only the guarded trackers, and the direct pixel sits behind the same guard", () => {
  const code = (p: string) =>
    readFileSync(join(root, p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const layout = code("app/layout.tsx");
  for (const tag of ["MetaPixelHead", "PageViewServerLeg", "GTMScript", "GTMNoScript", "RouteTracker"]) {
    assert.equal(layout.split(`<${tag} />`).length, 2, `${tag} is mounted once`);
  }
  assert.doesNotMatch(layout, /<script|<Script|<iframe|dangerouslySetInnerHTML/i, "a script here needs its own guard");
  assert.ok(code("app/components/tracking/MetaPixel.tsx").includes("__html: `(function(){${inlineHostGuard()}${directPixelSnippet("));
});

test("the Clarity stage tag is set on a funnel page and never on an operator or plans page", () => {
  const tagged = (pathname: string) => {
    const calls: unknown[][] = [];
    const win = { clarity: (...a: unknown[]) => calls.push(a), location: { hostname: PRODUCTION_HOST, pathname } };
    createClarityTagger({ win: () => win, setTimer: () => undefined, now: () => 0 })("funnel_stage", "quiz_started");
    return calls.length;
  };
  for (const p of FUNNEL) assert.equal(tagged(p), 1, p);
  for (const p of UNTRACKED) assert.equal(tagged(p), 0, p);
});

test("no code reads NEXT_PUBLIC_SGTM_URL or loads from the Stape host, so a stale build variable cannot bring it back", () => {
  // Code shapes, not bare words: a comment may still name the old host and
  // variable as history (GTM.tsx does), but nothing may read or load them.
  const banned = [
    /\benv\s*(?:\.|\[\s*["'`])NEXT_PUBLIC_SGTM_URL/, // process.env.X, env["X"]
    /["'`]NEXT_PUBLIC_SGTM_URL["'`]\s*:/, // a vars entry in wrangler.jsonc
    /https?:\/\/lime\./, // the host as a URL
  ];
  const self = join("lib", "operator-pages-untracked.test.ts");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/\.(?:[cm]?[jt]sx?|jsonc?)$/.test(entry.name)) files.push(rel);
    }
  };
  walk("app");
  walk("lib");
  for (const f of ["middleware.ts", "next.config.ts", "custom-worker.js", "wrangler.jsonc", "open-next.config.ts"]) {
    if (existsSync(join(root, f))) files.push(f);
  }
  assert.ok(files.includes(join("app", "components", "tracking", "GTM.tsx")), "the sweep must cover GTM.tsx");
  for (const f of files) {
    if (f === self) continue;
    const text = readFileSync(join(root, f), "utf8");
    for (const pattern of banned) assert.doesNotMatch(text, pattern, `${f} still reads or loads the Stape host`);
  }
});

// RouteTracker pushes page_view on every client-side route change. A hard load
// of an untracked page loads no GTM, but navigating INTO one from a public page
// keeps the GTM that page loaded, so the tracker itself must skip them.
test("the route tracker never pushes a page_view for an operator or plans page", () => {
  const src = readFileSync(join(root, "app/components/tracking/RouteTracker.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const skip = src.indexOf("if (isUntrackedPath(pathname)) return;");
  const push = src.indexOf("trackPageView(pathname)");
  assert.ok(skip > 0, "RouteTracker checks isUntrackedPath");
  assert.ok(push > skip, "the check runs before the page_view push");
  assert.match(src, /import \{ isTrackingHost, isUntrackedPath \} from "@\/lib\/tracking-host"/);
});
