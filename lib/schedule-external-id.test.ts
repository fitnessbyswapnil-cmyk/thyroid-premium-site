/**
 * Whose id the server Schedule carries as external_id.
 *
 * external_id is her visitor id, the one her browser sends, hashed. It reaches
 * POST /api/cal-webhook in the booking's metadata. A booking without one sends
 * Schedule with no external_id, and with everything else it carries.
 *
 * The real route is RUN here on signed bookings, through the real ledger.
 * Replaced: the Cloudflare binding (SQLite stands in for D1), next/server's
 * after(), the sheet, and fetch. Nothing leaves the machine.
 *
 * Every name, number, key and booking id is made up. Run: `npm test`
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { feeOrderId } from "./call-fee.ts";
import { feePhoneKey, settlePaid } from "./call-fee-store.ts";
import type { D1Database } from "./ledger.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
type Obj = Record<string, unknown>;

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__sched.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__sched.jobs.push(job); };`),
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async () => {};"),
  "@/lib/booking-lead-score-sheet": dataModule("export const lookupSheetAnswers = async () => null;"),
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
delete process.env.META_TEST_EVENT_CODE;

type Route = { POST: (req: Request) => Promise<Response> };
/** The webhook as one server process holds it. A new name is a new process, with an empty memory. */
const calWebhook = async (process: string) => (await import(`../app/api/cal-webhook/route.ts?${process}`)) as unknown as Route;

type MetaEvent = { event_name: string; event_id: string; user_data: Obj };
const g = globalThis as unknown as { __sched: { db: unknown; jobs: (() => unknown)[] }; fetch: typeof fetch };
const realFetch = globalThis.fetch;
const said = { log: console.log, warn: console.warn, error: console.error };
/** What reached Meta. */
let meta: MetaEvent[];
/** What the route wrote to the log. */
let logged: string[];

let db: D1Database;
let sql: ReturnType<typeof sqliteD1>["sql"];

beforeEach(() => {
  ({ db, sql } = sqliteD1({ schema: ["0001_init", "0011_meta_send_claims", "0038_call_fees"].map((f) => read(`migrations/${f}.sql`)) }));
  g.__sched = { db, jobs: [] };
  meta = [];
  logged = [];
  console.log = console.warn = console.error = (...x: unknown[]) => void logged.push(x.map(String).join(" "));
  g.fetch = (async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).hostname, "graph.facebook.com", "nothing else is called");
    const { data } = JSON.parse(String(init.body)) as { data: MetaEvent[] };
    meta.push(...data);
    return Response.json({ events_received: data.length });
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); });

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const VISITOR = "v_1798430000000_abcd1234";
const SIGNALS = { city: "Pune", fbc: "fb.1.1798430000000.TestClick01", fbp: "fb.1.1798430000000.1111111111" };

/** Her only call fee, paid and free: found by her phone, as these bookings carry no lead id. */
async function pays() {
  sql.exec("DELETE FROM call_fees");
  const orderId = feeOrderId("dq_1798430000000_aaaaaa", 1798430000000)!;
  await settlePaid(db, { orderId, amount: CALL_FEE, paidAt: Date.now(), now: Date.now(), phoneKey: await feePhoneKey("9000000001") });
}

/** Cal.com telling the site about a signed booking, with her fee paid before it. */
async function calSays(process: string, uid: string, metadata?: Obj, type = "60min") {
  await pays();
  const body = JSON.stringify({
    triggerEvent: "BOOKING_CREATED",
    payload: {
      uid, type, startTime: "2026-12-30T05:30:00.000Z",
      attendees: [{ name: "Test Person", email: "test@example.test", phoneNumber: "+919000000001" }],
      ...(metadata && { metadata }),
    },
  });
  const signature = createHmac("sha256", "test").update(body).digest("hex");
  const { POST } = await calWebhook(process);
  const res = await POST(new Request("https://www.swapnilumbarkarfitness.in/api/cal-webhook", { method: "POST", body, headers: { "x-cal-signature-256": signature } }));
  assert.equal(res.status, 200);
  while (g.__sched.jobs.length) await g.__sched.jobs.shift()!();
}

/** The one Schedule Meta got, with the id of that booking. */
function oneSchedule(uid: string): Obj {
  assert.deepEqual(meta.map((e) => [e.event_name, e.event_id]), [["Schedule", `schedule_${uid}`]]);
  return meta[0].user_data;
}
const sourceLogged = () => logged.flatMap((l) => /external_id_source=(\S+)/.exec(l)?.[1] ?? []);

test("a booking with no visitor id sends Schedule with no external_id, and its id is still schedule_<uid>", async () => {
  const bookings: [string, Obj | undefined][] = [
    ["bk_Ext0001", undefined],
    ["bk_Ext0002", { ...SIGNALS }],
    ["bk_Ext0003", { ...SIGNALS, visitor_id: "" }],
  ];
  for (const [uid, metadata] of bookings) {
    meta = [];
    logged = [];
    await calSays("without", uid, metadata);
    const ud = oneSchedule(uid);
    assert.ok(!("external_id" in ud), `${uid}: no external_id key`);
    assert.ok(!JSON.stringify(ud).includes(sha256(uid.toLowerCase())), `${uid}: the booking uid is under no other key`);
    const signals = metadata ? ["ct", "fbc", "fbp"] : [];
    assert.deepEqual(Object.keys(ud).sort(), [...signals, "country", "em", "fn", "ln", "ph"].sort(), `${uid}: every other match key`);
    assert.deepEqual(sourceLogged(), ["none"], "the log says there was none");
  }
});

test("a booking with a visitor id sends it hashed as external_id, and the log names it without its value", async () => {
  await calSays("with", "bk_Ext0011", { ...SIGNALS, visitor_id: VISITOR });
  assert.equal(oneSchedule("bk_Ext0011").external_id, sha256(VISITOR));
  assert.deepEqual(sourceLogged(), ["visitor_id"]);
  assert.ok(!logged.join("\n").includes(VISITOR), "never the value");
});

test("the visitor id is the only difference between the two Schedules", async () => {
  await calSays("pair", "bk_Ext0021", { ...SIGNALS, visitor_id: VISITOR });
  await calSays("pair", "bk_Ext0022", { ...SIGNALS });
  assert.deepEqual(meta.map((e) => e.event_id), ["schedule_bk_Ext0021", "schedule_bk_Ext0022"]);
  const { external_id, ...rest } = meta[0].user_data;
  assert.equal(external_id, sha256(VISITOR));
  assert.deepEqual(meta[1].user_data, rest);
});

test("without a visitor id it is still sent once, and only for the 60-minute call", async () => {
  await calSays("first", "bk_Ext0031");
  await calSays("first", "bk_Ext0031");
  await calSays("second", "bk_Ext0031");
  await calSays("second", "bk_Ext0032", undefined, "15min");
  oneSchedule("bk_Ext0031");
});
