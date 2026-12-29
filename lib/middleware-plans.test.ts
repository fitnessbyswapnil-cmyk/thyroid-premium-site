/**
 * middleware.ts saves nothing on the plans pages: no ad id, no visitor id, no
 * session, on /premium-plans and every page under it. Everywhere else it sets
 * the cookies it always has.
 *
 * The real middleware() runs on real NextRequest objects. Node cannot resolve
 * "next/server" or "@/" by itself, so a resolve hook maps both to their files.
 * Every id is made up. Nothing here opens a connection.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    const file =
      specifier === "next/server" ? join(ROOT, "node_modules/next/server.js")
      : specifier.startsWith("@/") ? join(ROOT, `${specifier.slice(2)}.ts`)
      : "";
    return file && existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const { NextRequest } = await import("next/server");
const { middleware } = await import("../middleware.ts");

const HOST = "www.swapnilumbarkarfitness.in";
const DAY = 24 * 60 * 60;

const AD = "fbclid=TESTclickAbC_dEf-0001&utm_source=ig&utm_medium=paid&utm_campaign=c&utm_content=a&utm_term=t&utm_id=1&gclid=TESTgclid";
/** What a browser holds after an earlier visit to another page. */
const EARLIER = "_visitor_id=v_1_test; _fbp=fb.1.1765000000000.1234567890; _fbc=fb.1.1765000000000.TESTclickOLD; _session_id=s_1_test; utm_source=fb";

function visit(path: string, { cookie, host = HOST }: { cookie?: string; host?: string } = {}) {
  const req = new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });
  const res = middleware(req);
  /** Cookie name → its lifetime in seconds, from the Set-Cookie headers as sent. */
  const saved = Object.fromEntries(
    res.headers.getSetCookie().map((line) => [line.slice(0, line.indexOf("=")), Number(/max-age=(\d+)/i.exec(line)?.[1])]),
  );
  return { req, res, saved };
}

const FIRST_VISIT = { _session_id: 30 * 60, _fbp: 180 * DAY, _visitor_id: 180 * DAY, _landing_url: 30 * DAY };
const FROM_AN_AD = {
  ...FIRST_VISIT,
  _fbc: 180 * DAY, _fbclid_raw: 180 * DAY, _gclid: 180 * DAY,
  utm_source: 30 * DAY, utm_medium: 30 * DAY, utm_campaign: 30 * DAY, utm_content: 30 * DAY, utm_term: 30 * DAY, utm_id: 30 * DAY,
};

const PLANS = [
  "/premium-plans",
  "/premium-plans/",
  "/premium-plans/start/pro",
  `/premium-plans?${AD}`,
  `/premium-plans/start/pro?${AD}`,
];
const OTHERS = ["/premium-plans-old", "/decode", "/decode/quiz", "/decode?next=/premium-plans", "/", "/admin"];

for (const path of PLANS) {
  for (const [who, cookie] of [["a first visit", undefined], ["a browser with cookies from an earlier visit", EARLIER]] as const) {
    test(`${path}, ${who}: no cookie is set, changed or deleted, and the page opens`, () => {
      const { req, res } = visit(path, { cookie });
      // A deleted cookie is a Set-Cookie line too, so an empty list covers all three.
      assert.deepEqual(res.headers.getSetCookie(), []);
      assert.equal(req.headers.get("cookie"), cookie ?? null, "what the browser sent is passed on as it came");
      assert.deepEqual([...res.headers.keys()], ["x-middleware-next"]);
      assert.equal(res.headers.get("x-middleware-next"), "1");
    });
  }
}

for (const path of OTHERS) {
  test(`${path}: the same cookies as always`, () => {
    const first = visit(path);
    assert.deepEqual(first.saved, FIRST_VISIT);
    assert.equal(first.res.headers.get("x-middleware-next"), "1");

    assert.deepEqual(visit(`${path}${path.includes("?") ? "&" : "?"}${AD}`).saved, FROM_AN_AD);

    // Her ids are kept; only the rolling session is set again.
    assert.deepEqual(visit(path, { cookie: EARLIER }).saved, { _session_id: 30 * 60 });
  });
}

test("off the production host no page sets a cookie", () => {
  for (const host of ["localhost:3000", "thyroid-funnel.example.workers.dev", "swapnilumbarkarfitness.in"]) {
    for (const path of ["/", `/decode?${AD}`, `/premium-plans?${AD}`]) {
      const { res } = visit(path, { host });
      assert.deepEqual(res.headers.getSetCookie(), [], `${host}${path}`);
      assert.equal(res.headers.get("x-middleware-next"), "1");
    }
  }
});
