/**
 * QuizComplete and Lead from POST /api/quiz-lead: when they leave, how often,
 * and under which id.
 *
 * The real route runs, with Next's own after() and request scope, the real
 * outbox and ledger on SQLite, and the real Meta sender. Replaced: the
 * Cloudflare binding, the sheet's client and its row writer, and fetch.
 * Nothing leaves the machine. The browser's half of Lead is in
 * lib/lead-schedule-once.test.ts.
 *
 * Every name, number and id is made up. Run: `npm test`
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { saveMetaTestCode } from "./meta-test-code.ts";
import { leadRowPayload } from "./quiz-lead-row.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const load = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

// ── Loading the route ───────────────────────────────────────────────────────

// Next's request scope is built on this global, which its own server sets.
Object.assign(globalThis, { AsyncLocalStorage });
const { AfterContext } = load("next/dist/server/after/after-context.js") as {
  AfterContext: new (o: { waitUntil: (p: Promise<unknown>) => void; onClose: (cb: () => void) => void; onTaskError: () => void }) => object;
};
type Scope = { run: <T>(store: object, work: () => T) => T };
const { workAsyncStorage } = load("next/dist/server/app-render/work-async-storage.external.js") as { workAsyncStorage: Scope };
const { workUnitAsyncStorage } = load("next/dist/server/app-render/work-unit-async-storage.external.js") as { workUnitAsyncStorage: Scope };

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = load("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const fileUrl = (p: string) => pathToFileURL(join(root, p)).href;
const SWAPS: Record<string, string> = {
  "next/server": pathToFileURL(load.resolve("next/server.js")).href,
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__meta.db } });"),
  "../admin/_lib": dataModule(`export const getSheetsClient = async () => ({ sheets: {}, sheetId: "test" }); export const SHEET_NAME = "Leads";`),
  "@/lib/quiz-lead-row": dataModule(`
export { leadRowPayload } from ${JSON.stringify(fileUrl("lib/quiz-lead-row.ts"))};
export const writeQuizLeadRow = () => globalThis.__meta.write();`),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in SWAPS) return { url: SWAPS[specifier], shortCircuit: true };
    const file = specifier.startsWith("@/") ? join(root, `${specifier.slice(2)}.ts`) : "";
    return existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

// Read by the sender and the bot check. Made up.
Object.assign(process.env, { META_PIXEL_ID: "1", META_CAPI_TOKEN: "test" });
const botCheck = (on: boolean) => Object.assign(process.env, { TURNSTILE_SECRET_KEY: on ? "test" : "", NEXT_PUBLIC_TURNSTILE_SITE_KEY: on ? "test" : "" });

const { POST } = (await import("../app/api/quiz-lead/route.ts")) as unknown as { POST: (req: Request) => Promise<Response> };
const { generateEventId } = await import("../app/lib/analytics.ts");

// ── The outside: D1, the sheet, Meta ────────────────────────────────────────

const g = globalThis as unknown as { __meta: { db: unknown; write: () => Promise<{ welcomeQueued: boolean }> }; fetch: typeof fetch };
const SCHEMA = ["0001_init", "0011_meta_send_claims", "0012_booking_hints", "0024_lead_outbox"].map((f) => read(`migrations/${f}.sql`));
const realFetch = globalThis.fetch;
const said = { log: console.log, warn: console.warn, error: console.error };
const NEVER = new Promise<never>(() => {});

type Sent = { event_name: string; event_id: string; user_data: Obj; test_event_code?: string };
let d1: SqliteD1;
/** What Meta was sent, in order. */
let meta: Sent[];
/** What Meta's answer waits for. */
let metaAnswers: Promise<unknown>;
/** The bot check's answer about her token. */
let human: boolean;

const WRITTEN = async () => ({ welcomeQueued: true });
const SHEET_DOWN = async () => { throw new Error("the sheet did not take the row"); };

beforeEach(() => {
  d1 = sqliteD1({ schema: SCHEMA });
  g.__meta = { db: d1.db, write: WRITTEN };
  meta = []; metaAnswers = Promise.resolve(); human = true;
  botCheck(false);
  console.log = console.warn = console.error = () => {};
  g.fetch = (async (url: string, init: RequestInit) => {
    const { hostname } = new URL(url);
    if (hostname === "challenges.cloudflare.com") return Response.json(human ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] });
    assert.equal(hostname, "graph.facebook.com", "nothing else is called");
    const { data, test_event_code } = JSON.parse(String(init.body)) as { data: Sent[]; test_event_code?: string };
    meta.push(...data.map((e) => (test_event_code ? { ...e, test_event_code } : e)));
    await metaAnswers;
    return Response.json({ events_received: data.length });
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); });

const LEAD_ID = "dq_1796800000000_test01";
const EVENT_ID = "lead_1796800000_ab12";
const BODY = {
  source: "decode_quiz", leadId: LEAD_ID, leadEventId: EVENT_ID, name: "Test Lead", phone: "9000000001", email: "",
  city: "Pune", patternScore: 57, markersHit: 4,
};
const BOTH = [{ event_name: "QuizComplete", event_id: `quiz_${LEAD_ID}` }, { event_name: "Lead", event_id: EVENT_ID }];

/**
 * One submission in its own request scope. `held` is what the platform was
 * asked to keep alive; `close` is the response reaching her, which is when
 * Next runs the callbacks given to after().
 */
function submit(body: Obj = BODY) {
  const held: Promise<unknown>[] = [];
  const onClosed: (() => void)[] = [];
  const afterContext = new AfterContext({ waitUntil: (p) => void held.push(p), onClose: (cb) => void onClosed.push(cb), onTaskError: () => {} });
  const req = new Request("https://www.swapnilumbarkarfitness.in/api/quiz-lead", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "test" }, body: JSON.stringify(body) });
  const answer = workAsyncStorage.run({ afterContext }, () => workUnitAsyncStorage.run({ type: "request", phase: "action" }, () => POST(req)));
  return {
    answer,
    /** Everything held so far has finished. */
    settled: async () => { for (let n = -1; n !== held.length; ) { n = held.length; await Promise.all(held); } },
    close: () => { for (const cb of onClosed.splice(0)) cb(); },
  };
}

/** A submission from her tap to the end of everything it started. */
async function submitWhole(body: Obj = BODY) {
  const s = submit(body);
  const res = await s.answer;
  s.close();
  await s.settled();
  return { status: res.status, body: (await res.json()) as Obj };
}

/** A sheet that is asked for her row and never answers. `asked` settles when it is asked. */
function silentSheet() {
  let reached = () => {};
  const asked = new Promise<void>((resolve) => { reached = resolve; });
  g.__meta.write = () => { reached(); return NEVER; };
  return { asked };
}

/** Wait, a quarter of a second at most, for something that needs no one to do anything more. */
const soon = async (done: () => boolean) => { for (let n = 0; n < 50 && !done(); n++) await new Promise((r) => setTimeout(r, 5)); };

const sentIds = () => meta.map(({ event_name, event_id }) => ({ event_name, event_id }));
/** The ledger's rows for this submission, in the order they were made. */
const ledger = () => d1.sql.prepare("SELECT event_name, event_id, status, attempts FROM meta_events ORDER BY rowid").all().map((r) => ({ ...(r as Obj) }));
const BOTH_ONCE = BOTH.map((e) => ({ ...e, status: "sent", attempts: 1 }));
const hints = () => d1.sql.prepare("SELECT lead_id FROM booking_hints").all().length;

/** Both events, each sent once and recorded once, under the ids they always had. */
function bothOnce() {
  assert.deepEqual(sentIds(), BOTH);
  assert.deepEqual(ledger(), BOTH_ONCE);
}

// ── A1: she closes the app right after submitting ───────────────────────────

test("A1 the sheet never answers: QuizComplete and Lead still reach the ledger once each, and nothing waits for the response", { timeout: 20_000 }, async () => {
  const sheet = silentSheet();
  const s = submit();
  await sheet.asked;
  // The response never closes. Only what the platform already holds can run.
  await s.settled();
  bothOnce();
  assert.equal(hints(), 0, "the booking hint keeps its place after the sheet write");
});

test("A1 the sheet write fails: both events, once each, before the response closes; she gets her usual answer", { timeout: 20_000 }, async () => {
  g.__meta.write = SHEET_DOWN;
  const s = submit();
  const res = await s.answer;
  assert.deepEqual([res.status, await res.json()], [200, { ok: true, queued: true }]);
  // settled() would wait for the callbacks, and those wait for the close.
  await soon(() => ledger().filter((r) => r.status === "sent").length === 2);
  bothOnce();
  s.close();
  await s.settled();
  bothOnce();
  assert.equal(hints(), 1, "the rest of the after() work runs as before");
});

test("A1 Meta is slow: her answer does not wait for it", { timeout: 20_000 }, async () => {
  let release = () => {};
  metaAnswers = new Promise<void>((resolve) => { release = resolve; });
  const s = submit();
  const res = await s.answer;
  assert.deepEqual([res.status, await res.json()], [200, { ok: true }]);
  await soon(() => meta.length > 0);
  assert.deepEqual(sentIds(), BOTH.slice(0, 1), "on its way before the response closes, and not answered yet");
  release();
  s.close();
  await s.settled();
  bothOnce();
});

test("A1 the same submission again, after a lost answer, twice more, and two at once: no second event", { timeout: 20_000 }, async () => {
  let release = () => {};
  metaAnswers = new Promise<void>((resolve) => { release = resolve; });
  const sheet = silentSheet();
  const first = submit();
  await sheet.asked;
  g.__meta.write = WRITTEN;
  // Two more arrive while Meta has not answered the first yet.
  await soon(() => meta.length === 1);
  const pair = Promise.all([submitWhole(), submitWhole()]);
  await soon(() => meta.length === 2);
  release();
  const [a, b] = await pair;
  await first.settled();
  g.__meta.write = SHEET_DOWN;
  const c = await submitWhole();
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200]);
  bothOnce();
});

test("A1 nothing stored and the sheet fails: 500, nothing sent; then her browser's own retry counts once", { timeout: 20_000 }, async () => {
  const noStore = { ...d1.db, prepare: (q: string) => { if (/lead_outbox/.test(q)) throw new Error("no such table"); return d1.db.prepare(q); } };
  for (const db of [null, noStore]) {
    g.__meta = { db, write: SHEET_DOWN };
    assert.deepEqual(await submitWhole(), { status: 500, body: { error: "sheet_write_failed" } });
  }
  assert.deepEqual([meta, ledger()], [[], []]);
  g.__meta = { db: d1.db, write: WRITTEN };
  await submitWhole();
  bothOnce();
});

test("A1 nothing stored: the events wait for the sheet write, and go once it has her", { timeout: 20_000 }, async () => {
  g.__meta.db = null;
  let sheetTook = false;
  g.__meta.write = async () => {
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(meta, [], "nothing before she is saved");
    sheetTook = true;
    return { welcomeQueued: true };
  };
  assert.equal((await submitWhole()).status, 200);
  assert.ok(sheetTook);
  assert.deepEqual(sentIds(), BOTH);
});

test("A1 the bot check and the owner's own test are decided before anything is sent", { timeout: 20_000 }, async () => {
  botCheck(true);
  assert.deepEqual((await submitWhole()).body, { ok: true, botCheck: "unverified" }, "no token: saved and marked");
  const sheet = silentSheet();
  const s = submit();
  await sheet.asked;
  await s.settled();
  human = false;
  assert.equal((await submitWhole({ ...BODY, turnstileToken: "test" })).status, 403);
  botCheck(false);
  g.__meta.write = WRITTEN;
  const owner = { ...BODY, name: "Swapnil Test" };
  assert.equal((await submitWhole(owner)).body.ownerTest, true);
  assert.deepEqual([meta, ledger()], [[], []]);
  await saveMetaTestCode("TEST12345", d1.db);
  await submitWhole(owner);
  assert.deepEqual(sentIds(), BOTH);
  assert.deepEqual(meta.map((e) => e.test_event_code), ["TEST12345", "TEST12345"]);
});

// ── The owner's own device: owner_device in the post ────────────────────────

/** A submission under a name and number that are not the owner's, with its own ids. */
const demo = (n: number, extra: Obj = {}): Obj => ({ ...BODY, name: "Demo", phone: "9000000002", leadId: `dq_1796800000000_own${n}`, leadEventId: `lead_1796800000_ow${n}`, ...extra });
/** Both of that submission's events as Meta got them: name, id and test code. */
const bothWith = (n: number, code?: string) => [["QuizComplete", `quiz_dq_1796800000000_own${n}`, code], ["Lead", `lead_1796800000_ow${n}`, code]];
const sentWith = () => meta.map((e) => [e.event_name, e.event_id, e.test_event_code]);

test("owner_device true, another name and number: both events once each with the saved code, neither with no code, ownerTest in both answers", { timeout: 20_000 }, async () => {
  assert.deepEqual(await submitWhole(demo(1, { owner_device: true })), { status: 200, body: { ok: true, ownerTest: true } });
  assert.deepEqual([meta, ledger()], [[], []], "no code: nothing sent, nothing recorded");
  await saveMetaTestCode("TEST12345", d1.db);
  assert.deepEqual(await submitWhole(demo(2, { owner_device: true })), { status: 200, body: { ok: true, ownerTest: true } });
  assert.deepEqual(sentWith(), bothWith(2, "TEST12345"));
  assert.equal(ledger().length, 2);
});

test("owner_device missing or anything but true, while a code is saved: both events once each with no code, and no ownerTest in the answer", { timeout: 20_000 }, async () => {
  await saveMetaTestCode("TEST12345", d1.db);
  for (const [n, extra] of [{}, ...["true", 1, "yes", null, {}, [true], false].map((owner_device) => ({ owner_device }))].entries()) {
    meta = [];
    assert.deepEqual(await submitWhole(demo(n, extra)), { status: 200, body: { ok: true } }, JSON.stringify(extra));
    assert.deepEqual(sentWith(), bothWith(n), JSON.stringify(extra));
  }
});

test("owner_device is in no Meta payload, sheet payload, stored row or console line", { timeout: 20_000 }, async () => {
  const printed: unknown[][] = [];
  console.log = console.warn = console.error = (...args: unknown[]) => void printed.push(args);
  // The sheet fails, so the stored row keeps its payload.
  g.__meta.write = SHEET_DOWN;
  const body = demo(1, { owner_device: true });
  await submitWhole(body);
  await saveMetaTestCode("TEST12345", d1.db);
  await submitWhole({ ...body, ...demo(2) });
  const stored = d1.sql.prepare("SELECT * FROM lead_outbox").all();
  const sheet = leadRowPayload(body as Parameters<typeof leadRowPayload>[0]);
  for (const [what, seen, known] of [["Meta", meta, "TEST12345"], ["sheet", sheet, "Demo"], ["lead_outbox", stored, "Demo"], ["console", printed, "QuizComplete"]] as const) {
    const text = inspect(seen, { depth: null, maxStringLength: null, maxArrayLength: null });
    assert.ok(text.includes(known), `${what} holds what this test reads`);
    assert.doesNotMatch(text, /owner_?device/i, what);
  }
});

// ── B1: the Lead id is the browser's, or there is no server Lead ────────────

test("B1 a Lead id the browser did not make sends no Lead; QuizComplete, the hint and her answer are as before", { timeout: 20_000 }, async () => {
  const refused = [
    "lead", "lead_", "lead_1", "lead_test_event_1", "lead_1796800000", "lead_1796800000_", "lead_1796800000_ab123", "lead_1796800000_AB12",
    "lead_179680000_ab12", "lead_17968000000_ab12", "lead_1796800000_ab-1", "lead_1796800000_ab12\nx", `lead_1796800000_ab12${"x".repeat(600)}`,
    "xlead_1796800000_ab12", "Lead_1796800000_ab12", "schedule_bk_Test0001", `quiz_${LEAD_ID}`, "page_view_1796800000_ab12",
    `program_${LEAD_ID}`, 1796800000, { id: EVENT_ID }, [EVENT_ID, "x"], true,
  ];
  for (const [n, leadEventId] of refused.entries()) {
    meta = [];
    const leadId = `dq_1796800000000_t${n}`;
    assert.deepEqual(await submitWhole({ ...BODY, leadId, leadEventId }), { status: 200, body: { ok: true } });
    assert.deepEqual(sentIds(), [{ event_name: "QuizComplete", event_id: `quiz_${leadId}` }], JSON.stringify(leadEventId).slice(0, 60));
    assert.equal(hints(), n + 1);
  }
  assert.equal(ledger().filter((r) => r.event_name === "Lead").length, 0);
});

test("B1 every id the browser makes is sent as it is", { timeout: 20_000 }, async () => {
  const random = Math.random;
  const made: string[] = [];
  try {
    // The first two are short in base 36, so the random part is one or two characters.
    for (const r of [1 / 2, 1 / 8, 0.1, 0.999999, 2 ** -40]) {
      Math.random = () => r;
      made.push(generateEventId("lead"));
    }
  } finally {
    Math.random = random;
  }
  assert.deepEqual(made.slice(0, 2).map((id) => id.split("_")[2]), ["i", "4i"]);
  for (let n = 0; n < 40; n++) made.push(generateEventId("lead"));
  for (const [n, leadEventId] of made.entries()) {
    meta = [];
    d1.sql.exec("DELETE FROM meta_events; DELETE FROM meta_send_claims;");
    await submitWhole({ ...BODY, leadId: `dq_1796800000000_t${n}`, leadEventId });
    assert.deepEqual(sentIds().slice(1), [{ event_name: "Lead", event_id: leadEventId }]);
  }
});

// ── A3: her city, on both ───────────────────────────────────────────────────

test("A3 QuizComplete and Lead both carry her city, hashed, and only as the match key", { timeout: 20_000 }, async () => {
  await submitWhole();
  const ct = createHash("sha256").update("pune").digest("hex");
  assert.deepEqual(meta.map((e) => [e.event_name, e.user_data.ct]), [["QuizComplete", ct], ["Lead", ct]]);
  assert.doesNotMatch(JSON.stringify(meta), /pune/i);
  // An older page that posts no city sends no key.
  meta = [];
  await submitWhole({ ...BODY, leadId: "dq_1796800000000_test02", leadEventId: "lead_1796800000_cd34", city: undefined });
  assert.deepEqual(meta.map((e) => "ct" in e.user_data), [false, false]);
});
