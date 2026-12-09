import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  verifyFathomSignature,
  pick,
  collectEmails,
  normaliseTranscript,
  normaliseMeeting,
  matchBooking,
  type BookingCandidate,
} from "./fathom.ts";
import { refusalStatus } from "./webhook-gate.ts";

// A Standard Webhooks secret: "whsec_" + base64 of 32 random bytes. The HMAC
// key is the DECODED bytes, never the string — signing with the string is the
// bug these tests exist to keep out.
const KEY = crypto.randomBytes(32);
const SECRET = `whsec_${KEY.toString("base64")}`;
const sign = (id: string, ts: string, body: string) =>
  crypto.createHmac("sha256", KEY).update(`${id}.${ts}.${body}`, "utf8").digest("base64");
// `now` (ms) for a delivery stamped `ts` (s) that arrived on time.
const at = (ts: string) => Number(ts) * 1000;

// A made-up Standard Webhooks delivery. The secret is "whsec_" + base64 of
// thirty-two letter a's: an obvious fake, built here so no key-shaped text sits
// in the file. The expected signature was worked out once with openssl
// (HMAC-SHA256 keyed with the DECODED thirty-two bytes), not with this repo's
// code, so it pins the key derivation from outside this file's own reading of
// the spec. It is kept as hex and turned into base64 below.
const SPEC = {
  secret: `whsec_${Buffer.alloc(32, "a").toString("base64")}`,
  id: "msg_test_1",
  timestamp: "1614265330",
  body: '{"test": 2432232314}',
  signature: `v1,${Buffer.from("04f932bbefe884abca4698b05b60bb4f18694cd52de469605925787b20295522", "hex").toString("base64")}`,
};

test("a Standard Webhooks delivery signed outside this code verifies (the key is the base64-decoded secret)", () => {
  const { secret, id, timestamp, body, signature } = SPEC;
  assert.equal(verifyFathomSignature(body, { id, timestamp, signature }, secret, at(timestamp)), "valid");
});

test("the same vector arriving six minutes late is refused (replay window ±5 min)", () => {
  const { secret, id, timestamp, body, signature } = SPEC;
  assert.equal(verifyFathomSignature(body, { id, timestamp, signature }, secret, at(timestamp) + 6 * 60_000), "mismatch");
  assert.equal(verifyFathomSignature(body, { id, timestamp, signature }, secret, at(timestamp) - 6 * 60_000), "mismatch");
  assert.equal(verifyFathomSignature(body, { id, timestamp, signature }, secret, at(timestamp) + 4 * 60_000), "valid");
});

test("signing with the raw 'whsec_' string, as the old code did, is a mismatch", () => {
  const { secret, id, timestamp, body } = SPEC;
  const rawKeySig = crypto.createHmac("sha256", secret).update(`${id}.${timestamp}.${body}`, "utf8").digest("base64");
  assert.equal(verifyFathomSignature(body, { id, timestamp, signature: `v1,${rawKeySig}` }, secret, at(timestamp)), "mismatch");
});

test("a non-numeric timestamp is a mismatch", () => {
  const body = "{}";
  assert.equal(verifyFathomSignature(body, { id: "m", timestamp: "soon", signature: sign("m", "soon", body) }, SECRET, Date.now()), "mismatch");
});

test("signature verifies over id.timestamp.rawBody", () => {
  const body = JSON.stringify({ a: 1 });
  const sig = sign("msg_1", "1788000000", body);
  assert.equal(
    verifyFathomSignature(body, { id: "msg_1", timestamp: "1788000000", signature: sig }, SECRET, at("1788000000")),
    "valid",
  );
});

test("a tampered body fails, and the raw bytes matter", () => {
  const body = JSON.stringify({ a: 1 });
  const sig = sign("msg_1", "1788000000", body);
  // Re-serialised JSON changes whitespace/key order → different HMAC. This is
  // why the route must sign req.text(), never JSON.stringify(JSON.parse(body)).
  const reserialised = JSON.stringify(JSON.parse(body) as object, null, 2);
  assert.equal(
    verifyFathomSignature(reserialised, { id: "msg_1", timestamp: "1788000000", signature: sig }, SECRET, at("1788000000")),
    "mismatch",
  );
});

test("versioned 'v1,<sig>' entries are accepted, and any one may match", () => {
  const body = "{}";
  const good = sign("m", "1", body);
  const header = `v1,${crypto.randomBytes(32).toString("base64")} v1,${good}`;
  assert.equal(verifyFathomSignature(body, { id: "m", timestamp: "1", signature: header }, SECRET, at("1")), "valid");
});

test("missing headers are a mismatch; missing secret is unconfigured", () => {
  assert.equal(verifyFathomSignature("{}", { id: "", timestamp: "", signature: "" }, SECRET), "mismatch");
  assert.equal(verifyFathomSignature("{}", { id: "a", timestamp: "1", signature: "x" }, undefined), "unconfigured");
});

// WP-B3 (WA-07), both ways: what the route answers for each verdict.
test("no FATHOM_WEBHOOK_SECRET is refused with 503, whatever the headers say", () => {
  const body = '{"recording_id":123}';
  const signed = { id: "msg_1", timestamp: "1788000000", signature: `v1,${sign("msg_1", "1788000000", body)}` };
  // "", white space and a bare "whsec_" all decode to an empty key: nothing to check with.
  for (const secret of ["", "   ", "whsec_"]) {
    const verdict = verifyFathomSignature(body, signed, secret, at("1788000000"));
    assert.equal(verdict, "unconfigured", JSON.stringify(secret));
    assert.equal(refusalStatus(verdict), 503);
  }
  assert.equal(refusalStatus(verifyFathomSignature(body, { id: "", timestamp: "", signature: "" }, "", at("1788000000"))), 503);
});

test("with the secret set, a correctly signed Fathom delivery goes on (0) and a wrong one is refused with 401", () => {
  const body = '{"recording_id":123}';
  const good = { id: "msg_1", timestamp: "1788000000", signature: `v1,${sign("msg_1", "1788000000", body)}` };
  assert.equal(refusalStatus(verifyFathomSignature(body, good, SECRET, at("1788000000"))), 0);
  assert.equal(refusalStatus(verifyFathomSignature(body.replace("123", "124"), good, SECRET, at("1788000000"))), 401);
  assert.equal(refusalStatus(verifyFathomSignature(body, { ...good, signature: "" }, SECRET, at("1788000000"))), 401);
});

test("a wrong-length signature does not throw (timingSafeEqual would)", () => {
  assert.equal(verifyFathomSignature("{}", { id: "m", timestamp: "1", signature: "short" }, SECRET, at("1")), "mismatch");
});

test("pick walks dotted paths and falls through empties", () => {
  const o = { a: { b: "" }, c: { d: "found" }, n: 42 };
  assert.equal(pick(o, ["a.b", "c.d"]), "found");
  assert.equal(pick(o, ["n"]), "42");
  assert.equal(pick(o, ["missing.path"]), "");
});

test("collectEmails finds addresses at any depth, deduped and lowercased", () => {
  const payload = {
    invitees: [{ email: "Heena@Example.com" }, { email: "coach@site.in" }],
    nested: { deep: { note: "cc Heena@example.com again" } },
  };
  const found = collectEmails(payload).sort();
  assert.deepEqual(found, ["coach@site.in", "heena@example.com"]);
});

test("transcripts normalise from plain text and from segment objects", () => {
  assert.equal(normaliseTranscript("  hello  "), "hello");

  const segs = [
    { speaker: "Swapnil", text: "So the investment is 30,000.", timestamp: "1:11:02" },
    { speaker_name: "Heena", transcript: "Okay." },
    { text: "no speaker line" },
  ];
  const out = normaliseTranscript(segs);
  assert.match(out, /\[1:11:02\] Swapnil: So the investment is 30,000\./);
  assert.match(out, /Heena: Okay\./);
  assert.match(out, /^no speaker line$/m);
});

test("normaliseMeeting tolerates different envelope shapes", () => {
  const a = normaliseMeeting({ meeting: { recording_id: "r1", title: "Call", started_at: "2026-08-30T10:00:00Z" } });
  assert.equal(a.recordingId, "r1");
  assert.equal(a.title, "Call");

  const b = normaliseMeeting({ data: { id: "r2", topic: "Strategy", start_time: "2026-08-30T11:00:00Z" } });
  assert.equal(b.recordingId, "r2");
  assert.equal(b.title, "Strategy");
});

const bookings: BookingCandidate[] = [
  { uid: "u_heena", email: "heena@example.com", name: "Heena", startIso: "2026-08-30T16:30:00Z" },
  { uid: "u_other", email: "other@example.com", name: "Other", startIso: "2026-08-30T16:35:00Z" },
];

test("email match beats time proximity", () => {
  // The other booking starts closer to the recording, but the email is decisive.
  const m = { emails: ["heena@example.com"], startedAt: "2026-08-30T16:34:00Z" };
  assert.equal(matchBooking(m, bookings)?.uid, "u_heena");
});

test("with no email, the nearest booking inside the window wins", () => {
  const m = { emails: [], startedAt: "2026-08-30T16:36:00Z" };
  assert.equal(matchBooking(m, bookings)?.uid, "u_other");
});

test("nothing matches outside the window rather than guessing wildly", () => {
  const m = { emails: [], startedAt: "2026-09-05T16:30:00Z" };
  assert.equal(matchBooking(m, bookings), null);
});

test("an unparseable recording time with no email match yields null", () => {
  assert.equal(matchBooking({ emails: [], startedAt: "not-a-date" }, bookings), null);
});
