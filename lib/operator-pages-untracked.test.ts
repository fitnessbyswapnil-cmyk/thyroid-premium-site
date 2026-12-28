import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { INTERNAL_PATHS, NO_META_PATHS, PRODUCTION_HOST, inlineHostGuard, inlineNoMetaTest, isInternalPath, isNoMetaPath } from "./tracking-host.ts";

// The operator pages (/admin, /crm, /inbox) show client names, numbers and
// health conversations. GTM's container fires Clarity's session recorder and
// the Meta pixel on every page it loads on, so no tracking snippet may run
// there. Everything else on the production host keeps tracking exactly as
// before. Both directions are checked by RUNNING the code, not by reading it.

const root = join(import.meta.dirname, "..");
const FUNNEL = ["/", "/decode", "/decode/quiz", "/webinar", "/webinar/confirmed", "/privacy", "/payment", "/booking-confirmed"];
const OPERATOR = ["/admin", "/admin/", "/admin/today", "/crm", "/crm/x", "/inbox", "/inbox/thread", "/map/AAAA", "/r/AAAA", "/r"];
const LOOKALIKES = ["/administrator", "/admins", "/crm-guide", "/inboxes", "/decode/admin", "/maps", "/refund-policy", "/robots.txt", "/decode/r/AAAA"];

type Loc = { hostname: string; pathname?: string };
const passes = (loc: Loc) =>
  (new Function("location", `${inlineHostGuard()} return true;`) as (l: Loc) => boolean | undefined)(loc) === true;

test("the guard stops every tracking snippet on the operator pages", () => {
  for (const pathname of OPERATOR) assert.equal(passes({ hostname: PRODUCTION_HOST, pathname }), false, pathname);
});

test("the guard still lets the funnel pages, and look-alike paths, track", () => {
  for (const pathname of [...FUNNEL, ...LOOKALIKES]) assert.equal(passes({ hostname: PRODUCTION_HOST, pathname }), true, pathname);
});

test("off the production host nothing tracks, operator page or not", () => {
  for (const pathname of ["/decode", "/admin"]) {
    assert.equal(passes({ hostname: "localhost", pathname }), false);
    assert.equal(passes({ hostname: "thyroid-funnel.workers.dev", pathname }), false);
  }
});

test("isInternalPath and the inline guard agree on every path", () => {
  for (const pathname of [...FUNNEL, ...OPERATOR, ...LOOKALIKES]) {
    assert.equal(isInternalPath(pathname), !passes({ hostname: PRODUCTION_HOST, pathname }), pathname);
  }
  assert.equal(isInternalPath(undefined), false);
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

// The plans page and its questions send nothing to Meta. Everything else about
// them is tracked as on any public page.
const NO_META = ["/premium-plans", "/premium-plans/", "/premium-plans/start/pro", "/premium-plans/start/plan"];
const NOT_PLANS = ["/premium-plans-old", "/premium", "/decode/premium-plans", ...FUNNEL];

test("the pages that send nothing to Meta: the list, the inline test and a real page behind each", () => {
  const inline = (pathname: string) => new Function("location", `return ${inlineNoMetaTest()};`)({ pathname }) as boolean;
  for (const p of NO_META) assert.deepEqual([isNoMetaPath(p), inline(p)], [true, true], p);
  for (const p of NOT_PLANS) assert.deepEqual([isNoMetaPath(p), inline(p)], [false, false], p);
  assert.equal(isNoMetaPath(undefined), false);
  for (const path of NO_META_PATHS) assert.ok(existsSync(join(root, "app", path, "page.tsx")), `app${path}/page.tsx`);
});

// The GTM snippets, read out of GTM.tsx and filled in the way React fills them.
// Only the guard, the plans-page test and the container's own ids are substituted; the loader host is
// whatever the file says, so the tests below run the URL that actually ships.
const gtmTsx = readFileSync(join(root, "app/components/tracking/GTM.tsx"), "utf8");
const fill = (template: string) =>
  template
    .replaceAll("${inlineHostGuard()}", inlineHostGuard())
    .replaceAll("${inlineNoMetaTest()}", inlineNoMetaTest())
    .replaceAll("${META_TAG_TEMPLATE}", gtmTsx.match(/const META_TAG_TEMPLATE = "([^"]+)";/)?.[1] ?? "${missing}")
    .replaceAll("${GTM_ID}", "GTM-TEST");
const scriptTemplate = gtmTsx.match(/__html: `(\(function\(\)\{\$\{inlineHostGuard\(\)\}[\s\S]*?)`,/)?.[1];
const noscriptTemplate = gtmTsx.match(/__html: `(<iframe[\s\S]*?)`,/)?.[1];

// Google's own host. The Stape host (lime.) the container used to load from was
// cancelled and now answers 404 behind a self-signed certificate.
const GTM_LOADER = "https://www.googletagmanager.com/gtm.js?id=GTM-TEST";
const GTM_NOSCRIPT = "https://www.googletagmanager.com/ns.html?id=GTM-TEST";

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

test("the GTM snippet as written loads the container on funnel pages and never on operator pages", () => {
  const loadsGtm = (pathname: string) => {
    const { inserted } = runGtmSnippet({ hostname: PRODUCTION_HOST, pathname });
    return inserted.length === 1 && inserted[0] === GTM_LOADER;
  };
  for (const p of FUNNEL) assert.equal(loadsGtm(p), true, `GTM must still load on ${p}`);
  for (const p of OPERATOR) assert.equal(loadsGtm(p), false, `GTM must not load on ${p}`);
});

test("the plans pages load GTM with the Meta template blocked before GTM starts; no other page blocks anything", () => {
  const pushed = (pathname: string) => {
    const { inserted, dataLayer } = runGtmSnippet({ hostname: PRODUCTION_HOST, pathname });
    assert.deepEqual(inserted, [GTM_LOADER], `GTM still loads on ${pathname}`);
    return dataLayer as Record<string, unknown>[];
  };
  for (const p of NO_META) {
    const dl = pushed(p);
    assert.deepEqual(dl[0], { "gtm.blocklist": ["cvt_5RM3Q"] }, p);
    assert.equal(dl[1].event, "gtm.js", p);
  }
  for (const p of NOT_PLANS) assert.deepEqual(pushed(p).map((x) => Object.keys(x).sort()), [["event", "gtm.start"]], p);
});

test("on the production host the container loads from googletagmanager.com, never the Stape host", () => {
  assert.ok(scriptTemplate);
  const code = fill(scriptTemplate);
  assert.ok(!code.includes("lime."), "the generated GTM snippet still names the cancelled Stape host");
  const { inserted, dataLayer } = runGtmSnippet({ hostname: PRODUCTION_HOST, pathname: "/decode" });
  assert.deepEqual(inserted, [GTM_LOADER]);
  assert.ok(Array.isArray(dataLayer) && dataLayer.length === 1, "gtm.start is pushed once before the loader");
});

test("off the production host, and on operator pages, the snippet loads nothing and leaves no dataLayer", () => {
  const blocked: Loc[] = [
    { hostname: "localhost", pathname: "/decode" },
    { hostname: "thyroid-funnel.workers.dev", pathname: "/decode" },
    { hostname: "thyroid-premium-site-git-main.vercel.app", pathname: "/" },
    { hostname: "swapnilumbarkarfitness.in", pathname: "/decode" },
    { hostname: PRODUCTION_HOST, pathname: "/admin" },
    { hostname: PRODUCTION_HOST, pathname: "/crm/x" },
    { hostname: PRODUCTION_HOST, pathname: "/inbox" },
  ];
  for (const loc of blocked) {
    const { inserted, dataLayer } = runGtmSnippet(loc);
    assert.deepEqual(inserted, [], `${loc.hostname}${loc.pathname} must not load GTM`);
    assert.equal(dataLayer, undefined, `${loc.hostname}${loc.pathname} must not start a dataLayer`);
  }
});

test("the no-JS iframe points at googletagmanager.com too", () => {
  assert.ok(noscriptTemplate, "GTM.tsx no longer renders the noscript iframe");
  const html = fill(noscriptTemplate);
  assert.doesNotMatch(html, /\$\{/, "an unfilled placeholder is left in the noscript iframe");
  assert.equal(html.match(/src="([^"]+)"/)?.[1], GTM_NOSCRIPT);
  assert.ok(!html.includes("lime."), "the noscript iframe still names the cancelled Stape host");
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
// of an operator page loads no GTM, but navigating INTO one from a public page
// keeps the GTM that page loaded, so the tracker itself must skip them.
test("the route tracker never pushes a page_view for an operator page", () => {
  const src = readFileSync(join(root, "app/components/tracking/RouteTracker.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const skip = src.indexOf("if (isInternalPath(pathname)) return;");
  const push = src.indexOf("trackPageView(pathname)");
  assert.ok(skip > 0, "RouteTracker checks isInternalPath");
  assert.ok(push > skip, "the operator-page check runs before the page_view push");
  assert.match(src, /import \{ isInternalPath, isNoMetaPath, isTrackingHost \} from "@\/lib\/tracking-host"/);
});
