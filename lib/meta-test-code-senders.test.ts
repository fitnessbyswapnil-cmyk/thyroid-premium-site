/**
 * The owner's Test Events code and the two paired events, Lead and Schedule,
 * from the request to the text Meta is sent.
 *
 * The real POST /api/quiz-lead, the real POST /api/cal-webhook and the real
 * GET /api/cron/meta-retry run here over one database, with the code in its
 * settings row: saved, past its time, unreadable, or not answered. So does the
 * five-minute job's reconcileBookings, the other sender of Schedule.
 *
 * Replaced: the Cloudflare binding (SQLite stands in for D1), next/server's
 * after(), the sheet, the report job, the clock and fetch. Nothing leaves the
 * machine. The code's own rules are in lib/meta-test-code.test.ts.
 *
 * Every name, number, address, code and booking id is made up. Run: `npm test`
 */
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, feeOrderId } from "./call-fee.ts";
import { settlePaid } from "./call-fee-store.ts";
import type { D1Database } from "./ledger.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
type Obj = Record<string, unknown>;

// ── Loading the routes ──────────────────────────────────────────────────────

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const NO_SHEET = dataModule(`
export const getSheetsClient = async () => { throw new Error("no sheet in this test"); };
export const SHEET_NAME = "Leads";
export const checkAdminKey = () => false;`);
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__coded.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__coded.jobs.push(typeof job === "function" ? job : () => job); };`),
  "../admin/_lib": NO_SHEET,
  "../../admin/_lib": NO_SHEET,
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async () => {};"),
  "@/lib/booking-lead-score-sheet": dataModule("export const lookupSheetAnswers = async () => null;"),
  "@/lib/ideal-client-stamp-sheet": dataModule("export const stampIdealClientOnSheet = async () => null;"),
  "@/lib/report-save": dataModule("export const runReportRetry = async () => ({ ran: false, why: 'test', pending: 0 });"),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return { url: FAKES[specifier], shortCircuit: true };
    const file = specifier.startsWith("@/") ? join(root, `${specifier.slice(2)}.ts`) : "";
    return existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const HIS_PHONE = "9999900009";
Object.assign(process.env, {
  META_PIXEL_ID: "1", META_CAPI_TOKEN: "test", CAL_WEBHOOK_SECRET: "test", CRON_SECRET: "cccc", OWNER_TEST_PHONES: HIS_PHONE,
  TURNSTILE_SECRET_KEY: "", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
});
delete process.env.OWNER_TEST_EMAILS;
// The old secret, still set: nothing may read it.
process.env.META_TEST_EVENT_CODE = "TEST99999";

type Route<M extends string> = Record<M, (req: Request) => Promise<Response>>;
const quizLead = (await import("../app/api/quiz-lead/route.ts")) as unknown as Route<"POST">;
/** The webhook as a new server process holds it: it has seen no booking yet. */
let processes = 0;
const calWebhook = async () => (await import(`../app/api/cal-webhook/route.ts?${++processes}`)) as unknown as Route<"POST">;
const { reconcileBookings, sendSchedule } = await import("./fee-schedule.ts");
const metaRetry = (await import("../app/api/cron/meta-retry/route.ts")) as unknown as Route<"GET">;

// ── The database, Meta and the clock ────────────────────────────────────────

const SITE = "https://www.swapnilumbarkarfitness.in";
const NOW = Date.parse("2026-12-28T06:30:00.000Z");
const TWO_HOURS = 2 * HOUR_MS;
const CODE = "TEST12345";
const SCHEMA = ["0001_init", "0004_settings", "0011_meta_send_claims", "0012_booking_hints", "0024_lead_outbox"].map((f) => read(`migrations/${f}.sql`));

const g = globalThis as unknown as { __coded: { db: unknown; jobs: (() => unknown)[] }; fetch: typeof fetch };
const realFetch = globalThis.fetch;
const said = { log: console.log, warn: console.warn, error: console.error };

/** How the settings table answers: as it should, its SELECT fails or never answers, or every statement on it fails. */
type Settings = "ok" | "read fails" | "read hangs" | "down";
let settings: Settings;
let sql: ReturnType<typeof sqliteD1>["sql"];
let db: D1Database;
/** Every statement that ran, with its values. */
let asked: string[];
/** Every request body sent to Meta, answered or refused, word for word. */
let bodies: string[];
let metaDown: boolean;

/** The same database, writing down each statement and answering for the settings table as `settings` says. */
function watched(inner: D1Database): D1Database {
  const watch = (stmt: object, query: string, values: unknown[]): object =>
    new Proxy(stmt, {
      get(t, k) {
        const v = Reflect.get(t, k) as (...a: unknown[]) => unknown;
        if (k === "bind") return (...a: unknown[]) => watch(v.apply(t, a) as object, query, a);
        if (k !== "first" && k !== "run" && k !== "all") return v;
        return async () => {
          asked.push(`${query} ${JSON.stringify(values)}`);
          if (/\bsettings\b/.test(query)) {
            const select = /^\s*SELECT/i.test(query);
            if (settings === "down" || (select && settings === "read fails")) throw new Error("D1_ERROR: Network connection lost.");
            if (select && settings === "read hangs") return new Promise(() => {});
          }
          return v.apply(t, []);
        };
      },
    });
  return { prepare: (q: string) => watch(inner.prepare(q), q, []), batch: (s: never[]) => inner.batch(s) } as unknown as D1Database;
}

function newWorld() {
  const made = sqliteD1({ schema: SCHEMA });
  sql = made.sql;
  db = watched(made.db);
  g.__coded = { db, jobs: [] };
  settings = "ok"; asked = []; bodies = []; metaDown = false;
  mock.timers.setTime(NOW);
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  newWorld();
  console.log = console.warn = console.error = () => {};
  g.fetch = (async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).hostname, "graph.facebook.com", "nothing else is called");
    bodies.push(String(init.body));
    return metaDown ? Response.json({ error: { message: "down" } }, { status: 500 }) : Response.json({ events_received: 1 });
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); mock.timers.reset(); });

/** The row the desk saves, `until` milliseconds from now. */
const saveCode = (untilFromNow = TWO_HOURS) =>
  sql.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('meta_test_code', ?, ?)")
    .run(JSON.stringify({ code: CODE, until: NOW + untilFromNow }), NOW);

/** Each state the code can be in. `works`: his events carry it. */
const STATES: { name: string; works: boolean; set: () => void }[] = [
  { name: "a code saved", works: true, set: () => void saveCode() },
  { name: "none saved", works: false, set: () => {} },
  { name: "an expired code", works: false, set: () => void saveCode(-1) },
  { name: "a code saved, its read fails", works: false, set: () => { saveCode(); settings = "read fails"; } },
  { name: "a code saved, its read never answers", works: false, set: () => { saveCode(); settings = "read hangs"; } },
  { name: "a code saved, the table is down", works: false, set: () => { saveCode(); settings = "down"; } },
];

// ── What they do ────────────────────────────────────────────────────────────

const runJobs = async () => { while (g.__coded.jobs.length) await g.__coded.jobs.shift()!(); };

type Person = { name: string; phone: string; email: string; leadId: string; leadEventId: string; uid: string };
const WOMAN: Person = { name: "Test Woman Sample", phone: "9000000001", email: "woman@example.test", leadId: "dq_1798439400000_test01", leadEventId: "lead_1798439400_ab12", uid: "bk_Code0001" };
const HIM: Person = { name: "Test Owner", phone: HIS_PHONE, email: "owner@example.test", leadId: "dq_1798439400000_test09", leadEventId: "lead_1798439400_cd34", uid: "bk_Code0009" };

const CLICK = { fbc: "fb.1.1798430000000.TESTclick0001", fbp: "fb.1.1798430000000.1234567890" };

/** The quiz gate. `bare`: a browser with no cookies, no click and no city. */
async function submitsQuiz(who: Person, bare = false) {
  const res = await quizLead.POST(new Request(`${SITE}/api/quiz-lead`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "User-Agent": "TestBrowser/1.0", "cf-connecting-ip": "203.0.113.7",
      ...(bare ? {} : { cookie: `_fbc=${CLICK.fbc}; _fbp=${CLICK.fbp}` }),
    },
    body: JSON.stringify({
      source: "decode_quiz", leadId: who.leadId, leadEventId: who.leadEventId, name: who.name, phone: who.phone, patternScore: 57,
      ...(bare ? {} : { email: who.email, city: "Pune", attribution: { ...CLICK, visitor_id: "v_test01" } }),
    }),
  }));
  assert.equal(res.status, 200);
  await runJobs();
}

const pays = async (who: Person) =>
  assert.equal(await settlePaid(db, { orderId: feeOrderId(who.leadId, NOW)!, amount: CALL_FEE, paidAt: NOW, now: NOW }), "paid");

/** Cal.com tells the site about the booking, signed. `more`: extra booking metadata. */
async function books(who: Person, bare = false, more: Obj = {}) {
  const body = JSON.stringify({
    triggerEvent: "BOOKING_CREATED",
    payload: {
      uid: who.uid, type: "60min", startTime: new Date(NOW + 3 * DAY_MS).toISOString(),
      metadata: { leadId: who.leadId, ...(bare ? {} : { visitor_id: "v_test01", city: "Pune" }), ...more },
      attendees: [{ name: who.name, email: who.email, phoneNumber: `+91${who.phone}` }],
    },
  });
  const signature = createHmac("sha256", "test").update(body).digest("hex");
  const { POST } = await calWebhook();
  const res = await POST(new Request(`${SITE}/api/cal-webhook`, { method: "POST", body, headers: { "x-cal-signature-256": signature } }));
  assert.equal(res.status, 200);
  await runJobs();
}

/** The quiz at NOW, the booking seven minutes later. */
async function wholeVisit(who: Person, bare = false) {
  await submitsQuiz(who, bare);
  await pays(who);
  mock.timers.setTime(NOW + 7 * MINUTE_MS);
  await books(who, bare);
}

/** The fifteen-minute job, `later` after NOW. */
async function retryJob(later: number) {
  mock.timers.setTime(NOW + later);
  const res = await metaRetry.GET(new Request(`${SITE}/api/cron/meta-retry`, { headers: { authorization: "Bearer cccc" } }));
  assert.equal(res.status, 200);
  return (await res.json()) as { due: number; sent: number };
}

type Body = { data: { event_name: string; event_id: string; event_time: number }[]; test_event_code?: string };
const posted = () => bodies.map((b) => JSON.parse(b) as Body);
/** "Lead lead_… TEST12345", one line per request; "real" where it carries no code. */
const sent = () => posted().map((b) => `${b.data.map((e) => `${e.event_name} ${e.event_id}`).join("+")} ${"test_event_code" in b ? b.test_event_code : "real"}`);
const threeOf = (who: Person, as: string) => [`QuizComplete quiz_${who.leadId} ${as}`, `Lead ${who.leadEventId} ${as}`, `Schedule schedule_${who.uid} ${as}`];
const ledger = () => sql.prepare("SELECT event_id, status, test_code, next_retry_at FROM meta_events ORDER BY rowid").all().map((r) => ({ ...(r as Obj) }));
/** Statements that name the code's row or its table. */
const askedForCode = () => asked.filter((q) => /meta_test_code|\bsettings\b/.test(q));

// ── A real woman ────────────────────────────────────────────────────────────

test("a real woman's events carry no test code, and nothing asks for it, in every state the code can be in", { timeout: 30_000 }, async () => {
  for (const { name, set } of STATES) {
    newWorld();
    set();
    await wholeVisit(WOMAN);
    assert.deepEqual(sent(), threeOf(WOMAN, "real"), name);
    assert.ok(asked.length > 5, "her statements were written down");
    assert.deepEqual(askedForCode(), [], name);
  }
});

// Taken from the code on main before the code moved to the desk (410dfbc), for
// these same requests at this same time.
const PINNED: Record<"every signal" | "name and number only", string[]> = {
  "every signal": [
    '{"data":[{"event_name":"QuizComplete","event_id":"quiz_dq_1798439400000_test01","event_time":1798439400,"action_source":"website","user_data":{"em":"004c830d73ae68d16e3722c4691b399ea3c6e3fc6e76d61762c4f7227a53e065","ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ct":"1114c6826958d2a68e23243c9ce4be4ec82ecc330aa915fe34eed793a69a4042","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"a39e90b4c328a5b4081bd95a8f6d166365df8cafd9bb2330ab68c70c51c51f15","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0","fbc":"fb.1.1798430000000.TESTclick0001","fbp":"fb.1.1798430000000.1234567890"},"event_source_url":"https://www.swapnilumbarkarfitness.in/decode/quiz","custom_data":{"value":0,"currency":"INR"}}]}',
    '{"data":[{"event_name":"Lead","event_id":"lead_1798439400_ab12","event_time":1798439400,"action_source":"website","user_data":{"em":"004c830d73ae68d16e3722c4691b399ea3c6e3fc6e76d61762c4f7227a53e065","ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ct":"1114c6826958d2a68e23243c9ce4be4ec82ecc330aa915fe34eed793a69a4042","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"a39e90b4c328a5b4081bd95a8f6d166365df8cafd9bb2330ab68c70c51c51f15","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0","fbc":"fb.1.1798430000000.TESTclick0001","fbp":"fb.1.1798430000000.1234567890"},"event_source_url":"https://www.swapnilumbarkarfitness.in/decode/quiz","custom_data":{"value":0,"currency":"INR"}}]}',
    '{"data":[{"event_name":"Schedule","event_id":"schedule_bk_Code0001","event_time":1798439820,"action_source":"website","user_data":{"em":"004c830d73ae68d16e3722c4691b399ea3c6e3fc6e76d61762c4f7227a53e065","ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ln":"c1ac8e44f0b98747e8d17334cce00a74a0636e51152546dba82f18d79bf47d7c","ct":"1114c6826958d2a68e23243c9ce4be4ec82ecc330aa915fe34eed793a69a4042","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"a39e90b4c328a5b4081bd95a8f6d166365df8cafd9bb2330ab68c70c51c51f15","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0","fbc":"fb.1.1798430000000.TESTclick0001","fbp":"fb.1.1798430000000.1234567890"},"event_source_url":"https://www.swapnilumbarkarfitness.in/session-booked","custom_data":{"content_name":"strategy_call","value":0,"currency":"INR"}}]}',
  ],
  "name and number only": [
    '{"data":[{"event_name":"QuizComplete","event_id":"quiz_dq_1798439400000_test01","event_time":1798439400,"action_source":"website","user_data":{"ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0"},"event_source_url":"https://www.swapnilumbarkarfitness.in/decode/quiz","custom_data":{"value":0,"currency":"INR"}}]}',
    '{"data":[{"event_name":"Lead","event_id":"lead_1798439400_ab12","event_time":1798439400,"action_source":"website","user_data":{"ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0"},"event_source_url":"https://www.swapnilumbarkarfitness.in/decode/quiz","custom_data":{"value":0,"currency":"INR"}}]}',
    '{"data":[{"event_name":"Schedule","event_id":"schedule_bk_Code0001","event_time":1798439820,"action_source":"website","user_data":{"em":"004c830d73ae68d16e3722c4691b399ea3c6e3fc6e76d61762c4f7227a53e065","ph":"bf044b36556a6e1fd7bc107eeeab4eab2dbff952e96bd9774d03b59f70ce37af","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ln":"c1ac8e44f0b98747e8d17334cce00a74a0636e51152546dba82f18d79bf47d7c","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","client_ip_address":"203.0.113.7","client_user_agent":"TestBrowser/1.0"},"event_source_url":"https://www.swapnilumbarkarfitness.in/session-booked","custom_data":{"content_name":"strategy_call","value":0,"currency":"INR"}}]}',
  ],
};

test("what Meta is sent for a real woman is the same text as before the code moved, whether one is saved or not", async () => {
  for (const [what, want] of Object.entries(PINNED)) {
    for (const { name, set } of STATES.slice(0, 2)) {
      newWorld();
      set();
      await wholeVisit(WOMAN, what !== "every signal");
      assert.deepEqual(bodies, want, `${what}, ${name}`);
    }
  }
});

test("her failed send is tried again as it was: same id, same time, same text, no test code", async () => {
  saveCode();
  metaDown = true;
  await wholeVisit(WOMAN);
  const first = bodies;
  bodies = []; asked = []; metaDown = false;
  assert.equal((await retryJob(30 * MINUTE_MS)).sent, 3);
  assert.deepEqual([...bodies].sort(), [...first].sort());
  assert.deepEqual(askedForCode(), []);
});

// ── The owner ───────────────────────────────────────────────────────────────

test("the owner's events carry the code he saved; with none, an expired one or a failed read nothing is posted", { timeout: 60_000 }, async () => {
  for (const { name, works, set } of STATES) {
    newWorld();
    set();
    await wholeVisit(HIM);
    assert.deepEqual(sent(), works ? threeOf(HIM, CODE) : [], name);
    assert.equal(ledger().length, works ? 3 : 0, name);
    assert.ok(askedForCode().length > 0, `${name}: for him it is asked`);
  }
});

test("the code stops at its time: his quiz before it is a test event, his booking after it is not sent", async () => {
  saveCode(MINUTE_MS);
  await submitsQuiz(HIM);
  await pays(HIM);
  mock.timers.setTime(NOW + MINUTE_MS);
  await books(HIM);
  assert.deepEqual(sent(), threeOf(HIM, CODE).slice(0, 2));
});

test("his failed test events are never tried again, with the code still there or gone, even when a retry time is put on them", async () => {
  for (const codeStays of [true, false]) {
    newWorld();
    saveCode();
    metaDown = true;
    await wholeVisit(HIM);
    assert.deepEqual(sent(), threeOf(HIM, CODE), "each was tried once, and failed");
    assert.deepEqual(ledger().map((r) => [r.status, r.test_code, r.next_retry_at]), Array(3).fill(["failed", CODE, null]));
    metaDown = false;
    bodies = [];
    if (!codeStays) sql.exec("DELETE FROM settings");
    for (const later of [30 * MINUTE_MS, HOUR_MS, 12 * HOUR_MS, 3 * DAY_MS]) assert.equal((await retryJob(later)).due, 0);
    sql.exec(`UPDATE meta_events SET next_retry_at = ${NOW}`);
    assert.equal((await retryJob(HOUR_MS)).due, 0);
    assert.deepEqual(bodies, []);
  }
});

test("his test event, failed and then sent without a code: still nothing goes out as a real one", async () => {
  saveCode();
  metaDown = true;
  await wholeVisit(HIM);
  metaDown = false;
  bodies = [];
  sql.exec("DELETE FROM settings");
  await submitsQuiz(HIM);
  await books(HIM);
  await retryJob(30 * MINUTE_MS);
  assert.deepEqual(bodies, []);
});

// ── A booking made on his own device, under any details ─────────────────────

const STRANGER: Person = { name: "Demo Visitor", phone: "9000000005", email: "demo@example.test", leadId: "dq_1798439400000_test05", leadEventId: "lead_1798439400_ef56", uid: "bk_Code0005" };

/** The five-minute job, with the booking as Cal.com's list gives it. */
const jobFinds = (who: Person, metadata: Obj) =>
  reconcileBookings({
    db, now: Date.now(), sendSchedule,
    bookings: [{
      uid: who.uid, status: "accepted", start: new Date(NOW + 3 * DAY_MS).toISOString(), createdAt: new Date(NOW + 5 * MINUTE_MS).toISOString(),
      eventType: { slug: "60min" }, attendees: [{ name: who.name, email: who.email, phoneNumber: `+91${who.phone}` }],
      metadata: { leadId: who.leadId, ...metadata },
    } as never],
  });

/** Both senders of Schedule. */
const SENDERS: Record<string, (metadata: Obj) => Promise<unknown>> = {
  "the webhook": (metadata) => books(STRANGER, false, metadata),
  "the five-minute job": (metadata) => jobFinds(STRANGER, metadata),
};

/** A new world with her fee paid, then the same booking handed to one sender twice. */
async function bookedTwice(send: (metadata: Obj) => Promise<unknown>, metadata: Obj, code: boolean) {
  newWorld();
  if (code) saveCode();
  // The job's first run stores the date the fee went live.
  await reconcileBookings({ db, now: NOW, bookings: [], sendSchedule });
  await pays(STRANGER);
  mock.timers.setTime(NOW + 7 * MINUTE_MS);
  asked = [];
  await send(metadata);
  await send(metadata);
  assert.equal(sql.prepare("SELECT uid FROM call_fee_bookings").all().length, 1, "the booking was decided");
}

for (const [sender, send] of Object.entries(SENDERS)) {
  test(`${sender}: a booking from his device under another name is a test: sent once with the code, not sent without one`, async () => {
    await bookedTwice(send, { owner_device: "1" }, true);
    assert.deepEqual(sent(), [`Schedule schedule_${STRANGER.uid} ${CODE}`]);
    assert.doesNotMatch(bodies.join(), /owner_device/);

    await bookedTwice(send, { owner_device: "1" }, false);
    assert.deepEqual(bodies, []);
    assert.deepEqual(ledger(), []);
  });

  test(`${sender}: any other owner_device is not him: a real Schedule, and the saved code is not read`, async () => {
    await bookedTwice(send, {}, true);
    const plain = bodies;
    assert.deepEqual(sent(), [`Schedule schedule_${STRANGER.uid} real`]);
    for (const odd of ["true", true, 1, "yes", "", " 1", null, {}, ["1"]]) {
      await bookedTwice(send, { owner_device: odd }, true);
      assert.deepEqual(bodies, plain, `${JSON.stringify(odd)}: the same text as with no owner_device`);
      assert.deepEqual(asked.filter((q) => q.includes("meta_test_code")), [], JSON.stringify(odd));
    }
  });
}
