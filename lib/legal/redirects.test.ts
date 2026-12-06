/**
 * Legal pages: the six guessed URLs reach the two main pages with a 301 (the
 * spec's code, not Next's default 308 for `permanent: true`), and the main
 * pages are in the sitemap and open to crawlers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

type Rule = { source: string; destination: string; statusCode?: number; permanent?: boolean };

const EXPECTED: Record<string, string> = {
  "/terms": "/terms-of-service",
  "/terms-and-conditions": "/terms-of-service",
  "/policy": "/terms-of-service",
  "/refunds": "/refund-policy",
  "/refund": "/refund-policy",
  "/cancellation-policy": "/refund-policy",
};

async function rules(): Promise<Rule[]> {
  const { default: config } = await import("../../next.config.ts");
  return (await config.redirects!()) as Rule[];
}

test("each legal alias redirects to its main page with a 301", async () => {
  const all = await rules();
  for (const [source, destination] of Object.entries(EXPECTED)) {
    const hits = all.filter((r) => r.source === source);
    assert.equal(hits.length, 1, `${source} must have exactly one redirect`);
    const [r] = hits;
    assert.equal(r.destination, destination, `${source} goes to ${r.destination}`);
    assert.equal(r.statusCode, 301, `${source} must send 301`);
    assert.equal(r.permanent, undefined, `${source}: Next rejects permanent and statusCode together`);
  }
});

test("the main legal pages are not themselves redirected", async () => {
  const sources = new Set((await rules()).map((r) => r.source));
  for (const page of ["/terms-of-service", "/refund-policy"]) {
    assert.ok(!sources.has(page), `${page} must be a page, not a redirect`);
  }
});

test("the sitemap lists both main legal pages and no archived version", async () => {
  const { default: sitemap } = await import("../../app/sitemap.ts");
  const urls = sitemap().map((e) => e.url);
  for (const page of ["/terms-of-service", "/refund-policy"]) {
    assert.ok(urls.includes(`https://www.swapnilumbarkarfitness.in${page}`), `${page} is missing from the sitemap`);
  }
  assert.deepEqual(urls.filter((u) => /\/v\d/.test(u)), [], "archived policy versions stay out of the sitemap");
});

test("robots.txt does not block the legal pages", async () => {
  const { default: robots } = await import("../../app/robots.ts");
  const r = robots();
  const disallow = (Array.isArray(r.rules) ? r.rules : [r.rules]).flatMap((x) => [x.disallow ?? []].flat());
  for (const page of ["/terms-of-service", "/refund-policy"]) {
    assert.ok(!disallow.some((d) => page.startsWith(d)), `${page} is disallowed in robots.txt`);
  }
});
