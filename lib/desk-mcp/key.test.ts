/** The connection key, against SQLite standing in for D1 (lib/sqlite-d1.testkit.ts). Every key here is made by the test run. */
import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { deskKeyStatus, mintDeskKey, revokeDeskKey, verifyDeskKey } from "./key.ts";

const bearer = (key: string) => `Bearer ${key}`;

test("a made key opens the connection; only its hash is stored", async () => {
  const d = sqliteD1();
  const before = Date.now();
  const key = await mintDeskKey(d.db);
  assert.match(key, /^desk_[A-Za-z0-9_-]{43}$/);
  assert.equal(await verifyDeskKey(bearer(key), d.db), true);
  const dump = JSON.stringify(d.sql.prepare("SELECT * FROM settings").all());
  assert.ok(!dump.includes(key) && !dump.includes(key.slice(5)), "the key itself is nowhere in the database");
  const s = await deskKeyStatus(d.db);
  assert.equal(s.exists, true);
  assert.ok(s.createdAt! >= before && s.lastUsedAt! >= before);
  assert.ok(!JSON.stringify(s).includes(key));
});

test("no header, a wrong key, another scheme and a bare key are all refused", async () => {
  const d = sqliteD1();
  const key = await mintDeskKey(d.db);
  const last = key.endsWith("A") ? "B" : "A";
  for (const h of [null, undefined, "", "Bearer", "Bearer ", key, `Basic ${key}`, bearer(key.slice(0, -1)), bearer(key.slice(0, -1) + last), bearer(`${key}A`), bearer(`${key} x`), bearer("a".repeat(5000))]) {
    assert.equal(await verifyDeskKey(h, d.db), false, String(h).slice(0, 12));
  }
});

test("a new key replaces the old one, and revoking leaves none", async () => {
  const d = sqliteD1();
  const first = await mintDeskKey(d.db);
  await verifyDeskKey(bearer(first), d.db);
  const second = await mintDeskKey(d.db);
  assert.notEqual(first, second);
  assert.equal((await deskKeyStatus(d.db)).lastUsedAt, null, "the new key was never used");
  assert.equal(await verifyDeskKey(bearer(first), d.db), false);
  assert.equal(await verifyDeskKey(bearer(second), d.db), true);
  await revokeDeskKey(d.db);
  assert.equal(await verifyDeskKey(bearer(second), d.db), false);
  assert.deepEqual(await deskKeyStatus(d.db), { exists: false, createdAt: null, lastUsedAt: null });
});

test("no database, no key yet and a failed read all refuse", async () => {
  const good = bearer("desk_" + "a".repeat(43));
  assert.equal(await verifyDeskKey(good, null), false);
  assert.equal(await verifyDeskKey(good), false, "off Cloudflare there is no binding");
  assert.equal(await verifyDeskKey(good, sqliteD1().db), false);
  assert.equal(await verifyDeskKey(good, sqliteD1({ failReads: true }).db), false);
  await assert.rejects(mintDeskKey(null), /no D1 database/);
  await assert.rejects(revokeDeskKey(null), /no D1 database/);
  assert.equal((await deskKeyStatus(null)).exists, false);
  await assert.rejects(deskKeyStatus(sqliteD1({ failReads: true }).db), /Network connection lost/, "unreadable is not the same as none");
});

test("last used is not written on every call", async () => {
  const d = sqliteD1();
  const key = await mintDeskKey(d.db);
  await verifyDeskKey(bearer(key), d.db);
  const writes = d.writes();
  await verifyDeskKey(bearer(key), d.db);
  assert.equal(d.writes(), writes);
});
