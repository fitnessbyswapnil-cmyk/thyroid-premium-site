/**
 * booking_cancelled_v3: booking_cancelled_v2's two values, with a
 * "Pick a new time" button that opens our own booking page with her lead id.
 *   - the send (lib/whatsapp sendBookingCancelled): v3 only with its flag on
 *     and her lead id known (a real id by shape); a v3 Meta refuses as a template config error goes
 *     again as v2, and only then as the free-form text;
 *   - the cancel webhook path (lib/booking-state) with the real sender: the
 *     flag's answer and her lead id reach it, and the outcome names the
 *     template that went.
 *
 * No test here reaches Meta, WhatsApp, Google or D1: Meta is a stubbed fetch,
 * and every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { runBookingState, type BookingStateDeps, type CalBookingPayload } from "./booking-state.ts";
import { SESSION_BOOKED_BASE } from "./waiting-nudge.ts";
import {
  BOOKING_CANCELLED_BUTTON,
  BOOKING_CANCELLED_TEMPLATE,
  BOOKING_CANCELLED_TEXT,
  BOOKING_CANCELLED_V3_BUTTON_URL,
  BOOKING_CANCELLED_V3_TEMPLATE,
  planCancelledMessage,
  sendBookingCancelled,
} from "./whatsapp.ts";

const V2 = "booking_cancelled_v2";
const V3 = "booking_cancelled_v3";
const LEAD = { name: "Test Lead", phone: "9999900001", leadId: "dq_test_1" };
const WHEN = "Wednesday, 9 December 2026 at 07:00 pm IST";
const HER_LINK = `${SESSION_BOOKED_BASE}${LEAD.leadId}`;

// ── Meta stubbed ─────────────────────────────────────────────────────────────

type Answer = "ok" | "missing" | "wrong_params" | "paused" | "disabled" | "bad_button" | "transient";
type Button = { type: string; sub_type: string; index: string; parameters: { type: string; text: string }[] };
type Sent = { name: string; params: string[]; button: Button | null };

const REFUSALS: Record<Exclude<Answer, "ok">, { status: number; code: number; message: string }> = {
  missing: { status: 404, code: 132001, message: "Template name does not exist in the translation" },
  wrong_params: { status: 400, code: 132000, message: "Number of parameters does not match the expected number of params" },
  paused: { status: 400, code: 132015, message: "Template is paused" },
  disabled: { status: 400, code: 132016, message: "Template is disabled" },
  bad_button: { status: 400, code: 131008, message: "Required parameter is missing" },
  transient: { status: 500, code: 131000, message: "Something went wrong" },
};

/** Every template send answered by `answers[name]` (default "ok"); a free-form text is named "text" and always goes. */
async function withMeta(answers: Record<string, Answer>, run: (sent: Sent[]) => Promise<void>) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env }, error: console.error, log: console.log, warn: console.warn };
  const sent: Sent[] = [];
  process.env.WHATSAPP_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "TESTPNID";
  for (const k of ["WHATSAPP_TEMPLATE_LANG", "GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY", "GOOGLE_SHEETS_ID"]) delete process.env[k];
  console.error = console.log = console.warn = () => {};
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { template?: { name: string; components?: Button[] } };
    const name = body.template?.name ?? "text";
    const parts = body.template?.components ?? [];
    sent.push({
      name,
      params: (parts.find((c) => c.type === "body")?.parameters ?? []).map((p) => p.text),
      button: parts.find((c) => c.type === "button") ?? null,
    });
    const answer = answers[name] ?? "ok";
    const [status, reply] =
      answer === "ok"
        ? [200, { messages: [{ id: "wamid.test" }] }]
        : [REFUSALS[answer].status, { error: { code: REFUSALS[answer].code, message: REFUSALS[answer].message } }];
    return new Response(JSON.stringify(reply), { status: status as number, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await run(sent);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
    console.error = saved.error;
    console.log = saved.log;
    console.warn = saved.warn;
  }
}

const V2_CALL: Sent = { name: V2, params: ["Test", WHEN], button: null };
const V3_CALL: Sent = {
  name: V3,
  params: ["Test", WHEN],
  button: { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: LEAD.leadId }] },
};
const send = (opts: { leadId?: string; pageApproved?: boolean }) =>
  sendBookingCancelled(LEAD.phone, LEAD.name, { sessionWhen: WHEN, bookLink: HER_LINK, ...opts });

// ── The names, and the button's address ──────────────────────────────────────

test("v3's button is 'Pick a new time' on our own booking page: SESSION_BOOKED_BASE and {{1}}", () => {
  assert.equal(BOOKING_CANCELLED_V3_TEMPLATE, V3);
  assert.equal(BOOKING_CANCELLED_TEMPLATE, V2, "v2 is still there, as the one without a lead id");
  assert.equal(BOOKING_CANCELLED_V3_BUTTON_URL, `${SESSION_BOOKED_BASE}{{1}}`);
  assert.equal(BOOKING_CANCELLED_V3_BUTTON_URL.replace("{{1}}", LEAD.leadId), HER_LINK);
  assert.doesNotMatch(BOOKING_CANCELLED_V3_BUTTON_URL, /cal\.com/);
  assert.equal(BOOKING_CANCELLED_BUTTON, "Pick a new time");
});

test("the plan: v3 needs both the flag and her lead id; its two values and the text are v2's", () => {
  const plan = (over: { leadId?: string | null; pageApproved?: boolean }) =>
    planCancelledMessage({ fullName: LEAD.name, sessionWhen: WHEN, bookLink: HER_LINK, ...over })!;
  const v2 = plan({});
  const v3 = plan({ leadId: ` ${LEAD.leadId} `, pageApproved: true });
  assert.deepEqual([v3.template, v3.buttonParam], [V3, LEAD.leadId]);
  assert.deepEqual([v3.params, v3.text], [v2.params, v2.text]);
  for (const over of [{}, { leadId: LEAD.leadId }, { leadId: LEAD.leadId, pageApproved: false }, { pageApproved: true }, { leadId: "", pageApproved: true }, { leadId: "  ", pageApproved: true }, { leadId: null, pageApproved: true }]) {
    const p = plan(over);
    assert.deepEqual([p.template, p.buttonParam], [V2, undefined], JSON.stringify(over));
  }
});

test("a lead id counts as known only when isLeadIdShape accepts it; the row id of a direct Cal.com booking does", () => {
  const plan = (leadId: string) => planCancelledMessage({ fullName: LEAD.name, sessionWhen: WHEN, leadId, pageApproved: true })!;
  for (const id of ["dq_1765530000000_ab12", "sched_1765530000000_ab12", "cal_uid_test_1"]) {
    assert.deepEqual([plan(id).template, plan(id).buttonParam], [V3, id], id);
  }
  for (const id of ["dq_1", "dq_row 7", "dq_test_1&x=1", "dq_test_1/../a", "x".repeat(65)]) {
    assert.deepEqual([plan(id).template, plan(id).buttonParam], [V2, undefined], id);
  }
});

// ── The send ─────────────────────────────────────────────────────────────────

test("flag off, or not passed: v2 as today, one call, no button component", async () => {
  for (const opts of [{ leadId: LEAD.leadId, pageApproved: false }, { leadId: LEAD.leadId }, {}]) {
    await withMeta({}, async (sent) => {
      const r = await send(opts);
      assert.deepEqual([r.sent, r.template, r.reason], [true, V2, "template"]);
      assert.deepEqual(sent, [V2_CALL]);
    });
  }
});

test("flag on and her lead id known: v3, one call, her lead id in the URL button at index 0", async () => {
  await withMeta({}, async (sent) => {
    const r = await send({ leadId: LEAD.leadId, pageApproved: true });
    assert.deepEqual([r.sent, r.template, r.reason], [true, V3, "template"]);
    assert.deepEqual(sent, [V3_CALL]);
  });
});

test("flag on, no lead id: v2, and v3 is never tried", async () => {
  for (const leadId of [undefined, "", "  "]) {
    await withMeta({}, async (sent) => {
      const r = await send({ leadId, pageApproved: true });
      assert.deepEqual([r.sent, r.template], [true, V2]);
      assert.deepEqual(sent, [V2_CALL]);
    });
  }
});

test("v3 refused for the template itself, paused and disabled too: v2 goes once, and the result says v2", async () => {
  for (const refusal of ["missing", "wrong_params", "paused", "disabled", "bad_button"] as const) {
    await withMeta({ [V3]: refusal }, async (sent) => {
      const r = await send({ leadId: LEAD.leadId, pageApproved: true });
      assert.deepEqual([r.sent, r.template, r.reason], [true, V2, "v3_unavailable"], refusal);
      assert.equal(sent[0].name, V3);
      assert.deepEqual(sent.filter((s) => s.name !== V3), [V2_CALL], "v2 once, no button, no text");
    });
  }
});

test("v3 and v2 both refused as config errors: today's free-form text once", async () => {
  await withMeta({ [V3]: "missing", [V2]: "missing" }, async (sent) => {
    const r = await send({ leadId: LEAD.leadId, pageApproved: true });
    assert.deepEqual([r.sent, r.template, r.reason], [true, BOOKING_CANCELLED_TEXT, "template_unavailable"]);
    assert.equal(sent.filter((s) => s.name === "text").length, 1);
    assert.deepEqual([...new Set(sent.map((s) => s.name))], [V3, V2, "text"]);
  });
});

test("v3 refused for a reason that may pass: returned as it is, no second template and no text", async () => {
  await withMeta({ [V3]: "transient" }, async (sent) => {
    const r = await send({ leadId: LEAD.leadId, pageApproved: true });
    assert.deepEqual([r.sent, r.template], [false, V3]);
    assert.match(r.error ?? "", /^131000/);
    assert.deepEqual(sent, [V3_CALL]);
  });
});

// ── From the webhook to the send, with the real sender ───────────────────────

const PAYLOAD: CalBookingPayload = {
  uid: "uid_test_1",
  startTime: "2026-12-09T13:30:00.000Z", // 7:00 pm IST
  attendees: [{ name: LEAD.name, email: "test.lead@example.com", phoneNumber: `+91${LEAD.phone}` }],
  metadata: { leadId: LEAD.leadId },
};

/** The cancel path with no sheet and no ledger: her lead id is the one the booking carries. */
const cancelWith = (cancelPageApproved: BookingStateDeps["cancelPageApproved"], payload = PAYLOAD) =>
  runBookingState("BOOKING_CANCELLED", payload, {
    sheets: async () => {
      throw new Error("no sheet in this test");
    },
    db: async () => null,
    send: async () => assert.fail("a cancel never sends the confirmation"),
    now: () => Date.parse("2026-12-07T10:00:00Z"),
    sendCancelled: sendBookingCancelled,
    cancelFor: () => true,
    cancelPageApproved,
  });

test("a cancel, end to end: v3 with the flag on; v2 when it is off, its read throws or it is not wired; the outcome names what went", async () => {
  const cases: [string, BookingStateDeps["cancelPageApproved"], Sent][] = [
    ["on", async () => true, V3_CALL],
    ["off", async () => false, V2_CALL],
    ["the read throws", async () => { throw new Error("D1 down"); }, V2_CALL],
    ["not wired", undefined, V2_CALL],
  ];
  for (const [label, flag, call] of cases) {
    await withMeta({}, async (sent) => {
      const out = await cancelWith(flag);
      assert.deepEqual(sent, [call], label);
      assert.deepEqual(out.cancelled?.sent, [{ phone4: "0001", template: call.name, sent: true }], label);
    });
  }
});

test("a cancel, end to end: flag on with no lead id sends v2; v3 not at Meta sends v2, and the outcome says v2", async () => {
  await withMeta({}, async (sent) => {
    const out = await cancelWith(async () => true, { ...PAYLOAD, metadata: {} });
    assert.deepEqual(sent, [V2_CALL]);
    assert.equal(out.cancelled?.sent[0].template, V2);
  });
  await withMeta({ [V3]: "missing" }, async (sent) => {
    const out = await cancelWith(async () => true);
    assert.deepEqual(sent.filter((s) => s.name !== V3), [V2_CALL]);
    assert.deepEqual(out.cancelled?.sent, [{ phone4: "0001", template: V2, sent: true }]);
  });
});
