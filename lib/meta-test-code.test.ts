/**
 * The Test Events code the owner saves on his desk (lib/meta-test-code), over
 * real SQLite (lib/sqlite-d1.testkit).
 *
 * The rules under test: only TEST and digits is a code, a code works for 24
 * hours, every way of not knowing reads as no code, and a real visitor's event
 * never reads the row at all. The desk route is in meta-test-code-route.test.ts.
 *
 * Every code, name and number is made up, but for his own test phone, which
 * lib/owner-filter holds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { D1Database } from "./ledger.ts";
import {
  META_TEST_CODE_KEY, TEST_EVENTS_SHOWN, TTL_MS, activeTestCode, cleanTestCode, clearMetaTestCode, lastTestEvents,
  loadMetaTestCode, readMetaTestCode, routeMetaDevice, routeMetaSend, saveMetaTestCode, testCodeFor,
} from "./meta-test-code.ts";
import { BUILT_IN_OWNER_PHONES, PLACEHOLDER_EMAIL } from "./owner-filter.ts";
import { sqliteD1, type SqliteD1 } from "./sqlite-d1.testkit.ts";

const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const SETTINGS = migration("0004_settings.sql");
const LEDGER = migration("0001_init.sql");

const CODE = "TEST11111";
const OTHER_CODE = "TEST22222";
const NOW = 1_800_000_000_000;

const rows = (d: SqliteD1) =>
  (d.sql.prepare("SELECT key, value, updated_at FROM settings ORDER BY key").all() as { key: string; value: string; updated_at: number }[]).map((r) => ({ ...r }));

/** Runs `work` with console.error caught, and hands back what it said. */
async function quietly<T>(work: () => Promise<T>): Promise<{ result: T; said: string }> {
  const real = console.error;
  const said: string[] = [];
  console.error = (...a: unknown[]) => void said.push(a.map(String).join(" "));
  try {
    return { result: await work(), said: said.join("\n") };
  } finally {
    console.error = real;
  }
}

// ── What a code is ──────────────────────────────────────────────────────────

test("only TEST and digits is a code; the spaces a paste brings along are trimmed", () => {
  for (const ok of ["TEST1", CODE, "TEST0123456789"]) assert.equal(cleanTestCode(ok), ok);
  assert.equal(cleanTestCode(`  ${CODE}\n`), CODE);
  for (const bad of [
    "", "   ", "TEST", "12345", "test11111", "Test11111", "TEST 11111", "TEST111 11", "TEST-11111", "TESTabc", "TEST111a", "xTEST11111",
    `${CODE}\n${OTHER_CODE}`, `${CODE}' OR '1'='1`, `${CODE}"}`, `${CODE};--`, "TEST१२३",
    null, undefined, 11111, true, [CODE], { code: CODE }, { toString: () => CODE },
  ]) assert.equal(cleanTestCode(bad), null, JSON.stringify(bad));
});

test("a bad code is not saved: it throws before the database is touched", async () => {
  const d = sqliteD1({ schema: [SETTINGS] });
  for (const bad of ["test11111", "TEST 1", `${CODE}'); DROP TABLE settings;--`, null, 5]) await assert.rejects(saveMetaTestCode(bad, d.db, NOW));
  assert.equal(d.writes(), 0);
  assert.deepEqual(rows(d), []);
});

// ── How long it works ───────────────────────────────────────────────────────

test("a code works up to its end and not at it", () => {
  const until = NOW + 1000;
  const value = JSON.stringify({ code: CODE, until });
  assert.deepEqual(activeTestCode(value, until - 1), { code: CODE, until });
  assert.equal(activeTestCode(value, until), null);
  assert.equal(activeTestCode(value, until + 1), null);
});

test("a saved code works for exactly 24 hours, for the desk and for a send", async () => {
  const d = sqliteD1({ schema: [SETTINGS] });
  assert.equal(TTL_MS, 86_400_000);
  const saved = await saveMetaTestCode(` ${CODE} `, d.db, NOW);
  assert.deepEqual(saved, { code: CODE, until: NOW + 86_400_000 });
  assert.deepEqual(rows(d), [{ key: META_TEST_CODE_KEY, value: JSON.stringify(saved), updated_at: NOW }]);

  for (const at of [NOW, NOW + 86_399_999]) {
    assert.deepEqual(await loadMetaTestCode(d.db, at), { active: saved, stored: true });
    assert.equal(await readMetaTestCode(d.db, at), CODE);
  }
  for (const at of [NOW + 86_400_000, NOW + 86_400_001]) {
    assert.deepEqual(await loadMetaTestCode(d.db, at), { active: null, stored: true });
    assert.equal(await readMetaTestCode(d.db, at), undefined);
  }
});

test("an end set further ahead than 24 hours is no code, but for a minute between two clocks", () => {
  const value = (until: number) => JSON.stringify({ code: CODE, until });
  assert.ok(activeTestCode(value(NOW + TTL_MS + 60_000), NOW));
  assert.equal(activeTestCode(value(NOW + TTL_MS + 60_001), NOW), null);
  assert.equal(activeTestCode(value(Number.MAX_SAFE_INTEGER), NOW), null);
});

test("a second code replaces the first and starts its own 24 hours; Stop removes it, and only it", async () => {
  const d = sqliteD1({ schema: [SETTINGS] });
  d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('flag:thank_you_auto', 'on', 1)").run();
  await saveMetaTestCode(CODE, d.db, NOW);
  await saveMetaTestCode(OTHER_CODE, d.db, NOW + 60_000);
  assert.equal(rows(d).filter((r) => r.key === META_TEST_CODE_KEY).length, 1);
  assert.deepEqual((await loadMetaTestCode(d.db, NOW + 60_000)).active, { code: OTHER_CODE, until: NOW + 60_000 + TTL_MS });

  await clearMetaTestCode(d.db);
  assert.deepEqual(await loadMetaTestCode(d.db, NOW + 60_000), { active: null, stored: true });
  await clearMetaTestCode(d.db); // nothing to remove is not an error
  assert.deepEqual(rows(d).map((r) => r.key), ["flag:thank_you_auto"]);
});

// ── Not knowing is no code ──────────────────────────────────────────────────

test("a value that is not a saved code reads as no code", async () => {
  const until = NOW + 1000;
  const garbage = [
    "", "not json", "null", "[]", "5", `"${CODE}"`, CODE, "{", "{}",
    JSON.stringify({ code: CODE }), JSON.stringify({ until }), JSON.stringify({ code: CODE, until: String(until) }),
    JSON.stringify({ code: CODE, until: null }), JSON.stringify({ code: "test1", until }), JSON.stringify({ code: [CODE], until }),
  ];
  const d = sqliteD1({ schema: [SETTINGS] });
  for (const value of garbage) {
    assert.equal(activeTestCode(value, NOW), null, value);
    d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, 1) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(META_TEST_CODE_KEY, value);
    assert.equal(await readMetaTestCode(d.db, NOW), undefined, value);
  }
  for (const value of [undefined, null, 5, {}]) assert.equal(activeTestCode(value, NOW), null);
});

test("no database: the desk is told, a send has no code, a save and a Stop throw", async () => {
  assert.deepEqual(await loadMetaTestCode(null, NOW), { active: null, stored: false });
  assert.equal(await readMetaTestCode(null, NOW), undefined);
  // No argument is the worker's binding, absent under node --test.
  assert.equal(await readMetaTestCode(), undefined);
  assert.deepEqual(await lastTestEvents(null), []);
  await assert.rejects(saveMetaTestCode(CODE, null, NOW), /no D1 database/);
  await assert.rejects(clearMetaTestCode(null), /no D1 database/);
});

test("a database with no settings table yet gets one on the first use", async () => {
  const d = sqliteD1();
  assert.deepEqual(await loadMetaTestCode(d.db, NOW), { active: null, stored: true });
  await saveMetaTestCode(CODE, d.db, NOW);
  assert.equal(await readMetaTestCode(d.db, NOW), CODE);
});

test("a failed read throws for the desk and is no code for a send, which does not throw", async () => {
  const d = sqliteD1({ schema: [SETTINGS], failReads: true });
  await saveMetaTestCode(CODE, d.db, NOW);
  await assert.rejects(loadMetaTestCode(d.db, NOW));
  const { result, said } = await quietly(() => readMetaTestCode(d.db, NOW));
  assert.equal(result, undefined);
  assert.match(said, /read failed/);
  assert.ok(!said.includes(CODE), "the code is not in the log");
});

test("a database that never answers is no code, in about two seconds", async () => {
  const never = () => new Promise(() => {});
  const stmt = { bind: () => stmt, first: never, all: never, run: never };
  const silent = { prepare: () => stmt, batch: never } as unknown as D1Database;
  const startedAt = Date.now();
  const { result, said } = await quietly(() => readMetaTestCode(silent, NOW));
  const took = Date.now() - startedAt;
  assert.equal(result, undefined);
  assert.match(said, /no answer in 2000 ms/);
  assert.ok(took >= 1_900 && took < 4_000, `${took} ms`);
});

// ── A real visitor never causes a read ──────────────────────────────────────

/** A reader that counts how often it is asked. */
function counting(answer: string | undefined) {
  const c = { reads: 0, read: async () => { c.reads++; return answer; } };
  return c;
}
const VISITORS = [
  {},
  { name: "Asha Example", email: "asha@mail.invalid", phone: "9000000001" },
  { name: "Asha Swapnil Example", phone: "+91 90000 00001" },
  { name: "Asha Example", email: PLACEHOLDER_EMAIL, phone: "9000000001" },
];
const HIM = [{ name: "Swapnil" }, { name: "Test", phone: BUILT_IN_OWNER_PHONES[0] }, { name: "Test", email: "hello@swapnilumbarkarfitness.in" }];

test("a real visitor's event makes no read and carries no code, even while one is saved", async () => {
  for (const who of VISITORS) {
    const c = counting(CODE);
    assert.equal(await testCodeFor(who, c.read), undefined);
    assert.deepEqual(await routeMetaSend(who, c.read), { send: true });
    assert.deepEqual(await routeMetaDevice(false, c.read), { send: true });
    assert.equal(c.reads, 0, JSON.stringify(who));
  }
  // Only true itself is his device.
  for (const word of [undefined, null, "true", 1, {}]) {
    const c = counting(CODE);
    assert.deepEqual(await routeMetaDevice(word as unknown as boolean, c.read), { send: true });
    assert.equal(c.reads, 0, String(word));
  }
});

test("a real visitor's event does not wait for, or fail with, a broken reader", async () => {
  const broken = async (): Promise<string | undefined> => { throw new Error("must not be asked"); };
  for (const who of VISITORS) assert.deepEqual(await routeMetaSend(who, broken), { send: true });
  assert.deepEqual(await routeMetaDevice(false, broken), { send: true });
});

test("the owner's event makes exactly one read: sent under the code, or held back with none", async () => {
  const held = { send: false, reason: "owner_test" };
  const calls: [string, (read: () => Promise<string | undefined>) => Promise<unknown>][] = [
    ...HIM.map((who): (typeof calls)[number] => [JSON.stringify(Object.keys(who)), (read) => routeMetaSend(who, read)]),
    ["device", (read) => routeMetaDevice(true, read)],
  ];
  for (const [name, route] of calls) {
    const withCode = counting(CODE);
    assert.deepEqual(await route(withCode.read), { send: true, testCode: CODE }, name);
    assert.equal(withCode.reads, 1, name);
    const without = counting(undefined);
    assert.deepEqual(await route(without.read), held, name);
    assert.equal(without.reads, 1, name);
  }
  for (const who of HIM) {
    const c = counting(CODE);
    assert.equal(await testCodeFor(who, c.read), CODE);
    assert.equal(c.reads, 1);
  }
});

// ── The browser's word that it is his device ────────────────────────────────

/** A test under a name, number and email that are not his. */
const DEMO = { name: "Demo", email: "demo@mail.invalid", phone: "9000000002" };

test("his device under any name, number and email: one read, sent under the code, or held back with none", async () => {
  for (const who of [DEMO, ...VISITORS]) {
    const withCode = counting(CODE);
    assert.deepEqual(await routeMetaSend({ ...who, ownerDevice: true }, withCode.read), { send: true, testCode: CODE }, JSON.stringify(who));
    assert.equal(withCode.reads, 1);
    const without = counting(undefined);
    assert.deepEqual(await routeMetaSend({ ...who, ownerDevice: true }, without.read), { send: false, reason: "owner_test" }, JSON.stringify(who));
    assert.equal(without.reads, 1);
  }
});

test("any word but true itself is not his device: sent with no code and no read, even with a broken reader", async () => {
  const broken = async (): Promise<string | undefined> => { throw new Error("must not be asked"); };
  const unmarked = [DEMO, ...["true", 1, "1", "yes", null, {}, undefined, false].map((ownerDevice) => ({ ...DEMO, ownerDevice }))];
  for (const who of unmarked) {
    const c = counting(CODE);
    assert.deepEqual(await routeMetaSend(who, c.read), { send: true }, JSON.stringify(who));
    assert.equal(c.reads, 0, JSON.stringify(who));
    assert.deepEqual(await routeMetaSend(who, broken), { send: true }, JSON.stringify(who));
  }
});

test("his own name, number or email is his whatever the device says", async () => {
  for (const him of HIM) {
    for (const who of [him, ...[false, undefined, null, "true", true].map((ownerDevice) => ({ ...him, ownerDevice }))]) {
      const c = counting(CODE);
      assert.deepEqual(await routeMetaSend(who, c.read), { send: true, testCode: CODE });
      assert.equal(c.reads, 1);
      assert.deepEqual(await routeMetaSend(who, counting(undefined).read), { send: false, reason: "owner_test" });
    }
  }
});

test("through the database: his event carries the code until it ends, then is held back", async () => {
  const d = sqliteD1({ schema: [SETTINGS] });
  await saveMetaTestCode(CODE, d.db, NOW);
  const at = (now: number) => routeMetaSend(HIM[0], () => readMetaTestCode(d.db, now));
  assert.deepEqual(await at(NOW + TTL_MS - 1), { send: true, testCode: CODE });
  assert.deepEqual(await at(NOW + TTL_MS), { send: false, reason: "owner_test" });
  assert.equal(d.reads(), 2);
  await routeMetaSend(VISITORS[1], () => readMetaTestCode(d.db, NOW));
  assert.equal(d.reads(), 2, "a visitor's event adds none");
});

test("a code saved in the afternoon is still on his quiz and booking that evening", async () => {
  const d = sqliteD1({ schema: [SETTINGS] });
  const saved = Date.parse("2027-01-02T14:25:00+05:30");
  await saveMetaTestCode(CODE, d.db, saved);
  for (const time of ["19:02", "19:08", "19:14", "19:15"]) {
    const now = Date.parse(`2027-01-02T${time}:00+05:30`);
    assert.deepEqual(await routeMetaSend(HIM[0], () => readMetaTestCode(d.db, now)), { send: true, testCode: CODE }, time);
  }
});

// ── The list of his test events ─────────────────────────────────────────────

test("the list is his five newest test events: name, time and outcome, and never a real one", async () => {
  const d = sqliteD1({ schema: [LEDGER] });
  const put = (id: string, name: string, status: string, testCode: string | null, created: number, sent: number | null) =>
    d.sql
      .prepare("INSERT INTO meta_events (event_id, event_name, status, last_error, payload_json, test_code, created_at, sent_at) VALUES (?, ?, ?, 'private error', '{\"private\":1}', ?, ?, ?)")
      .run(id, name, status, testCode, created, sent);
  put("t1", "Lead", "sent", CODE, 100, 110);
  put("t2", "Lead", "sent", CODE, 200, 210);
  put("t3", "Schedule", "failed", CODE, 300, null);
  put("t4", "QuizComplete", "sent", CODE, 400, 410);
  put("t5", "Purchase", "dead", CODE, 500, null);
  // Made first, sent last: the newest by when it went out.
  put("t6", "Contact", "sent", OTHER_CODE, 50, 900);
  for (let i = 0; i < 8; i++) put(`real${i}`, "RealEvent", i % 2 ? "sent" : "failed", null, 1000 + i, i % 2 ? 1000 + i : null);

  const list = await lastTestEvents(d.db);
  assert.equal(TEST_EVENTS_SHOWN, 5);
  // deepEqual is strict here, so a row with any other key fails.
  assert.deepEqual(list, [
    { event: "Contact", at: 900, outcome: "sent" },
    { event: "Purchase", at: 500, outcome: "failed" },
    { event: "QuizComplete", at: 410, outcome: "sent" },
    { event: "Schedule", at: 300, outcome: "failed" },
    { event: "Lead", at: 210, outcome: "sent" },
  ]);
});

test("with only real events the list is empty, and a list that cannot be read throws", async () => {
  const d = sqliteD1({ schema: [LEDGER] });
  d.sql.prepare("INSERT INTO meta_events (event_id, event_name, status, payload_json, created_at) VALUES ('r', 'Lead', 'sent', '{}', 1)").run();
  assert.deepEqual(await lastTestEvents(d.db), []);
  await assert.rejects(lastTestEvents(sqliteD1({ schema: [LEDGER], failReads: true }).db));
});
