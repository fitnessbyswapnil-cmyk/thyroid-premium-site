/**
 * GET, POST and DELETE /api/admin/meta-test-code: the real route file with the
 * real key check (app/api/admin/_lib checkAdminKey) and the real
 * lib/meta-test-code, over SQLite standing in for D1 (lib/sqlite-d1.testkit).
 *
 * Replaced: the Cloudflare binding only. Everything the route prints is caught,
 * and after every test it must hold no code. Every key and code is made up.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { D1Database } from "./ledger.ts";
import { META_TEST_CODE_KEY, NO_DATABASE_HINT, TTL_MS } from "./meta-test-code.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ROUTE = "/app/api/admin/meta-test-code/route.ts";

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const FAKE_CLOUDFLARE = `data:text/javascript,${encodeURIComponent("export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__testCodeDb } });")}`;
const asTsFile = (base: string) => [`${base}.ts`, base].find((f) => existsSync(f) && statSync(f).isFile());

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    // next has no "exports" map, so ESM needs the file name.
    if (specifier === "next/server") return next("next/server.js", context);
    const base = specifier.startsWith("@/")
      ? join(ROOT, specifier.slice(2))
      : specifier === "../_lib" && context.parentURL?.endsWith(ROUTE)
        ? fileURLToPath(new URL(specifier, context.parentURL))
        : "";
    const file = base && asTsFile(base);
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const route = (await import("../app/api/admin/meta-test-code/route.ts")) as unknown as Record<"GET" | "POST" | "DELETE", (req: Request) => Promise<Response>>;

const SCHEMA = ["0001_init.sql", "0004_settings.sql"].map((f) => readFileSync(join(ROOT, "migrations", f), "utf8"));
const OWNER_KEY = "o".repeat(32);
const DUET_KEY = "d".repeat(32);
const CODE = "TEST11111";
const OTHER_CODE = "TEST22222";

const use = (db: D1Database | null) => void ((globalThis as unknown as { __testCodeDb: D1Database | null }).__testCodeDb = db);
const METHODS = ["log", "info", "warn", "error", "debug"] as const;
const realConsole = Object.fromEntries(METHODS.map((m) => [m, console[m]])) as Record<(typeof METHODS)[number], typeof console.log>;
let printed: string[];
let d: SqliteD1;

beforeEach(() => {
  process.env.ADMIN_DASH_KEY = OWNER_KEY;
  process.env.DUET_DESK_KEY = DUET_KEY;
  printed = [];
  for (const m of METHODS) console[m] = (...a: unknown[]) => void printed.push(a.map((x) => (x instanceof Error ? `${x.stack}` : typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  d = sqliteD1({ schema: SCHEMA });
  use(d.db);
});
afterEach(() => {
  for (const m of METHODS) console[m] = realConsole[m];
  assert.doesNotMatch(printed.join("\n"), /TEST\d/i, "no code is ever printed");
});

/** One call. `body`: a string goes as it is, anything else as JSON. */
async function call(method: "GET" | "POST" | "DELETE", body?: unknown, key: string | null = OWNER_KEY) {
  const res = await route[method](
    new Request("https://desk.example.test/api/admin/meta-test-code", {
      method,
      headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}) },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const settings = () => (d.sql.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[]).map((r) => ({ ...r }));
const addEvent = (id: string, name: string, status: string, code: string | null, at: number) =>
  d.sql.prepare("INSERT INTO meta_events (event_id, event_name, status, last_error, payload_json, test_code, created_at) VALUES (?, ?, ?, 'private', '{\"private\":1}', ?, ?)").run(id, name, status, code, at);

/** The same database, where a statement matching `bad` fails with `message`. */
const failing = (bad: RegExp, message = "D1_ERROR: Network connection lost."): D1Database => ({
  ...d.db,
  prepare: (q: string) => {
    if (bad.test(q)) throw new Error(message);
    return d.db.prepare(q);
  },
});

test("no key, a wrong key and the Duet key are refused on every method, and nothing is read or written", async () => {
  for (const method of ["GET", "POST", "DELETE"] as const) {
    for (const key of [null, "x".repeat(32), DUET_KEY]) {
      const { status, body } = await call(method, method === "POST" ? { code: CODE } : undefined, key);
      assert.equal(status, 401, `${method} ${key?.[0]}`);
      assert.equal(body.error, "unauthorized");
      assert.deepEqual(Object.keys(body).sort(), ["error", "hint"]);
    }
  }
  assert.deepEqual([d.reads(), d.writes()], [0, 0]);
  assert.ok(printed.some((l) => l === "[duet-key] POST /api/admin/meta-test-code refused"), "it was the Duet key that was refused, not an unknown one");
});

test("GET with nothing saved", async () => {
  assert.deepEqual(await call("GET"), { status: 200, body: { active: null, stored: true, events: [] } });
});

test("POST saves for two hours and answers like GET; a second one replaces it; DELETE removes it", async () => {
  const before = Date.now();
  const saved = await call("POST", { code: ` ${CODE} ` });
  const after = Date.now();
  assert.equal(saved.status, 200);
  const active = saved.body.active as { code: string; until: number };
  assert.deepEqual(saved.body, { active: { code: CODE, until: active.until }, stored: true, events: [] });
  assert.ok(active.until >= before + TTL_MS && active.until <= after + TTL_MS);
  assert.deepEqual(await call("GET"), saved);

  assert.equal(((await call("POST", { code: OTHER_CODE })).body.active as { code: string }).code, OTHER_CODE);
  assert.equal(settings().length, 1);

  assert.deepEqual(await call("DELETE"), { status: 200, body: { active: null, stored: true, events: [] } });
  assert.deepEqual(settings(), []);
});

test("GET does not show a code past its time", async () => {
  d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, 1)").run(META_TEST_CODE_KEY, JSON.stringify({ code: CODE, until: Date.now() - 1 }));
  assert.equal((await call("GET")).body.active, null);
});

test("the events are his test ones, with three keys each and no other column", async () => {
  addEvent("private-id-1", "Lead", "sent", CODE, 100);
  addEvent("private-id-2", "Schedule", "failed", CODE, 200);
  addEvent("private-id-3", "Purchase", "sent", null, 300);
  const { body } = await call("GET");
  assert.deepEqual(body.events, [{ event: "Schedule", at: 200, outcome: "failed" }, { event: "Lead", at: 100, outcome: "sent" }]);
  assert.doesNotMatch(JSON.stringify(body), /private|TEST\d/);
});

test("a code that is not one is a 400 that says what one looks like, and saves nothing", async () => {
  for (const bad of ["test11111", "TEST 11111", "TEST", "", "TESTabc", `${CODE}'; DROP TABLE settings;--`, 11111, null, [CODE]]) {
    const { status, body } = await call("POST", { code: bad });
    assert.equal(status, 400, JSON.stringify(bad));
    assert.deepEqual(body, { error: "bad_code", hint: "The code looks like TEST12345. Copy it from Meta's Test Events page." });
  }
  for (const body of ["null", "[]", "5", "{}"]) assert.equal((await call("POST", body)).body.error, "bad_code", body);
  assert.equal(d.writes(), 0);
});

test("a body that is not JSON is a 400", async () => {
  for (const raw of [CODE, "", "{"]) {
    const { status, body } = await call("POST", raw);
    assert.equal(status, 400);
    assert.equal(body.error, "bad_json");
  }
  assert.equal(d.writes(), 0);
});

test("no database: GET says so, POST and DELETE are a 503", async () => {
  use(null);
  assert.deepEqual(await call("GET"), { status: 200, body: { active: null, stored: false, events: [], hint: NO_DATABASE_HINT } });
  const refused = { status: 503, body: { error: "no_database", hint: NO_DATABASE_HINT } };
  assert.deepEqual(await call("POST", { code: CODE }), refused);
  assert.deepEqual(await call("DELETE"), refused);
  assert.equal((await call("POST", { code: "nope" })).status, 400, "a bad code is told first");
});

test("the code cannot be read: GET is a 503, never shown as no code", async () => {
  use(failing(/SELECT value FROM settings/));
  const { status, body } = await call("GET");
  assert.equal(status, 503);
  assert.equal(body.error, "read_failed");
  assert.deepEqual(Object.keys(body).sort(), ["error", "hint"]);
});

test("only the events cannot be read: the code is still answered, with events null", async () => {
  await call("POST", { code: CODE });
  use(failing(/meta_events/));
  const { status, body } = await call("GET");
  assert.equal(status, 200);
  assert.equal((body.active as { code: string }).code, CODE);
  assert.equal(body.stored, true);
  assert.equal(body.events, null);
  assert.ok(printed.some((l) => l.includes("events read failed")));
});

test("a failed write is a 502, and an error that quotes the code is logged without it", async () => {
  use(failing(/^\s*(INSERT|DELETE)/, `D1_ERROR: near "${CODE}"`));
  for (const [method, body] of [["POST", { code: CODE }], ["DELETE", undefined]] as const) {
    const res = await call(method, body);
    assert.equal(res.status, 502, method);
    assert.equal(res.body.error, "save_failed");
  }
  assert.equal(printed.filter((l) => l.includes("[code]")).length, 2);
});

test("saved, but not read back: a 503 that says it was saved", async () => {
  use(failing(/SELECT value FROM settings/));
  const { status, body } = await call("POST", { code: CODE });
  assert.equal(status, 503);
  assert.equal(body.error, "read_failed");
  assert.match(String(body.hint), /^Saved, but/);
  assert.equal(settings().length, 1);
});
