/**
 * Lead once and Schedule once, with one id each, from her tap to Meta.
 *
 * Both events leave twice on purpose: from her browser (the dataLayer) and
 * from the server. Meta keeps one when the name and the id are the same, so
 * the whole path is RUN here, both halves of it:
 *
 *  - Lead: submitGate, cut out of app/decode/DecodeQuiz.tsx, with the real
 *    app/lib/analytics and the real post (lib/bot-check-post), into the real
 *    POST /api/quiz-lead, through the real ledger;
 *  - Schedule: the calendar listener and handleBooked, cut out of
 *    app/session-booked/page.tsx, then the booked page's own block and the real
 *    GET /api/call-fee/schedule it asks, against what the real POST
 *    /api/cal-webhook sends for the same booking. Every booking here has a paid
 *    call fee of its own; the ones without are in lib/fee-schedule.test.ts.
 *
 * Replaced: the Cloudflare binding (SQLite stands in for D1), next/server's
 * after(), the sheet, and fetch. Nothing leaves the machine. Not repeated
 * here: the taps (lib/decode-quiz-walk.test.ts), the hand-off's own rules
 * (lib/booking-handoff.test.ts) and the ledger's (lib/meta-send-claims.test.ts).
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
import { feeOrderId } from "./call-fee.ts";
import { settlePaid } from "./call-fee-store.ts";
import type { D1Database } from "./ledger.ts";
import { bookedWords } from "./session-booked-view.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
type Obj = Record<string, unknown>;

// ── Loading the two routes ──────────────────────────────────────────────────

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__once.db } });"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = (job) => { globalThis.__once.jobs.push(typeof job === "function" ? job : () => job); };`),
  "../admin/_lib": dataModule(`
export const getSheetsClient = async () => { throw new Error("no sheet in this test"); };
export const SHEET_NAME = "Leads";`),
  // The webhook's sheet work. It runs in after(), and none of it reaches Meta.
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async () => {};"),
  "@/lib/booking-lead-score-sheet": dataModule("export const lookupSheetAnswers = async () => globalThis.__once.row;"),
  "@/lib/ideal-client-stamp-sheet": dataModule("export const stampIdealClientOnSheet = async () => null;"),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return { url: FAKES[specifier], shortCircuit: true };
    const file = specifier.startsWith("@/") ? join(root, `${specifier.slice(2)}.ts`) : "";
    return existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

// Read by server-tracking and turnstile. Made up.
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
const pushed = (event: string) => win.dataLayer.filter((p) => p.event === event);

const analytics = await import("../app/lib/analytics.ts");
const { postJsonWithBotCheck, leadCountedFrom } = await import("./bot-check-post.ts");
const { answerSaysOwnerTest } = await import("./quiz-lead-answer.ts");
const phone = await import("./phone-check.ts");
const gateRules = await import("./decode-gate.ts");
const commitment = await import("./decode-commitment.ts");
const family = await import("./booked-page-family.ts");
const { HER_QUESTIONS, recallHer, rememberHer } = await import("./her-question.ts");
const { BUDGET_20_TO_30, BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } = await import("./budget-answers.ts");
const { CONSENT_WORDING } = await import("./consent-wording.ts");
const handoff = await import("./booking-handoff.ts");
type Route = { POST: (req: Request) => Promise<Response> };
const quizLead = (await import("../app/api/quiz-lead/route.ts")) as unknown as Route;
const scheduleAnswer = (await import("../app/api/call-fee/schedule/route.ts")) as { GET: (req: Request) => Promise<Response> };
/** The webhook as one server process holds it. A new name is a new process, with an empty memory. */
const calWebhook = async (process: string) => (await import(`../app/api/cal-webhook/route.ts?${process}`)) as unknown as Route;

// ── The network ─────────────────────────────────────────────────────────────

/** `row`: what her row on the sheet answers the webhook, or null when she has none. */
const g = globalThis as unknown as { __once: { db: unknown; jobs: (() => unknown)[]; row: unknown }; fetch: typeof fetch };
const realFetch = globalThis.fetch;
/** What reached Meta from the server. */
let meta: { name: string; id: string }[];
/** The same sends, word for word. */
let metaText: string[];
/** What her browser posted to /api/quiz-lead. */
let posts: Obj[];
/** Answers to give instead of the route's, first one first (a server that is down). */
let refuse: number[];
/** The bot check's own answer about her token. */
let human: boolean;

const runJobs = async () => { while (g.__once.jobs.length) await g.__once.jobs.shift()!(); };
const said = { log: console.log, warn: console.warn, error: console.error };

beforeEach(() => {
  g.__once = { db: sqliteD1({ schema: [read("migrations/0001_init.sql"), read("migrations/0011_meta_send_claims.sql"), read("migrations/0024_lead_outbox.sql")] }).db, jobs: [], row: null };
  win.dataLayer = []; win.location.href = "";
  local.clear(); session.clear();
  meta = []; metaText = []; posts = []; refuse = []; human = true;
  console.log = console.warn = console.error = () => {};
  g.fetch = (async (url: string, init: RequestInit) => {
    const { hostname } = new URL(url, "https://www.swapnilumbarkarfitness.in");
    if (hostname === "graph.facebook.com") {
      metaText.push(String(init.body));
      const { data } = JSON.parse(String(init.body)) as { data: { event_name: string; event_id: string }[] };
      meta.push(...data.map((e) => ({ name: e.event_name, id: e.event_id })));
      return Response.json({ events_received: data.length });
    }
    if (hostname === "challenges.cloudflare.com") return Response.json(human ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] });
    if (url.startsWith("/api/call-fee/schedule?")) return scheduleAnswer.GET(new Request(`https://www.swapnilumbarkarfitness.in${url}`));
    assert.equal(url, "/api/quiz-lead", "nothing else is called");
    posts.push(JSON.parse(String(init.body)));
    const down = refuse.shift();
    if (down) return Response.json({ error: "down" }, { status: down });
    const res = await quizLead.POST(new Request("https://www.swapnilumbarkarfitness.in/api/quiz-lead", init));
    await runJobs();
    return res;
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; Object.assign(console, said); });

/** Her budget answer is in nothing Meta was sent and nothing the dataLayer holds. */
function amountStaysHere(budget: string) {
  const out = [...metaText, JSON.stringify(win.dataLayer)].join("\n");
  assert.ok(!out.includes(budget) && !/₹|\\u20b9|budget|invest/i.test(out), budget);
}

/** Her question, as stored and as she reads it, is in nothing Meta was sent and nothing the dataLayer holds. */
function questionStaysHere() {
  const out = [...metaText, JSON.stringify(win.dataLayer)].join("\n");
  for (const words of [HERS.stored, HERS.ask]) assert.ok(!out.includes(words), words);
}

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

// ── Lead ────────────────────────────────────────────────────────────────────

const QUIZ = read("app/decode/DecodeQuiz.tsx");
const HERS = HER_QUESTIONS[0];
const ON_TABLET = /^const ON_TABLET = "([^"]+)";$/m.exec(QUIZ)?.[1] ?? "";
assert.ok(ON_TABLET, "ON_TABLET was not found in DecodeQuiz.tsx; point this test at it again");
const ELIGIBLE = { pattern: HERS.stored, diagnosis: ON_TABLET, report: "No", stuck: "1 to 3 years", budget: BUDGET_20_TO_30, decision: "Yes, I decide on my own", timing: "This week" };
const NOTHING = () => {};

/** The gate for one woman: her answers and fields, and the quiz's own submitGate over them. */
function gateFor(answers: Obj = ELIGIBLE, bot: { token?: string | null } = {}) {
  const s = { gate: { name: "Test", phone: "9000000001" }, gateBusy: false, leadId: "", score: 0 };
  const leadEventIdRef = { current: "" };
  const check = { enabled: "token" in bot, getToken: async () => bot.token ?? null, reset: NOTHING };
  // The server's half of the same switch.
  const key = check.enabled ? "test" : "";
  Object.assign(process.env, { TURNSTILE_SECRET_KEY: key, NEXT_PUBLIC_TURNSTILE_SITE_KEY: key });
  /** Built again for every tap, as a render does, from what the last one set. */
  const submit = () =>
    (cut(QUIZ, "const submitGate = useCallback(", ", [a, gate, gateBusy, bot, leadId]);", {
      ...analytics, ...phone, ...gateRules, ...commitment, ...family, rememberHer, ON_TABLET, CONSENT_WORDING, answerSaysOwnerTest,
      a: answers, gate: s.gate, gateBusy: s.gateBusy, bot: check, leadId: s.leadId, leadEventIdRef,
      // Her score and her ad signals: nothing below looks at them.
      markers: () => [], MARKER_COUNT: 7, toLeadAnswers: (x: unknown) => x, scoreLead: () => ({ score: 1, tier: "C" }),
      getUtmParams: () => ({}), getFbclid: () => "", getVisitorId: () => "", getFbc: () => "", getFbp: () => "",
      rememberGateOutcome: NOTHING, persistUserIdentity: NOTHING, clarityTag: NOTHING, PHONE_ERROR: "check the number",
      postWithBotCheck: (b: typeof check, url: string, body: Obj) => postJsonWithBotCheck(b, url, body, { sleep: async () => {} }),
      leadCounted: leadCountedFrom,
      setGateErr: NOTHING, setSent: NOTHING, setChangeOpen: NOTHING, setI: () => { s.score++; },
      setGateBusy: (v: boolean) => { s.gateBusy = v; }, setLeadId: (v: string) => { s.leadId = v; },
    }) as () => Promise<void>)();
  return { s, submit };
}

/** One Lead in the browser, one at Meta from the server, and one id on both and on every post. */
function oneLead(postCount = 1): string {
  assert.equal(pushed("lead").length, 1, "one Lead in the browser");
  const id = String(pushed("lead")[0].event_id);
  assert.match(id, /^lead_\d{10}_[a-z0-9]{1,4}$/, "lead_<unix seconds>_<random>");
  assert.ok(Math.abs(Number(id.split("_")[1]) - Date.now() / 1000) < 5, "minted when she tapped");
  assert.deepEqual(posts.map((p) => p.leadEventId), Array(postCount).fill(id), "the same id on every post");
  assert.equal(new Set(posts.map((p) => p.leadId)).size, 1, "one lead");
  assert.deepEqual(meta.filter((e) => e.name === "Lead"), [{ name: "Lead", id }], "one Lead from the server, with that id");
  assert.deepEqual(meta.filter((e) => e.name === "QuizComplete"), [{ name: "QuizComplete", id: `quiz_${posts[0].leadId}` }]);
  return id;
}

const COMES_ALONE = "No, I will come alone";
const GATES = {
  ...Object.fromEntries(BUDGET_RANGES.map((budget) => [budget, { ...ELIGIBLE, budget }])),
  "partner cannot join": { ...ELIGIBLE, decision: "No, I need to discuss it with my spouse or family", partner: COMES_ALONE },
  nurture_timing: { ...ELIGIBLE, timing: "Just exploring for now" },
  nurture_money: { ...ELIGIBLE, budget: BUDGET_NOT_NOW },
  // From a page loaded before 28-Dec-2026.
  "older: one payment": { ...ELIGIBLE, budget: BUDGET_ONE_PAYMENT },
  "older: 2 parts": { ...ELIGIBLE, budget: BUDGET_TWO_PARTS },
  "older: at home": { ...ELIGIBLE, budget: BUDGET_DISCUSS, partner: COMES_ALONE },
};

test("Lead: one tap is one push and one server send with the same id, whatever she answered, bot check off or on", async () => {
  for (const [who, answers] of Object.entries(GATES)) {
    for (const bot of [{}, { token: "test" }]) {
      win.dataLayer = []; meta = []; metaText = []; posts = [];
      const { s, submit } = gateFor(answers, bot);
      await submit();
      oneLead();
      assert.equal(s.score, 1, who);
      assert.deepEqual([posts[0].budget, posts[0].partnerOnCall], [answers.budget, "partner" in answers ? "no" : ""], who);
      amountStaysHere(answers.budget);
      questionStaysHere();
      assert.equal(posts[0].biggestChallenge, HERS.stored, "her row holds the stored value");
      assert.deepEqual(recallHer(String(posts[0].leadId)), { question: HERS.stored }, "kept on this device under the lead id she posted");
      assert.equal(family.recallNoReport(), true, "and that she has no report, for the booked page");
    }
  }
});

test("Lead: more taps while it is being sent, add nothing", async () => {
  const { s, submit } = gateFor();
  assert.deepEqual([win.dataLayer, posts, meta], [[], [], []], "nothing at all before her tap");
  const first = submit();
  assert.equal(s.gateBusy, true, "busy from the first moment");
  await Promise.all([first, submit(), submit()]);
  oneLead();
  assert.equal(s.score, 1);
});

test("Lead: a corrected number goes under the id she already has, and Meta is not sent a second one", async () => {
  for (const bot of [{}, { token: "test" }]) {
    win.dataLayer = []; meta = []; posts = [];
    const { s, submit } = gateFor(ELIGIBLE, bot);
    await submit();
    s.gate = { name: "Test", phone: "9000000002" };
    await submit();
    await submit();
    oneLead(3);
    assert.deepEqual(posts.map((p) => p.phone), ["9000000001", "9000000002", "9000000002"]);
  }
});

test("Lead: when the server fails twice and then answers, the tries carry one id and count once", async () => {
  for (const bot of [{}, { token: "test" }]) {
    win.dataLayer = []; meta = []; posts = [];
    refuse = [500, 502];
    await gateFor(ELIGIBLE, bot).submit();
    oneLead(3);
  }
});

test("Lead: when nothing can be saved, every try carries the browser's one id and the server sends nothing", async () => {
  g.__once.db = null;
  await gateFor().submit();
  assert.equal(pushed("lead").length, 1);
  assert.deepEqual(posts.map((p) => p.leadEventId), Array(3).fill(pushed("lead")[0].event_id));
  assert.deepEqual(meta, []);
});

test("Lead: a submission the bot check did not pass is a Lead on neither side", async () => {
  // No token: saved, marked unverified. A refused token: not saved.
  await gateFor(ELIGIBLE, { token: null }).submit();
  human = false;
  await gateFor(ELIGIBLE, { token: "test" }).submit();
  assert.deepEqual([pushed("lead"), meta], [[], []]);
});

// ── Schedule ────────────────────────────────────────────────────────────────

const CALENDAR = read("app/session-booked/page.tsx");
const BOOKED = read("app/booking-confirmed/page.tsx");
const UID = "bk_Test0001";
const SLOT = "2026-12-28T05:30:00.000Z";

/** One visit to the calendar page: what Cal.com calls when a booking is made. */
function calendarPage(): (e: unknown) => void {
  const onBooked = cut(CALENDAR, "const handleBooked = useCallback(", ", [step1Data]);", {
    submittedRef: { current: false }, localStorage: local, NATIVE_BOOKING_KEY: "native", step1Data: { name: "Test" },
    writeHandoff: handoff.writeHandoff, handoffStore: () => session, window: win,
  });
  return cut(CALENDAR, 'action: "bookingSuccessful",\n        callback: ', "\n      });\n    })();", { bookedRef: { current: false }, onBooked, bookedWords },
    // The callback ends at the comma that closes it inside cal("on", { … }).
    (code) => `return (${code.trimEnd().replace(/,$/, "")});`) as (e: unknown) => void;
}

/** The booked page opened once, in any tab: its own Schedule block over the hand-off it reads. */
async function openBookedPage(tab = session) {
  const got = handoff.readHandoff(tab, Date.now());
  let answered: Promise<unknown> = Promise.resolve();
  cut(BOOKED, "// (lib/booking-handoff).\n", "return () => clearTimeout(t);", {
    scheduleFiredRef: { current: false }, uid: got?.uid ?? "", name: got?.name ?? "", handoff: got,
    scheduleIsDue: (uid: string) => (answered = handoff.scheduleIsDue(uid)),
    scheduleDecision: handoff.scheduleDecision, claimScheduleOnce: analytics.claimScheduleOnce, trackSchedule: analytics.trackSchedule,
  }, (code) => code);
  await answered;
}

/** The lead id one booking carries. */
const leadOf = (uid: string) => `dq_1798430000000_${uid.slice(-4)}`;

/** Her call fee for one booking, paid. */
async function pays(uid = UID) {
  const now = Date.now();
  const orderId = feeOrderId(leadOf(uid), 1798430000000)!;
  assert.equal(await settlePaid(g.__once.db as D1Database, { orderId, amount: CALL_FEE, paidAt: now, now }), "paid");
}

/** Cal.com telling the site about the booking. */
async function calSays(process: string, uid = UID, event?: { type: string; length: number }) {
  const body = JSON.stringify({
    triggerEvent: "BOOKING_CREATED",
    payload: { uid, ...event, startTime: SLOT, metadata: { leadId: leadOf(uid) }, attendees: [{ name: "Test", email: "test@example.test", phoneNumber: "+919000000001" }] },
  });
  const signature = createHmac("sha256", "test").update(body).digest("hex");
  const { POST } = await calWebhook(process);
  const res = await POST(new Request("https://www.swapnilumbarkarfitness.in/api/cal-webhook", { method: "POST", body, headers: { "x-cal-signature-256": signature } }));
  assert.equal(res.status, 200);
  await runJobs();
}

test("Schedule: one booking, said twice by the calendar and twice by the webhook, is one push and one server send with the same id", async () => {
  const booked = calendarPage();
  // The uid sits in a different place in different versions of the calendar.
  const detail = { data: { booking: { uid: UID, startTime: SLOT } } };
  booked({ detail });
  assert.equal(win.location.href, "/booking-confirmed");
  assert.deepEqual(pushed("schedule"), [], "not on the calendar page");
  win.location.href = "";
  booked({ detail: { data: { uid: "bk_Test0002", startTime: SLOT } } });
  assert.equal(win.location.href, "", "the second one goes nowhere");
  assert.equal(handoff.readHandoff(session, Date.now())?.uid, UID, "and does not replace the first");

  // Twice to one process, then to another whose memory is empty.
  await pays();
  await calSays("one"); await calSays("one"); await calSays("two");

  await openBookedPage();
  await openBookedPage();
  await openBookedPage(memory());
  assert.deepEqual(pushed("schedule").map((p) => p.event_id), [`schedule_${UID}`], "opened three times, pushed once");
  assert.deepEqual(meta, [{ name: "Schedule", id: pushed("schedule")[0].event_id }]);
});

test("Schedule: only the 60-minute call counts; a booking that names no event is that call", async () => {
  for (const n of [1, 2, 3, 4]) await pays(`bk_Test001${n}`);
  await calSays("one", "bk_Test0011", { type: "15min", length: 15 });
  await calSays("one", "bk_Test0012", { type: "strategy-call", length: 60 });
  assert.deepEqual(meta, [], "another event on the account is not a Schedule");
  await calSays("one", "bk_Test0013", { type: "60min", length: 60 });
  await calSays("one", "bk_Test0014");
  assert.deepEqual(meta, [{ name: "Schedule", id: "schedule_bk_Test0013" }, { name: "Schedule", id: "schedule_bk_Test0014" }]);
});

test("Schedule: each of the five budget answers, on her row, leaves it one Schedule with the id schedule_<uid>", async () => {
  assert.equal(BUDGET_ANSWERS.length, 5);
  for (const [n, budget] of BUDGET_ANSWERS.entries()) {
    win.dataLayer = []; meta = []; metaText = []; session.clear();
    const uid = `bk_Test001${n}`;
    g.__once.row = { answers: { budget, timing: "This week", decisionMaker: "Yes, I decide on my own" }, matchedBy: "phone", rows: [2] };
    calendarPage()({ detail: { data: { uid, startTime: SLOT } } });
    await pays(uid);
    await calSays("four", uid);
    await calSays("four", uid);
    await openBookedPage();
    await openBookedPage();
    assert.deepEqual(pushed("schedule").map((p) => p.event_id), [`schedule_${uid}`], budget);
    assert.deepEqual(meta, [{ name: "Schedule", id: `schedule_${uid}` }], budget);
    amountStaysHere(budget);
  }
});

test("Schedule: a second booking with a fee of its own is its own Schedule", async () => {
  for (const uid of [UID, "bk_Test0003"]) {
    calendarPage()({ detail: { data: { uid, startTime: SLOT } } });
    await pays(uid);
    await calSays("three", uid);
    await openBookedPage();
  }
  const ids = [`schedule_${UID}`, "schedule_bk_Test0003"];
  assert.deepEqual(pushed("schedule").map((p) => p.event_id), ids);
  assert.deepEqual(meta.map((e) => e.id), ids);
});
