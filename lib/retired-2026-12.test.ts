/**
 * OPS-03: the desk lean-down of 9-Dec-2026.
 *
 * Routes with no screen and no caller were moved to retired/2026-12/, the way
 * retired/2026-11/ was made: the file keeps its path under that folder, is not
 * built, not type-checked and not tested, and comes back with one `git mv`.
 *
 * Four of them could send something: replay-schedule (a Schedule to Meta),
 * fathom-backfill (a CallHeld to Meta), capi-test (a test PageView to Meta)
 * and broadcast (a WhatsApp template). So this is tested BOTH WAYS:
 *  - GONE: those four no longer exist in the app, and nothing calls them;
 *  - KEPT: every sender that runs for real is where it was, with its send.
 * Dedup ids are pinned in lib/no-health-words.test.ts ("B4 every dedup id is
 * exactly what it was"), which this commit did not loosen for a live sender.
 *
 * Added 25-Dec-2026: /api/booking, the checkout package with its types, and
 * two track functions with no caller. Checked both ways as well.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Code only: a comment may still name a retired route to say it is gone. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function walk(dir: string, keep: (name: string) => boolean): string[] {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const rel = `${dir}/${name}`;
    return statSync(join(root, rel)).isDirectory() ? walk(rel, keep) : keep(name) ? [rel] : [];
  });
}

/** The desk routes that could send to Meta or WhatsApp. */
const RETIRED_SENDERS = ["replay-schedule", "fathom-backfill", "capi-test", "broadcast"];
/** The desk routes that only read. */
const RETIRED_READERS = ["wa-token-check"];
/** Five routes the clean-up first retired came back: Workers Logs showed traffic in the last 7 days (owner, 9-Dec-2026). */
const KEPT_AFTER_ALL = ["templates", "lead", "ledger", "reports", "wa-account"];
const RETIRED_ADMIN = [...RETIRED_SENDERS, ...RETIRED_READERS];

/** "Read report with Claude": the button, its hook, its desk route, the routine's four routes, its module and its guide. */
const RETIRED_REPORT_READER = [
  "app/admin/ReadReportWithClaude.tsx",
  "app/admin/useAiJob.ts",
  "app/api/admin/ai-jobs/route.ts",
  "app/api/ai-runner/jobs/[id]/route.ts",
  "app/api/ai-runner/jobs/[id]/result/route.ts",
  "app/api/ai-runner/jobs/[id]/fail/route.ts",
  "app/api/ai-runner/jobs/[id]/report/route.ts",
  "lib/ai-jobs.ts",
  "lib/ai-jobs.test.ts",
  "docs/ai-runner.md",
];

/** Everything that is built into the worker, or configures it. */
const LIVE_SOURCES = [
  ...walk("app", (n) => /\.(ts|tsx)$/.test(n)),
  ...walk("lib", (n) => /\.ts$/.test(n) && !n.endsWith(".test.ts")),
  "custom-worker.js",
  "middleware.ts",
  "next.config.ts",
  "wrangler.jsonc",
];

test("GONE: the five desk routes are out of the app and kept, whole, in retired/2026-12/", () => {
  assert.equal(RETIRED_ADMIN.length, 5);
  for (const name of RETIRED_ADMIN) {
    assert.equal(existsSync(join(root, `app/api/admin/${name}`)), false, `/api/admin/${name} no longer answers`);
    const kept = `retired/2026-12/app/api/admin/${name}/route.ts`;
    assert.ok(existsSync(join(root, kept)), `${kept} is there to bring back`);
    assert.match(read(kept), /checkAdminKey\(/, `${kept} is the route as it was`);
  }
  assert.equal(existsSync(join(root, "lib/replay-plan.ts")), false, "the replay's planner went with its route");
  assert.ok(existsSync(join(root, "retired/2026-12/lib/replay-plan.ts")));
});

test("KEPT: the five desk routes still in use answer where they always did", () => {
  for (const name of KEPT_AFTER_ALL) {
    assert.ok(existsSync(join(root, `app/api/admin/${name}/route.ts`)), `/api/admin/${name} still answers`);
    assert.equal(existsSync(join(root, `retired/2026-12/app/api/admin/${name}`)), false, `/api/admin/${name} is not also in retired/`);
    assert.match(code(`app/api/admin/${name}/route.ts`), /checkAdminKey\(/, `/api/admin/${name} still checks the key`);
  }
});

test("GONE: nothing that is built calls a retired route, and nothing imports from retired/", () => {
  assert.ok(LIVE_SOURCES.length > 200, `the scan saw the code base (${LIVE_SOURCES.length} files)`);
  const address = new RegExp(`/api/admin/(?:${RETIRED_ADMIN.join("|")})(?![\\w-])`);
  for (const f of LIVE_SOURCES) {
    const src = code(f);
    assert.doesNotMatch(src, address, `${f} still names a retired desk route`);
    assert.doesNotMatch(src, /from\s+["'][^"']*retired\//, `${f} imports from retired/`);
    assert.doesNotMatch(src, /replay-plan/, `${f} still reaches for the replay planner`);
  }
  // The pattern does catch a call, and does not catch a live neighbour.
  assert.match('fetch("/api/admin/broadcast")', address);
  assert.match("`/api/admin/wa-token-check?x=${id}`", address);
  assert.doesNotMatch('fetch("/api/admin/lead-status")', address);
  assert.doesNotMatch('fetch("/api/admin/send-template")', address);
});

test("GONE: the report reader is out of the app, button and routes together, and kept in retired/2026-12/", () => {
  for (const f of RETIRED_REPORT_READER) {
    assert.equal(existsSync(join(root, f)), false, `${f} is retired`);
    assert.ok(existsSync(join(root, `retired/2026-12/${f}`)), `retired/2026-12/${f} is there to bring back`);
  }
  assert.equal(existsSync(join(root, "app/api/ai-runner")), false, "no address is left for the routine to call");
  // Nothing that is built starts a job, follows one, or names the routine's secret.
  for (const f of LIVE_SOURCES) {
    const src = code(f);
    assert.doesNotMatch(src, /\/api\/(?:ai-runner|admin\/ai-jobs)\b/, `${f} still calls the report reader`);
    assert.doesNotMatch(src, /ReadReportWithClaude|useAiJob|lib\/ai-jobs|CLAUDE_ROUTINE_/, `${f} still reaches for the report reader`);
  }
  // The card still takes her markers by hand: the slot is there, and empty.
  const card = read("app/admin/PrecallTools.tsx");
  assert.match(card, /function ReportReaderSlot\(props: ReportReaderProps & \{ apiKey\?: string \}\): JSX\.Element \| null \{\s*\/\/[^\n]*\n\s*void props;\s*return null;\s*\}/);
  assert.match(card, /<ReportReaderSlot t=\{t\} phone=\{phone\} mediaId=\{mediaId\}/, "the slot keeps its place on the card");
  assert.match(card, /Her report markers/, "manual entry is untouched");
  // The table the jobs lived in is left alone: no migration drops it.
  assert.ok(existsSync(join(root, "migrations/0007_ai_jobs.sql")));
});

test("GONE: the two 410 stubs are out; the two addresses beside them that are still called are not", () => {
  for (const f of ["app/api/lead/route.ts", "app/api/leads/route.ts"]) {
    assert.equal(existsSync(join(root, f)), false, `${f} is retired`);
    assert.ok(existsSync(join(root, `retired/2026-12/${f}`)));
  }
  for (const f of LIVE_SOURCES) {
    assert.doesNotMatch(code(f), /fetch\(\s*["'`]\/api\/leads?["'`]/, `${f} posts to a retired address`);
  }
  // Each of these has a caller on a live page, so each stays.
  const stays: [string, string, RegExp][] = [
    ["app/api/leads/[leadId]/route.ts", "app/decode/DecodeQuiz.tsx", /\/api\/leads\/\$\{/],
    ["app/api/booking-activity/route.ts", "app/components/BookingActivity.tsx", /fetch\("\/api\/booking-activity"\)/],
  ];
  for (const [route, caller, call] of stays) {
    assert.ok(existsSync(join(root, route)), `${route} still answers`);
    assert.match(read(caller), call, `${caller} still calls it`);
  }
});

test("GONE: /api/booking is out, nothing calls it, and the booking routes beside it still answer", () => {
  assert.equal(existsSync(join(root, "app/api/booking")), false, "app/api/booking is retired");
  assert.ok(existsSync(join(root, "retired/2026-12/app/api/booking/route.ts")), "the route is there to bring back");
  const address = /\/api\/booking(?![\w-])/;
  for (const f of LIVE_SOURCES) assert.doesNotMatch(code(f), address, `${f} still calls /api/booking`);
  // The pattern does catch a call, and does not catch a live neighbour.
  assert.match('fetch("/api/booking", { method: "POST" })', address);
  assert.doesNotMatch('fetch("/api/booking-access")', address);
  for (const name of ["booking-access", "booking-activity", "admin/booking-link"]) {
    assert.ok(existsSync(join(root, `app/api/${name}/route.ts`)), `/api/${name} still answers`);
  }
});

test("GONE: the checkout package and its types are out of the build; the types are kept in retired/2026-12/", () => {
  for (const f of ["package.json", "package-lock.json"]) {
    assert.doesNotMatch(read(f), /@cashfreepayments\//, `${f} still lists the checkout package`);
  }
  assert.equal(existsSync(join(root, "cashfree.d.ts")), false, "cashfree.d.ts is retired");
  assert.match(read("retired/2026-12/cashfree.d.ts"), /declare module "@cashfreepayments\/cashfree-js"/);
  for (const f of LIVE_SOURCES) assert.doesNotMatch(code(f), /@cashfreepayments\//, `${f} still loads the checkout package`);
});

test("GONE: trackInitiateCheckout and trackViewContent; KEPT: the ones a live page calls", () => {
  for (const f of LIVE_SOURCES) {
    assert.doesNotMatch(code(f), /\btrack(?:InitiateCheckout|ViewContent)\b|["'`](?:initiate_checkout|view_content)["'`]/, `${f} still has a retired track function or its push`);
  }
  for (const name of ["trackPageView", "trackCtaClick", "trackVideoEvent", "trackLead", "trackSchedule"]) {
    assert.ok(code("app/lib/analytics.ts").includes(`export function ${name}(`), `${name} is still exported`);
  }
});

test("GONE: the tsconfig and the test run still leave retired/ out", () => {
  assert.match(read("tsconfig.json"), /"exclude":\s*\[[^\]]*"retired"/);
  assert.match(read("package.json"), /"test":\s*"node --test --experimental-strip-types \\"lib\/\*\*\/\*\.test\.ts\\"/);
});

test("KEPT: every sender that runs for real is where it was, with its send", () => {
  const has = (file: string, needle: RegExp, what: string) => {
    assert.ok(existsSync(join(root, file)), `${file} is still deployed`);
    assert.match(code(file), needle, `${file}: ${what}`);
  };
  // Meta.
  has("app/api/cal-webhook/route.ts", /await sendSchedule\(/, "the booking's Schedule");
  has("lib/fee-schedule.ts", /sendCAPIEvent\(\s*['"]Schedule['"]/, "the one Schedule send");
  has("app/api/cal-webhook/route.ts", /await sendOwnerAlert\(/, "the owner's ideal-client alert");
  has("app/api/quiz-lead/route.ts", /sendCAPIEvent\(\s*['"]Lead['"]/, "the quiz Lead");
  has("app/api/events/route.ts", /sendCAPIEvent\(/, "the browser's server leg");
  has("app/api/admin/call-outcome/route.ts", /\bsendCallHeld\(/, "CallHeld from the desk tap");
  has("app/api/fathom-webhook/route.ts", /\bsendCallHeld\(/, "CallHeld from a recording");
  has("lib/call-held.ts", /\(\s*['"]CallHeld['"]\s*,/, "the one CallHeld send");
  has("lib/meta-conversion.ts", /sendCAPIEvent\(PROGRAM_EVENT_NAME,/, "the programme sale");
  has("app/api/admin/mark/route.ts", /recordProgrammeSale\(/, "the desk's sale path");
  has("lib/record-sale-core.ts", /meta-conversion/, "the sale path's sender");
  has("app/api/cron/meta-retry/route.ts", /checkAdminKey\(req\)/, "the resend of failed events");
  // WhatsApp.
  has("app/api/admin/send-template/route.ts", /await sendWhatsAppTemplate\(/, "the desk's one-number template send");
  has("app/api/cron/payment-reminder/route.ts", /sendWhatsAppTemplate\(/, "the timed messages");
  has("app/api/whatsapp-webhook/route.ts", /processWebhook\(/, "inbound WhatsApp");
});

test("KEPT: every cron address and every webhook still has its route", () => {
  const worker = read("custom-worker.js");
  const crons = [...new Set([...worker.matchAll(/"(\/api\/cron\/[a-z-]+)"/g)].map((m) => m[1]))];
  assert.deepEqual([...crons].sort(), ["/api/cron/ads-refresh", "/api/cron/journey", "/api/cron/meta-retry", "/api/cron/owner-summary", "/api/cron/payment-reminder", "/api/cron/thyrowell-invites"]);
  for (const address of [...crons, "/api/cal-webhook", "/api/whatsapp-webhook", "/api/fathom-webhook", "/api/cashfree-webhook"]) {
    assert.ok(existsSync(join(root, `app${address}/route.ts`)), `${address} still answers`);
  }
});
