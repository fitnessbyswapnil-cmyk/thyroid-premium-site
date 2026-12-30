/**
 * lib/call-pick.ts: the time she picked before paying, kept and then booked.
 * The real SQL on an in-memory database, a stand-in for Cal.com. Fake women only.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALL_PICK_DDL, PICK_VALID_MS, SAME_BOOKING_MS, TRY_AGAIN_MS, bookPick, pickedSlot, readPick, savePick } from "./call-pick.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const NOW = Date.parse("2026-12-30T06:00:00.000Z");
const HOUR = 3_600_000;
const SLOT = new Date(NOW + 24 * HOUR).toISOString();
const PHONE = "9000000001";
const FORM = { leadId: LEAD, slot: SLOT, name: "Test Woman", email: "test@example.test", phone: PHONE, recordingOk: false, signals: {} };
mock.method(console, "error", () => {});

type Reply = { status: number; body?: unknown } | "silent";
/** Cal.com: what it says to a new booking, and the bookings it lists. */
function cal(make: Reply[], list: unknown[] = []) {
  const made: unknown[] = [];
  const looked: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (init.method !== "POST") { looked.push(url); return Response.json({ status: "success", data: list }); }
    made.push(JSON.parse(String(init.body)));
    const r = make.length > 1 ? make.shift()! : make[0];
    if (r === "silent") throw new DOMException("timed out", "TimeoutError");
    return Response.json(r.body ?? {}, { status: r.status });
  }) as unknown as typeof fetch;
  return { made, looked, deps: { fetchImpl, apiKey: "test" } };
}
const OK: Reply = { status: 201, body: { status: "success", data: { uid: "bk_Test0001" } } };
const NO: Reply = { status: 400, body: { status: "error" } };
const HERS = { uid: "bk_Early001", start: SLOT, metadata: { leadId: LEAD } };
async function kept(form: object = FORM, at = NOW) {
  const t = await testDb();
  await savePick(t.db, readPick(form, at)!, at);
  return t;
}
const noPhone = async () => "";

test("the table in code is the table in the migration", () => {
  const flat = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/;\s*$/, "").trim();
  assert.equal(flat(readFileSync(new URL("../migrations/0039_call_picks.sql", import.meta.url), "utf8")), flat(CALL_PICK_DDL));
});

test("a newer pick replaces the older one, and old rows are deleted", async () => {
  const t = await kept();
  const later = new Date(NOW + 30 * HOUR).toISOString();
  await savePick(t.db, readPick({ ...FORM, slot: later }, NOW + 1000)!, NOW + 1000);
  assert.equal(await pickedSlot(t.db, LEAD, NOW + 1000), later);
  await savePick(t.db, readPick({ ...FORM, leadId: "dq_1766900000000_bbbbbb", slot: new Date(NOW + 90 * HOUR).toISOString() }, NOW)!, NOW + 50 * HOUR);
  assert.deepEqual(t.rows("SELECT lead_id FROM call_picks").map((r) => r.lead_id), ["dq_1766900000000_bbbbbb"]);
});

test("a pick a day old, a time that has begun, no pick and no database: nothing to book, and Cal.com is not asked", async () => {
  const c = cal([OK]);
  const far = await kept({ ...FORM, slot: new Date(NOW + 90 * HOUR).toISOString() });
  assert.deepEqual(await bookPick(far.db, LEAD, NOW + PICK_VALID_MS, noPhone, c.deps), { state: "none" });
  const soon = await kept({ ...FORM, slot: new Date(NOW + HOUR).toISOString() });
  assert.deepEqual(await bookPick(soon.db, LEAD, NOW + HOUR, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await bookPick((await testDb()).db, LEAD, NOW, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await bookPick(null, LEAD, NOW, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await bookPick(brokenDb(), LEAD, NOW, noPhone, c.deps), { state: "none" });
  assert.equal(await pickedSlot(brokenDb(), LEAD, NOW), "");
  assert.equal(c.made.length, 0);
});

test("two requests at once make one booking; the other waits and then hears of it", async () => {
  const t = await kept();
  const c = cal([OK]);
  const both = await Promise.all([1, 2].map(() => bookPick(t.db, LEAD, NOW, noPhone, c.deps)));
  assert.deepEqual(both.map((b) => b.state).sort(), ["booked", "wait"]);
  assert.equal(c.made.length, 1);
  assert.deepEqual(await bookPick(t.db, LEAD, NOW + 2000, noPhone, c.deps), { state: "booked", uid: "bk_Test0001", start: SLOT });
  // Later than that a cancelled booking is not brought back.
  assert.deepEqual(await bookPick(t.db, LEAD, NOW + SAME_BOOKING_MS, noPhone, c.deps), { state: "none" });
  assert.equal(c.made.length, 1);
});

test("Cal.com refuses the time: she is told, and it is not tried again", async () => {
  const t = await kept();
  const c = cal([NO], [{ ...HERS, metadata: { leadId: "dq_1766900000000_bbbbbb" } }, { ...HERS, start: new Date(NOW).toISOString() }]);
  assert.deepEqual(await bookPick(t.db, LEAD, NOW, noPhone, c.deps), { state: "taken" });
  assert.equal(await pickedSlot(t.db, LEAD, NOW), "");
  assert.deepEqual(await bookPick(t.db, LEAD, NOW + 1, noPhone, c.deps), { state: "none" });
  assert.equal(c.made.length, 1);
});

test("no answer from Cal.com: her booking is looked up before anyone is asked to pick again", async () => {
  const made = await kept();
  assert.deepEqual(await bookPick(made.db, LEAD, NOW, noPhone, cal(["silent"], [HERS]).deps), { state: "booked", uid: "bk_Early001", start: SLOT });
  const not = await kept();
  assert.deepEqual(await bookPick(not.db, LEAD, NOW, noPhone, cal(["silent"]).deps), { state: "none" }, "nobody knows: no word that the time is taken");
});

test("a try that died half way is made again after a minute, and finds what it had booked", async () => {
  const t = await kept();
  t.sqlite.exec(`UPDATE call_picks SET tried_at = ${NOW}`);
  const c = cal([OK], [HERS]);
  assert.deepEqual(await bookPick(t.db, LEAD, NOW + TRY_AGAIN_MS - 1, noPhone, c.deps), { state: "wait" });
  assert.deepEqual(await bookPick(t.db, LEAD, NOW + TRY_AGAIN_MS, noPhone, c.deps), { state: "booked", uid: "bk_Early001", start: SLOT });
  assert.equal(c.made.length, 0);
});

test("no number on the form and none on her row: she picks on the calendar", async () => {
  const c = cal([OK]);
  assert.deepEqual(await bookPick((await kept({ ...FORM, phone: "" })).db, LEAD, NOW, noPhone, c.deps), { state: "none" });
  assert.equal(c.made.length, 0);
});
