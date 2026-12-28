/**
 * CallHeld from a Fathom recording carries the match details the desk's
 * "she attended" tap carries: her stored fbc, fbp and visitor id.
 *
 * The real route files run, down to the request Meta would receive:
 *  - POST /api/fathom-webhook, a signed delivery, and the job it leaves in after();
 *  - GET and POST /api/admin/fathom-catchup, dry and live;
 *  - POST /api/admin/call-outcome, the desk tap, to compare with.
 *
 * Each case also counts the reads of the Leads tab: the lookup runs only when
 * the event is going out.
 *
 * Replaced: fetch (Google, Fathom, Cal.com and Meta all answer from here, any
 * other address fails the test), the Cloudflare binding (SQLite stands in for
 * D1) and next/server's after(). Every person, number, key and id is made up;
 * the owner's test identity is the phone in OWNER_TEST_PHONES.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = join(import.meta.dirname, "..");

// ── Loading the routes ───────────────────────────────────────────────────────

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__fathom.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__fathom.jobs.push(job); };`),
};
const tsFile = (base: string) => [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((f) => existsSync(f) && statSync(f).isFile());
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return { url: FAKES[specifier], shortCircuit: true };
    const ours = context.parentURL?.startsWith("file:") && !context.parentURL.includes("/node_modules/");
    const base = specifier.startsWith("@/")
      ? join(ROOT, specifier.slice(2))
      : ours && specifier.startsWith(".")
        ? join(dirname(fileURLToPath(context.parentURL!)), specifier)
        : "";
    const file = base ? tsFile(base) : undefined;
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

// ── The worker's settings, all made up ───────────────────────────────────────

const HOOK_KEY = Buffer.alloc(32, "b");
const OWNER_KEY = "o".repeat(32);
Object.assign(process.env, {
  ADMIN_DASH_KEY: OWNER_KEY,
  FATHOM_WEBHOOK_SECRET: `whsec_${HOOK_KEY.toString("base64")}`,
  FATHOM_API_KEY: "test",
  CAL_API_KEY: "test",
  META_PIXEL_ID: "1",
  META_CAPI_TOKEN: "test",
  GOOGLE_SHEETS_ID: "sheet-test",
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "robot@example.test",
  // Signs the token request the fake Google below answers.
  GOOGLE_PRIVATE_KEY: crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  OWNER_TEST_PHONES: "9999900009",
});
for (const k of ["ANTHROPIC_API_KEY", "META_TEST_EVENT_CODE", "OWNER_TEST_EMAILS", "DUET_DESK_KEY"]) delete process.env[k];

type Handler = (req: Request) => Promise<Response>;
const webhook = (await import("../app/api/fathom-webhook/route.ts")) as unknown as { POST: Handler };
const catchup = (await import("../app/api/admin/fathom-catchup/route.ts")) as unknown as { GET: Handler; POST: Handler };
const desk = (await import("../app/api/admin/call-outcome/route.ts")) as unknown as { POST: Handler };
const { buildUserData } = await import("./server-tracking.ts");
const { CALL_HEADER } = await import("./crm-calls.ts");

// ── People, calls and the Leads tab ──────────────────────────────────────────

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

const FBC = "fb.1.1765000000000.TESTclick0001";
const FBP = "fb.1.1765000000000.1234567890";
const VISITOR = "visitor-test-0001";

type Person = { uid: string; name: string; phone: string; email: string };
const HER: Person = { uid: "TESTuidHeld0001", name: "Test Lead", phone: "+919999900001", email: "lead@example.test" };
const OTHER: Person = { uid: "TESTuidHeld0002", name: "Second Lead", phone: "+919999900002", email: "second@example.test" };
const OWNER: Person = { uid: "TESTuidOwner01", name: "Test Owner", phone: "+919999900009", email: "owner@example.test" };

/** The three signal columns sit past column Z, where they are found by name only. */
const LEADS_HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Budget", "Thyroid Score"];
while (LEADS_HEADER.length < 30) LEADS_HEADER.push(`Col ${LEADS_HEADER.length + 1}`);
LEADS_HEADER.push("Visitor ID", "FBC", "FBP");
const leadRow = (p: Person, signals: Record<string, string> = { "Visitor ID": VISITOR, FBC, FBP }) => {
  const cells: Record<string, string> = {
    Timestamp: iso(Date.now() - 5 * DAY), "Lead ID": "dq_test_1", Name: p.name, Phone: p.phone.slice(-10), Email: p.email,
    City: "Testpur", Budget: "a made-up answer", "Thyroid Score": "71", ...signals,
  };
  return LEADS_HEADER.map((h) => cells[h] ?? "");
};

const say = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const HELD = [
  { speaker: { display_name: "Swapnil" }, text: say(60), timestamp: "00:00:05" },
  { speaker: { display_name: "Guest" }, text: say(80), timestamp: "00:01:30" },
  { speaker: { display_name: "Swapnil" }, text: say(20), timestamp: "00:55:00" },
];
const NO_SHOW = [{ speaker: { display_name: "Swapnil" }, text: "hello can you hear me", timestamp: "00:00:05" }];

type Call = { who: Person; at: number; transcript: object[] };
const recording = (c: Call, inline: boolean) => ({
  recording_id: `rec_${c.who.uid}`,
  title: "Free consultation",
  url: `https://fathom.example/calls/${c.who.uid}`,
  scheduled_start_time: iso(c.at),
  calendar_invitees: [{ name: c.who.name, email: c.who.email }],
  ...(inline ? { transcript: c.transcript } : {}),
});

// ── The network ──────────────────────────────────────────────────────────────

type Shared = { db: unknown; jobs: (() => unknown)[] };
const g = globalThis as unknown as { __fathom: Shared; fetch: typeof fetch };
const realFetch = globalThis.fetch;
const said = { log: console.log, warn: console.warn, error: console.error };

/** What each service holds, set per test. */
let calls: Call[];
let leads: string[][];
let callRows: string[][];
let leadsRefused: boolean;
/** Pages of history in front of the calls, to fill Fathom's and Cal.com's lists. */
let olderPages: { fathom: number; cal: number };
/** What was asked of them. */
let toMeta: { data: Record<string, unknown>[]; test_event_code?: string }[];
let leadsReads: string[];
let outside: number;

function rangeOf(range: string): string[][] {
  const [, tab, rest] = /^(\w+)!(.+)$/.exec(range) ?? assert.fail(`unexpected range ${range}`);
  const rows = tab === "Leads" ? leads : callRows;
  if (rest === "1:1") return [rows[0] ?? []];
  const col = /^([A-Z]+):\1$/.exec(rest);
  if (!col) return rows;
  const index = [...col[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [rows.map((r) => r[index] ?? "")];
}

function google(url: URL, init: RequestInit): Response {
  if (url.pathname.endsWith("/token")) return Response.json({ access_token: "test", expires_in: 3600, token_type: "Bearer" });
  const path = decodeURIComponent(url.pathname).replace("/v4/spreadsheets/sheet-test", "");
  const ranges = path === "/values:batchGet" ? url.searchParams.getAll("ranges") : [path.replace(/^\/values\//, "")];
  const ofLeads = ranges.filter((r) => r.startsWith("Leads!"));
  leadsReads.push(...ofLeads);
  if (ofLeads.length && leadsRefused) return Response.json({ error: { code: 403, message: "refused" } }, { status: 403 });
  if (path === "") return Response.json({ sheets: [{ properties: { title: "Leads" } }, { properties: { title: "Calls" } }] });
  if (path === "/values:batchGet") return Response.json({ valueRanges: ranges.map((r) => ({ values: rangeOf(r) })) });
  if (path.endsWith(":append")) {
    callRows.push(...(JSON.parse(String(init.body)) as { values: string[][] }).values);
    return Response.json({});
  }
  if (init.method === "GET") return Response.json({ values: rangeOf(ranges[0]) });
  assert.equal(path, "/values:batchUpdate", "the only other write is a Calls row that is already there");
  return Response.json({});
}

before(() => {
  console.log = console.warn = console.error = () => {};
  g.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    outside++;
    if (/(^|\.)googleapis\.com$/.test(url.hostname)) return google(url, init);
    if (url.hostname === "graph.facebook.com") {
      assert.ok(url.pathname.endsWith("/events"), "only Meta's events address");
      toMeta.push(JSON.parse(String(init.body)));
      return Response.json({ events_received: 1 });
    }
    if (url.hostname === "api.cal.com") {
      const page = Number(url.searchParams.get("skip") ?? 0) / 100;
      if (page < olderPages.cal) return Response.json({ data: Array.from({ length: 100 }, (_, i) => ({ uid: `old_${page}_${i}`, startTime: iso(Date.now() - 90 * DAY), attendees: [{ name: "Old Lead", email: `old${page}x${i}@example.test` }] })) });
      return Response.json({ data: calls.map((c) => ({ uid: c.who.uid, status: "accepted", startTime: iso(c.at), attendees: [{ name: c.who.name, email: c.who.email, phoneNumber: c.who.phone }] })) });
    }
    if (url.hostname === "api.fathom.ai") {
      const one = /\/recordings\/rec_(\w+)\/transcript$/.exec(url.pathname);
      if (one) return Response.json({ transcript: calls.find((c) => c.who.uid === one[1])?.transcript ?? [] });
      const page = Number(url.searchParams.get("cursor") ?? 0);
      if (page < olderPages.fathom) return Response.json({ items: [{ recording_id: `rec_old_${page}`, title: "Old", created_at: iso(Date.now() - 200 * DAY) }], next_cursor: String(page + 1) });
      return Response.json({ items: calls.map((c) => recording(c, false)) });
    }
    return assert.fail(`nothing else is called: ${url.hostname}`);
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); });

const SCHEMA = ["0001_init", "0004_settings", "0011_meta_send_claims"].map((f) => readFileSync(join(ROOT, `migrations/${f}.sql`), "utf8"));
const newLedger = () => { g.__fathom = { db: sqliteD1({ schema: SCHEMA }).db, jobs: [] }; };

beforeEach(() => {
  newLedger();
  calls = [{ who: HER, at: Date.now() - 2 * HOUR, transcript: HELD }];
  leads = [LEADS_HEADER, leadRow(OTHER, {}), leadRow(HER)];
  callRows = [[...CALL_HEADER]];
  leadsRefused = false;
  olderPages = { fathom: 0, cal: 0 };
  toMeta = []; leadsReads = []; outside = 0;
});

// ── The three ways in ────────────────────────────────────────────────────────

const runJobs = async () => { while (g.__fathom.jobs.length) await g.__fathom.jobs.shift()!(); };

/** One signed delivery of the first call, and the work after it. */
async function deliver(c: Call = calls[0]) {
  leadsReads = [];
  const body = JSON.stringify(recording(c, true));
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = `v1,${crypto.createHmac("sha256", HOOK_KEY).update(`msg_1.${ts}.${body}`, "utf8").digest("base64")}`;
  const res = await webhook.POST(new Request("https://site.example.test/api/fathom-webhook", {
    method: "POST", body, headers: { "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": signature },
  }));
  assert.equal(res.status, 200);
  assert.equal(leadsReads.length, 0, "nothing is looked up before the reply");
  await runJobs();
}

type Pulled = { summary: { callHeldSent: number; processed: number }; results: { uid?: string; status: string; callHeld?: string }[] };
async function pull(method: "GET" | "POST", body?: object): Promise<Pulled> {
  const url = "https://site.example.test/api/admin/fathom-catchup";
  const req = new Request(url, { method, headers: { "x-admin-key": OWNER_KEY }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const res = await catchup[method](Object.assign(req, { nextUrl: new URL(url) }));
  assert.equal(res.status, 200);
  return (await res.json()) as Pulled;
}

async function deskTap(c: Call = calls[0]) {
  const res = await desk.POST(new Request("https://site.example.test/api/admin/call-outcome", {
    method: "POST", headers: { "x-admin-key": OWNER_KEY },
    body: JSON.stringify({ bookingUid: c.who.uid, attended: true, occurredAt: iso(c.at), name: c.who.name, email: c.who.email, phone: c.who.phone }),
  }));
  assert.equal(res.status, 200);
  await runJobs();
}

// ── What Meta gets ───────────────────────────────────────────────────────────

const identity = (p: Person) => buildUserData({ email: p.email, phone: p.phone, firstName: p.name.split(" ")[0], country: "in" });
const event = (p: Person, at: number, signals: Record<string, string>) => ({
  data: [{ event_name: "CallHeld", event_id: `call_${p.uid}`, event_time: Math.floor(at / 1000), action_source: "phone_call", user_data: { ...identity(p), ...signals } }],
});
const HASHED_VISITOR = crypto.createHash("sha256").update(VISITOR).digest("hex");
const HER_SIGNALS = { external_id: HASHED_VISITOR, fbc: FBC, fbp: FBP };

test("WEBHOOK: a recording in which she spoke → one CallHeld, call_<uid>, with her fbc, fbp and hashed visitor id, and nothing else of her row", async () => {
  await deliver();
  assert.equal(toMeta.length, 1);
  assert.deepEqual(toMeta[0], event(HER, calls[0].at, HER_SIGNALS));
  // The same recording delivered again.
  await deliver();
  assert.equal(toMeta.length, 1, "once");
});

test("WEBHOOK: what Meta gets is what the desk tap sends for the same call", async () => {
  await deliver();
  newLedger();
  await deskTap();
  assert.equal(toMeta.length, 2, "one from each, on separate ledgers");
  assert.deepEqual(toMeta[0], toMeta[1]);
});

test("WEBHOOK, then the desk tap on the same call: Meta hears once, and that one carries her signals", async () => {
  await deliver();
  await deskTap();
  assert.deepEqual(toMeta, [event(HER, calls[0].at, HER_SIGNALS)]);
});

test("WEBHOOK: no row of hers, or a lookup Google refuses → the event goes with her booking details alone", async () => {
  leads = [LEADS_HEADER, leadRow(OTHER)];
  await deliver();
  assert.deepEqual(toMeta, [event(HER, calls[0].at, {})], "no row: another woman's signals are never used");

  newLedger();
  toMeta = [];
  leads = [LEADS_HEADER, leadRow(HER)];
  leadsRefused = true;
  await deliver();
  assert.deepEqual(toMeta, [event(HER, calls[0].at, {})], "refused: the event still goes");
});

test("WEBHOOK: not attended, too old, or the owner's own test → the Calls row is written, the Leads tab is not read, nothing is sent", async () => {
  for (const c of [
    { who: HER, at: Date.now() - 2 * HOUR, transcript: NO_SHOW },
    { who: HER, at: Date.now() - 8 * DAY, transcript: HELD },
    { who: OWNER, at: Date.now() - 2 * HOUR, transcript: HELD },
  ]) {
    calls = [c];
    callRows = [[...CALL_HEADER]];
    await deliver();
    assert.equal(callRows.length, 2, "its row is in Calls");
    assert.deepEqual(leadsReads, []);
    assert.deepEqual(toMeta, []);
  }
});

test("CATCH-UP live: an attended call goes with her signals, once; the no-show beside it is written only", async () => {
  calls = [
    { who: HER, at: Date.now() - DAY, transcript: HELD },
    { who: OTHER, at: Date.now() - 2 * DAY, transcript: NO_SHOW },
  ];
  const out = await pull("POST", { live: true });
  assert.deepEqual(out.results.map((r) => [r.uid, r.status, r.callHeld]), [[HER.uid, "written", "sent"], [OTHER.uid, "written", "not_attended"]]);
  assert.deepEqual(toMeta, [event(HER, calls[0].at, HER_SIGNALS)]);
  assert.equal(leadsReads.filter((r) => r === "Leads!1:1").length, 1, "one lookup, for the one event that went");
});

test("CATCH-UP live: a refused lookup does not stop the event", async () => {
  leadsRefused = true;
  const out = await pull("POST", { live: true });
  assert.equal(out.summary.callHeldSent, 1);
  assert.deepEqual(toMeta, [event(HER, calls[0].at, {})]);
});

test("CATCH-UP: a dry run, a call too old and the owner's own test read nothing from the Leads tab", async () => {
  assert.equal((await pull("GET")).results[0].callHeld, "would_send");
  assert.equal((await pull("POST", {})).results[0].callHeld, "would_send");
  calls = [
    { who: HER, at: Date.now() - 8 * DAY, transcript: HELD },
    { who: OWNER, at: Date.now() - DAY, transcript: HELD },
  ];
  assert.deepEqual((await pull("POST", { live: true })).results.map((r) => r.callHeld), ["too_old", "owner_test"]);
  assert.deepEqual(leadsReads, []);
  assert.deepEqual(toMeta, []);
});

test("CATCH-UP live, the most it can cost: full lists and two events with signals stay inside the 50 outside calls of one invocation", async () => {
  olderPages = { fathom: 9, cal: 5 };
  calls = [
    { who: HER, at: Date.now() - DAY, transcript: HELD },
    { who: OTHER, at: Date.now() - 2 * DAY, transcript: HELD },
  ];
  leads = [LEADS_HEADER, leadRow(HER), leadRow(OTHER)];
  const out = await pull("POST", { live: true });
  assert.equal(out.summary.callHeldSent, 2);
  assert.equal(toMeta.length, 2);
  assert.equal(outside, 40, "the sum LIVE_BATCH in lib/fathom-backfill is sized on");
});
