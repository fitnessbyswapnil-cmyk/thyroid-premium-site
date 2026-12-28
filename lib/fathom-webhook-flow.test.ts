/**
 * A signed Fathom delivery for the owner's test call, end to end through the
 * pieces /api/fathom-webhook runs, in its order: the signature check, the
 * payload, the booking list with the owner filter lib/cal-bookings applies,
 * the match, the Calls row (transcriptCallRecord) and the one CallHeld sender
 * (lib/call-held) with the Meta request faked. Nothing goes over the network.
 * The route and lib/cal-bookings cannot load under the test runner (the "@/"
 * alias, an import without its extension); the last two tests pin that they
 * run these same pieces.
 *
 * Made-up identities only: the owner's test is "Test Owner", phone
 * 9999900009 (OWNER_TEST_PHONES), owner@example.com.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

process.env.OWNER_TEST_PHONES = "9999900009";
delete process.env.OWNER_TEST_EMAILS;
delete process.env.META_TEST_EVENT_CODE;

const NOW = Date.parse("2026-12-12T06:00:00.000Z");
const SLOT = NOW - 2 * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** Any request at all fails the test: nothing here may reach a live service. */
const calls: string[] = [];
globalThis.fetch = (async (url: string) => {
  calls.push(String(url));
  throw new Error(`unexpected request to ${url}`);
}) as unknown as typeof fetch;

const { verifyFathomSignature, normaliseMeeting, matchBooking, transcriptCallRecord } = await import("./fathom.ts");
const { refusalStatus } = await import("./webhook-gate.ts");
const { isOwnerTest } = await import("./owner-filter.ts");
const { sendCallHeld } = await import("./call-held.ts");

beforeEach(() => {
  calls.length = 0;
  delete process.env.OWNER_TEST_EMAILS;
});

type Booking = { uid: string; email: string; name: string; phone: string; startIso: string };

/** The booking list as lib/cal-bookings fetchBookings returns it: his own tests dropped by name or email. */
const bookingsRead = (all: Booking[]) => all.filter((b) => !isOwnerTest({ name: b.name, email: b.email }));

// A Standard Webhooks secret built here from thirty-two letter b's: an obvious fake.
const KEY = Buffer.alloc(32, "b");
const SECRET = `whsec_${KEY.toString("base64")}`;
const sign = (id: string, ts: string, body: string) =>
  `v1,${crypto.createHmac("sha256", KEY).update(`${id}.${ts}.${body}`, "utf8").digest("base64")}`;

const say = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

/** Fathom's new-meeting-content-ready body for the owner's test call, transcript included. */
const BODY = JSON.stringify({
  recording_id: 900001,
  title: "Free consultation (test)",
  url: "https://fathom.example/calls/900001",
  scheduled_start_time: iso(SLOT),
  recorded_by: { name: "Coach", email: "coach@example.com" },
  calendar_invitees: [{ name: "Test Owner", email: "owner@example.com", is_external: true }],
  transcript: [
    { speaker: { display_name: "Swapnil" }, text: say(60), timestamp: "00:00:05" },
    { speaker: { display_name: "Test Owner" }, text: say(80), timestamp: "00:01:30" },
    { speaker: { display_name: "Swapnil" }, text: say(20), timestamp: "00:30:00" },
  ],
});

const OWNER_BOOKING: Booking = {
  uid: "TESTuidOwnerCall",
  email: "owner@example.com",
  name: "Test Owner",
  phone: "+919999900009",
  startIso: iso(SLOT),
};

type Sent = { name: string; eventId: string; eventTime: number; actionSource: string; testCode?: string };

/** What the route does after the delivery is accepted, with Meta's request replaced. */
async function deliver(body: string, headers: { id: string; timestamp: string; signature: string }, testCodeEnv?: string, calBookings: Booking[] = [OWNER_BOOKING]) {
  const sig = verifyFathomSignature(body, headers, SECRET, NOW);
  const status = refusalStatus(sig);
  const sent: Sent[] = [];
  if (status !== 0) return { status, sent, match: null };

  const meeting = normaliseMeeting(JSON.parse(body));
  const bookings = bookingsRead(calBookings);
  const match = matchBooking(
    meeting,
    bookings.map((b) => ({ uid: b.uid, email: b.email, name: b.name, startIso: b.startIso })),
  );
  if (!match) return { status, sent, match };
  const booking = bookings.find((b) => b.uid === match.uid);
  const { attended, fields } = transcriptCallRecord({
    match,
    booking,
    transcript: meeting.transcript,
    occurredAt: meeting.startedAt || "",
    fathomUrl: meeting.url,
    writtenAt: iso(NOW),
  });
  const out = await sendCallHeld(
    { attended, bookingUid: match.uid, occurredAt: fields.occurredAt ?? "", name: fields.name ?? "", email: fields.email ?? "", phone: fields.phone ?? "" },
    {
      now: () => NOW,
      testCodeEnv,
      send: (async (name: string, o: { eventId: string; eventTime: number; actionSource: string; testCode?: string }) => {
        sent.push({ name, eventId: o.eventId, eventTime: o.eventTime, actionSource: o.actionSource, testCode: o.testCode });
        return { success: true };
      }) as never,
    },
  );
  return { status, sent, match, attended, fields, plan: out.plan };
}

const signed = (body: string) => {
  const ts = String(Math.floor(NOW / 1000));
  return { id: "msg_test_owner_1", timestamp: ts, signature: sign("msg_test_owner_1", ts, body) };
};

test("a signed delivery of the owner's test call → CallHeld through the one sender, as a Test Events event, call_<uid>", async () => {
  const r = await deliver(BODY, signed(BODY), "TEST12345");
  assert.equal(r.status, 0, "accepted");
  assert.equal(r.match?.uid, "TESTuidOwnerCall", "matched to its booking by email");
  assert.equal(r.attended, true, "two people talked");
  assert.equal(r.fields?.attended, "Y");
  assert.equal(r.fields?.phone, "+919999900009");
  assert.deepEqual(r.sent, [
    { name: "CallHeld", eventId: "call_TESTuidOwnerCall", eventTime: Math.floor(SLOT / 1000), actionSource: "phone_call", testCode: "TEST12345" },
  ]);
  assert.equal(calls.length, 0, "nothing went over the network");
});

test("the same delivery with no Test Events code on the worker: the owner's test is not sent at all", async () => {
  const r = await deliver(BODY, signed(BODY), undefined);
  assert.equal(r.attended, true);
  assert.deepEqual(r.plan, { send: false, reason: "owner_test" });
  assert.deepEqual(r.sent, []);
});

test("a tampered body or a wrong secret is refused with 401 before anything is read or sent", async () => {
  const headers = signed(BODY);
  const tampered = await deliver(BODY.replace("900001", "900002"), headers, "TEST12345");
  assert.equal(tampered.status, 401);
  const wrong = await deliver(BODY, { ...headers, signature: sign("msg_test_owner_1", headers.timestamp, `${BODY} `) }, "TEST12345");
  assert.equal(wrong.status, 401);
  assert.equal(tampered.match, null, "nothing was matched");
  assert.deepEqual([...tampered.sent, ...wrong.sent], []);
});

test("the owner's test must be marked by PHONE only: marked by email, the booking read drops it and nothing matches", async () => {
  process.env.OWNER_TEST_EMAILS = "owner@example.com";
  const r = await deliver(BODY, signed(BODY), "TEST12345");
  assert.equal(r.match, null);
  assert.deepEqual(r.sent, []);
});

test("lib/cal-bookings fetchBookings drops his own tests by name or email, as bookingsRead above does", () => {
  const src = readFileSync(join(import.meta.dirname, "cal-bookings.ts"), "utf8");
  const body = src.slice(src.indexOf("export async function fetchBookings"), src.indexOf("export async function fetchAllBookings"));
  assert.match(body, /if \(isOwnerTest\(\{ name: rec\.name, email: rec\.email \}\)\) \{\s*ownerTests\+\+;\s*continue;\s*\}/);
});

test("the route runs these same pieces, in this order, and hands CallHeld exactly these fields", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app/api/fathom-webhook/route.ts"), "utf8");
  const order = [
    "verifyFathomSignature(rawBody, headers)",
    "normaliseMeeting(payload)",
    "fetchBookings(50)",
    "matchBooking(meeting, candidates)",
    "transcriptCallRecord({",
    "let attended = record.attended;",
    "let fields: CallFields = record.fields;",
    "writeCall(fields)",
    "recordFathomIngest(Date.now())",
    "await sendCallHeld({",
    "attended,",
    "bookingUid: match.uid,",
    'occurredAt: fields.occurredAt ?? "",',
    'name: fields.name ?? "",',
    'email: fields.email ?? "",',
    'phone: fields.phone ?? "",',
    "signals: () => storedSignals({ phone: fields.phone, email: fields.email }),",
  ];
  let at = -1;
  for (const piece of order) {
    const next = src.indexOf(piece, at + 1);
    assert.ok(next > at, `${piece} comes next in the route`);
    at = next;
  }
  assert.match(src, /occurredAt: meeting\.startedAt \|\| "",/, "the call's time is Fathom's, as before");
});
