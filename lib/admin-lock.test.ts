/**
 * The desk's two locks, and everything that must keep working with no browser
 * (SEC-04).
 *
 * Two kinds of assertion, and each test says which it is:
 *
 *  - BEHAVIOUR: the address rule (lib/desk-session.ts behindDeskSignIn) and
 *    the key comparison (lib/admin-key.ts) are run, both ways.
 *  - SOURCE: a route needs Sheets, D1 or a platform to run, so what its own
 *    check does is pinned by reading the file, as lib/cashfree-webhook.test.ts
 *    and lib/poll-health.test.ts do. Comments are stripped first: only code
 *    counts.
 *
 * Nothing here calls a route, a platform or a host. Every key is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { adminKeyMatches } from "./admin-key.ts";
import { DESK_SIGN_IN_PATHS, behindDeskSignIn } from "./desk-session.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Every file under `dir` (repo-relative) whose name passes `keep`. */
function walk(dir: string, keep: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(p, keep));
    else if (keep(e.name)) out.push(p);
  }
  return out.sort();
}
/** app/api/x/[id]/route.ts → /api/x/id: the address the route answers on. */
const addressOf = (routeFile: string) =>
  routeFile.replace(/^app/, "").replace(/\/route\.ts$/, "").replace(/\[([^\]]+)\]/g, "$1");

const API_ROUTES = walk("app/api", (n) => n === "route.ts");
const ADMIN_ROUTES = API_ROUTES.filter((f) => f.startsWith("app/api/admin/"));
const OTHER_ROUTES = API_ROUTES.filter((f) => !f.startsWith("app/api/admin/"));

const CRON_ROUTES = ["/api/cron/journey", "/api/cron/payment-reminder", "/api/cron/meta-retry", "/api/cron/ads-refresh", "/api/cron/owner-summary", "/api/cron/thyrowell-invites"];
const WEBHOOKS = ["/api/cal-webhook", "/api/whatsapp-webhook", "/api/fathom-webhook", "/api/cashfree-webhook"];
const routeFile = (address: string) => `app${address}/route.ts`;

// ── The key: one place, the header only ──────────────────────────────────────

test("SOURCE: checkAdminKey is the header against ADMIN_DASH_KEY and DUET_DESK_KEY through the one comparison, and nothing else reads either secret", () => {
  const lib = code("app/api/admin/_lib.ts");
  // The header, the owner key and the Duet key go to deskKeyRole (lib/admin-key.ts), and nowhere else.
  assert.match(lib, /return deskKeyRole\(req\.headers\.get\("x-admin-key"\), process\.env\.ADMIN_DASH_KEY, process\.env\.DUET_DESK_KEY\);/);
  // The owner key opens everything; the Duet key opens only what duetMayUse allows; anything else opens nothing.
  assert.match(lib, /export function checkAdminKey\(req: NextRequest\): boolean \{\s*const role = deskKeyRoleOf\(req\);\s*if \(role === "owner"\) return true;\s*if \(role !== "duet"\) return false;[\s\S]*?const ok = duetMayUse\(req\.method, path\);[\s\S]*?return ok;\s*\}/);
  const files = [...walk("app", (n) => /\.tsx?$/.test(n)), ...walk("lib", (n) => /\.ts$/.test(n) && !n.endsWith(".test.ts"))];
  assert.deepEqual(files.filter((f) => /ADMIN_DASH_KEY/.test(code(f))), ["app/api/admin/_lib.ts"], "one reader of the owner key");
  assert.deepEqual(files.filter((f) => /DUET_DESK_KEY/.test(code(f))), ["app/api/admin/_lib.ts"], "one reader of the Duet key");
});

test("SOURCE: no route reads a key from the address", () => {
  // 45 since OPS-03 retired the unused desk routes, the report reader's and two stubs; it was 62.
  assert.ok(API_ROUTES.length >= 40, `found ${API_ROUTES.length} routes: the walk is looking in the right place`);
  for (const f of API_ROUTES) {
    assert.doesNotMatch(code(f), /searchParams\s*\.get\(\s*["'`](k|key|admin_key|adminKey)["'`]\s*\)/, `${f} takes no key from the address`);
  }
  // The two routes this test also read were retired on 9-Dec-2026 (OPS-03,
  // retired/2026-12/). Neither answers any more.
  for (const f of ["app/api/admin/replay-schedule/route.ts", "app/api/admin/fathom-backfill/route.ts"]) {
    assert.equal(existsSync(join(root, f)), false, `${f} is retired`);
  }
});

test("SOURCE: no desk screen puts the key into an address", () => {
  // /crm has no screen of its own since OPS-03 (a redirect to /admin).
  assert.equal(existsSync(join(root, "app/crm")), false, "app/crm holds no screen");
  const screens = [...walk("app/admin", (n) => /\.tsx?$/.test(n)), ...walk("app/inbox", (n) => /\.tsx?$/.test(n))];
  assert.ok(screens.length >= 20);
  for (const f of screens) {
    assert.doesNotMatch(code(f), /[?&]k=/, `${f} builds no ?k= address`);
    assert.doesNotMatch(read(f), /\/api\/admin\/media accepts \?k=/, `${f} no longer says the media route takes a key`);
  }
});

test("SOURCE: every desk route still checks the key itself: the sign-in is in front of the key, not instead of it", () => {
  // 28 since the unused desk routes were retired (OPS-03); it was 39.
  assert.ok(ADMIN_ROUTES.length >= 25, `found ${ADMIN_ROUTES.length} desk routes`);
  for (const f of ADMIN_ROUTES) assert.match(code(f), /checkAdminKey\(/, `${f} checks the key`);
});

// ── Which addresses the sign-in covers, both ways ────────────────────────────

test("BEHAVIOUR: every desk route and desk page is behind the sign-in", () => {
  for (const f of ADMIN_ROUTES) assert.equal(behindDeskSignIn(addressOf(f)), true, addressOf(f));
  for (const page of ["/admin", "/inbox"]) {
    assert.ok(existsSync(join(root, `app${page}/page.tsx`)), `${page} is a real page`);
    assert.equal(behindDeskSignIn(page), true, page);
  }
  // /crm is a redirect to /admin now (next.config.ts, OPS-03). The address is
  // still a desk address, so it stays behind the sign-in.
  assert.equal(behindDeskSignIn("/crm"), true, "/crm");
  assert.match(read("next.config.ts"), /\{ source: "\/crm", destination: "\/admin#pipeline", permanent: false \}/);
});

test("BEHAVIOUR: no other API route is behind the sign-in", () => {
  // 17 since the report reader's four routes and two stubs were retired (OPS-03); it was 23.
  assert.ok(OTHER_ROUTES.length >= 15, `found ${OTHER_ROUTES.length} routes outside the desk`);
  for (const f of OTHER_ROUTES) assert.equal(behindDeskSignIn(addressOf(f)), false, addressOf(f));
});

test("BEHAVIOUR: no public page is behind the sign-in", () => {
  const pages = walk("app", (n) => n === "page.tsx").map((f) => f.replace(/^app/, "").replace(/\/page\.tsx$/, "") || "/");
  const desk = pages.filter(behindDeskSignIn);
  assert.deepEqual(desk, ["/admin/connect", "/admin/duet", "/admin", "/admin/root-cause", "/admin/snapshot", "/inbox"], "the desk pages and no other: /admin, the page that lets Claude in, its Duet list, its Root Cause consultation, its pre-call snapshot, /inbox (/crm is a redirect to /admin)");
  for (const p of ["/", "/decode", "/session-booked", "/booking-confirmed", "/privacy"]) {
    assert.ok(pages.includes(p), `${p} is a real page`);
    assert.equal(behindDeskSignIn(p), false, p);
  }
});

test("SOURCE: robots.txt asks crawlers away from the same desk pages", () => {
  const robots = code("app/robots.ts");
  for (const p of DESK_SIGN_IN_PATHS.filter((x) => !x.startsWith("/api/"))) assert.match(robots, new RegExp(`"${p}"`), p);
});

// ── Crons: reachable with no browser, behind their own bearer ────────────────

test("BEHAVIOUR: the cron addresses are outside the sign-in; a desk address is inside", () => {
  for (const a of CRON_ROUTES) assert.equal(behindDeskSignIn(a), false, a);
  assert.equal(behindDeskSignIn("/api/admin/today"), true, "the counter-case");
});

test("SOURCE: the worker's schedule names exactly these cron routes and hands each to the app in-process, with the bearer", () => {
  const worker = code("custom-worker.js");
  const scheduled = [...worker.matchAll(/["'](\/api\/[a-z0-9/-]+)["']/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(scheduled)].sort(), [...CRON_ROUTES].sort(), "every scheduled address is a cron route listed here");
  for (const a of CRON_ROUTES) assert.ok(existsSync(join(root, routeFile(a))), `${a} has a route`);
  assert.match(worker, /headers: \{ authorization: `Bearer \$\{env\.CRON_SECRET\}` \}/, "the run carries the cron bearer");
  assert.match(worker, /await handler\.fetch\(req, env, ctx\)/, "handed to the app's own fetch handler, not sent over the network");
  assert.doesNotMatch(worker, /await fetch\(/, "the schedule makes no outside request of its own");
});

test("SOURCE, both ways: each cron route accepts the cron bearer or the desk key, and answers 401 to a request with neither", () => {
  for (const a of CRON_ROUTES) {
    const src = code(routeFile(a));
    // Accepts: the bearer, and only when the secret is set.
    assert.match(src, /const cronSecret = process\.env\.CRON_SECRET;/, a);
    assert.match(src, /const isCron = !!cronSecret && auth === `Bearer \$\{cronSecret\}`;/, `${a}: the bearer is accepted, and an unset secret accepts nothing`);
    // Refuses: neither credential.
    assert.match(src, /if \(!isCron && !checkAdminKey\(req\)\) \{\s*return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\);/, `${a}: neither credential is a 401`);
    // No browser session is asked for.
    assert.doesNotMatch(src, /cf-access|cf_authorization|cookies\(\)|\.cookies\b/i, `${a} reads no session`);
  }
});

test("BEHAVIOUR, both ways: the desk-key half of the cron check (a run started by hand)", () => {
  const key = "test-only-desk-key-7f3a";
  assert.equal(adminKeyMatches(key, key), true, "accepted with the key");
  assert.equal(adminKeyMatches(null, key), false, "refused with no key");
  assert.equal(adminKeyMatches("test-only-desk-key-7f3b", key), false, "refused with a wrong key");
  assert.equal(adminKeyMatches(key, undefined), false, "refused when the worker has no key set");
});

// ── Webhooks: reachable with no browser, behind their own signature ──────────

test("BEHAVIOUR: the four webhook addresses are outside the sign-in", () => {
  for (const a of WEBHOOKS) {
    assert.ok(existsSync(join(root, routeFile(a))), `${a} has a route`);
    assert.equal(behindDeskSignIn(a), false, a);
  }
});

test("SOURCE: no webhook asks for the desk key or a browser session", () => {
  for (const a of WEBHOOKS) {
    const src = code(routeFile(a));
    assert.doesNotMatch(src, /checkAdminKey|x-admin-key|ADMIN_DASH_KEY/, `${a} never takes the desk key`);
    assert.doesNotMatch(src, /cf-access|cf_authorization|cookies\(\)|\.cookies\b/i, `${a} reads no session`);
  }
});

test("SOURCE, both ways: each webhook still runs its own signature check, refusing a mismatch with 401 and going on otherwise", () => {
  const cal = code(routeFile("/api/cal-webhook"));
  assert.match(cal, /const sig = verifyCalSignature\(rawBody, signature, process\.env\.CAL_WEBHOOK_SECRET\)/, "Cal.com: the raw body is checked against x-cal-signature-256");
  assert.match(cal, /if \(sig === 'mismatch'\) \{[\s\S]{0,300}?\{ status: 401 \}/, "Cal.com: a mismatch is refused");
  assert.match(code("lib/cal-signature.ts"), /\? "valid" : "mismatch"/, "Cal.com: a matching signature is valid");

  const wa = code(routeFile("/api/whatsapp-webhook"));
  assert.match(wa, /const verdict = verifyMetaSignature\(raw, req\.headers\.get\("x-hub-signature-256"\), process\.env\.WHATSAPP_APP_SECRET\);/);
  assert.match(wa, /if \(gate\.reject\) \{[\s\S]{0,300}?return NextResponse\.json\(\{ ok: false, error: "bad signature" \}, \{ status: 401 \}\);/, "WhatsApp: a refused signature is a 401");
  assert.match(wa, /hub\.verify_token/, "WhatsApp: the GET handshake is still answered");

  const fathom = code(routeFile("/api/fathom-webhook"));
  assert.match(fathom, /const sig = verifyFathomSignature\(rawBody, headers\);/);
  assert.match(fathom, /if \(sig === "mismatch"\) \{[\s\S]{0,300}?\{ status: 401 \}/, "Fathom: a mismatch is refused");

  const cashfree = code(routeFile("/api/cashfree-webhook"));
  assert.match(cashfree, /const sig = verifyCashfreeSignature\(rawBody, timestamp, signature,/, "Cashfree: the raw body is checked");
  assert.match(cashfree, /if \(sig === 'mismatch'\) \{[\s\S]{0,300}?\{ status: 401 \}/, "Cashfree: a bad signature is refused");
  assert.match(code("lib/cashfree-signature.ts"), /export function verifyCashfreeSignature\(/, "Cashfree: a matching signature goes on");
});

// ── /api/health: public, no key, no session ──────────────────────────────────

test("BEHAVIOUR + SOURCE: /api/health is outside the sign-in and takes no credential at all", () => {
  assert.equal(behindDeskSignIn("/api/health"), false);
  assert.equal(behindDeskSignIn("/api/admin/health"), true, "the desk's own health numbers are a different address, and inside");
  const src = code(routeFile("/api/health"));
  assert.match(src, /export async function GET\(\) \{/, "it does not even read the request");
  assert.doesNotMatch(src, /checkAdminKey|x-admin-key|authorization|CRON_SECRET|cookies\(\)/i);
});

// ── The funnel's own APIs and the routine ────────────────────────────────────

test("BEHAVIOUR: the funnel's public APIs are outside the sign-in", () => {
  for (const a of ["/api/quiz-lead", "/api/events", "/api/lead-status", "/api/booking-access", "/api/call-fee/order", "/api/call-fee/no-time"]) {
    assert.ok(existsSync(join(root, routeFile(a))), `${a} has a route`);
    assert.equal(behindDeskSignIn(a), false, a);
  }
});

test("SOURCE: nothing that runs on the server asks for a desk address over the public host", () => {
  const files = [
    ...OTHER_ROUTES,
    ...ADMIN_ROUTES,
    ...walk("lib", (n) => n.endsWith(".ts") && !n.endsWith(".test.ts")),
    "custom-worker.js",
    "workers/pdf/src/index.ts",
  ];
  // A full address on the site's own host, by name or through PRODUCTION_HOST,
  // that lands on /admin, /crm, /inbox or /api/admin.
  const deskAddress = /(?:PRODUCTION_HOST\}|swapnilumbarkarfitness\.in)\/(?:api\/admin|admin|crm|inbox)(?![\w-])/;
  for (const f of files) assert.doesNotMatch(code(f), deskAddress, `${f} hands out or calls no desk address`);
});

// ── The screens' side ────────────────────────────────────────────────────────

test("SOURCE: the ended-sign-in watcher is mounted once on each desk page, ahead of the screen", () => {
  assert.match(read("app/admin/layout.tsx"), /<DeskSignInWatch \/>\s*\{children\}/);
  assert.match(read("app/inbox/page.tsx"), /<DeskSignInWatch \/>\s*<InboxClient \/>/);
});

test("SOURCE: the watcher shows the agreed sentence, puts fetch back when it unmounts, and leaves the saved key alone", () => {
  const watch = code("app/admin/DeskSignInWatch.tsx");
  assert.match(read("app/admin/DeskSignInWatch.tsx"), /^"use client";/);
  assert.match(watch, /\{SIGN_IN_ENDED_MESSAGE\}/);
  assert.match(watch, /watchDeskFetch\(\{/);
  assert.match(watch, /if \(window\.fetch === watched\) window\.fetch = original;/);
  assert.doesNotMatch(watch, /adminKey|clearAdminKey|localStorage|sessionStorage/, "an ended sign-in is not a wrong key");
  // The pure half must stay loadable in the browser: no node: import.
  assert.doesNotMatch(read("lib/desk-session.ts"), /^import /m, "lib/desk-session.ts stays dependency-free");
});
