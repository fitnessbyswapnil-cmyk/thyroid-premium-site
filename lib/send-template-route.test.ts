/**
 * POST /api/admin/send-template, the real route file with the real sender,
 * STOP list, hold and claims. Replaced: the Cloudflare binding (SQLite stands
 * in for D1), the Leads sheet, and fetch, so nothing leaves the machine.
 *
 * A resolve hook maps "@/" to the repository root, as in
 * roadmap-routes.test.ts. Every name, number, id and key is made up.
 */
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { surelyNotSent, syncNoMessage } from "./desk-mcp/guard.ts";
import { PRECALL_CLAIMS_DDL } from "./precall-story.ts";
import { NOSHOW_REBOOK_KIND, NOSHOW_REBOOK_TEMPLATE, runShowUpStage } from "./show-up.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ROUTE = "/app/api/admin/send-template/route.ts";

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const asTsFile = (base: string) => [`${base}.ts`, base].find((f) => existsSync(f) && statSync(f).isFile());

const FAKE_CLOUDFLARE = dataModule(`export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__send.db } });`);
const FAKE_LIB = dataModule(`
export const checkAdminKey = (req) => req.headers.get("x-admin-key") === "test";
export const getSheetsClient = () => globalThis.__send.sheets();
`);

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    if (specifier === "../_lib" && context.parentURL?.endsWith(ROUTE)) return { url: FAKE_LIB, shortCircuit: true };
    // next has no "exports" map, so ESM needs the file name.
    if (specifier === "next/server") return next("next/server.js", context);
    const file = specifier.startsWith("@/") ? asTsFile(join(ROOT, specifier.slice(2))) : undefined;
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const HER = "9000000001";
const UID = "uid-test-1";
type Sent = { to: string; template: { name: string; language: { code: string }; components: { type: string; sub_type?: string; parameters: { text: string }[] }[] } };
type Fakes = { db: unknown; sheets: () => Promise<unknown> };
const g = globalThis as unknown as { __send: Fakes; fetch: typeof fetch };
const realFetch = globalThis.fetch;

let d: ReturnType<typeof sqliteD1>;
let sent: Sent[];
let meta: (body: Sent) => Response;
const said = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const leads = (ids: string[], phones: string[]) => async () => ({
  sheetId: "test-sheet",
  sheets: { spreadsheets: { values: { batchGet: async () => ({ data: { valueRanges: [{ values: [["Lead ID", ...ids]] }, { values: [["Phone", ...phones]] }] } }) } } },
});

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("GOOGLE_") || k.startsWith("WHATSAPP_")) delete process.env[k];
  process.env.WHATSAPP_TOKEN = "test";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
  d = sqliteD1({ schema: [...PRECALL_CLAIMS_DDL] });
  g.__send = { db: d.db, sheets: leads(["lead-id-old", "lead-id-1"], [HER, `91${HER}`]) };
  sent = [];
  meta = () => said(200, { messages: [{ id: "wamid.TEST" }] });
  g.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    return meta(body);
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; });

async function post(body: Record<string, unknown>) {
  const { POST } = (await import("../app/api/admin/send-template/route.ts")) as unknown as { POST: (r: Request) => Promise<Response> };
  const res = await POST(new Request("https://desk.example.test/", { method: "POST", headers: { "x-admin-key": "test" }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { error?: string; hint?: string; ok?: boolean } };
}
const rebook = { phone: HER, template: NOSHOW_REBOOK_TEMPLATE, params: ["Asha"], bookingUid: UID };
const claims = () => d.sql.prepare("SELECT uid, kind FROM booking_claims").all().map((r) => ({ ...(r as { uid: string; kind: string }) }));

test("noshow_rebook_v1 goes with her newest lead id in its button, and is claimed once for the booking", async () => {
  assert.equal((await post(rebook)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, `91${HER}`);
  const [bodyPart, button] = sent[0].template.components;
  assert.deepEqual(bodyPart.parameters.map((p) => p.text), ["Asha"]);
  assert.deepEqual([button.type, button.sub_type, button.parameters[0].text], ["button", "url", "lead-id-1"]);
  assert.deepEqual(claims(), [{ uid: UID, kind: NOSHOW_REBOOK_KIND }]);

  const again = await post(rebook);
  assert.deepEqual([again.status, again.body.error], [409, "already_sent"]);
  assert.equal(sent.length, 1);
});

test("his tap and the automatic message never both go, whichever is first", async () => {
  const stage = () => {
    const out: string[] = [];
    const run = runShowUpStage(
      [{ stage: "noshow_rebook", uid: UID, phone: HER, name: "Asha", rowNumber: 2, sessionAt: 0, template: NOSHOW_REBOOK_TEMPLATE, params: ["Asha"], buttonParam: "lead-id-1" }],
      { takeSend: () => true, db: async () => d.db, send: async () => { out.push("auto"); return { sent: true }; }, isConfigError: () => false, log: () => {}, warn: () => {} },
    );
    return run.then(() => out.length);
  };
  assert.equal((await post(rebook)).status, 200);
  assert.equal(await stage(), 0, "the poll finds his claim");

  d = sqliteD1({ schema: [...PRECALL_CLAIMS_DDL] });
  g.__send.db = d.db;
  sent = [];
  assert.equal(await stage(), 1);
  assert.equal((await post(rebook)).body.error, "already_sent");
  assert.equal(sent.length, 0);
});

test("noshow_rebook_v1 without the booking it is for is refused, and nothing is sent", async () => {
  for (const bookingUid of [undefined, "", "  "]) {
    const r = await post({ ...rebook, bookingUid });
    assert.deepEqual([r.status, r.body.error], [400, "need_booking"]);
    assert.equal(surelyNotSent(r.status, r.body.error!, r.body.hint), true);
  }
  assert.equal(sent.length, 0);
  assert.deepEqual(claims(), []);
});

test("with no lead id nothing is sent or claimed, and it says so plainly", async () => {
  for (const sheets of [leads(["lead-id-other"], ["9000000002"]), leads([""], [HER])]) {
    g.__send.sheets = sheets;
    const r = await post(rebook);
    assert.deepEqual([r.status, r.body.error], [409, "no_booking_link"]);
    assert.match(r.body.hint!, /Nothing was sent/);
    assert.equal(surelyNotSent(r.status, r.body.error!, r.body.hint), true);
  }
  g.__send.sheets = async () => { throw new Error("sheet down"); };
  const r = await post(rebook);
  assert.deepEqual([r.status, r.body.error], [503, "sheet_read_failed"]);
  assert.deepEqual([sent.length, claims().length], [0, 0]);
});

test("a claim that cannot be written stops the rebook message", async () => {
  const run = d.db.prepare.bind(d.db);
  g.__send.db = { ...d.db, prepare: (q: string) => { if (/INTO booking_claims/.test(q)) throw new Error("D1 down"); return run(q); } };
  const r = await post(rebook);
  assert.deepEqual([r.status, r.body.error, sent.length], [503, "claim_failed", 0]);
});

/** The booking claim's INSERT throws, after the row was stored or without storing it. */
function claimAnswerLost(stored: boolean) {
  const run = d.db.prepare.bind(d.db);
  g.__send.db = {
    ...d.db,
    prepare: (q: string) => {
      const real = run(q);
      if (!/INTO booking_claims/.test(q)) return real;
      const stmt = { bind: (...v: unknown[]) => { real.bind(...v); return stmt; }, run: async () => { if (stored) await real.run(); throw new Error("timeout"); } };
      return stmt;
    },
  };
}

test("a claim that was stored but never answered is taken back, so trying again sends it", async () => {
  claimAnswerLost(true);
  assert.equal((await post(rebook)).body.error, "claim_failed");
  assert.deepEqual([claims(), sent.length], [[], 0]);
  g.__send.db = d.db;
  assert.equal((await post(rebook)).status, 200);
  assert.equal(sent.length, 1);
});

test("a claim the poll holds is never taken back by his press", async () => {
  d.sql.prepare("INSERT INTO booking_claims (uid, kind, at) VALUES (?, ?, 5)").run(UID, NOSHOW_REBOOK_KIND);
  claimAnswerLost(false);
  assert.equal((await post(rebook)).body.error, "claim_failed");
  assert.equal(claims().length, 1);
});

test("Meta's no frees the claim; a timeout, or a server error with no code, keeps it", async () => {
  meta = () => said(400, { error: { code: 131026, message: "Message undeliverable" } });
  assert.equal((await post(rebook)).status, 502);
  assert.deepEqual(claims(), []);
  meta = () => { throw new Error("This operation was aborted"); };
  assert.equal((await post(rebook)).status, 502);
  assert.equal(claims().length, 1);

  d.sql.exec("DELETE FROM booking_claims");
  meta = () => said(500, {});
  assert.equal((await post(rebook)).status, 502);
  assert.equal(claims().length, 1);
});

test("its language is found as the poll finds it; every other template goes out in one try", async () => {
  meta = (b) => (b.template.language.code === "en_US" ? said(200, { messages: [{ id: "wamid.TEST" }] }) : said(404, { error: { code: 132001, message: "Template name does not exist" } }));
  assert.equal((await post(rebook)).status, 200);
  assert.deepEqual(sent.map((s) => s.template.language.code), ["en", "en_US"]);
  sent = [];
  assert.equal((await post({ phone: HER, template: "late_reply_v1", params: ["Asha", "16 December 2026"] })).status, 502);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].template.components.map((c) => c.type), ["body"], "no button");
});

test("the four retired nudges are refused with the name to use instead: no sheet read, nothing sent", async () => {
  g.__send.sheets = async () => assert.fail("a retired name reads no sheet");
  for (const [old, now] of [
    ["free_booking_nudge_v1", "call_nudge_day1_v1"], ["free_booking_nudge_v2", "call_nudge_day1_v1"],
    ["free_booking_nudge_day3_v1", "call_nudge_day3_v1"], ["free_booking_nudge_day3_v2", "call_nudge_day3_v1"],
  ]) {
    const r = await post({ phone: HER, template: old, params: ["Asha"] });
    assert.deepEqual([r.status, r.body.error], [409, "retired_template"], old);
    assert.equal(r.body.hint, `This reminder is retired. Use ${now} once Meta has approved it.`);
    assert.equal(surelyNotSent(r.status, r.body.error!, r.body.hint), true);
  }
  assert.equal(sent.length, 0);
});

const LEAD_ID_BUTTONS = ["call_nudge_day1_v1", "call_nudge_day3_v1", "call_fee_received_v1", "booking_cancelled_v3"];

test("the two nudges, the fee message and the new cancel template go with her newest lead id in their button, with no claim", async () => {
  for (const template of LEAD_ID_BUTTONS) {
    sent = [];
    assert.equal((await post({ phone: HER, template, params: ["Asha"] })).status, 200, template);
    assert.deepEqual(sent.map((s) => s.template.name), [template]);
    const [bodyPart, button] = sent[0].template.components;
    assert.deepEqual(bodyPart.parameters.map((p) => p.text), ["Asha"]);
    assert.deepEqual([button.type, button.sub_type, button.parameters[0].text], ["button", "url", "lead-id-1"]);
  }
  assert.deepEqual(claims(), []);
});

test("those four with no lead id, a malformed one or an unreadable sheet: refused in plain words, nothing sent", async () => {
  for (const template of LEAD_ID_BUTTONS) {
    for (const sheets of [leads(["lead-id-other"], ["9000000002"]), leads([""], [HER]), leads(["bad id"], [HER]), leads(["abc"], [HER])]) {
      g.__send.sheets = sheets;
      const r = await post({ phone: HER, template, params: ["Asha"] });
      assert.deepEqual([r.status, r.body.error], [409, "no_booking_link"], template);
      assert.match(r.body.hint!, /Nothing was sent/);
      assert.doesNotMatch(r.body.hint!, /[\u2013\u2014]/);
      assert.equal(surelyNotSent(r.status, r.body.error!, r.body.hint), true);
    }
    g.__send.sheets = async () => { throw new Error("sheet down"); };
    const r = await post({ phone: HER, template, params: ["Asha"] });
    assert.deepEqual([r.status, r.body.error], [503, "sheet_read_failed"], template);
  }
  assert.equal(sent.length, 0);
});

test("noshow_rebook_v1 still goes with whatever lead id her row has", async () => {
  g.__send.sheets = leads(["abc"], [HER]);
  assert.equal((await post(rebook)).status, 200);
  assert.equal(sent[0].template.components[1].parameters[0].text, "abc");
});

test("a number on his do-not-message list gets nothing, and the booking stays free", async () => {
  await syncNoMessage(d.db, [HER], 1);
  const r = await post(rebook);
  assert.deepEqual([r.status, r.body.error, sent.length], [409, "messages_off", 0]);
  assert.match(r.body.hint!, /do-not-message list/);
  assert.deepEqual(claims(), []);
});
