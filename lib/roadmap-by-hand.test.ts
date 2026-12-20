/**
 * The price he said on the call, set from his desk: POST
 * /api/admin/roadmap/confirm with callAt and byHand, POST
 * /api/admin/roadmap/sent, GET and POST /api/admin/payment-links, and the
 * roadmap job beside them. The real routes and the real lib/roadmap over
 * SQLite (lib/sqlite-d1.testkit); the Cloudflare binding and fetch are
 * replaced. Nothing leaves the machine. Every name, number and key is made up.
 */
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultFlags } from "./automation-flags.ts";
import { CONSENTS_DDL } from "./consent.ts";
import { runRoadmapJobs, type RoadmapJobDeps } from "./jobs/roadmap.ts";
import type { JobCtx } from "./jobs/types.ts";
import { PRICE_TIERS, TOKEN_AMOUNT, setPaymentLink } from "./payment-links.ts";
import {
  BY_HAND, PAGE_DAYS, claimRoadmapSend, confirmRoadmapPrice, ensureRoadmap, factsFromExtraction, listRoadmapHolds, noteRoadmapWaiting,
  phoneKeyOf, readRoadmap, readyRoadmap, roadmapForPage, roadmapUrl, saveRoadmapFacts,
} from "./roadmap.ts";
import { defaultModes } from "./send-modes.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const FAKE_CLOUDFLARE = `data:text/javascript,${encodeURIComponent("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__byHand.db } });")}`;
/** The Calls tab: globalThis.__byHand.calls, or unreadable when that is null. */
const FAKE_CALLS = `data:text/javascript,${encodeURIComponent("export const readCalls = async () => { const { calls } = globalThis.__byHand; if (!calls) throw new Error('sheet down'); return calls; };")}`;
const asTsFile = (base: string) => [`${base}.ts`, base].find((f) => existsSync(f) && statSync(f).isFile());
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    if (specifier === "@/lib/crm-calls") return { url: FAKE_CALLS, shortCircuit: true };
    if (specifier === "next/server") return next("next/server.js", context);
    const base = specifier.startsWith("@/")
      ? join(ROOT, specifier.slice(2))
      : specifier.startsWith(".") && context.parentURL?.startsWith(pathToFileURL(join(ROOT, "app")).href)
        ? fileURLToPath(new URL(specifier, context.parentURL))
        : null;
    const file = base && asTsFile(base);
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const KEY = "o".repeat(32);
const HER = "9999900001";
const UID = "uid_test_call_1";
const LINK = "https://payments.cashfree.com/links/aaaaaaaaaa";
const FORM = "https://payments.cashfree.com/forms/made-up-form";

const g = globalThis as unknown as { __byHand: { db: unknown; calls: { bookingUid: string; phone: string }[] | null } };
const realFetch = globalThis.fetch;
const realKey = process.env.ADMIN_DASH_KEY;
let store: SqliteD1;
let page: string;

beforeEach(() => {
  process.env.ADMIN_DASH_KEY = KEY;
  store = sqliteD1({ schema: CONSENTS_DDL });
  g.__byHand = { db: store.db, calls: [] };
  page = "";
  globalThis.fetch = (async () => new Response(page)) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.ADMIN_DASH_KEY;
  else process.env.ADMIN_DASH_KEY = realKey;
});

type Handler = (req: Request) => Promise<Response>;
type Route = { GET: Handler; POST: Handler };
const ask = async (route: "roadmap/confirm" | "roadmap/sent" | "payment-links", body?: unknown) => {
  const mod = (await import(`../app/api/admin/${route}/route.ts`)) as unknown as Route;
  const req = new Request(`https://desk.example.test/api/admin/${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-admin-key": KEY, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const res = await (body === undefined ? mod.GET(req) : mod.POST(req));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const confirm = (body: Record<string, unknown> = {}) => ask("roadmap/confirm", { bookingUid: UID, tier: 25000, phone: HER, ...body });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const rowCount = () => (store.sql.prepare("SELECT COUNT(*) AS n FROM roadmaps").get() as { n: number }).n;

// ── confirm: callAt ─────────────────────────────────────────────────────────

test("with callAt and her number, a call that has no plan gets one at that price; her page opens", async () => {
  const callAt = ago(2 * 60 * MIN);
  const r = await confirm({ callAt, byHand: true });
  const row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual(r, { status: 200, body: { ok: true, url: roadmapUrl(row.token), price: 25000, hasLink: false } });
  assert.equal(row.phone_key, await phoneKeyOf(HER));
  assert.equal(row.call_at, Date.parse(callAt));
  assert.deepEqual([row.status, row.price, row.priced_by, row.hold_reason], ["ready", 25000, "owner", BY_HAND]);
  assert.equal((await roadmapForPage(store.db, row.token, Date.now()))?.price, 25000);
  assert.ok(!JSON.stringify(row).includes(HER), "no raw number in D1");
});

test("without callAt, without a 10-digit number, or at no real price, no plan is made", async () => {
  assert.deepEqual(await confirm(), { status: 404, body: { error: "not_found" } });
  assert.deepEqual(await confirm({ byHand: true }), { status: 404, body: { error: "not_found" } });
  for (const phone of [undefined, "", "12345", "+1 415 555 0100", "+44 7700 900123"]) {
    assert.deepEqual(await confirm({ callAt: ago(DAY), phone }), { status: 404, body: { error: "not_found" } }, String(phone));
  }
  for (const tier of [TOKEN_AMOUNT, 22000, "25000"]) {
    assert.deepEqual(await confirm({ callAt: ago(DAY), tier }), { status: 400, body: { error: "not_a_tier" } }, String(tier));
  }
  assert.equal(rowCount(), 0);
});

test("callAt must be a past time with its zone, at most 30 days old", async () => {
  const bad = [ago(-5 * MIN), ago(30 * DAY + MIN), "2026-12-19", ago(DAY).replace("Z", ""), "yesterday", "", null, 5];
  for (const callAt of bad) {
    const r = await confirm({ callAt });
    assert.deepEqual([r.status, r.body.error], [400, "call_time_invalid"], String(callAt));
    assert.match(String(r.body.hint), /at most 30 days ago/);
  }
  assert.equal((await confirm({ callAt: ago(30 * DAY - MIN) })).status, 200);
  const india = new Date(Date.now() - DAY + 5.5 * 60 * MIN).toISOString().replace("Z", "+05:30");
  assert.equal((await confirm({ bookingUid: "uid_test_call_2", callAt: india })).status, 200);
  assert.ok(Math.abs((await readRoadmap(store.db, "uid_test_call_2"))!.call_at! - (Date.now() - DAY)) < MIN);
});

test("a call that has a plan keeps it, and another woman's number sets nothing", async () => {
  const made = (await ensureRoadmap(store.db, { bookingUid: UID, phoneKey: await phoneKeyOf(HER), callAt: Date.now() - DAY, now: Date.now() }))!;
  const other = await confirm({ phone: "9999900002", callAt: ago(DAY), byHand: true });
  assert.deepEqual([other.status, other.body.error], [409, "phone_mismatch"]);
  assert.equal((await readRoadmap(store.db, UID))!.price, null);
  const r = await confirm({ callAt: ago(2 * DAY), byHand: true });
  assert.equal(r.body.url, roadmapUrl(made.token));
  assert.equal((await readRoadmap(store.db, UID))!.call_at, made.call_at);
});

test("the Calls tab decides whose call it is: a plan is not made for another number, and one made earlier follows hers", async () => {
  const OTHER = "9999900002";
  const send = (phone: string, over = {}) => confirm({ phone, callAt: ago(DAY), byHand: true, ...over });
  const refused = async (phone: string, over = {}) => {
    const r = await send(phone, over);
    assert.deepEqual([r.status, r.body.error], [409, "phone_mismatch"]);
    assert.doesNotMatch(String(r.body.hint), /reload/i);
  };
  g.__byHand.calls = [{ bookingUid: "uid_test_other", phone: OTHER }, { bookingUid: UID, phone: `+91 ${HER}` }];
  await refused(OTHER);
  assert.equal(rowCount(), 0);
  assert.equal((await send(HER)).status, 200);

  // Made while the tab could not be read, under her second number.
  store = sqliteD1({ schema: CONSENTS_DDL });
  g.__byHand = { db: store.db, calls: null };
  const first = await send(OTHER);
  assert.equal(first.status, 200);
  await refused(HER);
  g.__byHand.calls = [{ bookingUid: UID, phone: HER }];
  const again = await send(HER, { tier: 30000 });
  assert.deepEqual([again.status, again.body.url, again.body.price], [200, first.body.url, 30000]);
  assert.equal((await readRoadmap(store.db, UID))!.phone_key, await phoneKeyOf(HER));
  await refused(OTHER);

  // A plan the job may send keeps its number.
  assert.equal((await confirm({ callAt: ago(DAY) })).status, 200);
  g.__byHand.calls = [{ bookingUid: UID, phone: OTHER }];
  await refused(OTHER);
});

test("byHand is true, false or left out; anything else sets no price", async () => {
  for (const byHand of ["true", 1, null, "", 0]) {
    const r = await confirm({ callAt: ago(DAY), byHand });
    assert.deepEqual([r.status, r.body.error], [400, "by_hand_invalid"], String(byHand));
  }
  assert.equal(await readRoadmap(store.db, UID), null);
  assert.equal((await confirm({ callAt: ago(DAY), byHand: false })).status, 200);
  assert.equal((await readRoadmap(store.db, UID))!.hold_reason, null);
});

// ── confirm: the extras he named on the call ────────────────────────────────

const agrees = async (granted: 0 | 1) =>
  store.sql
    .prepare("INSERT INTO consents (lead_id, phone_key, kind, wording_version, granted, at) VALUES ('dq_test_1', ?, 'call_recording', 'rec', ?, 't')")
    .run(await phoneKeyOf(HER), granted);
const named = (extras: string[]) => factsFromExtraction({ programme_totals_quoted: [25000], price_clear: true, discount_offered: false, roadmap_extras_named: extras });
const read = (extras: string[]) => saveRoadmapFacts(store.db, { bookingUid: UID, phone: HER, callAt: Date.now() - DAY, facts: named(extras), now: Date.now() });
const pageExtras = async () => (await roadmapForPage(store.db, (await readRoadmap(store.db, UID))!.token, Date.now()))?.extras;

test("extras read from the call before his tap are on her page, when she agreed to the recording", async () => {
  await read(["demo_videos", "app_access"]);
  await confirm({ callAt: ago(DAY), byHand: true });
  assert.deepEqual(await pageExtras(), [], "no yes to the recording on file");
  await agrees(1);
  await confirm({ callAt: ago(DAY), byHand: true });
  assert.deepEqual(await pageExtras(), ["demo_videos", "app_access"]);
});

test("extras read after his tap reach her page too, also once he sent it; a page that names some keeps them, and the price stays his", async () => {
  await confirm({ tier: 20000, callAt: ago(DAY), byHand: true });
  await ask("roadmap/sent", { bookingUid: UID });
  assert.equal(await read(["demo_videos"]), true);
  assert.deepEqual(await pageExtras(), ["demo_videos"]);
  assert.equal(await read(["app_access"]), false);
  const row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual([row.status, row.price, await pageExtras()], ["sent", 20000, ["demo_videos"]]);
});

// ── confirm: the answer ─────────────────────────────────────────────────────

test("the price can change until it was sent, on the same page; hasLink says whether that price has its link", async () => {
  await setPaymentLink(40000, LINK, store.db);
  const first = await confirm({ callAt: ago(DAY), byHand: true });
  const second = await confirm({ tier: 40000, callAt: ago(DAY), byHand: true });
  assert.deepEqual(second.body, { ok: true, url: first.body.url, price: 40000, hasLink: true });
  assert.equal(first.body.hasLink, false);
  assert.equal((await readRoadmap(store.db, UID))!.hold_reason, BY_HAND);

  assert.deepEqual(await ask("roadmap/sent", { bookingUid: UID }), { status: 200, body: { ok: true } });
  assert.deepEqual(await confirm({ callAt: ago(DAY), byHand: true }), {
    status: 409, body: { error: "already_sent", url: first.body.url, price: 40000 },
  });
  const row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual([row.status, row.sent_via, row.hold_reason], ["sent", "phone", null]);
});

test("a plan that is being sent right now keeps its price", async () => {
  await confirm({ callAt: ago(DAY) });
  assert.equal(await claimRoadmapSend(store.db, UID, Date.now()), true);
  assert.deepEqual(await confirm({ tier: 15000, byHand: true }), { status: 409, body: { error: "in_flight" } });
  assert.equal((await readRoadmap(store.db, UID))!.price, 25000);
});

// ── By hand: the desk's list ────────────────────────────────────────────────

test("a plan he sends himself is listed with her page until it is marked sent, for as long as the page is open", async () => {
  const { body } = await confirm({ callAt: ago(20 * DAY), byHand: true });
  const holds = (now: number) => listRoadmapHolds(store.db, now);
  const now = Date.now();
  assert.deepEqual((await holds(now)).map((h) => [h.bookingUid, h.kind, h.reason, h.price, h.url]), [[UID, "waiting", BY_HAND, 25000, body.url]]);
  assert.equal((await holds(now + (PAGE_DAYS - 1) * DAY)).length, 1);
  assert.deepEqual(await holds(now + (PAGE_DAYS + 1) * DAY), [], "her page has closed");
  await ask("roadmap/sent", { bookingUid: UID });
  assert.deepEqual(await holds(now), []);
});

test("sixty plans by hand are all listed", async () => {
  for (let i = 0; i < 60; i++) await confirm({ bookingUid: `uid_many_${i}`, callAt: ago((i + 1) * 60 * MIN), byHand: true });
  assert.equal((await listRoadmapHolds(store.db, Date.now())).length, 60);
});

// ── By hand: the job ────────────────────────────────────────────────────────

/** 13:30 IST on a made-up day, and her call three hours before it. */
const NOON = Date.UTC(2026, 11, 12, 8, 0);
const CALL_AT = NOON - 3 * 60 * MIN;

/** One run of the job for her call, her window open and the price's link saved. */
async function poll(over: Partial<RoadmapJobDeps> = {}) {
  const sent: string[] = [];
  const deps: RoadmapJobDeps = {
    calls: async () => [
      { bookingUid: UID, occurredAt: new Date(CALL_AT).toISOString(), name: "Lead One", email: "", phone: HER, attended: "Y", durationMin: "", pricePitched: "", extractedBy: "" },
    ],
    modes: async () => ({ ...defaultModes(), roadmap: "on" }),
    flags: async () => ({ ...defaultFlags(), roadmap_template_approved: true }),
    links: async () => ({ "25000": LINK }),
    messages: async () => [{ phone: HER, direction: "in", ts: new Date(NOON - MIN).toISOString() }],
    sendText: async (_to, text) => { sent.push(text); return { sent: true, messageId: "wamid.test" }; },
    sendTemplate: async () => { sent.push("template"); return { sent: true, messageId: "wamid.test" }; },
    logOut: async () => {},
    ...over,
  };
  const ctx: JobCtx = {
    now: NOON, dryRun: false, takeSend: () => true, db: async () => store.db,
    sheet: { header: ["Lead ID", "Name", "Phone"], rows: [["dq_test_1", "Lead One", HER]] },
    optedOut: async () => new Set(), messagesOff: new Set(),
  };
  return { result: await runRoadmapJobs(ctx, deps), sent };
}
const priced = async (byHand: boolean) => {
  await ensureRoadmap(store.db, { bookingUid: UID, phoneKey: await phoneKeyOf(HER), callAt: CALL_AT, now: NOON });
  assert.deepEqual(await confirmRoadmapPrice(store.db, UID, 25000, NOON, byHand), { ok: true });
};

test("the job never sends, claims or changes a plan he sends himself; without the mark the same plan goes", async () => {
  await priced(true);
  const before = await readRoadmap(store.db, UID);
  const writes = store.writes();
  for (const over of [{}, { links: async () => ({}) }, { messages: async () => [], flags: async () => defaultFlags() }]) {
    const { result, sent } = await poll(over);
    assert.deepEqual([result.error, result.sent, result.skipped, sent], [undefined, 0, { by_hand: 1 }, []]);
  }
  assert.equal(store.writes(), writes);
  assert.deepEqual(await readRoadmap(store.db, UID), before);

  await confirmRoadmapPrice(store.db, UID, 25000, NOON);
  const { result, sent } = await poll();
  assert.deepEqual([result.sent, sent.length], [1, 1]);
});

test("his tap while the job is already running still stops it: no claim, no note, no price over his", async () => {
  // Priced earlier; he takes it over after the job has read the plan.
  await priced(false);
  const takeOver = async () => { await confirmRoadmapPrice(store.db, UID, 25000, NOON, true); };
  const claiming = await poll({ links: async () => { await takeOver(); return { "25000": LINK }; } });
  assert.deepEqual([claiming.result.sent, claiming.sent], [0, []]);
  await confirmRoadmapPrice(store.db, UID, 25000, NOON);
  await poll({ links: async () => { await takeOver(); return {}; } });
  let row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual([row.status, row.claimed_at, row.hold_reason], ["ready", null, BY_HAND]);

  // Not priced yet, and the job has just read a clear price from the call.
  store = sqliteD1({ schema: CONSENTS_DDL });
  store.sql
    .prepare("INSERT INTO consents (lead_id, phone_key, kind, wording_version, granted, at) VALUES ('dq_test_1', ?, 'call_recording', 'rec', 1, 't')")
    .run(await phoneKeyOf(HER));
  const facts = factsFromExtraction({ programme_totals_quoted: [25000], price_clear: true, discount_offered: false, roadmap_extras_named: [] });
  await saveRoadmapFacts(store.db, { bookingUid: UID, phone: HER, callAt: CALL_AT, facts, now: NOON });
  const racing = await poll({ links: async () => { await confirmRoadmapPrice(store.db, UID, 20000, NOON, true); return { "25000": LINK }; } });
  assert.deepEqual([racing.result.sent, racing.sent], [0, []]);
  row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual([row.price, row.priced_by, row.hold_reason], [20000, "owner", BY_HAND]);
});

test("the mark outlasts each of the job's own writes", async () => {
  await priced(true);
  assert.equal(await claimRoadmapSend(store.db, UID, NOON), false);
  await noteRoadmapWaiting(store.db, UID, "window_closed");
  await noteRoadmapWaiting(store.db, UID, null);
  assert.equal(await readyRoadmap(store.db, UID, { price: 15000, extras: [], by: "auto", now: NOON }), false);
  const row = (await readRoadmap(store.db, UID))!;
  assert.deepEqual([row.price, row.claimed_at, row.hold_reason], [25000, null, BY_HAND]);
});

// ── The payment links ───────────────────────────────────────────────────────

test("payment-links answers the five prices and, apart from them, the token", async () => {
  const none = { amount: TOKEN_AMOUNT, url: "" };
  const tiers = [...PRICE_TIERS];
  assert.deepEqual(await ask("payment-links"), { status: 200, body: { links: {}, tiers, token: none, stored: true } });
  assert.deepEqual((await ask("payment-links", { amount: 2000, url: LINK })).body, { links: {}, tiers, token: { amount: 2000, url: LINK }, stored: true });
  assert.deepEqual((await ask("payment-links", { amount: "40000", url: LINK })).body.links, { "40000": LINK });
  assert.deepEqual((await ask("payment-links")).body, { links: { "40000": LINK }, tiers, token: { amount: 2000, url: LINK }, stored: true });
  assert.deepEqual((await ask("payment-links", { amount: 2000, url: "" })).body.token, none);
  assert.equal((await ask("payment-links", { amount: 2001, url: LINK })).body.error, "unknown_price");

  g.__byHand.db = null;
  const r = await ask("payment-links");
  assert.deepEqual([r.status, r.body.stored, r.body.token], [200, false, none]);
  const noDb = await ask("payment-links", { amount: 2000, url: LINK });
  assert.deepEqual([noDb.status, noDb.body.error, noDb.body.token], [503, "no_database", none]);
});

test("payment-links refuses a form that charges another amount, in words he can act on, and saves the right one", async () => {
  page = 'x={field_type:"AMOUNT",meta_data:{amount:20000,url:""}}';
  assert.deepEqual(await ask("payment-links", { amount: 25000, url: FORM }), {
    status: 400, body: { error: "invalid_link", hint: "That form charges ₹20,000, not ₹25,000. Paste the link of the ₹25,000 form." },
  });
  assert.deepEqual((await ask("payment-links", { amount: 20000, url: FORM })).body.links, { "20000": FORM });
});
