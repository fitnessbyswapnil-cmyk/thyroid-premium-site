/** The time of the last message saved, against SQLite standing in for D1, and where the webhook records it. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { LAST_IN_KEY, readLastIn, recordLastIn } from "./inbox-last-in.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const T = 1_800_000_000_000;

test("0 when never, then the latest time, and never back", async () => {
  const d = sqliteD1({ schema: [SETTINGS_TABLE_SQL] });
  assert.equal(await readLastIn(d.db), 0);
  await recordLastIn(T, d.db);
  assert.equal(await readLastIn(d.db), T);
  await recordLastIn(T - 1, d.db);
  assert.equal(await readLastIn(d.db), T);
  await recordLastIn(T + 1, d.db);
  assert.equal(await readLastIn(d.db), T + 1);
  assert.equal(d.writes(), 3, "one statement each time");
  assert.deepEqual(d.sql.prepare("SELECT key FROM settings").all().map((r) => (r as { key: string }).key), [LAST_IN_KEY]);
});

test("a failed save is swallowed: no database, no table, a database that is down", async () => {
  await recordLastIn(T, null);
  await recordLastIn(T, sqliteD1().db);
  await recordLastIn(T, sqliteD1({ schema: [SETTINGS_TABLE_SQL], failWrites: true }).db);
});

test("SOURCE: the webhook records it once, in after(), only when a message from her was saved", () => {
  const route = readFileSync(new URL("../app/api/whatsapp-webhook/route.ts", import.meta.url), "utf8");
  assert.equal(route.split("recordLastIn(").length - 1, 1);
  assert.match(route, /if \(r\.stored > 0\) \{\s*const savedAt = Date\.now\(\);\s*after\(\(\) => recordLastIn\(savedAt\)\);\s*\}/);
  assert.ok(route.indexOf("recordLastIn(savedAt)") > route.indexOf("await processWebhook("), "after the Messages tab has it");
  const work = readFileSync(new URL("./wa-webhook.ts", import.meta.url), "utf8");
  assert.equal(work.split("result.stored++").length - 1, 1, "counted for her messages only");
});
