/**
 * CallHeld from the CRM's "she attended" tap (lib/call-held.ts).
 *
 * Fathom recording has been off since 1-Oct-2026, so the CRM tap is now how
 * Meta learns a booked woman showed up. Every test here is a way that event
 * could go out when it should not, go out twice, carry what it must not, or
 * break the outcome it rides on.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callHeldEventId, planCallHeld, sendCallHeld, type CallHeldInput } from "./call-held.ts";
import type { CAPIResult } from "./server-tracking.ts";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const DAY = 24 * 3600_000;
const WOMAN: CallHeldInput = {
  attended: true,
  bookingUid: "rwmrKxPqbTZpfry6KKoYmW",
  name: "Meera Sharma",
  email: "meera@example.com",
  phone: "9876543210",
  occurredAt: new Date(NOW - 2 * 3600_000).toISOString(),
};
const OWNER_PHONE = "7987880954"; // lib/owner-filter BUILT_IN_OWNER_PHONES

type Sent = { name: string; opts: Record<string, unknown> };
function recorder(result: CAPIResult = { success: true, events_received: 1 }) {
  const sent: Sent[] = [];
  const send = (async (name: string, opts: Record<string, unknown>) => {
    sent.push({ name, opts });
    return result;
  }) as unknown as NonNullable<Parameters<typeof sendCallHeld>[1]>["send"];
  return { sent, send };
}

// ── The plan ─────────────────────────────────────────────────────────────────

test("an attended call is sent as call_<booking uid>, at the call's own time", () => {
  const p = planCallHeld(WOMAN, NOW, undefined);
  assert.equal(p.send, true);
  if (!p.send) return;
  assert.equal(p.eventId, "call_rwmrKxPqbTZpfry6KKoYmW");
  assert.equal(p.eventTime, Math.floor((NOW - 2 * 3600_000) / 1000));
  assert.equal(p.testCode, undefined, "a real woman is never a test event");
});

test("a no-show sends nothing", () => {
  assert.deepEqual(planCallHeld({ ...WOMAN, attended: false }, NOW), { send: false, reason: "not_attended" });
});

test("no booking uid, or no email and no phone: nothing is sent", () => {
  assert.deepEqual(planCallHeld({ ...WOMAN, bookingUid: "  " }, NOW), { send: false, reason: "no_booking_uid" });
  assert.deepEqual(planCallHeld({ ...WOMAN, email: "", phone: "" }, NOW), { send: false, reason: "no_identity" });
  assert.equal(planCallHeld({ ...WOMAN, email: "" }, NOW).send, true, "a phone alone is enough");
});

test("the owner's own test call: held back without a code, a Test Events event with one", () => {
  const owner = { ...WOMAN, name: "Swapnil Test", email: "", phone: OWNER_PHONE };
  assert.deepEqual(planCallHeld(owner, NOW, undefined), { send: false, reason: "owner_test" });
  const withCode = planCallHeld(owner, NOW, "TEST12345");
  assert.equal(withCode.send, true);
  if (withCode.send) assert.equal(withCode.testCode, "TEST12345");
  // A real woman never takes the code, even when it is set on the worker.
  const real = planCallHeld(WOMAN, NOW, "TEST12345");
  assert.equal(real.send && real.testCode, undefined);
});

test("a call marked more than ~7 days late is skipped, not sent to fail at Meta", () => {
  assert.deepEqual(planCallHeld({ ...WOMAN, occurredAt: new Date(NOW - 8 * DAY).toISOString() }, NOW), {
    send: false,
    reason: "too_old",
  });
  assert.equal(planCallHeld({ ...WOMAN, occurredAt: new Date(NOW - 5 * DAY).toISOString() }, NOW).send, true);
});

// DATA-01: marking attendance on an old call is safe. The two cases, named.
test("attended, call 8 days ago: send false, reason too_old", () => {
  const p = planCallHeld({ ...WOMAN, attended: true, occurredAt: new Date(NOW - 8 * DAY).toISOString() }, NOW);
  assert.deepEqual(p, { send: false, reason: "too_old" });
});

test("attended, call 6 days ago: send true, id call_<uid>", () => {
  const p = planCallHeld({ ...WOMAN, attended: true, occurredAt: new Date(NOW - 6 * DAY).toISOString() }, NOW);
  assert.equal(p.send, true);
  if (!p.send) return;
  assert.equal(p.eventId, `call_${WOMAN.bookingUid}`);
  assert.equal(p.eventTime, Math.floor((NOW - 6 * DAY) / 1000), "the call's own time");
});

test("a blank, unreadable or future call time is sent as now", () => {
  for (const occurredAt of ["", "not a date", new Date(NOW + 3 * DAY).toISOString()]) {
    const p = planCallHeld({ ...WOMAN, occurredAt }, NOW);
    assert.equal(p.send && p.eventTime, Math.floor(NOW / 1000), occurredAt || "(blank)");
  }
});

// ── The send ─────────────────────────────────────────────────────────────────

/** The desk holds no Test Events code. */
const noCode = async () => undefined;

test("sends exactly one CallHeld, phone_call, with only match keys and no custom data", async () => {
  const { sent, send } = recorder();
  const out = await sendCallHeld(WOMAN, { send, now: () => NOW, readTestCode: noCode });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].name, "CallHeld");
  assert.equal(sent[0].opts.eventId, "call_rwmrKxPqbTZpfry6KKoYmW");
  assert.equal(sent[0].opts.actionSource, "phone_call");
  assert.equal(sent[0].opts.customData, undefined, "no answers, score, city or notes");
  assert.equal(sent[0].opts.testCode, undefined);
  const ud = sent[0].opts.userData as Record<string, unknown>;
  assert.deepEqual(Object.keys(ud).sort(), ["country", "em", "fn", "ph"]);
  for (const k of ["em", "fn", "ph", "country"]) assert.match(String(ud[k]), /^[a-f0-9]{64}$/, `${k} is hashed`);
  assert.equal(out.result?.success, true);
});

test("a no-show or an owner test without a code never reaches the sender", async () => {
  const { sent, send } = recorder();
  await sendCallHeld({ ...WOMAN, attended: false }, { send, now: () => NOW, readTestCode: noCode });
  await sendCallHeld({ ...WOMAN, email: "", phone: OWNER_PHONE }, { send, now: () => NOW, readTestCode: noCode });
  assert.equal(sent.length, 0);
});

test("Meta failing or the sender throwing never throws out of sendCallHeld", async () => {
  const failed = recorder({ success: false, error: "Meta 500" });
  const a = await sendCallHeld(WOMAN, { send: failed.send, now: () => NOW, readTestCode: noCode });
  assert.equal(a.result?.success, false);
  const throwing = (async () => {
    throw new Error("network down");
  }) as unknown as NonNullable<Parameters<typeof sendCallHeld>[1]>["send"];
  const b = await sendCallHeld(WOMAN, { send: throwing, now: () => NOW, readTestCode: noCode });
  assert.equal(b.result?.success, false);
  assert.match(String(b.result?.error), /network down/);
});

// ── Same event as Fathom ─────────────────────────────────────────────────────

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

test("the event id is the one the Fathom route sends, so a recorded and marked call counts once", () => {
  assert.equal(callHeldEventId(" uid42 "), "call_uid42");
  // Since TRK-06 the route does not build the event: it hands the booking uid to
  // sendCallHeld, which is where call_<uid> and phone_call are set (the send
  // tests above, and lib/one-callheld-sender.test.ts down to the request).
  // The Fathom history pull was retired on 9-Dec-2026 (OPS-03).
  for (const f of ["app/api/fathom-webhook/route.ts"]) {
    const src = read(f);
    assert.match(src, /sendCallHeld\(/, `${f} goes through the one sender`);
    assert.match(src, /bookingUid: match\.uid,/, `${f} still sends call_<uid>`);
    assert.doesNotMatch(src, /sendCAPIEvent\(/, `${f} has no send of its own`);
  }
  assert.match(read("lib/call-held.ts"), /actionSource: 'phone_call',/, "one phone_call event for every caller");
});

test("call-outcome sends it only after the outcome is saved, only when she attended, in after()", () => {
  const src = read("app/api/admin/call-outcome/route.ts");
  const write = src.indexOf("await writeCall(fields)");
  const skip = src.indexOf('reason: plan.skipReason ?? "row already reviewed"');
  const call = src.indexOf("sendCallHeld({");
  assert.ok(write > 0 && skip > write && call > skip, "after the write and after the 409 for a reviewed row");
  assert.match(src.slice(src.lastIndexOf("if (body.attended) {", call), call), /after\(\(\) =>\s*$/);
  assert.match(src.slice(call, call + 300), /attended: true,\s*bookingUid: uid,/);
});

// ── Her stored click ids (TRK-07) ────────────────────────────────────────────

const FBC = "fb.1.1765000000000.TESTclick0001";
const FBP = "fb.1.1765000000000.1234567890";
const VISITOR = "visitor-test-0001";
const quiet = { now: () => NOW, readTestCode: noCode };

test("signals present → fbc, fbp, external_id are in user data; signals absent → payload equals today's", async () => {
  const without = recorder();
  await sendCallHeld(WOMAN, { send: without.send, ...quiet });
  const withThem = recorder();
  await sendCallHeld({ ...WOMAN, signals: { fbc: FBC, fbp: FBP, externalId: VISITOR } }, { send: withThem.send, ...quiet });

  const before = without.sent[0].opts;
  const after = withThem.sent[0].opts;
  assert.deepEqual(Object.keys(before.userData as object).sort(), ["country", "em", "fn", "ph"], "absent: today's four keys");
  const ud = after.userData as Record<string, string>;
  assert.equal(ud.fbc, FBC);
  assert.equal(ud.fbp, FBP);
  assert.match(ud.external_id, /^[a-f0-9]{64}$/, "the visitor id goes hashed");
  const rest = Object.fromEntries(Object.entries(ud).filter(([k]) => !["fbc", "fbp", "external_id"].includes(k)));
  assert.deepEqual({ ...after, userData: rest }, before, "everything else is the same send");
});

test("the lookup is run only for a call that is going out: never for a no-show, an old call, no identity or the owner's test", async () => {
  let lookups = 0;
  const signals = async () => {
    lookups++;
    return { fbc: FBC };
  };
  const { sent, send } = recorder();
  await sendCallHeld({ ...WOMAN, attended: false, signals }, { send, ...quiet });
  await sendCallHeld({ ...WOMAN, occurredAt: new Date(NOW - 8 * DAY).toISOString(), signals }, { send, ...quiet });
  await sendCallHeld({ ...WOMAN, email: "", phone: "", signals }, { send, ...quiet });
  await sendCallHeld({ ...WOMAN, email: "", phone: OWNER_PHONE, signals }, { send, ...quiet });
  await sendCallHeld({ ...WOMAN, bookingUid: "", signals }, { send, ...quiet });
  assert.equal(lookups, 0);
  assert.equal(sent.length, 0);
  await sendCallHeld({ ...WOMAN, signals }, { send, ...quiet });
  assert.equal(lookups, 1, "once, for the one that is sent");
  assert.equal((sent[0].opts.userData as Record<string, string>).fbc, FBC);
});

test("a lookup that throws, or finds nothing, still sends the event exactly as before", async () => {
  const plain = recorder();
  await sendCallHeld(WOMAN, { send: plain.send, ...quiet });
  const lookups: NonNullable<CallHeldInput["signals"]>[] = [
    async () => {
      throw new Error("sheet unreadable");
    },
    async () => null,
    async () => undefined,
    async () => ({}),
  ];
  const realError = console.error;
  console.error = () => {};
  try {
    for (const signals of lookups) {
      const { sent, send } = recorder();
      const out = await sendCallHeld({ ...WOMAN, signals }, { send, ...quiet });
      assert.equal(sent.length, 1, "the event is not lost with the lookup");
      assert.deepEqual(sent[0].opts, plain.sent[0].opts);
      assert.equal(out.result?.success, true);
    }
  } finally {
    console.error = realError;
  }
});

test("a lookup that never answers does not hold the event", async () => {
  const { sent, send } = recorder();
  const realError = console.error;
  console.error = () => {};
  try {
    const out = await Promise.race([
      sendCallHeld({ ...WOMAN, signals: () => new Promise(() => {}) }, { send, ...quiet, signalsTimeoutMs: 20 }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    assert.equal(out?.result?.success, true);
    assert.equal(sent.length, 1);
  } finally {
    console.error = realError;
  }
});

test("only a value in Meta's own cookie format is passed on: anything else is dropped, never mended", async () => {
  const { sent, send } = recorder();
  await sendCallHeld(
    { ...WOMAN, signals: { fbc: "IwAR-not-a-cookie", fbp: "fb.1.12.x y", externalId: "   " } },
    { send, ...quiet },
  );
  assert.deepEqual(Object.keys(sent[0].opts.userData as object).sort(), ["country", "em", "fn", "ph"]);
  // One good value beside a bad one: the good one goes, alone.
  const mixed = recorder();
  await sendCallHeld({ ...WOMAN, signals: { fbc: "fb.1.notanumber.abc", fbp: FBP } }, { send: mixed.send, ...quiet });
  const ud = mixed.sent[0].opts.userData as Record<string, string>;
  assert.equal(ud.fbp, FBP);
  assert.equal("fbc" in ud, false);
});

test("the log line names which signals rode along and never carries a value", async () => {
  const lines: string[] = [];
  const real = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    const { send } = recorder();
    await sendCallHeld({ ...WOMAN, signals: { fbc: FBC, fbp: FBP, externalId: VISITOR } }, { send, ...quiet });
  } finally {
    console.log = real;
  }
  const all = lines.join("\n");
  assert.match(all, /signals=fbc\+fbp\+external_id/);
  for (const secret of [FBC, FBP, VISITOR, "TESTclick0001", String(WOMAN.email), String(WOMAN.phone), "Meera"]) {
    assert.ok(!all.includes(secret), `the log does not carry ${secret}`);
  }
});

// ── The Fathom callers go through this sender (TRK-06) ───────────────────────
//
// What /api/fathom-webhook hands over: the
// booking uid, whether she attended, the meeting's time, and who she is. No
// signals. The same cases are run down to the request Meta would receive in
// lib/one-callheld-sender.test.ts.

const fathomInput = (over: Partial<CallHeldInput> = {}): CallHeldInput => ({
  attended: true,
  bookingUid: "TESTuidCallHeld0001",
  occurredAt: new Date(NOW - DAY).toISOString(),
  name: "Test Lead",
  email: "lead@example.com",
  phone: "9999900001",
  ...over,
});

/** Runs `fn` with a made-up number on the owner's own test list, then puts the list back. */
async function withOwnerTestPhone(phone: string, fn: () => Promise<void>) {
  const saved = process.env.OWNER_TEST_PHONES;
  process.env.OWNER_TEST_PHONES = phone;
  try {
    await fn();
  } finally {
    if (saved === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = saved;
  }
}

test("Fathom input for an owner identity → not sent (owner_test)", async () => {
  await withOwnerTestPhone("9999900009", async () => {
    const { sent, send } = recorder();
    const owner = fathomInput({ name: "Owner Test", email: "", phone: "9999900009" });
    const out = await sendCallHeld(owner, { send, ...quiet });
    assert.deepEqual(out.plan, { send: false, reason: "owner_test" });
    assert.equal(sent.length, 0);
    // The other way: with a Test Events code it goes there, and only there.
    let reads = 0;
    const saved = { send, now: () => NOW, readTestCode: async () => { reads++; return "TEST00000"; } };
    const coded = await sendCallHeld(owner, saved);
    assert.equal(coded.plan.send, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].opts.testCode, "TEST00000");
    assert.equal(reads, 1);
    // And a real lead is a real send under call_<uid>, code or no code.
    const real = await sendCallHeld(fathomInput(), saved);
    assert.equal(real.plan.send, true);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].opts.eventId, "call_TESTuidCallHeld0001");
    assert.equal(sent[1].opts.testCode, undefined);
    assert.equal(reads, 1, "the saved code is not read for her");
  });
});

test("Fathom input for a call 8 days old → not sent (too_old)", async () => {
  const { sent, send } = recorder();
  const out = await sendCallHeld(fathomInput({ occurredAt: new Date(NOW - 8 * DAY).toISOString() }), { send, ...quiet });
  assert.deepEqual(out.plan, { send: false, reason: "too_old" });
  assert.equal(sent.length, 0);
});

test("a normal call 1 day old → sent once, id call_<uid>, no custom_data", async () => {
  const { sent, send } = recorder();
  const out = await sendCallHeld(fathomInput(), { send, ...quiet });
  assert.equal(out.plan.send, true);
  assert.equal(sent.length, 1, "once");
  assert.equal(sent[0].name, "CallHeld");
  assert.equal(sent[0].opts.eventId, "call_TESTuidCallHeld0001");
  assert.equal(sent[0].opts.eventTime, Math.floor((NOW - DAY) / 1000), "the call's own time");
  assert.equal(sent[0].opts.actionSource, "phone_call");
  assert.equal("customData" in sent[0].opts, false, "no custom_data, so nothing about who else was on the call");
  assert.deepEqual(Object.keys(sent[0].opts.userData as object).sort(), ["country", "em", "fn", "ph"]);
});

test("Fathom input for a call she did not attend → not sent (not_attended)", async () => {
  const { sent, send } = recorder();
  const out = await sendCallHeld(fathomInput({ attended: false }), { send, ...quiet });
  assert.deepEqual(out.plan, { send: false, reason: "not_attended" });
  assert.equal(sent.length, 0);
});

test('the Fathom route does not contain sendCAPIEvent("CallHeld")', () => {
  for (const f of ["app/api/fathom-webhook/route.ts"]) {
    const src = read(f);
    assert.equal(src.includes('sendCAPIEvent("CallHeld"'), false, f);
    assert.doesNotMatch(src, /sendCAPIEvent\(\s*['"]CallHeld['"]/, f);
    assert.doesNotMatch(src, /fireCallHeld|partner_present/, f);
  }
});
