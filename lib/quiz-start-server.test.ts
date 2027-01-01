/**
 * POST /api/events for QuizStart, through the real route. Only the network,
 * the worker's binding and next/server are stand-ins; the switch and the test
 * code are read from a real SQLite settings table.
 *
 *  - The switch quiz_start_server decides: off, missing or unreadable posts
 *    nothing to Meta.
 *  - On, one QuizStart goes out with the browser's id and only the request's
 *    own cookies, IP and user agent.
 *  - The checks come before the switch, and the owner is routed as everywhere.
 *  - PageView's posted body is pinned whole, and it reads nothing from D1.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setFlag } from "./automation-flags.ts";
import type { D1Database } from "./ledger.ts";
import { saveMetaTestCode } from "./meta-test-code.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule("export function getCloudflareContext() { return { env: { LEDGER: globalThis.__quizStartDb } }; }"),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }
`),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const file = `${join(ROOT, specifier.slice(2))}.ts`;
      if (existsSync(file) && statSync(file).isFile()) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

declare global {
  var __quizStartDb: D1Database | undefined;
}
Object.assign(process.env, { META_PIXEL_ID: "1", META_CAPI_TOKEN: "test" });
delete process.env.META_TEST_EVENT_CODE;

/** Every request the route makes, as it leaves. */
const posted: { url: string; body: string }[] = [];
globalThis.fetch = (async (url: string, init: { body: string }) => {
  posted.push({ url: String(url), body: init.body });
  return Response.json({ events_received: 1 });
}) as unknown as typeof fetch;

const { POST } = (await import("../app/api/events/route.ts")) as unknown as { POST: (req: Request) => Promise<Response> };

const NOW = 1767250000000;
mock.timers.enable({ apis: ["Date"], now: NOW });

const SITE = "https://www.swapnilumbarkarfitness.in";
const QS = `qs_${NOW}_ab12cd34e`;
const PV = `pv_${NOW}_k3j9x2abc`;
const HEADERS: Record<string, string> = {
  host: "www.swapnilumbarkarfitness.in",
  origin: SITE,
  "sec-fetch-site": "same-origin",
  "cf-connecting-ip": "203.0.113.7",
  "user-agent": "Mozilla/5.0 (test)",
  cookie: `_fbc=fb.1.${NOW}.IwAR1; _fbp=fb.1.${NOW}.1234567890; _visitor_id=v_${NOW}_abcd1234`,
};
const QUIZ = { event_name: "QuizStart", event_id: QS, source_url: `${SITE}/decode/quiz?leadId=dq_1_ab&utm_source=meta` };

/** A worker whose settings table is real, with every statement it prepares kept. */
async function worker(flag?: "on" | "off") {
  const t = await testDb();
  if (flag) await setFlag("quiz_start_server", flag === "on", t.db);
  const statements: string[] = [];
  globalThis.__quizStartDb = { ...t.db, prepare: (sql: string) => (statements.push(sql), t.db.prepare(sql)) } as D1Database;
  posted.length = 0;
  return { db: t.db, statements };
}

async function call(body: unknown, headers: Record<string, string | null> = {}) {
  const all = Object.entries({ ...HEADERS, ...headers }).filter((h): h is [string, string] => h[1] !== null);
  const res = await POST(new Request(`${SITE}/api/events`, { method: "POST", body: JSON.stringify(body), headers: all }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("the switch off, never set or unreadable: 200, and nothing is posted", async () => {
  const off = { status: 200, body: { success: true, skipped: "switch_off" } };
  for (const flag of ["off", undefined] as const) {
    await worker(flag);
    assert.deepEqual(await call(QUIZ), off, String(flag));
    assert.equal(posted.length, 0);
  }
  globalThis.__quizStartDb = undefined;
  assert.deepEqual(await call(QUIZ), off, "no database");
  const log = mock.method(console, "error", () => {});
  globalThis.__quizStartDb = brokenDb();
  assert.deepEqual(await call(QUIZ), off, "a read that fails");
  log.mock.restore();
  assert.equal(posted.length, 0);
});

test("the switch on: one QuizStart with the browser's id and the request's own match keys only", async () => {
  const w = await worker("on");
  const res = await call({
    ...QUIZ,
    user_data: { em: "someone@mail.invalid", ph: "9000000001", external_id: "other" },
    custom_data: { value: 199, answer: "x" },
    fbc: "fb.1.1.other",
    test_event_code: "TEST1",
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(posted.length, 1);
  assert.match(posted[0].url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/[^/]+\/events$/);
  const sha = (v: string) => createHash("sha256").update(v).digest("hex");
  assert.deepEqual(JSON.parse(posted[0].body), {
    data: [{
      event_name: "QuizStart",
      event_id: QS,
      event_time: NOW / 1000,
      action_source: "website",
      user_data: {
        country: sha("in"),
        external_id: sha(`v_${NOW}_abcd1234`),
        client_ip_address: "203.0.113.7",
        client_user_agent: "Mozilla/5.0 (test)",
        fbc: `fb.1.${NOW}.IwAR1`,
        fbp: `fb.1.${NOW}.1234567890`,
      },
      event_source_url: `${SITE}/decode/quiz?utm_source=meta`,
    }],
  });
  assert.ok(!w.statements.some((s) => /meta_events|meta_send_claims/.test(s)), "not in the ledger");
  assert.ok(!w.statements.some((s) => /WHERE key = /.test(s)), "a real visitor's start never reads the test code");
});

test("a request with no cookies sends no fbc, fbp or external_id, and none is made up", async () => {
  await worker("on");
  await call(QUIZ, { cookie: null });
  const [event] = (JSON.parse(posted[0].body) as { data: { user_data: object }[] }).data;
  assert.deepEqual(Object.keys(event.user_data).sort(), ["client_ip_address", "client_user_agent", "country"]);
});

test("a wrong id, host, origin or page is refused before the switch is read", async () => {
  const w = await worker("on");
  const warn = mock.method(console, "warn", () => {});
  for (const event_id of [PV, `schedule_abc`, `lead_${NOW}_ab12`, `qs_${NOW}`, `qs_1_ab12`, "", undefined, 7]) {
    assert.equal((await call({ ...QUIZ, event_id })).status, 400, String(event_id));
  }
  assert.equal((await call({ ...QUIZ, event_name: "PageView" })).status, 400, "a qs_ id on PageView");
  assert.equal((await call({ ...QUIZ, source_url: "" })).status, 400);
  assert.equal((await call(QUIZ, { host: "thyroid-funnel.example.workers.dev" })).status, 403);
  assert.equal((await call(QUIZ, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call(QUIZ, { origin: null })).status, 403);
  assert.equal((await call(QUIZ, { "sec-fetch-site": "cross-site" })).status, 403);
  for (const source_url of ["https://evil.example/decode/quiz", `${SITE}/admin`, `${SITE}/premium-plans`]) {
    assert.equal((await call({ ...QUIZ, source_url })).status, 403, source_url);
  }
  warn.mock.restore();
  assert.equal(posted.length, 0);
  assert.deepEqual(w.statements, []);
});

test("the owner's device: not sent without a saved test code, sent under it with one", async () => {
  const w = await worker("on");
  assert.deepEqual(await call({ ...QUIZ, owner_device: true }), { status: 200, body: { success: true, skipped: "owner_test" } });
  assert.equal(posted.length, 0);
  await saveMetaTestCode("TEST16993", w.db, NOW);
  await call({ ...QUIZ, owner_device: true });
  assert.equal(posted.length, 1);
  const his = JSON.parse(posted[0].body) as { test_event_code?: string; data: { event_name: string; event_id: string }[] };
  assert.equal(his.test_event_code, "TEST16993");
  assert.deepEqual([his.data[0].event_name, his.data[0].event_id], ["QuizStart", QS]);
  // The saved code is his alone: a real visitor's start goes without it.
  await call(QUIZ);
  assert.ok(!("test_event_code" in (JSON.parse(posted[1].body) as object)));
  // His, with the switch off, is not sent either.
  await setFlag("quiz_start_server", false, w.db);
  await call({ ...QUIZ, owner_device: true });
  assert.equal(posted.length, 2);
});

/** The body main (410dfbc) posts for the PageView below, copied from a run of its route. */
const MAIN_PAGEVIEW =
  '{"data":[{"event_name":"PageView","event_id":"pv_1767250000000_k3j9x2abc","event_time":1767250000,"action_source":"website","user_data":{"country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"cb79cde9902c2641a4933f313738e9b7887c96651304fa703ac1526071d4fda5","client_ip_address":"203.0.113.7","client_user_agent":"Mozilla/5.0 (test)","fbc":"fb.1.1767250000000.IwAR1","fbp":"fb.1.1767250000000.1234567890"},"event_source_url":"https://www.swapnilumbarkarfitness.in/decode?fbclid=IwAR1"}]}';

test("PageView: the posted body is what it was, whatever the switch says, and D1 is not asked", async () => {
  for (const flag of ["on", "off"] as const) {
    const w = await worker(flag);
    const res = await call({ event_name: "PageView", event_id: PV, source_url: `${SITE}/decode?fbclid=IwAR1&name=x` });
    assert.equal(res.status, 200);
    assert.deepEqual(posted.map((p) => p.body), [MAIN_PAGEVIEW]);
    assert.deepEqual(w.statements, []);
  }
});
