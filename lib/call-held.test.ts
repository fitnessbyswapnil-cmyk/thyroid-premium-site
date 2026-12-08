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

test("sends exactly one CallHeld, phone_call, with only match keys and no custom data", async () => {
  const { sent, send } = recorder();
  const out = await sendCallHeld(WOMAN, { send, now: () => NOW, testCodeEnv: undefined });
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
  await sendCallHeld({ ...WOMAN, attended: false }, { send, now: () => NOW, testCodeEnv: undefined });
  await sendCallHeld({ ...WOMAN, email: "", phone: OWNER_PHONE }, { send, now: () => NOW, testCodeEnv: undefined });
  assert.equal(sent.length, 0);
});

test("Meta failing or the sender throwing never throws out of sendCallHeld", async () => {
  const failed = recorder({ success: false, error: "Meta 500" });
  const a = await sendCallHeld(WOMAN, { send: failed.send, now: () => NOW, testCodeEnv: undefined });
  assert.equal(a.result?.success, false);
  const throwing = (async () => {
    throw new Error("network down");
  }) as unknown as NonNullable<Parameters<typeof sendCallHeld>[1]>["send"];
  const b = await sendCallHeld(WOMAN, { send: throwing, now: () => NOW, testCodeEnv: undefined });
  assert.equal(b.result?.success, false);
  assert.match(String(b.result?.error), /network down/);
});

// ── Same event as Fathom ─────────────────────────────────────────────────────

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

test("the event id is the one both Fathom routes send, so a recorded and marked call counts once", () => {
  assert.equal(callHeldEventId(" uid42 "), "call_uid42");
  for (const f of ["app/api/fathom-webhook/route.ts", "app/api/admin/fathom-backfill/route.ts"]) {
    const src = read(f);
    assert.match(src, /sendCAPIEvent\("CallHeld",\s*\{\s*eventId: `call_\$\{args\.uid\}`/, `${f} still sends call_<uid>`);
    assert.match(src, /actionSource: "phone_call"/, `${f} is a phone_call event too`);
  }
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
