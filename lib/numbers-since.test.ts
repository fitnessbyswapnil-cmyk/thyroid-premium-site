/**
 * "Since last change": the date he sets (lib/numbers-since) over real SQLite
 * (lib/sqlite-d1.testkit), and the real /api/admin/numbers route file that
 * saves and reads it, with the real key check. Replaced: the Cloudflare
 * binding, the dataset loadJourneys returns, and fetch, so nothing leaves the
 * machine.
 *
 * A resolve hook maps "@/" to the repository root, as in
 * roadmap-routes.test.ts. Every key and figure is made up.
 */
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CHANGE_DATE_KEY, parseChangeDate, readChangeDate, saveChangeDate } from "./numbers-since.ts";
import { loadBridgePairing, saveBridgePairing } from "./bridge-settings.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ROUTE = "/app/api/admin/numbers/route.ts";

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const asTsFile = (base: string) => [`${base}.ts`, base].find((f) => existsSync(f) && statSync(f).isFile());

const FAKE_CLOUDFLARE = dataModule(`export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__since.db } });`);
const FAKE_JOURNEYS = dataModule(`
export const loadJourneys = async () => ({ loaded: { data: { leads: [], bookings: [], calls: [], messages: [] } }, journeys: [] });
`);

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    if (specifier === "@/lib/journey-source") return { url: FAKE_JOURNEYS, shortCircuit: true };
    // "../_lib": the real key check, named without its extension.
    if (specifier === "../_lib" && context.parentURL?.endsWith(ROUTE)) {
      return { url: pathToFileURL(join(ROOT, "app/api/admin/_lib.ts")).href, shortCircuit: true };
    }
    // next has no "exports" map, so ESM needs the file name.
    if (specifier === "next/server") return next("next/server.js", context);
    const file = specifier.startsWith("@/") ? asTsFile(join(ROOT, specifier.slice(2))) : undefined;
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const DAY = 86_400_000;
const OWNER_KEY = "o".repeat(32);
const DUET_KEY = "d".repeat(32);
const ADS_SCHEMA = readFileSync(join(ROOT, "migrations/0002_ads_cache.sql"), "utf8");
const SETTINGS_SCHEMA = readFileSync(join(ROOT, "migrations/0004_settings.sql"), "utf8");

const g = globalThis as unknown as { __since: { db: unknown }; fetch: typeof fetch };
const realFetch = g.fetch;
const use = (d: SqliteD1 | null) => { g.__since = { db: d?.db ?? null }; };
const settingsOf = (d: SqliteD1) => d.sql.prepare("SELECT key, value FROM settings ORDER BY key").all().map((r) => ({ ...(r as { key: string; value: string }) }));

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("GOOGLE_") || k.startsWith("WHATSAPP_")) delete process.env[k];
  process.env.ADMIN_DASH_KEY = OWNER_KEY;
  process.env.DUET_DESK_KEY = DUET_KEY;
  use(null);
  g.fetch = (async () => { throw new Error("no network in this test"); }) as typeof fetch;
});
after(() => { g.fetch = realFetch; });

// ── The date ────────────────────────────────────────────────────────────────

// 27-Dec-2026 23:30 IST, still 27 December in UTC; and 28-Dec-2026 01:00 IST, still the 27th in UTC.
const LATE = Date.parse("2026-12-27T18:00:00Z");
const AFTER_MIDNIGHT = Date.parse("2026-12-27T19:30:00Z");

test("a real date up to today in India is accepted as it is", () => {
  for (const d of ["2026-12-27", "2026-12-01", "2026-02-28", "2026-01-01"]) assert.equal(parseChangeDate(d, LATE), d);
  assert.equal(parseChangeDate("2024-02-29", Date.parse("2024-06-01T06:00:00Z")), "2024-02-29", "a leap day");
});

test("a date that is not on the calendar is refused", () => {
  for (const d of ["2026-02-31", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-12-00", "2026-12-32"]) assert.equal(parseChangeDate(d, LATE), null, d);
});

test("tomorrow is refused, and the day turns over at midnight in India", () => {
  assert.equal(parseChangeDate("2026-12-28", LATE), null);
  assert.equal(parseChangeDate("2026-12-28", AFTER_MIDNIGHT), "2026-12-28");
  assert.equal(parseChangeDate("2027-01-01", AFTER_MIDNIGHT), null);
});

test("365 days back is the oldest accepted", () => {
  assert.equal(parseChangeDate("2025-12-27", LATE), "2025-12-27");
  assert.equal(parseChangeDate("2025-12-26", LATE), null);
  assert.equal(parseChangeDate("1970-01-01", LATE), null);
});

test("anything that is not a plain yyyy-mm-dd string is refused", () => {
  for (const raw of [null, undefined, "", " 2026-12-01", "2026-12-01\n", "2026-12-1", "01-12-2026", "2026/12/01", "2026-12-01T00:00:00Z", "junk", 20261201, LATE, {}, ["2026-12-01"], true]) {
    assert.equal(parseChangeDate(raw, LATE), null, JSON.stringify(raw));
  }
});

// ── The store ───────────────────────────────────────────────────────────────

const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

test("a saved date reads back, on a database the migration was never applied to", async () => {
  const d = sqliteD1();
  assert.equal(await readChangeDate(d.db), null);
  await saveChangeDate(daysAgo(10), d.db);
  assert.equal(await readChangeDate(d.db), daysAgo(10));
  await saveChangeDate(daysAgo(3), d.db);
  assert.equal(await readChangeDate(d.db), daysAgo(3));
  assert.deepEqual(settingsOf(d), [{ key: CHANGE_DATE_KEY, value: daysAgo(3) }], "one key, overwritten");
});

test("null removes the date and leaves the other settings alone", async () => {
  const d = sqliteD1({ schema: [SETTINGS_SCHEMA] });
  const pairing = { url: "https://script.google.com/macros/s/made-up/exec", secret: "made-up" };
  await saveBridgePairing(pairing, d.db);
  await saveChangeDate(daysAgo(10), d.db);
  await saveChangeDate(null, d.db);
  assert.equal(await readChangeDate(d.db), null);
  await saveChangeDate(null, d.db);
  assert.deepEqual(await loadBridgePairing(d.db), pairing);
});

test("a stored value that is not a usable date reads as none", async () => {
  const d = sqliteD1({ schema: [SETTINGS_SCHEMA] });
  for (const bad of ["junk", "2026-02-31", daysAgo(400), daysAgo(-5)]) {
    d.sql.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?1, ?2, 1)").run(CHANGE_DATE_KEY, bad);
    assert.equal(await readChangeDate(d.db), null, bad);
  }
});

test("with no database there is no date, and saving throws; a failed read throws", async () => {
  assert.equal(await readChangeDate(null), null);
  assert.equal(await readChangeDate(), null);
  await assert.rejects(saveChangeDate(daysAgo(1), null), /no D1 database/);
  await assert.rejects(saveChangeDate(null), /no D1 database/);
  await assert.rejects(readChangeDate(sqliteD1({ failReads: true }).db), /Network connection lost/);
});

// ── The route ───────────────────────────────────────────────────────────────

type Handler = (req: Request) => Promise<Response>;
const route = async () => (await import("../app/api/admin/numbers/route.ts")) as unknown as { GET: Handler; POST: Handler };
const URL_ = "https://desk.example.test/api/admin/numbers";

async function answer(res: Response) {
  return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as Record<string, unknown> };
}
async function post(body: unknown, key: string | null = OWNER_KEY) {
  const { POST } = await route();
  return answer(await POST(new Request(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })));
}
async function get(key: string | null = OWNER_KEY) {
  const { GET } = await route();
  return answer(await GET(new Request(URL_, { headers: key ? { "x-admin-key": key } : {} })));
}

test("POST: no key, a wrong key or the Duet key is a 401, and nothing is saved", async () => {
  const d = sqliteD1({ schema: [SETTINGS_SCHEMA] });
  use(d);
  for (const key of [null, "w".repeat(32), DUET_KEY]) {
    assert.deepEqual(await post({ changeDate: daysAgo(1) }, key), { status: 401, cache: "no-store", body: { error: "unauthorized" } }, `key ${key?.[0] ?? "none"}`);
  }
  assert.equal(d.writes(), 0);
});

test("POST: a body without a usable date is a 400, and the saved date stays", async () => {
  const d = sqliteD1({ schema: [SETTINGS_SCHEMA] });
  use(d);
  await saveChangeDate(daysAgo(10), d.db);
  const before = d.writes();
  for (const body of [{}, { changeDate: "" }, { changeDate: "2026-02-31" }, { changeDate: daysAgo(-3) }, { changeDate: daysAgo(400) }, { changeDate: 5 }, { date: daysAgo(1) }, [], "null", "7"]) {
    assert.deepEqual(await post(body), { status: 400, cache: "no-store", body: { error: "bad_date" } }, JSON.stringify(body));
  }
  assert.deepEqual(await post("{not json"), { status: 400, cache: "no-store", body: { error: "bad_json" } });
  assert.equal(d.writes(), before);
  assert.equal(await readChangeDate(d.db), daysAgo(10));
});

test("POST: no database is a 503, and a save that fails is a 502, never ok", async () => {
  assert.deepEqual(await post({ changeDate: daysAgo(1) }), { status: 503, cache: "no-store", body: { error: "no_database" } });
  use(sqliteD1({ failWrites: true }));
  assert.deepEqual(await post({ changeDate: daysAgo(1) }), { status: 502, cache: "no-store", body: { error: "save_failed" } });
});

test("POST saves the date, GET answers with it, and null clears it", async () => {
  const d = sqliteD1({ schema: [ADS_SCHEMA] });
  use(d);
  assert.equal((await get()).body.sinceChange, null, "no date set yet");
  assert.deepEqual(await post({ changeDate: daysAgo(10) }), { status: 200, cache: "no-store", body: { ok: true, changeDate: daysAgo(10) } });
  const read = await get();
  assert.equal(read.status, 200);
  assert.equal(read.cache, "no-store");
  assert.equal((read.body.sinceChange as { date: string }).date, daysAgo(10));
  assert.deepEqual(await post({ changeDate: null }), { status: 200, cache: "no-store", body: { ok: true, changeDate: null } });
  assert.equal((await get()).body.sinceChange, null);
});

test("GET: ad spend is read back to the date, and the 7 and 30 day figures do not move", async () => {
  const d = sqliteD1({ schema: [ADS_SCHEMA] });
  use(d);
  for (const [n, spend] of [[2, 100], [20, 200], [60, 400], [99, 800], [120, 1600]]) {
    d.sql.prepare("INSERT INTO ad_spend_daily (date, spend, impressions, link_clicks, cpm, frequency, fetched_at) VALUES (?1, ?2, 0, 0, 0, 0, ?3)").run(daysAgo(n), spend, Date.now());
  }
  const spends = (b: Record<string, unknown>) => (b.windows as { spend: number | null }[]).map((w) => w.spend);
  const without = (await get()).body;
  assert.deepEqual(spends(without), [100, 300]);

  await saveChangeDate(daysAgo(100), d.db);
  const long = (await get()).body;
  assert.equal((long.sinceChange as { spend: number }).spend, 1500);
  assert.equal((long.sinceChange as { spendFrom: string | null }).spendFrom, null, "no spend on the day itself, but the cache starts before it");
  assert.deepEqual(long.windows, without.windows);

  await saveChangeDate(daysAgo(5), d.db);
  const short = (await get()).body;
  assert.equal((short.sinceChange as { spend: number }).spend, 100);
  assert.deepEqual(short.windows, without.windows, "a date inside the 30 days does not shorten the read");

  await saveChangeDate(daysAgo(200), d.db);
  assert.equal(((await get()).body.sinceChange as { spendFrom: string | null }).spendFrom, daysAgo(120), "the cache starts after the date");
});

test("GET: a date that cannot be read costs only its own block", async () => {
  // A settings table without the columns: only the date's read fails.
  const d = sqliteD1({ schema: [ADS_SCHEMA, "CREATE TABLE settings (other TEXT)"] });
  use(d);
  d.sql.prepare("INSERT INTO ad_spend_daily (date, spend, impressions, link_clicks, cpm, frequency, fetched_at) VALUES (?1, 100, 0, 0, 0, 0, ?2)").run(daysAgo(2), Date.now());
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.ok(!("sinceChange" in body), "left out, which is not the same as no date set");
  assert.deepEqual((body.windows as { spend: number | null }[]).map((w) => w.spend), [100, 100]);
});

test("GET: the Duet key is refused", async () => {
  assert.equal((await get(DUET_KEY)).status, 401);
});
