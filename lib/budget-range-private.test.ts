/**
 * How much she can invest is for the desk and the pre-call sheet only (owner,
 * 28-Dec-2026): no Meta event carries it, from her browser or the server.
 *
 * One woman's whole path is RUN here, once for each of the four answers and
 * once for an older one, with her answer on the post, on her Leads row and on
 * the booking card:
 *
 *  - the quiz gate (submitGate, cut out of app/decode/DecodeQuiz.tsx) into the
 *    real POST /api/quiz-lead: Lead and QuizComplete;
 *  - the booking card (save and pick, cut out of app/schedule/ScheduleClient.tsx),
 *    once with no time and once with the time she picked and her email, then what
 *    app/session-booked/page.tsx hands Cal.com;
 *  - what Cal.com hands back, with her call fee paid, into the real POST
 *    /api/cal-webhook: Schedule, the ideal-client check and the owner's own
 *    WhatsApp alert; then the booked page, which asks whether Schedule is due;
 *  - every address she was on, into the real POST /api/events: PageView;
 *  - after the call: CallHeld, refused once and sent again from the ledger, and
 *    the programme Purchase, both reading her row.
 *
 * The clock and the ids are the same on every run, and her lead score is not,
 * so the five runs must send Meta the same bytes.
 *
 * Her question, her picked time and her email are checked on the same path: none
 * of them is in a request to Meta, a dataLayer push, an address or the ledger.
 *
 * Replaced: the Cloudflare binding (SQLite stands in for D1), next/server's
 * after(), the Leads tab, and fetch. Nothing leaves the machine. Not repeated
 * here: the taps and what each one pushes (lib/decode-quiz-walk.test.ts), the
 * event ids (lib/lead-schedule-once.test.ts) and the two custom_data builders
 * (lib/budget-scores.test.ts).
 *
 * Every name, number, key and booking id is made up. Run: `npm test`
 */
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { feeOrderId } from "./call-fee.ts";
import { settlePaid } from "./call-fee-store.ts";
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
const ADMIN_LIB = dataModule(`
export const getSheetsClient = async () => globalThis.__private.sheet();
export const SHEET_NAME = "Leads";`);
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__private.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__private.jobs.push(typeof job === "function" ? job : () => job); };`),
  "../admin/_lib": ADMIN_LIB,
  "@/app/api/admin/_lib": ADMIN_LIB,
  // Two sheet writes of the webhook. The second answers "stamped", which is what sends the owner his alert.
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async () => {};"),
  "@/lib/ideal-client-stamp-sheet": dataModule('export const stampIdealClientOnSheet = async () => "stamped";'),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return { url: FAKES[specifier], shortCircuit: true };
    const file = specifier.startsWith("@/") ? join(root, `${specifier.slice(2)}.ts`) : "";
    return existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

// Read by the senders and the bot check. Made up.
Object.assign(process.env, {
  META_PIXEL_ID: "1", META_CAPI_TOKEN: "test", CAL_WEBHOOK_SECRET: "test", TURNSTILE_SECRET_KEY: "", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
  WHATSAPP_TOKEN: "test", WHATSAPP_PHONE_NUMBER_ID: "2", OWNER_ALERT_PHONE: "9000000009",
});

// ── Her browser ─────────────────────────────────────────────────────────────

const SITE = "https://www.swapnilumbarkarfitness.in";
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
const local = memory();
const session = memory();
const win = {
  dataLayer: [] as Obj[], location: { search: "", hostname: "www.swapnilumbarkarfitness.in", href: "" }, localStorage: local, sessionStorage: session,
  /** The pixel, when a page calls it directly: kept beside the dataLayer. */
  fbq: (...x: unknown[]) => void win.dataLayer.push({ fbq: x }),
};
const define = (k: string, value: unknown) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define("window", win);
define("localStorage", local);
define("sessionStorage", session);
define("document", { cookie: "" });

const analytics = await import("../app/lib/analytics.ts");
const { answerSaysOwnerTest } = await import("./quiz-lead-answer.ts");
const phoneRules = await import("./phone-check.ts");
const gateRules = await import("./decode-gate.ts");
const commitment = await import("./decode-commitment.ts");
const family = await import("./booked-page-family.ts");
const { HER_QUESTIONS, KEPT_KEY, rememberHer } = await import("./her-question.ts");
const { BUDGET_ANSWERS, BUDGET_DISCUSS } = await import("./budget-answers.ts");
const { CONSENT_WORDING } = await import("./consent-wording.ts");
const { NATIVE_BOOKING_KEY } = await import("./booking-key.ts");
const { calMetadataConfig, calUtmEntries } = await import("./cal-metadata.ts");
const { keepBookingLead } = await import("./lead-link.ts");
const handoff = await import("./booking-handoff.ts");
const { sendCallHeld } = await import("./call-held.ts");
const { readLeadSignals } = await import("./click-ids.ts");
const { recordProgrammeSale } = await import("./record-sale-core.ts");
const { runMetaRetry } = await import("./meta-retry-run.ts");
const { setMode } = await import("./send-modes.ts");
const { sendToCAPI } = await import("./server-tracking.ts");
type Route = { POST: (req: Request) => Promise<Response> };
const quizLead = (await import("../app/api/quiz-lead/route.ts")) as unknown as Route;
const events = (await import("../app/api/events/route.ts")) as unknown as Route;
const scheduleAnswer = (await import("../app/api/call-fee/schedule/route.ts")) as { GET: (req: Request) => Promise<Response> };
/** The webhook as one server process holds it: a new name has an empty memory. */
const calWebhook = async (process: string) => (await import(`../app/api/cal-webhook/route.ts?${process}`)) as unknown as Route;

/** Code cut out of a page, as JavaScript that sees only the names it is handed. */
function cut(source: string, from: string, to: string, names: Obj, shape = (code: string) => `return (${code});`): unknown {
  const at = source.indexOf(from);
  const end = source.indexOf(to, at);
  assert.ok(at > -1 && end > at, `"${from}" was not found; point this test at it again, do not delete it`);
  const js = ts.transpileModule(shape(source.slice(at + from.length, end)), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true },
  }).outputText;
  return new Function(...Object.keys(names), js)(...Object.values(names));
}

// ── Her Leads row ───────────────────────────────────────────────────────────

const HEADER = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Budget", "Investment Ability", "Timing", "Decision Maker", "Lead Score", "FBclid",
  "FBC", "FBP", "Visitor ID", "Status", "Paid", "Paid Amount", "Paid At", "Rail", "Closed ₹", "Programme Value", "Programme Collected",
  "Programme Closed At", "Payment Plan", "Meta Sent",
];
while (HEADER.length < 96) HEADER.push(`Col ${HEADER.length + 1}`);

/** The Leads tab: row 1 and hers. Whole rows and whole columns are read from it; a write is accepted and changes nothing. */
function leadsTab(her: Record<string, string>) {
  const rows = [HEADER, HEADER.map((title) => her[title] ?? "")];
  const values = (range: string): string[][] => {
    const [, col, row] = /^Leads!(?:([A-Z]+):\1|(\d+):\2)$/.exec(range) ?? assert.fail(`unexpected range ${range}`);
    if (row) return [rows[Number(row) - 1] ?? []];
    const index = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return [rows.map((r) => r[index] ?? "")];
  };
  const write = async () => ({ data: {} });
  return {
    spreadsheets: {
      values: {
        get: async (o: { range: string }) => ({ data: { values: values(o.range) } }),
        batchGet: async (o: { ranges: string[] }) => ({ data: { valueRanges: o.ranges.map((r) => ({ values: values(r) })) } }),
        batchUpdate: write, update: write,
      },
    },
  };
}

// ── The network ─────────────────────────────────────────────────────────────

const g = globalThis as unknown as { __private: { db: unknown; jobs: (() => unknown)[]; sheet: () => unknown }; fetch: typeof fetch };
const realFetch = globalThis.fetch;
const realRandom = Math.random;
const said = { log: console.log, warn: console.warn, error: console.error };
/** Every request to Meta's events address, word for word: the address and the body. */
let toMeta: string[];
/** Every request to WhatsApp's address, which is the same host. */
let toWhatsApp: string[];
/** What her browser posted to this site's own server. */
let toSite: { url: string; body: Obj }[];
/** The one event name Meta refuses, once. */
let refuseOnce: string;

const HER = { "user-agent": "Test Browser", "cf-connecting-ip": "203.0.113.7", cookie: "_visitor_id=v_test01; _fbc=fb.1.1798430000000.TestClick01; _fbp=fb.1.1798430000000.1111111111" };
const runJobs = async () => { while (g.__private.jobs.length) await g.__private.jobs.shift()!(); };

before(() => {
  console.log = console.warn = console.error = () => {};
  Math.random = () => 0.123456789;
  g.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const { hostname, pathname } = new URL(url, SITE);
    const body = String(init.body);
    if (hostname === "graph.facebook.com" && pathname.endsWith("/messages")) {
      toWhatsApp.push(`${url}\n${body}`);
      return Response.json({ messages: [{ id: "wamid.test" }] });
    }
    if (hostname === "graph.facebook.com") {
      assert.ok(pathname.endsWith("/events"), url);
      toMeta.push(`${url}\n${body}`);
      if (refuseOnce && body.includes(`"${refuseOnce}"`)) { refuseOnce = ""; return Response.json({ error: { message: "down" } }, { status: 500 }); }
      return Response.json({ events_received: 1 });
    }
    if (pathname === "/api/call-fee/schedule") return scheduleAnswer.GET(new Request(`${SITE}${url}`));
    assert.ok(url === "/api/quiz-lead" || url === "/api/consent" || url === "/api/call-fee/pick", `nothing else is called: ${url}`);
    toSite.push({ url, body: JSON.parse(body) });
    if (url !== "/api/quiz-lead") return Response.json({ ok: true });
    const res = await quizLead.POST(new Request(`${SITE}${url}`, { ...init, headers: { ...(init.headers as Record<string, string>), ...HER } }));
    await runJobs();
    return res;
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Math.random = realRandom; Object.assign(console, said); mock.timers.reset(); });

// ── One woman, from the gate to the sale ────────────────────────────────────

const QUIZ = read("app/decode/DecodeQuiz.tsx");
const CARD = read("app/schedule/ScheduleClient.tsx");
const CALENDAR = read("app/session-booked/page.tsx");
const BOOKED = read("app/booking-confirmed/page.tsx");
const NOTHING = () => {};
const MINUTE = 60_000;
const NOW = Date.parse("2026-12-28T04:00:00.000Z");
const SLOT = "2026-12-29T05:30:00.000Z";
/** Picked on an older visit. */
const OLDER_SLOT = "2026-12-28T12:30:00.000Z";
const QUESTION = HER_QUESTIONS[0];
const UID = "bk_Test0001";
const PHONE = "9000000001";
const EMAIL = "test@example.test";
/** What she paid. In no answer's range, so it cannot be mistaken for one. */
const PAID = 14999;

type Sent = { posted: Obj; meta: string[]; whatsapp: string[]; layer: string; cal: string; pick: string; addresses: string[]; ledger: string[] };

async function journey(budget: string, score: number): Promise<Sent> {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const { db, sql } = sqliteD1({ schema: ["0001_init", "0011_meta_send_claims", "0012_booking_hints", "0024_lead_outbox"].map((f) => read(`migrations/${f}.sql`)) });
  // No Leads tab while she submits: her answers wait in D1, and no result message is due here.
  g.__private = { db, jobs: [], sheet: () => { throw new Error("no sheet yet"); } };
  // The owner's alert on his own number, switched on in this database only.
  await setMode("owner_alerts", "on", db);
  toMeta = []; toWhatsApp = []; toSite = []; refuseOnce = "";
  win.dataLayer = []; local.clear(); session.clear();
  const addresses = ["/decode", "/decode/quiz"];
  const ads = { getUtmParams: () => ({ utm_source: "ig" }), getFbclid: () => "TestClick01", getVisitorId: () => "v_test01", getFbc: () => "fb.1.1798430000000.TestClick01", getFbp: () => "fb.1.1798430000000.1111111111" };

  // The gate: Lead and QuizComplete.
  const a = { pattern: QUESTION.stored, stuck: "1 to 3 years", diagnosis: "Yes, hypothyroid and on medication", report: "No", budget, decision: "Yes, I decide on my own", timing: "This week" };
  await (cut(QUIZ, "const submitGate = useCallback(", ", [a, gate, gateBusy, bot, leadId]);", {
    ...analytics, ...phoneRules, ...gateRules, ...commitment, ...family, ...ads, CONSENT_WORDING, answerSaysOwnerTest,
    a, gate: { name: "Test", phone: PHONE }, gateBusy: false, leadId: "", leadEventIdRef: { current: "" }, bot: { enabled: false },
    markers: () => [], MARKER_COUNT: 7, toLeadAnswers: (x: unknown) => x, scoreLead: () => ({ score, tier: "A" }),
    ON_TABLET: a.diagnosis, rememberHer, rememberReport: NOTHING,
    rememberGateOutcome: NOTHING, persistUserIdentity: NOTHING, clarityTag: NOTHING, PHONE_ERROR: "",
    postWithBotCheck: (_: unknown, url: string, body: Obj) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    leadCounted: async () => true, setGateErr: NOTHING, setSent: NOTHING, setChangeOpen: NOTHING, setI: NOTHING, setGateBusy: NOTHING, setLeadId: NOTHING,
  }) as (ticked: boolean) => Promise<void>)(true);
  const posted = toSite[0].body;
  const leadId = String(posted.leadId);
  addresses.push(`/decode/quiz?leadId=${leadId}`);
  assert.equal(posted.biggestChallenge, QUESTION.stored, "her question did go to the desk");
  assert.equal((JSON.parse(local.getItem(KEPT_KEY)!) as Obj).question, QUESTION.stored, "and is kept on her device");

  // Her row is on the sheet from here on.
  const cells: Record<string, string> = {
    Timestamp: new Date(NOW).toISOString(), "Lead ID": leadId, Name: "Test", Phone: PHONE, Email: EMAIL, Status: "new",
    Budget: budget, "Investment Ability": budget, Timing: a.timing, "Decision Maker": a.decision, "Lead Score": String(score),
    FBclid: "TestClick01", FBC: ads.getFbc(), FBP: ads.getFbp(), "Visitor ID": "v_test01",
  };
  const sheet = { sheets: leadsTab(cells), sheetId: "sheet-test" };
  g.__private.sheet = () => sheet;

  // The booking card: with no list of times she pays first, and a time kept on an
  // older visit is dropped. Then with the time she picked and her email. Each is
  // what the card keeps before she pays, then where the server's answer sends her,
  // with this tab's storage and without it.
  type Kept = { step1: Obj; leadId: string; slot?: string };
  const kept = () => JSON.parse(local.getItem(NATIVE_BOOKING_KEY)!) as Kept;
  let pick = "";
  local.setItem(NATIVE_BOOKING_KEY, JSON.stringify({ slot: OLDER_SLOT }));
  for (const [store, time, mail] of [[session, "", ""], [null, SLOT, EMAIL]] as const) {
    const card = {
      name: "Test", phone: PHONE, existingLeadId: leadId, leadId, extraAnswers: posted, time, mail, sentFor: "",
      NATIVE_BOOKING_KEY, keepBookingLead, handoffStore: () => store, pushDL: analytics.pushDL, ...ads, window: win,
      readBookingSignals: () => ({ fbc: ads.getFbc(), fbp: ads.getFbp(), visitor_id: "v_test01", utm: calUtmEntries(ads.getUtmParams()) }),
      persistUserIdentity: NOTHING, setFormErr: NOTHING, setOpening: NOTHING, setNotNow: NOTHING, setBooked: NOTHING, TRY_AGAIN_TEXT: "",
    };
    assert.equal((cut(CARD, "const save = ", ";\n\n  /** Runs on every tap", card) as () => unknown)(), true);
    assert.deepEqual(kept().step1, { name: "Test", phone: PHONE, email: mail }, "from the gate, and the email she typed with her time");
    assert.equal(kept().slot, time || undefined, "the time she has now, never the older one");
    if (time) pick = JSON.stringify((cut(CARD, "const pick = ", ";\n\n  /** She pays in Chrome", card) as () => Obj)());
    (cut(CARD, "const onState = ", ";\n\n  const look", card) as (s: Obj) => void)({ state: "open" });
    addresses.push(win.location.href);
  }
  const { slot: sentSlot, email: sentEmail } = JSON.parse(pick) as Obj;
  assert.deepEqual([sentSlot, sentEmail], [SLOT, EMAIL], "what goes with her order");

  // The calendar page: what Cal.com is handed, then the booked page's Schedule.
  const { step1, leadId: keptLead } = kept();
  const cal = cut(CALENDAR, "config={", "\n        />", {
    prefillName: step1.name, prefillPhone: step1.phone, leadId: keptLead, orderId: "", recordingOk: "yes",
    adSignals: { fbc: ads.getFbc(), fbp: ads.getFbp(), visitor_id: "v_test01", utm: calUtmEntries(ads.getUtmParams()) },
    toIndianE164: (p: string) => `+91${p}`, calMetadataConfig, ownerDevice: () => false,
  }, (code) => `return (${code.trimEnd().replace(/\}$/, "")});`) as Record<string, string>;
  for (const mine of [SLOT, EMAIL]) assert.ok(!JSON.stringify(cal).includes(mine), "the embed puts every key in an address");
  (cut(CALENDAR, "const handleBooked = useCallback(", ", [step1Data]);", {
    submittedRef: { current: false }, localStorage: local, NATIVE_BOOKING_KEY, step1Data: step1,
    writeHandoff: handoff.writeHandoff, handoffStore: () => session, window: win,
  }) as (date: string, time: string, uid: string) => void)("Tuesday, 29 December 2026", "11:00 am", UID);
  addresses.push(win.location.href);

  // Her call fee is paid. Cal.com hands the booking back, with the metadata it was given.
  assert.equal(await settlePaid(db, { orderId: feeOrderId(leadId, NOW)!, amount: CALL_FEE, paidAt: NOW, now: NOW }), "paid");
  const metadata = Object.fromEntries(Object.entries(cal).flatMap(([k, v]) => { const m = /^metadata\[(.+)\]$/.exec(k); return m ? [[m[1], v]] : []; }));
  const booking = JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: { uid: UID, startTime: SLOT, attendees: [{ name: "Test", email: EMAIL, phoneNumber: `+91${PHONE}` }], metadata } });
  const signature = createHmac("sha256", "test").update(booking).digest("hex");
  const { POST } = await calWebhook(`score${score}`);
  assert.equal((await POST(new Request(`${SITE}/api/cal-webhook`, { method: "POST", body: booking, headers: { "x-cal-signature-256": signature } }))).status, 200);
  await runJobs();

  // The booked page asks whether Schedule is due, and pushes it.
  const got = handoff.readHandoff(session, Date.now());
  let answered: Promise<unknown> = Promise.resolve();
  cut(BOOKED, "// (lib/booking-handoff).\n", "return () => clearTimeout(t);", {
    scheduleFiredRef: { current: false }, uid: got?.uid ?? "", name: got?.name ?? "", handoff: got,
    scheduleIsDue: (uid: string) => (answered = handoff.scheduleIsDue(uid)),
    scheduleDecision: handoff.scheduleDecision, claimScheduleOnce: analytics.claimScheduleOnce, trackSchedule: analytics.trackSchedule,
  }, (code) => code);
  await answered;

  // One PageView for every address she was on.
  for (const address of addresses) {
    const body = JSON.stringify({ event_name: "PageView", event_id: `pv_${NOW}_test`, source_url: `${SITE}${address}` });
    const res = await events.POST(new Request(`${SITE}/api/events`, { method: "POST", body, headers: { ...HER, host: "www.swapnilumbarkarfitness.in", origin: SITE, "sec-fetch-site": "same-origin" } }));
    assert.equal(res.status, 200, address);
  }

  // The call is held. Meta refuses it once and the ledger sends it again.
  mock.timers.setTime(Date.parse(SLOT) + 60 * MINUTE);
  refuseOnce = "CallHeld";
  await sendCallHeld({
    attended: true, bookingUid: UID, name: "Test", email: EMAIL, phone: PHONE, occurredAt: SLOT,
    signals: () => readLeadSignals({ sheets: sheet.sheets as never, spreadsheetId: sheet.sheetId, sheetName: "Leads", who: { phone: PHONE, email: EMAIL } }),
  });
  const stored = () => (sql.prepare("SELECT payload_json FROM meta_events ORDER BY event_id").all() as { payload_json: string }[]).map((r) => r.payload_json);
  const ledger = stored();
  mock.timers.setTime(Date.now() + 20 * MINUTE);
  assert.equal((await runMetaRetry({ db, send: (e) => sendToCAPI(e), dryRun: false })).sent, 1);

  // She joins.
  const sale = await recordProgrammeSale(
    { row: 2, sent: { leadId, phoneLast4: PHONE.slice(-4) }, amount: PAID, value: String(PAID), paidAtMs: Date.now(), recordOnly: false, collected: NaN, rail: "upi", nowMs: Date.now() },
    { open: async () => sheet as never, sheetName: "Leads" },
  );
  assert.equal((sale.body.meta as Obj | undefined)?.status, "sent", JSON.stringify(sale.body));
  return { posted, meta: toMeta, whatsapp: toWhatsApp, layer: JSON.stringify(win.dataLayer), cal: JSON.stringify(cal), pick, addresses, ledger: [...ledger, ...stored()] };
}

// ── What may not be there ───────────────────────────────────────────────────

/** The answer, its amounts in any way of writing them, or a word that names the question. */
const MONEY = /₹|\\u20b9|budget|invest|\b(?:20|30|50),?000\b|\b(?:20|30|50)k\b/i;
function says(text: string, budget: string): boolean {
  let plain = text;
  try { plain += `\n${decodeURIComponent(text)}`; } catch { /* a bare percent sign: nothing is encoded */ }
  plain += `\n${plain.replace(/\+/g, " ")}`;
  return MONEY.test(plain) || plain.toLowerCase().includes(budget.toLowerCase());
}

test("the check below sees an answer, its amounts and a key, plain, escaped or in an address", () => {
  for (const budget of [...BUDGET_ANSWERS, BUDGET_DISCUSS]) {
    for (const text of [JSON.stringify({ x: budget }), `/session-booked?x=${encodeURIComponent(budget)}`, `/a?${new URLSearchParams({ x: budget })}`]) assert.ok(says(text, budget), text);
  }
  for (const text of ['{"budget":1}', '{"can_invest":true}', '{"value":20000}', '{"value":"50,000"}', '{"x":"30000-50000"}', '{"x":"\\u20b9"}', '{"x":"20k"}']) assert.ok(says(text, BUDGET_ANSWERS[0]), text);
  assert.ok(!says(`{"value":${PAID},"currency":"INR","event_id":"lead_1798430000_4fzz"}`, BUDGET_ANSWERS[0]));
});

const ANSWERS = [...BUDGET_ANSWERS, BUDGET_DISCUSS];
const runs: Sent[] = [];
const run = async (n: number) => (runs[n] ??= await journey(ANSWERS[n], 41 + n));
type MetaBody = { data: { event_name: string; event_source_url?: string; user_data: Obj; custom_data?: Obj }[] };
const bodyOf = (request: string) => JSON.parse(request.slice(request.indexOf("\n") + 1)) as MetaBody;

test("her answer is in no request to Meta, no dataLayer push, no address and no ledger row, whatever she answered", async () => {
  assert.equal(BUDGET_ANSWERS.length, 5);
  for (const [n, budget] of ANSWERS.entries()) {
    const sent = await run(n);
    assert.deepEqual([sent.posted.budget, sent.posted.leadScore], [budget, 41 + n], "her answer did go to the desk");
    const names = sent.meta.flatMap((m) => bodyOf(m).data.map((e) => e.event_name));
    assert.deepEqual([...new Set(names)].sort(), ["CallHeld", "Lead", "PageView", "Purchase", "QuizComplete", "Schedule"], budget);
    assert.equal(names.filter((name) => name === "CallHeld").length, 2, "refused, then sent again");
    assert.deepEqual(sent.addresses.slice(3), ["/session-booked", `/session-booked?leadId=${sent.posted.leadId}`, "/booking-confirmed"]);
    assert.equal(sent.ledger.length, 4 + 5, "Lead, QuizComplete, Schedule and CallHeld; then those and the Purchase");
    for (const text of [...sent.meta, ...sent.whatsapp, ...sent.addresses, ...sent.ledger, sent.layer, sent.cal, sent.pick]) assert.ok(!says(text, budget), `${budget}: ${text}`);
  }
});

test("her question, her picked time and her email are in no request to Meta, no dataLayer push, no address and no ledger row", async () => {
  for (const n of ANSWERS.keys()) {
    const sent = await run(n);
    for (const text of [...sent.meta, ...sent.addresses, ...sent.ledger, sent.layer]) {
      const plain = `${text}\n${decodeURIComponent(text)}`;
      for (const hers of [QUESTION.stored, QUESTION.ask, SLOT, OLDER_SLOT, EMAIL]) assert.ok(!plain.includes(hers), `${hers}: ${text}`);
    }
  }
});

test("Meta, the dataLayer, Cal.com, her pick, the addresses and the ledger get the same bytes for every answer", async () => {
  const first = await run(0);
  for (const [n, budget] of ANSWERS.entries()) {
    const sent = await run(n);
    for (const part of ["meta", "layer", "cal", "pick", "addresses", "ledger"] as const) assert.deepEqual(sent[part], first[part], `${budget}: ${part}`);
  }
});

test("the owner's WhatsApp alert is one text with her slot in it, the same for each range, and none for the other three answers", async () => {
  const alerts: string[][] = [];
  for (const n of ANSWERS.keys()) alerts.push((await run(n)).whatsapp);
  assert.equal(alerts[0].length, 1);
  assert.match(alerts[0][0], /Ideal client booked for /);
  assert.deepEqual(alerts, [alerts[0], alerts[0], alerts[0], [], [], []]);
});

test("value and currency are what they were: 0 for the lead and the call, what she paid for the sale", async () => {
  const free = { value: 0, currency: "INR" };
  const sent = await run(0);
  const custom = Object.fromEntries(sent.meta.flatMap((m) => bodyOf(m).data.map((e) => [e.event_name, e.custom_data])));
  assert.deepEqual(custom, {
    Lead: free, QuizComplete: free, Schedule: { content_name: "strategy_call", ...free }, PageView: undefined, CallHeld: undefined,
    Purchase: { value: PAID, currency: "INR", content_name: "coaching_program_3m", content_category: "coaching_program", predicted_ltv: PAID, num_items: 1 },
  });
  const pushes = (JSON.parse(sent.layer) as Obj[]).filter((p) => p.event === "lead" || p.event === "schedule");
  assert.deepEqual(pushes.map((p) => [p.event, p.value, p.currency]), [["lead", 0, "INR"], ["schedule", 0, "INR"]]);
});

test("every file that sends an event to Meta is run above: a new one is added to the journey too", () => {
  const files = ["app", "lib"].flatMap((dir) => (readdirSync(join(root, dir), { recursive: true }) as string[]).map((f) => `${dir}/${f}`));
  const senders = files.filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && /import\s*\{[^}]*\bsend(?:CAPIEvent|ToCAPI)\b[^}]*\}\s*from\s*["'][^"']*server-tracking/.test(read(f)));
  assert.deepEqual(senders.sort(), [
    "app/api/cron/meta-retry/route.ts", "app/api/events/route.ts", "app/api/quiz-lead/route.ts", "lib/call-held.ts", "lib/fee-schedule.ts", "lib/meta-conversion.ts",
  ]);
});
