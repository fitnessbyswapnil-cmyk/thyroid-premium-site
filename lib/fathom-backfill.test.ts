/**
 * lib/fathom-backfill: the catch-up pull with fake Fathom, Cal.com and Calls
 * data. The dry run lists the right calls and touches nothing; the live run
 * writes each row and hands CallHeld to the real sender (lib/call-held) with
 * a fake wire, so its own rules decide: inside seven days is sent, older is
 * attendance only, the owner's test and a no-show are not sent.
 *
 * Made-up people only; the owner's test identity is the phone in OWNER_TEST_PHONES.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FathomMeeting } from "./fathom.ts";
import type { CallFields } from "./crm-calls.ts";
import type { BackfillDeps, BackfillBooking } from "./fathom-backfill.ts";

process.env.OWNER_TEST_PHONES = "9999900009";
delete process.env.META_TEST_EVENT_CODE;

const { runFathomBackfill, LIVE_BATCH, DRY_BATCH } = await import("./fathom-backfill.ts");
const { sendCallHeld, planCallHeld } = await import("./call-held.ts");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-12T06:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const say = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const HELD = [`[00:00:05] Swapnil: ${say(60)}`, `[00:02:00] Guest: ${say(80)}`, `[00:55:00] Swapnil: ${say(20)}`].join("\n");
const NO_SHOW = [`[00:00:05] Swapnil: hello can you hear me`, `[00:08:00] Swapnil: ${say(30)}`].join("\n");

const meeting = (id: string, email: string, startedAt: number, transcript = ""): FathomMeeting => ({
  recordingId: id,
  title: `Consultation ${id}`,
  startedAt: iso(startedAt),
  url: `https://fathom.example/calls/${id}`,
  emails: [email, "coach@example.com"],
  transcript,
});

const booking = (uid: string, name: string, phone: string, startMs: number): BackfillBooking => ({
  uid,
  name,
  email: `${phone}@example.com`,
  phone,
  startIso: iso(startMs),
});

// Newest first, as Fathom lists them.
const T_RECENT = NOW - 2 * DAY;
const T_NOSHOW = NOW - 3 * DAY;
const T_OWNER = NOW - 4 * DAY;
const T_OLD = Date.parse("2026-09-20T10:00:00.000Z");
const T_DONE = Date.parse("2026-09-18T10:00:00.000Z");
const T_STRANGER = Date.parse("2026-09-16T10:00:00.000Z");

const MEETINGS: FathomMeeting[] = [
  meeting("rec_recent", "9999900001@example.com", T_RECENT),
  meeting("rec_noshow", "9999900002@example.com", T_NOSHOW),
  meeting("rec_owner", "9999900009@example.com", T_OWNER),
  meeting("rec_old", "9999900003@example.com", T_OLD, HELD), // transcript inline: no fetch
  meeting("rec_done", "9999900004@example.com", T_DONE),
  meeting("rec_stranger", "stranger@example.com", T_STRANGER),
];

const BOOKINGS: BackfillBooking[] = [
  booking("uid_recent", "Test Lead", "9999900001", T_RECENT),
  booking("uid_noshow", "Test Lead Two", "9999900002", T_NOSHOW),
  booking("uid_owner", "Test Owner", "9999900009", T_OWNER),
  booking("uid_old", "Test Lead Three", "9999900003", T_OLD),
  booking("uid_done", "Test Lead Four", "9999900004", T_DONE),
];

const TRANSCRIPTS: Record<string, string> = { rec_recent: HELD, rec_noshow: NO_SHOW, rec_owner: HELD, rec_done: HELD };

type Wire = { name: string; eventId: string; testCode?: string };
type Who = { phone?: string; email?: string };
const SIGNALS = { fbc: "fb.1.1765000000000.TESTclick0001", fbp: "fb.1.1765000000000.1234567890", externalId: "visitor-test-0001" };

function fakes(over: Partial<BackfillDeps> = {}) {
  const seen = { transcripts: [] as string[], writes: [] as CallFields[], wire: [] as Wire[], lookups: [] as Who[], userData: [] as Record<string, string>[] };
  const deps: BackfillDeps = {
    listMeetings: async () => MEETINGS,
    listBookings: async () => ({ bookings: BOOKINGS, error: "" }),
    recordedUids: async () => ["uid_done"],
    fetchTranscript: async (id) => {
      seen.transcripts.push(id);
      return TRANSCRIPTS[id] ?? "";
    },
    writeCall: async (fields) => {
      seen.writes.push(fields);
      return { action: "append" };
    },
    // The real sender, with the Meta request replaced.
    sendCallHeld: (input) =>
      sendCallHeld(input, {
        now: () => NOW,
        testCodeEnv: undefined,
        send: (async (name: string, opts: { eventId: string; testCode?: string; userData: Record<string, string> }) => {
          seen.wire.push({ name, eventId: opts.eventId, testCode: opts.testCode });
          seen.userData.push(opts.userData);
          return { success: true };
        }) as never,
      }),
    previewCallHeld: (input) => planCallHeld(input, NOW, undefined),
    readSignals: async (who) => {
      seen.lookups.push(who);
      return SIGNALS;
    },
    now: () => NOW,
    ...over,
  };
  return { deps, seen };
}

test("DRY RUN lists the right calls: per recording, what would be written and whether CallHeld would go", async () => {
  const { deps, seen } = fakes();
  const { summary, results } = await runFathomBackfill({ limit: DRY_BATCH, force: false, live: false }, deps);
  const by = Object.fromEntries(results.map((r) => [r.recordingId, r]));

  assert.deepEqual(
    { status: by.rec_recent.status, uid: by.rec_recent.uid, attended: by.rec_recent.attended, callHeld: by.rec_recent.callHeld },
    { status: "would_write", uid: "uid_recent", attended: true, callHeld: "would_send" },
    "attended, two days ago: CallHeld would go",
  );
  assert.deepEqual([by.rec_noshow.status, by.rec_noshow.attended, by.rec_noshow.callHeld], ["would_write", false, "not_attended"]);
  assert.deepEqual([by.rec_owner.status, by.rec_owner.callHeld], ["would_write", "owner_test"]);
  assert.deepEqual([by.rec_old.status, by.rec_old.attended, by.rec_old.callHeld], ["would_write", true, "too_old"], "September: attendance only");
  assert.deepEqual([by.rec_done.status, by.rec_done.detail], ["skipped", "already in Calls"]);
  assert.equal(by.rec_stranger.status, "no_match");

  assert.deepEqual(summary, {
    live: false,
    meetingsSeen: 6,
    processed: 4,
    remaining: 0,
    written: 4,
    attended: 3,
    notAttended: 1,
    callHeldSent: 1,
    callHeldTooOld: 1,
    noMatch: 1,
    errors: 0,
    bookingsError: "",
  });
  // Nothing written, nothing sent; the inline transcript was not fetched again.
  assert.equal(seen.writes.length, 0);
  assert.equal(seen.wire.length, 0);
  assert.deepEqual(seen.lookups, [], "and her stored signals were not looked up");
  assert.deepEqual(seen.transcripts, ["rec_recent", "rec_noshow", "rec_owner"]);
});

test("DRY RUN with a small limit: the rest are listed as remaining, with their booking, and not fetched", async () => {
  const { deps, seen } = fakes();
  const { summary, results } = await runFathomBackfill({ limit: 1, force: false, live: false }, deps);
  assert.equal(summary.processed, 1);
  assert.equal(summary.remaining, 3);
  assert.deepEqual(
    results.filter((r) => r.status === "remaining").map((r) => [r.uid, r.occurredAt]),
    [["uid_noshow", iso(T_NOSHOW)], ["uid_owner", iso(T_OWNER)], ["uid_old", iso(T_OLD)]],
  );
  assert.deepEqual(seen.transcripts, ["rec_recent"]);
});

test("LIVE: two per run; each row is written and CallHeld goes through the one sender under call_<uid>", async () => {
  const { deps, seen } = fakes();
  const { summary, results } = await runFathomBackfill({ limit: 50, force: false, live: true }, deps);
  assert.equal(LIVE_BATCH, 2);
  assert.equal(summary.processed, 2, "the live batch is capped whatever the limit asks");
  assert.equal(summary.remaining, 2);
  assert.deepEqual(
    results.filter((r) => r.status === "written").map((r) => [r.uid, r.callHeld]),
    [["uid_recent", "sent"], ["uid_noshow", "not_attended"]],
  );
  assert.deepEqual(seen.wire, [{ name: "CallHeld", eventId: "call_uid_recent", testCode: undefined }]);
  assert.deepEqual(
    seen.writes.map((f) => [f.bookingUid, f.attended, f.occurredAt, f.phone]),
    [["uid_recent", "Y", iso(T_RECENT), "9999900001"], ["uid_noshow", "N", iso(T_NOSHOW), "9999900002"]],
  );
});

test("LIVE: a September call is written as attendance only, and the owner's test is written but never sent", async () => {
  const { deps, seen } = fakes({ recordedUids: async () => ["uid_done", "uid_recent", "uid_noshow"] });
  const { results } = await runFathomBackfill({ limit: 2, force: false, live: true }, deps);
  assert.deepEqual(
    results.filter((r) => r.status === "written").map((r) => [r.uid, r.attended, r.callHeld]),
    [["uid_owner", true, "owner_test"], ["uid_old", true, "too_old"]],
  );
  assert.equal(seen.writes.length, 2, "both rows written");
  assert.equal(seen.wire.length, 0, "nothing reached Meta");
  assert.deepEqual(seen.lookups, [], "so nothing was looked up");
});

test("LIVE: her stored fbc, fbp and visitor id go with the event, looked up by her booking's phone and email, only for the one that goes", async () => {
  const { deps, seen } = fakes();
  await runFathomBackfill({ limit: 2, force: false, live: true }, deps);
  assert.deepEqual(seen.lookups, [{ phone: "9999900001", email: "9999900001@example.com" }]);
  assert.equal(seen.userData.length, 1);
  assert.deepEqual([seen.userData[0].fbc, seen.userData[0].fbp], [SIGNALS.fbc, SIGNALS.fbp]);
  assert.match(seen.userData[0].external_id, /^[a-f0-9]{64}$/, "the visitor id, hashed");
});

test("LIVE: a lookup that fails does not stop the event", async () => {
  const { deps, seen } = fakes({ readSignals: async () => { throw new Error("sheets down"); } });
  const { summary } = await runFathomBackfill({ limit: 1, force: false, live: true }, deps);
  assert.equal(summary.callHeldSent, 1);
  assert.deepEqual(Object.keys(seen.userData[0]).sort(), ["country", "em", "fn", "ph"]);
});

test("LIVE: a row he marked Reviewed is left alone and gets no CallHeld; a failure on one recording does not stop the next", async () => {
  const { deps, seen } = fakes({
    writeCall: async (fields) => {
      seen.writes.push(fields);
      return { action: "skip", skipReason: "reviewed by coach" };
    },
    fetchTranscript: async (id) => {
      if (id === "rec_recent") throw new Error("fathom_500: try later");
      return TRANSCRIPTS[id] ?? "";
    },
  });
  const { summary, results } = await runFathomBackfill({ limit: 2, force: false, live: true }, deps);
  const by = Object.fromEntries(results.map((r) => [r.recordingId, r]));
  assert.deepEqual([by.rec_recent.status, by.rec_recent.detail], ["error", "fathom_500: try later"]);
  assert.deepEqual([by.rec_noshow.status, by.rec_noshow.callHeld, by.rec_noshow.detail], ["skipped", undefined, "reviewed by coach"]);
  assert.equal(summary.errors, 1);
  assert.equal(seen.wire.length, 0);
});

test("force re-processes a call already in Calls; a short Cal.com list is reported, not hidden", async () => {
  const { deps } = fakes({ listBookings: async () => ({ bookings: BOOKINGS, error: "cal.com timed out after 25s" }) });
  const { summary, results } = await runFathomBackfill({ limit: DRY_BATCH, force: true, live: false }, deps);
  assert.equal(results.find((r) => r.recordingId === "rec_done")?.status, "would_write");
  assert.equal(summary.bookingsError, "cal.com timed out after 25s");
});

test("a recording with no transcript is reported and written nowhere", async () => {
  const { deps, seen } = fakes({ fetchTranscript: async () => "" });
  const { results } = await runFathomBackfill({ limit: 1, force: false, live: true }, deps);
  assert.equal(results[0].status, "no_transcript");
  assert.equal(seen.writes.length, 0);
});
