/**
 * One Schedule for one call fee, on both sides.
 *
 * The real POST /api/cal-webhook, the real GET /api/call-fee/schedule, the
 * booked page's own Schedule block and the five-minute job's reconcileBookings
 * are RUN here over one database: she pays, books, moves, cancels and books
 * again, and what reached Meta and the dataLayer is counted.
 *
 * Replaced: the Cloudflare binding (SQLite stands in for D1), next/server's
 * after(), the sheet, the wait between two questions, and fetch. Nothing leaves
 * the machine. The fee's own rules are in lib/call-fee-store.test.ts, the
 * webhook's match keys in lib/schedule-external-id.test.ts.
 *
 * Every name, number, key and booking id is made up. Run: `npm test`
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, feeOrderId } from "./call-fee.ts";
import { feePhoneKey, readSchedule, settlePaid, waiveFee } from "./call-fee-store.ts";
import type { D1Database } from "./ledger.ts";
import { saveMetaTestCode } from "./meta-test-code.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import { brokenDb } from "./test-support/d1.ts";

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
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__fee.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__fee.jobs.push(job); };`),
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async (trigger, payload) => { globalThis.__fee.sheet.push(trigger + ' ' + payload.uid); };"),
  "@/lib/booking-lead-score-sheet": dataModule("export const lookupSheetAnswers = async () => { globalThis.__fee.asked++; return globalThis.__fee.row; };"),
  "@/lib/ideal-client-stamp-sheet": dataModule("export const stampIdealClientOnSheet = async () => null;"),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return { url: FAKES[specifier], shortCircuit: true };
    const file = specifier.startsWith("@/") ? join(root, `${specifier.slice(2)}.ts`) : "";
    return existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});
Object.assign(process.env, { META_PIXEL_ID: "1", META_CAPI_TOKEN: "test", CAL_WEBHOOK_SECRET: "test" });

// ── Her browser ─────────────────────────────────────────────────────────────

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
const local = memory();
const session = memory();
const win = { dataLayer: [] as Obj[], location: { search: "", hostname: "www.swapnilumbarkarfitness.in", href: "" }, localStorage: local, sessionStorage: session };
const define = (k: string, value: unknown) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define("window", win);
define("localStorage", local);
define("sessionStorage", session);
define("document", { cookie: "" });

const analytics = await import("../app/lib/analytics.ts");
const handoff = await import("./booking-handoff.ts");
const { reconcileBookings, sendSchedule } = await import("./fee-schedule.ts");
const scheduleRoute = (await import("../app/api/call-fee/schedule/route.ts")) as { GET: (req: Request) => Promise<Response> };
/** The webhook as one server process holds it. A new name is a new process, with an empty memory. */
const calWebhook = async (process: string) => (await import(`../app/api/cal-webhook/route.ts?${process}`)) as unknown as { POST: (req: Request) => Promise<Response> };

// ── The network and the database ────────────────────────────────────────────

const SITE = "https://www.swapnilumbarkarfitness.in";
type MetaEvent = { event_name: string; event_id: string; event_time: number; event_source_url: string; user_data: Obj; custom_data: Obj };
const g = globalThis as unknown as {
  __fee: { db: unknown; jobs: (() => unknown)[]; sheet: string[]; asked: number; row: unknown };
  fetch: typeof fetch;
};
const realFetch = globalThis.fetch;
const said = { log: console.log, warn: console.warn, error: console.error };
let db: D1Database;
let sql: ReturnType<typeof sqliteD1>["sql"];
/** Statements and batches sent to D1: each one is a subrequest on Workers. */
let d1Calls: number;
let meta: MetaEvent[];
/** The same sends, word for word. */
let metaText: string[];
let logged: string[];

const runJobs = async () => { while (g.__fee.jobs.length) await g.__fee.jobs.shift()!(); };
const rows = (q: string) => (sql.prepare(q).all() as Obj[]).map((r) => ({ ...r }));

/** The same database, counting what a Worker would be charged for. */
function counted(inner: D1Database): D1Database {
  const count = (stmt: object): object =>
    new Proxy(stmt, {
      get(t, k) {
        const v = Reflect.get(t, k) as (...a: unknown[]) => unknown;
        if (k === "bind") return (...a: unknown[]) => count(v.apply(t, a) as object);
        if (k === "first" || k === "run" || (k === "all" && !inBatch)) return (...a: unknown[]) => { d1Calls++; return v.apply(t, a); };
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  let inBatch = false;
  return {
    prepare: (q: string) => count(inner.prepare(q)),
    batch: async (stmts: never[]) => {
      d1Calls++;
      inBatch = true;
      try { return await inner.batch(stmts); } finally { inBatch = false; }
    },
  } as unknown as D1Database;
}

beforeEach(() => {
  const made = sqliteD1({ schema: ["0001_init", "0011_meta_send_claims", "0012_booking_hints"].map((f) => read(`migrations/${f}.sql`)) });
  sql = made.sql;
  db = counted(made.db);
  g.__fee = { db, jobs: [], sheet: [], asked: 0, row: null };
  d1Calls = 0; meta = []; metaText = []; logged = [];
  win.dataLayer = []; local.clear(); session.clear();
  console.log = console.warn = console.error = (...x: unknown[]) => void logged.push(x.map(String).join(" "));
  g.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, SITE);
    if (url.hostname === "graph.facebook.com") {
      metaText.push(`${input}\n${String(init.body)}`);
      const { data } = JSON.parse(String(init.body)) as { data: MetaEvent[] };
      meta.push(...data);
      return Response.json({ events_received: data.length });
    }
    assert.equal(url.pathname, "/api/call-fee/schedule", "nothing else is called");
    return scheduleRoute.GET(new Request(url));
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); });

// ── What happens to her ─────────────────────────────────────────────────────

const LEAD = "dq_1766900000000_aaaaaa";
const HER = { name: "Test Woman", email: "test@example.test", phoneNumber: "+919000000001" };
const HIM = { email: "coach@example.test" };
const FAR = 3 * DAY_MS;
const iso = (ms: number) => new Date(ms).toISOString();
let orderNo = 0;

async function pays(leadId = LEAD) {
  const now = Date.now();
  const orderId = feeOrderId(leadId, now - 5 * MINUTE_MS + orderNo++)!;
  assert.equal(await settlePaid(db, { orderId, amount: CALL_FEE, paidAt: now, now, phoneKey: await feePhoneKey(HER.phoneNumber) }), "paid");
}

const booking = (uid: string, more: Obj = {}): Obj => ({
  uid, type: "60min", startTime: iso(Date.now() + FAR), attendees: [HER], organizer: HIM, metadata: { leadId: LEAD }, ...more,
});

/** Cal.com telling the site about one booking, signed. */
async function calSays(triggerEvent: string, payload: Obj, process = "one") {
  const body = JSON.stringify({ triggerEvent, payload });
  const signature = createHmac("sha256", "test").update(body).digest("hex");
  const { POST } = await calWebhook(process);
  const res = await POST(new Request(`${SITE}/api/cal-webhook`, { method: "POST", body, headers: { "x-cal-signature-256": signature } }));
  assert.equal(res.status, 200, "Cal.com always gets its 200");
  await runJobs();
}
const books = (uid: string, more: Obj = {}, process?: string) => calSays("BOOKING_CREATED", booking(uid, more), process);
const cancels = (uid: string, more: Obj = {}) => calSays("BOOKING_CANCELLED", booking(uid, more));
const moves = (from: string, uid: string, more: Obj = {}) => calSays("BOOKING_RESCHEDULED", booking(uid, { rescheduleUid: from, ...more }));

/** The calendar page hands the booking over to the booked page in this tab. */
const handedOver = (uid: string) => handoff.writeHandoff(session, { uid, name: "Test Woman", date: "", time: "" }, Date.now());

const BOOKED = read("app/booking-confirmed/page.tsx");
/** The booked page opened once: its own Schedule block over the hand-off it reads. */
async function opensBookedPage(tab = session) {
  const at = BOOKED.indexOf("// (lib/booking-handoff).\n");
  const end = BOOKED.indexOf("return () => clearTimeout(t);", at);
  assert.ok(at > -1 && end > at, "the Schedule block was not found; point this test at it again, do not delete it");
  const js = ts.transpileModule(BOOKED.slice(at, end), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true } }).outputText;
  const got = handoff.readHandoff(tab, Date.now());
  let clock = 0;
  let answer: Promise<unknown> = Promise.resolve();
  const names: Obj = {
    scheduleFiredRef: { current: false }, uid: got?.uid ?? "", name: got?.name ?? "", handoff: got,
    scheduleIsDue: (uid: string) => (answer = handoff.scheduleIsDue(uid, { now: () => clock, wait: async (ms) => { clock += ms; } })),
    scheduleDecision: handoff.scheduleDecision, claimScheduleOnce: analytics.claimScheduleOnce, trackSchedule: analytics.trackSchedule,
  };
  new Function(...Object.keys(names), js)(...Object.values(names));
  await answer;
  await Promise.resolve();
}

const server = () => meta.map((e) => `${e.event_name} ${e.event_id}`);
const browser = () => win.dataLayer.filter((p) => p.event === "schedule").map((p) => p.event_id);
const fee = () => rows("SELECT * FROM call_fees WHERE status <> 'created' ORDER BY created_at")[0] as Obj;

// ── A new booking ───────────────────────────────────────────────────────────

test("paid and booked: one Schedule on each side with schedule_<uid>, and what it carries is what it carried before", async () => {
  await pays();
  await books("bk_Fee0001", { metadata: { leadId: LEAD, visitor_id: "v_test01", city: "Pune" } });
  handedOver("bk_Fee0001");
  await opensBookedPage();
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0001"]);
  assert.deepEqual(browser(), ["schedule_bk_Fee0001"]);
  assert.deepEqual(meta[0].custom_data, { content_name: "strategy_call", value: 0, currency: "INR" });
  assert.equal(meta[0].event_source_url, `${SITE}/session-booked`);
  assert.deepEqual(Object.keys(meta[0].user_data).sort(), ["country", "ct", "em", "external_id", "fn", "ln", "ph"]);
  assert.ok(Math.abs(meta[0].event_time - Date.now() / 1000) < 5);
});

test("nothing sent for a booking holds a price or an answer from her quiz", async () => {
  g.__fee.row = { answers: { budget: "₹20,000 to ₹30,000", timing: "This week", decisionMaker: "Yes, I decide on my own" }, matchedBy: "leadId", rows: [2] };
  await pays();
  await books("bk_Fee0002");
  handedOver("bk_Fee0002");
  await opensBookedPage();
  const out = [...metaText, JSON.stringify(win.dataLayer)].join("\n");
  assert.equal(metaText.length, 1);
  // As a number of its own: a hash or a time may hold the same digits.
  assert.ok(!new RegExp(`\\b${CALL_FEE}\\b`).test(out) && !/₹|\\u20b9|20,000|budget|fee_|This week|I decide/i.test(out), out);
});

test("no fee, or a waived one: no Schedule on either side, and the rest of the booking is handled", async () => {
  await books("bk_Fee0011");
  assert.equal(await waiveFee(db, { leadId: "dq_1766900000000_bbbbbb", phoneKey: "", now: Date.now() }), true);
  await books("bk_Fee0012", { attendees: [{ ...HER, phoneNumber: "+919000000002" }], metadata: { leadId: "dq_1766900000000_bbbbbb" } });
  for (const uid of ["bk_Fee0011", "bk_Fee0012"]) {
    handedOver(uid);
    await opensBookedPage();
  }
  assert.deepEqual([server(), browser()], [[], []]);
  assert.deepEqual(rows("SELECT uid, kind, schedule FROM call_fee_bookings ORDER BY uid"), [
    { uid: "bk_Fee0011", kind: "none", schedule: "no" }, { uid: "bk_Fee0012", kind: "waived", schedule: "no" },
  ]);
  assert.deepEqual(g.__fee.sheet, ["BOOKING_CREATED bk_Fee0011", "BOOKING_CREATED bk_Fee0012"]);
  assert.equal(g.__fee.asked, 2, "her answers are still looked up for the desk");
});

test("pays, cancels in time and books again: one Schedule, the first booking's, with one id on both sides", async () => {
  await pays();
  await books("bk_Fee0021");
  handedOver("bk_Fee0021");
  await opensBookedPage();
  await cancels("bk_Fee0021", { cancelledBy: HER.email });
  assert.equal(fee().booking_uid, null, "the fee is free for one more booking");
  await books("bk_Fee0022");
  handedOver("bk_Fee0022");
  await opensBookedPage();
  assert.equal(fee().booking_uid, "bk_Fee0022");
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0021"]);
  assert.deepEqual(browser(), ["schedule_bk_Fee0021"]);
});

test("the same booking told twice, to one process and to another, is one Schedule", async () => {
  await pays();
  await books("bk_Fee0031");
  await books("bk_Fee0031");
  await books("bk_Fee0031", {}, "two");
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0031"]);
  assert.equal(fee().bookings, 1);
});

test("a booking of another event on the account takes no fee and sends nothing", async () => {
  await pays();
  await books("bk_Fee0041", { type: "15min" });
  assert.deepEqual([server(), fee().booking_uid], [[], null]);
});

test("his own test booking: no Schedule without a saved test code, a test event with one, never a real one", async () => {
  const mine = { attendees: [{ ...HER, name: "Swapnil Test" }] };
  await pays();
  await books("bk_Fee0051", mine);
  assert.deepEqual(server(), []);
  assert.equal(await readSchedule(db, "bk_Fee0051"), "send", "the fee is tied to it as for anyone");
  await cancels("bk_Fee0051", { cancelledBy: HIM.email });
  sql.exec("DELETE FROM call_fees; DELETE FROM call_fee_bookings");
  await saveMetaTestCode("TEST1", db);
  await pays();
  await books("bk_Fee0052", mine);
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0052"]);
  assert.match(metaText[0], /"test_event_code":"TEST1"/);
});

// ── The fee could not be read ───────────────────────────────────────────────

const LIVE = () => Date.now() - 2 * DAY_MS;
/** The date the fee went live, as the job's first run stored it. */
async function liveSince(at: number) {
  await reconcileBookings({ db, now: at, bookings: [], sendSchedule });
}
/** One booking as Cal.com's list gives it. */
const listed = (uid: string, createdMs: number, more: Obj = {}): Obj => ({
  uid, status: "accepted", start: iso(Date.now() + FAR), createdAt: iso(createdMs), eventType: { slug: "60min" },
  attendees: [HER], bookingFieldsResponses: { "which-city": "Pune" }, metadata: { leadId: LEAD, visitor_id: "v_test01" }, ...more,
});
const reconcile = (bookings: Obj[] | null, database = db) => reconcileBookings({ db: database, now: Date.now(), bookings, sendSchedule });

test("the database is down when she books: 200 and no Schedule; the job sends the one that is due, once, dated when she booked", async () => {
  await liveSince(LIVE());
  await pays();
  for (const down of [brokenDb(), null]) {
    g.__fee.db = down;
    await books("bk_Fee0061", {}, `down${down ? 1 : 2}`);
  }
  handedOver("bk_Fee0061");
  await opensBookedPage();
  assert.deepEqual([server(), browser()], [[], []], "not decided: neither side sends");
  assert.deepEqual(g.__fee.sheet, Array(2).fill("BOOKING_CREATED bk_Fee0061"), "the rest of the booking is handled");

  g.__fee.db = db;
  const bookedAt = Date.now() - 4 * MINUTE_MS;
  const list = [listed("bk_Fee0061", bookedAt), listed("bk_Fee0061", bookedAt)];
  assert.deepEqual(await reconcile(list), { decided: 1, sent: 1, failed: 0 });
  assert.deepEqual(await reconcile(list), { decided: 0, sent: 0, failed: 0 });
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0061"]);
  assert.equal(meta[0].event_time, Math.floor(bookedAt / 1000));
  assert.deepEqual(meta[0].custom_data, { content_name: "strategy_call", value: 0, currency: "INR" });
  assert.deepEqual(Object.keys(meta[0].user_data).sort(), ["country", "ct", "em", "external_id", "fn", "ln", "ph"], "the same match keys as the webhook's");

  await opensBookedPage();
  await opensBookedPage();
  assert.deepEqual(browser(), ["schedule_bk_Fee0061"], "a reload after that gives the browser's half, once");
});

test("the webhook and the job on the same booking send one Schedule between them", async () => {
  await liveSince(LIVE());
  await pays();
  await books("bk_Fee0071");
  assert.deepEqual(await reconcile([listed("bk_Fee0071", Date.now())]), { decided: 0, sent: 0, failed: 0 });
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0071"]);
});

test("the job finds her fee by phone when the booking carries no lead id, and sends nothing for a booking without a fee", async () => {
  await liveSince(LIVE());
  await pays();
  const soon = Date.now() - MINUTE_MS;
  assert.deepEqual(await reconcile([
    listed("bk_Fee0081", soon - 1, { metadata: {} }),
    listed("bk_Fee0082", soon, { metadata: {}, attendees: [{ ...HER, phoneNumber: "+919000000003" }] }),
  ]), { decided: 2, sent: 1, failed: 0 });
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0081"]);
});

test("the job leaves out bookings from before the fee, older than 6 days, cancelled, of another event, or with no date of their own", async () => {
  await liveSince(Date.now() - 10 * DAY_MS);
  const fresh = Date.now() - HOUR_MS;
  const left = [
    listed("bk_Fee0091", Date.now() - 6 * DAY_MS - MINUTE_MS),
    listed("bk_Fee0092", fresh, { status: "cancelled" }),
    listed("bk_Fee0093", fresh, { eventType: { slug: "15min" } }),
    listed("bk_Fee0094", fresh, { createdAt: undefined }),
    listed("bk_Fee0095", fresh, { start: undefined }),
    listed("", fresh),
  ];
  assert.deepEqual(await reconcile(left), { decided: 0, sent: 0, failed: 0 });
  sql.exec("DELETE FROM settings");
  await liveSince(Date.now() - DAY_MS);
  assert.deepEqual(await reconcile([listed("bk_Fee0096", Date.now() - DAY_MS - MINUTE_MS)]), { decided: 0, sent: 0, failed: 0 });
  assert.deepEqual(rows("SELECT uid FROM call_fee_bookings"), []);
});

test("the job decides three bookings a run, the oldest first", async () => {
  await liveSince(LIVE());
  const at = Date.now() - HOUR_MS;
  const list = [4, 2, 5, 1, 3].map((n) => listed(`bk_Fee010${n}`, at + n * 1000));
  assert.deepEqual(await reconcile(list), { decided: 3, sent: 0, failed: 0 });
  assert.deepEqual(rows("SELECT uid FROM call_fee_bookings ORDER BY uid").map((r) => r.uid), ["bk_Fee0101", "bk_Fee0102", "bk_Fee0103"]);
  assert.deepEqual(await reconcile(list), { decided: 2, sent: 0, failed: 0 });
});

test("the first run stores the date the fee went live, also when Cal.com could not be read; a database that is down costs the run nothing", async () => {
  assert.deepEqual(await reconcile(null), { decided: 0, sent: 0, failed: 0 });
  assert.equal(rows("SELECT key FROM settings").length, 1);
  assert.deepEqual(await reconcile([listed("bk_Fee0111", Date.now())], brokenDb()), { decided: 0, sent: 0, failed: 1 });
});

test("what a run costs in subrequests", async () => {
  await reconcile(null);
  d1Calls = 0;
  await reconcile([]);
  assert.equal(d1Calls, 3, "a quiet run");
  await pays();
  await books("bk_Fee0121");
  d1Calls = 0;
  await reconcile([listed("bk_Fee0121", Date.now())]);
  assert.equal(d1Calls, 4, "a run with bookings, all of them decided");
  sql.exec("DELETE FROM call_fees; DELETE FROM call_fee_bookings; DELETE FROM meta_events");
  await pays();
  meta = []; d1Calls = 0;
  const now = Date.now();
  await reconcile([listed("bk_Fee0122", now), listed("bk_Fee0123", now + 1), listed("bk_Fee0124", now + 2)]);
  assert.equal(meta.length, 1);
  assert.equal(d1Calls, 4 + 3 * 5 + 2 + 5, "five for each booking decided, one more for each without a fee, five more for the Schedule");
});

// ── A move ──────────────────────────────────────────────────────────────────

test("a moved call takes the fee along and sends no second Schedule; the cancel that belongs to it changes nothing", async () => {
  await pays();
  await books("bk_Fee0201");
  await moves("bk_Fee0201", "bk_Fee0202");
  for (const part of [{ rescheduledToUid: "bk_Fee0202" }, { rescheduled: true }]) await cancels("bk_Fee0201", part);
  await cancels("bk_Fee0202", { rescheduled: true });
  handedOver("bk_Fee0202");
  await opensBookedPage();
  assert.deepEqual([fee().booking_uid, fee().status, fee().moves], ["bk_Fee0202", "paid", 1]);
  assert.deepEqual([server(), browser()], [["Schedule schedule_bk_Fee0201"], []]);
  assert.deepEqual(g.__fee.sheet.slice(1, 2), ["BOOKING_RESCHEDULED bk_Fee0202"], "the sheet is told as before");
});

test("he asks her for a new time: the fee is free again, and the time she picks takes it with no second Schedule", async () => {
  await pays();
  await books("bk_Fee0211");
  await cancels("bk_Fee0211", { requestReschedule: true, cancellationReason: "Please reschedule" });
  assert.deepEqual([fee().booking_uid, fee().refund_why], [null, "he_cancelled"]);
  await moves("bk_Fee0211", "bk_Fee0212");
  assert.equal(fee().booking_uid, "bk_Fee0212");
  assert.equal(rows("SELECT kind FROM call_fee_bookings WHERE uid = 'bk_Fee0212'")[0].kind, "paid");
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0211"]);
});

test("booked while the database was down, then moved: the booking she has now carries the one Schedule", async () => {
  await liveSince(LIVE());
  await pays();
  g.__fee.db = brokenDb();
  await books("bk_Fee0221");
  g.__fee.db = db;
  await moves("bk_Fee0221", "bk_Fee0222");
  await moves("bk_Fee0221", "bk_Fee0222");
  assert.deepEqual(await reconcile([listed("bk_Fee0221", Date.now(), { status: "cancelled" }), listed("bk_Fee0222", Date.now())]), { decided: 0, sent: 0, failed: 0 });
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0222"]);
  assert.equal(fee().booking_uid, "bk_Fee0222");
});

test("a move the webhook could not store is stored by the job, with no second Schedule", async () => {
  await liveSince(LIVE());
  await pays();
  await books("bk_Fee0231");
  g.__fee.db = brokenDb();
  await moves("bk_Fee0231", "bk_Fee0232");
  g.__fee.db = db;
  assert.deepEqual(await reconcile([listed("bk_Fee0232", Date.now(), { rescheduledFromUid: "bk_Fee0231" })]), { decided: 1, sent: 0, failed: 0 });
  assert.equal(fee().booking_uid, "bk_Fee0232");
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0231"]);
});

test("a booking from before the fee that is moved stays valid and sends nothing", async () => {
  await moves("bk_Fee0241", "bk_Fee0242");
  assert.deepEqual(rows("SELECT uid, kind, schedule FROM call_fee_bookings"), [{ uid: "bk_Fee0242", kind: "before", schedule: "no" }]);
  assert.deepEqual(server(), []);
});

// ── A cancel ────────────────────────────────────────────────────────────────

test("who cancelled decides what the fee does: him frees it, her late cancel spends it, and nobody named reads as her", async () => {
  const late = { startTime: iso(Date.now() + 2 * HOUR_MS) };
  const cases: [string, Obj, string, string | null][] = [
    ["him, late", { ...late, cancelledBy: ` ${HIM.email.toUpperCase()} ` }, "paid", "he_cancelled"],
    ["her, in time", { cancelledBy: HER.email }, "paid", null],
    ["her, late", { ...late, cancelledBy: HER.email }, "used", null],
    ["nobody named, late", late, "used", null],
    ["someone else, late", { ...late, cancelledBy: "other@example.test" }, "used", null],
    ["no emails at all, late", { ...late, cancelledBy: "", organizer: {}, attendees: [{ phoneNumber: HER.phoneNumber }] }, "used", null],
  ];
  for (const [n, [who, payload, status, why]] of cases.entries()) {
    if (n) sql.exec("DELETE FROM call_fees; DELETE FROM call_fee_bookings");
    await pays();
    await books(`bk_Fee030${n}`, payload);
    await cancels(`bk_Fee030${n}`, payload);
    assert.deepEqual([fee().status, fee().refund_why], [status, why], who);
  }
});

test("a move or a cancel that could not be stored is logged, and the sheet is still told", async () => {
  g.__fee.db = brokenDb();
  await moves("bk_Fee0311", "bk_Fee0312");
  await cancels("bk_Fee0312");
  assert.deepEqual(g.__fee.sheet, ["BOOKING_RESCHEDULED bk_Fee0312", "BOOKING_CANCELLED bk_Fee0312"]);
  assert.equal(logged.filter((l) => /\[call-fee\] BOOKING_(RESCHEDULED|CANCELLED) not stored/.test(l)).length, 2);
});

test("an unsigned post changes no fee", async () => {
  await pays();
  const { POST } = await calWebhook("one");
  const res = await POST(new Request(`${SITE}/api/cal-webhook`, { method: "POST", body: JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: booking("bk_Fee0321") }) }));
  assert.equal(res.status, 401);
  assert.equal(fee().booking_uid, null);
});

// ── What the booked page is told ────────────────────────────────────────────

const ask = async (query: string) => {
  const res = await scheduleRoute.GET(new Request(`${SITE}/api/call-fee/schedule${query}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  return res.json();
};

test("the answer is send, no or later, and nothing else about the booking", async () => {
  await pays();
  await books("bk_Fee0401");
  await books("bk_Fee0402");
  assert.deepEqual(await ask("?uid=bk_Fee0401"), { schedule: "send" });
  assert.deepEqual(await ask("?uid=bk_Fee0402"), { schedule: "no" });
  assert.deepEqual(await ask("?uid=bk_Fee0403"), { schedule: "later" }, "not known yet");
  d1Calls = 0;
  for (const odd of ["", "?uid=", "?uid=abc", "?uid=bk%20Fee%200401", `?uid=${"x".repeat(65)}`, "?uid=bk_Fee0401'--"]) {
    assert.deepEqual(await ask(odd), { schedule: "later" }, odd);
  }
  assert.equal(d1Calls, 0, "an odd uid is not looked up");
  for (const down of [brokenDb(), null]) {
    g.__fee.db = down;
    assert.deepEqual(await ask("?uid=bk_Fee0401"), { schedule: "later" }, "not readable");
  }
});

// ── The booked page opened again ────────────────────────────────────────────

test("a reload, a copied tab and a shared link of the booked page send no second and no wrong Schedule", async () => {
  await pays();
  await books("bk_Fee0411");
  handedOver("bk_Fee0411");
  await opensBookedPage();
  await opensBookedPage();
  const copy = memory();
  copy.setItem(handoff.BOOKING_HANDOFF_KEY, session.getItem(handoff.BOOKING_HANDOFF_KEY)!);
  await opensBookedPage(copy);
  await opensBookedPage(memory());
  assert.deepEqual(browser(), ["schedule_bk_Fee0411"]);
});

test("the page is opened before the webhook has arrived: it asks again, and a reload while it was asking spends nothing", async () => {
  await pays();
  handedOver("bk_Fee0421");
  await opensBookedPage();
  assert.deepEqual(browser(), []);
  await books("bk_Fee0421");
  await opensBookedPage();
  assert.deepEqual(browser(), ["schedule_bk_Fee0421"]);
  assert.deepEqual(server(), ["Schedule schedule_bk_Fee0421"]);
});
