/**
 * lib/call-pick.ts: the time she picked before paying, tied to her order and
 * then booked. The real SQL on an in-memory database, a stand-in for Cal.com.
 * The same rules through the site's own routes: lib/fee-state-live.test.ts.
 * Fake women only.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CALL_PICK_DDL, LATE_MS, LOOK_EVERY_MS, PICK_VALID_MS, SURE_MS,
  bookPick, dropOldPicks, pickStanding, pickedSlot, readPick, savePick, settleUnsure, tiePick, unsurePicks,
} from "./call-pick.ts";
import { readFees } from "./call-fee-store.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000000_bbbbbb";
const NOW = Date.parse("2026-12-30T06:00:00.000Z");
const HOUR = 3_600_000;
const ORDER = `fee_${LEAD}_${NOW}`;
const SLOT = new Date(NOW + 24 * HOUR).toISOString();
const FORM = { leadId: LEAD, slot: SLOT, name: "Test Woman", email: "test@example.test", phone: "9000000001", recordingOk: false, signals: {} };
const Q = { leadId: LEAD, orderId: ORDER, otherOrderAt: 0 };
const OPEN = { ...Q, open: true };
mock.method(console, "error", () => {});

type Reply = { status: number; body?: unknown } | "silent";
function cal(make: Reply, list: unknown[] | null = [], apiKey = "test") {
  const made: unknown[] = [];
  let looks = 0;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") { looks++; return list ? Response.json({ status: "success", data: list }) : Response.json({}, { status: 503 }); }
    made.push(JSON.parse(String(init.body)));
    if (make === "silent") throw new DOMException("timed out", "TimeoutError");
    return Response.json(make.body ?? {}, { status: make.status });
  }) as unknown as typeof fetch;
  return { made, looks: () => looks, deps: { fetchImpl, apiKey } };
}
const OK: Reply = { status: 201, body: { status: "success", data: { uid: "bk_Test0001" } } };
const HERS = { uid: "bk_Early001", start: SLOT, metadata: { leadId: LEAD } };
const pickOf = (form: object = FORM, at = NOW) => readPick(form, at)!;
async function tied(form: object = FORM, at = NOW) {
  const t = await testDb();
  await readFees(t.db, { leadId: LEAD, phoneKey: "" });
  assert.equal(await tiePick(t.db, { leadId: LEAD, orderId: ORDER, pick: pickOf(form, at), now: at }), "tied");
  return t;
}
const noPhone = async () => ({ name: "", phone: "" });
const HER_ROW = { name: "Row Woman", phone: "9000000001" };

test("the table in code is the table in the migration", () => {
  const flat = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/;\s*$/, "").trim();
  assert.equal(flat(readFileSync(new URL("../migrations/0039_call_picks.sql", import.meta.url), "utf8")), flat(CALL_PICK_DDL));
});

test("old rows are deleted after two days; a time still waited for, or booked and ahead, stays until it has begun", async () => {
  const t = await testDb();
  const far = new Date(NOW + 90 * HOUR).toISOString();
  for (const [i, state] of ["new", "asked", "booked", "taken", "not_made"].entries()) {
    await tiePick(t.db, { leadId: `${LEAD}${i}`, orderId: `o_${i}`, pick: pickOf({ ...FORM, slot: far }), now: NOW });
    t.sqlite.exec(`UPDATE call_picks SET state = '${state}' WHERE order_id = 'o_${i}'`);
  }
  const left = () => t.rows("SELECT state FROM call_picks ORDER BY state").map((r) => r.state);
  await dropOldPicks(t.db, NOW + 47 * HOUR);
  assert.equal(left().length, 10, "five picks, and each as her link shows it");
  await dropOldPicks(t.db, NOW + 49 * HOUR);
  assert.deepEqual(left(), ["asked", "booked"]);
  await dropOldPicks(t.db, NOW + 91 * HOUR);
  assert.deepEqual(left(), []);
});

test("a pick a day old, a time that has begun and no pick at all: nothing to book, and Cal.com is not asked", async () => {
  const c = cal(OK);
  const far = await tied({ ...FORM, slot: new Date(NOW + 90 * HOUR).toISOString() });
  assert.deepEqual(await bookPick(far.db, OPEN, NOW + PICK_VALID_MS, noPhone, c.deps), { state: "none" });
  const soon = await tied({ ...FORM, slot: new Date(NOW + HOUR).toISOString() });
  assert.deepEqual(await bookPick(soon.db, OPEN, NOW + HOUR, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await bookPick((await testDb()).db, OPEN, NOW, noPhone, c.deps), { state: "none" });
  assert.equal(c.made.length, 0);
});

test("a database that fails is never 'nothing to book'", async () => {
  for (const db of [null, brokenDb()]) assert.deepEqual(await bookPick(db, OPEN, NOW, noPhone, cal(OK).deps), { state: "wait" });
  await assert.rejects(pickStanding(brokenDb(), Q, NOW));
  await assert.rejects(tiePick(brokenDb(), { ...Q, now: NOW, pick: pickOf() }));
  assert.equal(await pickedSlot(brokenDb(), LEAD, NOW), "");
});

test("a pick is booked on its own order only, and not once she has made another order", async () => {
  const c = cal(OK);
  const t = await tied();
  const stands = async (q: object) => (await pickStanding(t.db, { ...Q, ...q }, NOW)).kind;
  assert.equal(await stands({}), "booking");
  assert.equal(await stands({ orderId: `fee_${LEAD}_${NOW + 1}` }), "none");
  assert.equal(await stands({ otherOrderAt: NOW + 1 }), "none");
  assert.equal(await stands({ leadId: OTHER, orderId: "fee_x" }), "none");
  assert.deepEqual(await bookPick(t.db, { ...OPEN, orderId: `fee_${LEAD}_${NOW + 1}` }, NOW, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await bookPick(t.db, { ...OPEN, open: false }, NOW, noPhone, c.deps), { state: "none" }, "the fee covers a call already");
  assert.equal(c.made.length, 0);
});

test("a fee that took a booking meanwhile is not booked on again", async () => {
  const t = await tied();
  const c = cal(OK);
  t.sqlite.exec(`INSERT INTO call_fees (order_id, lead_id, status, amount, created_at, booking_uid, updated_at) VALUES ('${ORDER}', '${LEAD}', 'paid', 199, 1, 'bk_Other01', 1)`);
  assert.deepEqual(await bookPick(t.db, OPEN, NOW, noPhone, c.deps), { state: "wait" });
  assert.equal(c.made.length, 0);
});

test("ten requests at once ask Cal.com once", async () => {
  const t = await tied();
  const c = cal(OK);
  const all = await Promise.all(Array.from({ length: 10 }, () => bookPick(t.db, OPEN, NOW, noPhone, c.deps)));
  assert.equal(c.made.length, 1);
  assert.equal(all.filter((a) => a.state === "booked").length, 1);
  assert.ok(all.every((a) => a.state === "booked" || a.state === "wait"));
  assert.deepEqual(await bookPick(t.db, OPEN, NOW + 2000, noPhone, c.deps), { state: "booked", uid: "bk_Test0001", start: SLOT });
});

test("a tab that was slow to ask finds that the other one has booked, and asks nothing", async () => {
  const t = await tied({ ...FORM, phone: "" });
  const c = cal(OK);
  const other = () => bookPick(t.db, OPEN, NOW, async () => HER_ROW, c.deps);
  const slow = await bookPick(t.db, OPEN, NOW, async () => { assert.equal((await other()).state, "booked"); return HER_ROW; }, c.deps);
  assert.deepEqual(slow, { state: "wait" });
  assert.equal(c.made.length, 1);
});

test("without an answer all her tabs together look once in a while, and another woman's booking is not hers", async () => {
  const t = await tied();
  const c = cal("silent", [{ ...HERS, metadata: { leadId: OTHER } }, { ...HERS, start: new Date(NOW).toISOString() }, { ...HERS, metadata: null }]);
  assert.deepEqual(await bookPick(t.db, OPEN, NOW, noPhone, c.deps), { state: "wait" });
  for (let i = 0; i < 5; i++) assert.deepEqual(await bookPick(t.db, OPEN, NOW + LOOK_EVERY_MS - 1, noPhone, c.deps), { state: "wait" });
  assert.equal(c.looks(), 0);
  await Promise.all([1, 2, 3].map(() => bookPick(t.db, OPEN, NOW + LOOK_EVERY_MS, noPhone, c.deps)));
  assert.equal(c.looks(), 1);
  assert.deepEqual(await bookPick(t.db, OPEN, NOW + LATE_MS, noPhone, c.deps), { state: "late" });
  assert.deepEqual(await bookPick(t.db, OPEN, NOW + SURE_MS - 1, noPhone, c.deps), { state: "late" });
  assert.deepEqual(await bookPick(t.db, OPEN, NOW + SURE_MS + LOOK_EVERY_MS, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await pickStanding(t.db, Q, NOW + SURE_MS + LOOK_EVERY_MS), { kind: "not_booked", why: "other" });
  assert.equal(c.made.length, 1);
});

test("with no key for Cal.com's list nobody can be sure, so it never says that there is no booking", async () => {
  const t = await tied();
  const c = cal("silent", [], "");
  await bookPick(t.db, OPEN, NOW, noPhone, c.deps);
  assert.deepEqual(await bookPick(t.db, OPEN, NOW + 3 * SURE_MS, noPhone, c.deps), { state: "late" });
  assert.equal((await pickStanding(t.db, Q, NOW + 3 * SURE_MS)).kind, "booking");
  assert.equal((await pickStanding(t.db, Q, Date.parse(SLOT))).kind, "none", "until the time itself has begun");
});

test("the five-minute job finds a booking, or learns that there is none, after she has closed the page", async () => {
  for (const [list, state] of [[[HERS], "booked"], [[], "none"], [null, "late"]] as const) {
    const t = await tied();
    await bookPick(t.db, OPEN, NOW, noPhone, cal("silent").deps);
    assert.deepEqual([...(await unsurePicks(t.db, NOW + LATE_MS - 1))], []);
    assert.deepEqual([...(await unsurePicks(t.db, NOW + LATE_MS))], [[ORDER, { orderId: ORDER, slot: SLOT, askedAt: NOW, open: true }]]);
    const c = cal(OK, list as unknown[] | null);
    assert.equal(await settleUnsure(t.db, ORDER, NOW + SURE_MS, c.deps), state);
    assert.equal(c.made.length, 0, "it books nothing");
    const left = [...(await unsurePicks(t.db, NOW + SURE_MS)).values()].map((p) => p.open);
    assert.deepEqual(left, state === "booked" ? [] : [state === "late"]);
  }
});

test("a time that is being booked is not replaced; one that is over is", async () => {
  const t = await tied();
  const later = pickOf({ ...FORM, slot: new Date(NOW + 30 * HOUR).toISOString() });
  await bookPick(t.db, OPEN, NOW, noPhone, cal("silent").deps);
  assert.equal(await tiePick(t.db, { ...Q, pick: later, now: NOW + 1 }), "busy");
  await bookPick(t.db, OPEN, NOW + LOOK_EVERY_MS, noPhone, cal(OK, [HERS]).deps);
  assert.equal(await tiePick(t.db, { ...Q, pick: later, now: NOW + LOOK_EVERY_MS }), "busy", "booked, and Cal.com has not told us that it is over");
  const no = await tied();
  await bookPick(no.db, OPEN, NOW, noPhone, cal({ status: 409 }).deps);
  assert.equal(await tiePick(no.db, { ...Q, pick: later, now: NOW + 1 }), "tied");
  assert.deepEqual(await pickStanding(no.db, Q, NOW + 1), { kind: "booking", slot: later.slot });
});

test("no number on the form and none on her row: Cal.com is not asked, and she picks on the calendar", async () => {
  const c = cal(OK);
  const t = await tied({ ...FORM, phone: "" });
  assert.deepEqual(await bookPick(t.db, OPEN, NOW, noPhone, c.deps), { state: "none" });
  assert.deepEqual(await pickStanding(t.db, Q, NOW), { kind: "not_booked", why: "other" });
  assert.equal(c.made.length, 0);
});

test("the recording question: yes or no goes to Cal.com, and nothing does when she was not asked", async () => {
  const { recordingOk: _, ...notAsked } = FORM;
  for (const [form, kept, sent] of [
    [{ ...FORM, recordingOk: true }, "yes", "yes"], [FORM, "no", "no"],
    [notAsked, "", undefined], [{ ...FORM, recordingOk: "true" }, "", undefined], [{ ...FORM, recordingOk: null }, "", undefined],
  ] as const) {
    assert.equal(pickOf(form).recordingOk, kept);
    const t = await tied(form);
    const c = cal(OK);
    await bookPick(t.db, OPEN, NOW, noPhone, c.deps);
    const { metadata } = c.made[0] as { metadata: Record<string, string> };
    assert.deepEqual([metadata.recording_ok, "recording_ok" in metadata], [sent, sent !== undefined], JSON.stringify(form));
  }
});

test("no name on the form: the one on her row is booked, and with none there either she is booked all the same", async () => {
  assert.equal(readPick({ ...FORM, email: "" }, NOW), null, "an email is still needed");
  for (const [form, row, name] of [
    [{ ...FORM, name: "" }, HER_ROW, "Row Woman"], [{ ...FORM, name: undefined, phone: "" }, HER_ROW, "Row Woman"],
    [{ ...FORM, name: " " }, { ...HER_ROW, name: " " }, "there"], [FORM, HER_ROW, "Test Woman"],
  ] as const) {
    const t = await tied(form);
    const c = cal(OK);
    assert.equal((await bookPick(t.db, OPEN, NOW, async () => row, c.deps)).state, "booked");
    const { attendee } = c.made[0] as { attendee: { name: string; phoneNumber: string } };
    assert.deepEqual([attendee.name, attendee.phoneNumber], [name, "+919000000001"]);
  }
});

const AD_SIGNALS = {
  fbc: "fb.1.1.c", fbp: "fb.1.1.b", visitor_id: "v_1",
  utm_source: "ig", utm_medium: "paid", utm_campaign: "c", utm_content: "d", utm_term: "t",
};
/** The metadata Cal.com is sent for a pick with these signals. */
async function metadataOf(signals: object) {
  const t = await tied({ ...FORM, signals });
  const c = cal(OK);
  await bookPick(t.db, OPEN, NOW, noPhone, c.deps);
  return (c.made[0] as { metadata: Record<string, string> }).metadata;
}

test("a pick carries the names the calendar on the page sends, and owner_device on his own device only", async () => {
  const hers = { leadId: LEAD, ...AD_SIGNALS, recording_ok: "no" };
  assert.deepEqual(await metadataOf({ ...AD_SIGNALS, owner_device: "1" }), { ...hers, owner_device: "1" });
  assert.deepEqual(await metadataOf(AD_SIGNALS), hers);
  for (const odd of ["true", 1, true, " 1", "1 ", "", null, ["1"]]) {
    assert.deepEqual(await metadataOf({ ...AD_SIGNALS, owner_device: odd }), hers, JSON.stringify(odd));
  }
});

test("Schedule: a pick from his device is his test and is not sent without a test code; hers is sent", async () => {
  const was = { fetch: globalThis.fetch, pixel: process.env.META_PIXEL_ID, token: process.env.META_CAPI_TOKEN };
  Object.assign(process.env, { META_PIXEL_ID: "1", META_CAPI_TOKEN: "test" });
  const logs = (["log", "warn"] as const).map((m) => mock.method(console, m, () => {}));
  const sent: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => { sent.push(String(init.body)); return Response.json({ events_received: 1 }); }) as typeof fetch;
  try {
    const { sendSchedule } = await import("./fee-schedule.ts");
    const book = async (signals: object) =>
      sendSchedule({ uid: "bk_Test0001", type: "60min", startTime: SLOT, attendees: [{ name: FORM.name, email: FORM.email }], metadata: await metadataOf(signals) });
    await book({ ...AD_SIGNALS, owner_device: "1" });
    assert.equal(sent.length, 0);
    await book(AD_SIGNALS);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /"schedule_bk_Test0001"/);
    assert.ok(sent[0].includes(AD_SIGNALS.fbc));
  } finally {
    globalThis.fetch = was.fetch;
    for (const [k, v] of [["META_PIXEL_ID", was.pixel], ["META_CAPI_TOKEN", was.token]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    for (const l of logs) l.mock.restore();
  }
});
