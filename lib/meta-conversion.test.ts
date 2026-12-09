import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSheetPhone,
  deriveFbc,
  splitName,
  resolveEventTime,
  programEventId,
  sendProgramConversion,
  MAX_EVENT_AGE_SECONDS,
  PROGRAM_EVENT_NAME,
} from "./meta-conversion.ts";
import { programCustomData } from "./meta-custom-data.ts";

// ── normalizeSheetPhone ───────────────────────────────────────────────────────
// Google Sheets hands back numeric cells as "9078165199.0". Stripping only
// non-digits yields an 11-digit number that hashes to nothing Meta can match,
// so the sale would be attributed to no one. Regression guard.

test("normalizeSheetPhone strips the Sheets float artifact", () => {
  assert.equal(normalizeSheetPhone("9078165199.0"), "9078165199");
});

test("normalizeSheetPhone takes the last 10 digits of a country-coded number", () => {
  assert.equal(normalizeSheetPhone("919078165199"), "9078165199");
  assert.equal(normalizeSheetPhone("+91 90781 65199"), "9078165199");
});

test("normalizeSheetPhone rejects anything shorter than 10 digits", () => {
  assert.equal(normalizeSheetPhone("12345"), "");
  assert.equal(normalizeSheetPhone(""), "");
});

// ── deriveFbc ─────────────────────────────────────────────────────────────────

test("deriveFbc builds the cookie form from a bare fbclid", () => {
  assert.equal(deriveFbc("PAcGRvZgJleHRu", 1786447192996), "fb.1.1786447192996.PAcGRvZgJleHRu");
});

test("deriveFbc passes through a value already in cookie form", () => {
  const existing = "fb.1.1786447192996.PAcGRvZgJleHRu";
  assert.equal(deriveFbc(existing, 999), existing);
});

test("deriveFbc returns empty when there is no click id", () => {
  assert.equal(deriveFbc("", 123), "");
  assert.equal(deriveFbc("   ", 123), "");
});

// Changed with TRK-07. This test used to pin a fallback to the clock at the
// moment of sending. A bare click id with no usable time now gives no fbc.
test("deriveFbc gives nothing when the click time is unusable, and never reads the clock", (t) => {
  t.mock.method(Date, "now", () => {
    throw new Error("deriveFbc must not read the clock");
  });
  for (const bad of [0, -1, NaN, Infinity, undefined as unknown as number]) {
    assert.equal(deriveFbc("abc", bad), "", String(bad));
  }
  // With a time it is built from that time, every time the same.
  assert.equal(deriveFbc("abc", 1786447192996), "fb.1.1786447192996.abc");
  assert.equal(deriveFbc("abc", 1786447192996), deriveFbc("abc", 1786447192996));
});

test("deriveFbc never shortens or repairs a click id: one that does not fit gives nothing", () => {
  assert.equal(deriveFbc("a".repeat(300), 1786447192996), "", "too long is dropped whole");
  assert.equal(deriveFbc("abc def", 1786447192996), "", "a character outside Meta's set");
  assert.equal(deriveFbc("MiXeD_case-Id", 1786447192996), "fb.1.1786447192996.MiXeD_case-Id", "case is kept");
});

// ── splitName ─────────────────────────────────────────────────────────────────

test("splitName separates first and last name", () => {
  assert.deepEqual(splitName("Rashmi Sahu"), { firstName: "Rashmi", lastName: "Sahu" });
});

test("splitName handles a single name and extra whitespace", () => {
  assert.deepEqual(splitName("  Rashmi  "), { firstName: "Rashmi", lastName: "" });
  assert.deepEqual(splitName(""), { firstName: "", lastName: "" });
});

test("splitName keeps multi-word surnames intact", () => {
  assert.deepEqual(splitName("Nasreentaj Jilan Sayed"), {
    firstName: "Nasreentaj",
    lastName: "Jilan Sayed",
  });
});

// ── resolveEventTime ──────────────────────────────────────────────────────────

const NOW = 1786500000000; // fixed clock

test("resolveEventTime uses the close time when it is recent", () => {
  const closed = NOW - 2 * 24 * 3600 * 1000;
  const r = resolveEventTime(closed, NOW);
  assert.equal(r.eventTime, Math.floor(closed / 1000));
  assert.equal(r.tooOld, false);
});

test("resolveEventTime defaults to now when no close time is given", () => {
  const r = resolveEventTime(undefined, NOW);
  assert.equal(r.eventTime, Math.floor(NOW / 1000));
  assert.equal(r.tooOld, false);
});

// Was "resolveEventTime clamps a backfill older than Meta's 7-day limit".
// DATA-01: the time of a sale is never moved. An old sale keeps its own time
// and is marked too old, and the sender below then does not send it.
test("resolveEventTime keeps the true time of a sale older than 7 days and marks it too old", () => {
  const closed = NOW - 30 * 24 * 3600 * 1000;
  const r = resolveEventTime(closed, NOW);
  assert.equal(r.tooOld, true);
  assert.equal(r.eventTime, Math.floor(closed / 1000), "the sale's own time, not a time inside the window");
  assert.ok(Math.floor(NOW / 1000) - r.eventTime > MAX_EVENT_AGE_SECONDS);
});

test("resolveEventTime never returns a time later than the sale time", () => {
  const DAY = 24 * 3600 * 1000;
  for (const ageMs of [0, 60_000, DAY, 6 * DAY, 7 * DAY - 1000, 7 * DAY, 7 * DAY + 1000, 8 * DAY, 30 * DAY, 400 * DAY]) {
    const closed = NOW - ageMs;
    const r = resolveEventTime(closed, NOW);
    assert.ok(r.eventTime <= Math.floor(closed / 1000), `a sale ${ageMs} ms old was moved later`);
    assert.equal(r.eventTime, Math.floor(closed / 1000), `a sale ${ageMs} ms old keeps its own second`);
  }
});

test("resolveEventTime marks a sale too old just past 7 days, and not just before", () => {
  const WEEK = MAX_EVENT_AGE_SECONDS * 1000;
  assert.equal(resolveEventTime(NOW - WEEK + 60_000, NOW).tooOld, false);
  assert.equal(resolveEventTime(NOW - WEEK - 60_000, NOW).tooOld, true);
});

test("resolveEventTime never sends a future timestamp", () => {
  const r = resolveEventTime(NOW + 60_000, NOW);
  assert.equal(r.eventTime, Math.floor(NOW / 1000));
  assert.equal(r.tooOld, false);
});

// ── programEventId ────────────────────────────────────────────────────────────

test("programEventId is deterministic per lead so re-sends dedupe", () => {
  assert.equal(programEventId("lead_123"), "program_lead_123");
  assert.equal(programEventId("lead_123"), programEventId("lead_123"));
});

test("programEventId survives a missing seed", () => {
  assert.equal(programEventId(""), "program_unknown");
});

// ── The sender's own fence (DATA-01), tested both ways ───────────────────────
// Made-up lead. No request leaves this file: fetch is replaced, and it records
// what would have been posted. Nothing here calls Meta.

type Posted = {
  data: Array<{
    event_name: string; event_id: string; event_time: number; action_source: string;
    custom_data?: Record<string, unknown>; user_data?: Record<string, unknown>; event_source_url?: string;
  }>;
  test_event_code?: string;
};
const posted: Posted[] = [];
globalThis.fetch = (async (_url: string, init: { body: string }) => {
  posted.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const DAY_MS = 24 * 3600 * 1000;
const SALE = { seed: "lead_test_77", amount: 20000, name: "Asha Example", phone: "9000000001" };

test("a sale 8 days old is not sent", async () => {
  posted.length = 0;
  const real = globalThis.fetch;
  // A sender that throws if it is called at all.
  globalThis.fetch = (async () => {
    throw new Error("Meta was called for a sale older than 7 days");
  }) as unknown as typeof fetch;
  try {
    const r = await sendProgramConversion({ ...SALE, closedAtMs: NOW - 8 * DAY_MS }, NOW);
    assert.deepEqual(r, { skipped: "too_old" });
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(posted.length, 0, "nothing was posted");
});

test("a sale 6 days old is sent once with its true time and id program_<seed>", async () => {
  posted.length = 0;
  const closed = NOW - 6 * DAY_MS;
  const r = await sendProgramConversion({ ...SALE, closedAtMs: closed }, NOW);
  assert.ok(!("skipped" in r), "a sale inside 7 days is sent");
  assert.equal(r.success, true);
  assert.equal(r.eventId, "program_lead_test_77");
  assert.equal(r.eventTime, Math.floor(closed / 1000));
  assert.equal(r.timestampAdjusted, false);

  assert.equal(posted.length, 1, "exactly one request");
  assert.equal(posted[0].data.length, 1, "exactly one event in it");
  assert.ok(!("test_event_code" in posted[0]));
  const ev = posted[0].data[0];
  // The payload, field by field, is what it was before this change.
  assert.equal(ev.event_name, PROGRAM_EVENT_NAME);
  assert.equal(ev.event_name, "Purchase");
  assert.equal(ev.event_id, "program_lead_test_77");
  assert.equal(ev.event_time, Math.floor(closed / 1000), "her own time, not now and not a moved time");
  assert.equal(ev.action_source, "phone_call");
  assert.ok(!("event_source_url" in ev));
  assert.deepEqual(ev.custom_data, programCustomData({ value: 20000, currency: "INR", predictedLtv: 20000 }));
  assert.deepEqual(Object.keys(ev.custom_data ?? {}).sort(), ["content_category", "content_name", "currency", "num_items", "predicted_ltv", "value"]);
  assert.ok(ev.user_data && Object.keys(ev.user_data).length > 0, "who she is still travels, hashed");
});

test("a sale with no date is sent once, dated now, as before", async () => {
  posted.length = 0;
  const r = await sendProgramConversion(SALE, NOW);
  assert.ok(!("skipped" in r));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].data[0].event_id, "program_lead_test_77");
  assert.equal(posted[0].data[0].event_time, Math.floor(NOW / 1000));
});

// ── Her stored click ids on the sale (TRK-06, TRK-07) ────────────────────────
// The "FBC" and "FBP" columns (lib/click-ids). Present: used as stored. Absent
// or blank: the request is what it was before the columns existed.

const SALE_FBC = "fb.1.1765000000000.TESTclick0001";
const SALE_FBP = "fb.1.1765000000000.1234567890";
const LEAD_CREATED = NOW - 20 * DAY_MS;
const ROW = { ...SALE, fbclid: "TESTbareclick0002", visitorId: "visitor-test-0001", leadCreatedAtMs: LEAD_CREATED };
const userDataOf = (i = 0) => posted[i].data[0].user_data as Record<string, string>;

test("stored FBC is used as is", async () => {
  posted.length = 0;
  const r = await sendProgramConversion({ ...ROW, fbc: SALE_FBC }, NOW);
  assert.ok(!("skipped" in r));
  assert.equal(posted.length, 1);
  assert.equal(userDataOf().fbc, SALE_FBC, "the cookie her browser held, unchanged");
  assert.ok(!userDataOf().fbc.includes("TESTbareclick0002"), "the bare click id is not used beside it");
  assert.ok(r.matchKeys.includes("fbc"));
  assert.equal(posted[0].data[0].event_id, "program_lead_test_77", "the id is what it was");
});

test("no stored FBC → derived from FBclid and the lead's own time, never from now", async () => {
  posted.length = 0;
  for (const fbc of [undefined, "", "   "]) await sendProgramConversion({ ...ROW, fbc }, NOW);
  assert.equal(posted.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(userDataOf(i).fbc, `fb.1.${LEAD_CREATED}.TESTbareclick0002`);
    assert.ok(!userDataOf(i).fbc.includes(String(NOW)), "not the time of the sale");
    const stamp = Number(userDataOf(i).fbc.split(".")[2]);
    assert.ok(Math.abs(Date.now() - stamp) > DAY_MS, "and not the clock at the moment of sending");
  }
});

// TRK-07, the other way round from the test above: no lead time, no fbc. The
// sale itself is not held back, and its id and count are what they were.
test("a bare FBclid and no lead time → no fbc at all, and the sale is still sent once under program_<seed>", async () => {
  posted.length = 0;
  for (const leadCreatedAtMs of [undefined, 0, NaN]) {
    const r = await sendProgramConversion({ ...ROW, leadCreatedAtMs, fbc: "" }, NOW);
    assert.ok(!("skipped" in r), "the sale is sent");
    assert.equal(r.eventId, "program_lead_test_77");
    assert.ok(!r.matchKeys.includes("fbc"));
  }
  assert.equal(posted.length, 3, "one request per sale, none extra");
  for (let i = 0; i < 3; i++) {
    assert.equal(posted[i].data.length, 1, "one event in it");
    assert.equal(posted[i].data[0].event_name, "Purchase");
    assert.equal(posted[i].data[0].event_id, "program_lead_test_77", "the id is what it was");
    assert.equal("fbc" in userDataOf(i), false, "no fbc built from the clock");
    assert.deepEqual(Object.keys(userDataOf(i)).sort(), ["country", "external_id", "fn", "ln", "ph"], "nothing else is lost with it");
  }
});

test("a bare FBclid that does not fit Meta's format is dropped whole, never cut; the sale still goes", async () => {
  posted.length = 0;
  await sendProgramConversion({ ...ROW, fbclid: "T".repeat(500) }, NOW);
  await sendProgramConversion({ ...ROW, fbclid: "TESTbare click" }, NOW);
  assert.equal(posted.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.equal("fbc" in userDataOf(i), false);
    assert.equal(posted[i].data[0].event_id, "program_lead_test_77");
  }
});

test("a stored FBC that is not a Meta cookie value is never sent: the row falls back to its FBclid", async () => {
  posted.length = 0;
  await sendProgramConversion({ ...ROW, fbc: "IwAR-not-a-cookie" }, NOW);
  await sendProgramConversion({ ...ROW, fbc: "fb.1.notanumber.abc" }, NOW);
  for (let i = 0; i < 2; i++) assert.equal(userDataOf(i).fbc, `fb.1.${LEAD_CREATED}.TESTbareclick0002`);
});

test("fbp and external id are passed when the row has them", async () => {
  posted.length = 0;
  const r = await sendProgramConversion({ ...ROW, fbc: SALE_FBC, fbp: SALE_FBP }, NOW);
  assert.ok(!("skipped" in r));
  const ud = userDataOf();
  assert.equal(ud.fbp, SALE_FBP, "not hashed");
  assert.match(ud.external_id, /^[a-f0-9]{64}$/, "the visitor id, hashed");
  assert.deepEqual([...r.matchKeys].sort(), ["external_id", "fbc", "fbp", "fn", "ln", "ph"]);
  // A mangled FBP cell is dropped, and nothing else is lost with it.
  await sendProgramConversion({ ...ROW, fbc: SALE_FBC, fbp: "fb.1.12.x y" }, NOW);
  assert.equal("fbp" in userDataOf(1), false);
  assert.equal(userDataOf(1).fbc, SALE_FBC);
});

test("a row with no FBC and no FBP column is sent exactly as before", async () => {
  posted.length = 0;
  // As the caller passed it before the columns existed, then as sendWinOnce
  // passes it when the sheet has neither column ("" for both).
  await sendProgramConversion({ ...ROW, closedAtMs: NOW - DAY_MS }, NOW);
  await sendProgramConversion({ ...ROW, closedAtMs: NOW - DAY_MS, fbc: "", fbp: "" }, NOW);
  assert.equal(posted.length, 2);
  assert.deepEqual(posted[1], posted[0]);
  assert.deepEqual(Object.keys(userDataOf()).sort(), ["country", "external_id", "fbc", "fn", "ln", "ph"]);
  assert.equal("fbp" in userDataOf(), false);
  // And a row with no click id at all carries no fbc of any kind.
  await sendProgramConversion({ ...SALE, fbc: "", fbp: "" }, NOW);
  assert.deepEqual(Object.keys(userDataOf(2)).sort(), ["country", "fn", "ln", "ph"]);
});
