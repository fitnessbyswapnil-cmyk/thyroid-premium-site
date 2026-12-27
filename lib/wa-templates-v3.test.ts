/**
 * WA_TEMPLATES_V3 (lib/whatsapp, lib/reminder-plan, lib/precall-story): the two
 * Utility templates submitted 7-Dec-2026, wired in behind one switch so they
 * start the day Meta approves them.
 *
 * Pinned both ways: with the switch unset every template name and parameter is
 * exactly today's; "owner" reaches only his test identities; "on" reaches
 * everyone, with the Meet link in the 1-hour reminder and today's template
 * whenever there is no link. Plus the two quick-reply taps on the webhook, the
 * FINAL FOR SUBMISSION blocks against the code, and the pre-call story words.
 *
 * No test reaches Meta or Cal.com: fetch is replaced, and every runner gets
 * its I/O injected.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ASSESSMENT_RESULT_TEMPLATE,
  BOOKING_CONFIRMED_TEMPLATE,
  BOOKING_CONFIRMED_V3_TEMPLATE,
  BOOKING_V3_CONFIRM_BUTTON,
  BOOKING_V3_RESCHEDULE_BUTTON,
  BOOKING_CONFIRMED_PARTNER_TEMPLATE,
  BOOKING_RESCHEDULED_TEMPLATE,
  BOOKING_RESCHEDULED_TEXT,
  BOOKING_CANCELLED_BUTTON,
  BOOKING_CANCELLED_TEMPLATE,
  BOOKING_CANCELLED_TEXT,
  DECODE_PAGE_URL,
  FREE_CALL_BOOKING_URL,
  RESCHEDULED_NO_MEET_LINK,
  planBookingConfirmation,
  planCancelledMessage,
  planRescheduledMessage,
  sendAssessmentResult,
  sendBookingCancelled,
  sendBookingConfirmedSlot,
  sendBookingRescheduled,
  v3SessionWhen,
  waTemplatesV3For,
  waTemplatesV3Mode,
} from "./whatsapp.ts";
import {
  CALL_REMINDER_1H_TEMPLATE,
  CALL_REMINDER_1H_V2_TEMPLATE,
  CALL_REMINDER_24H_V2_TEMPLATE,
  formatSessionTimeIST,
  isGoogleMeetUrl,
  planCallReminder1h,
  planCallReminder24h,
} from "./reminder-plan.ts";
import {
  CAL_RESCHEDULE_BASE,
  PRECALL_STORY,
  RESCHEDULE_CLAIM_KIND,
  STORY_CAPTION,
  STORY_TEXT_FALLBACK,
  STORY_VIDEO_BYTES,
  STORY_VIDEO_URL,
  WHATSAPP_CAPTION_MAX_CHARS,
  WHATSAPP_VIDEO_MAX_BYTES,
  calRescheduleLink,
  decidePrecallStory,
  decideRescheduleReply,
  inboundSkip,
  meetUrlFor,
  meetUrlOf,
  normaliseUpcoming,
  precallInboundsOf,
  quickReplyOf,
  rescheduleReplyText,
  rescheduleTapsOf,
  runPrecallStory,
  runRescheduleReplies,
  type PrecallInbound,
  type RescheduleDeps,
  type StorySendResult,
  type UpcomingBooking,
} from "./precall-story.ts";
import type { WaInbound } from "./wa-webhook.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-07T10:00:00Z");
const HOUR = 3600_000;
const HER = "919876543210";
const OWNER = "917987880954"; // BUILT_IN_OWNER_PHONES in lib/owner-filter
const SLOT = Date.parse("2026-12-09T13:30:00Z"); // 7:00 pm IST
const WHEN = "Wednesday, 9 December 2026 at 07:00 pm"; // lib/booking-state confirmationWhen
const MEET = "https://meet.google.com/abc-defg-hij";

// ── The switch ───────────────────────────────────────────────────────────────

test("WA_TEMPLATES_V3: exactly 'on' or 'owner'; unset and anything else is off", () => {
  const saved = process.env.WA_TEMPLATES_V3;
  try {
    delete process.env.WA_TEMPLATES_V3;
    assert.equal(waTemplatesV3Mode(), "off", "unset reads the environment: off");
    process.env.WA_TEMPLATES_V3 = "owner";
    assert.equal(waTemplatesV3Mode(), "owner");
    process.env.WA_TEMPLATES_V3 = "on";
    assert.equal(waTemplatesV3Mode(), "on");
  } finally {
    if (saved === undefined) delete process.env.WA_TEMPLATES_V3;
    else process.env.WA_TEMPLATES_V3 = saved;
  }
  for (const raw of [null, "", "off", "ON", " on", "on ", "true", "1", "yes", "Owner"]) {
    assert.equal(waTemplatesV3Mode(raw), "off", String(raw));
  }
});

test("who the switch covers: off nobody, owner only his test identities, on everyone", () => {
  const her = { name: "Priya Sharma", phone: HER };
  const him = { name: "Test Lead", phone: OWNER };
  assert.equal(waTemplatesV3For("off", her), false);
  assert.equal(waTemplatesV3For("off", him), false);
  assert.equal(waTemplatesV3For("owner", her), false);
  assert.equal(waTemplatesV3For("owner", him), true, "his test phone");
  assert.equal(waTemplatesV3For("owner", { name: "Swapnil U", phone: HER }), true, "his first name");
  assert.equal(waTemplatesV3For("owner", { name: "Priya Swapnil Patil", phone: HER }), false, "a husband's name in the middle is not him");
  assert.equal(waTemplatesV3For("owner", { name: "X", email: "fitnessbyswapnil+t1@gmail.com", phone: HER }), true, "his email");
  assert.equal(waTemplatesV3For("on", her), true);
  assert.equal(waTemplatesV3For("on", him), true, "on = everyone, him included");
});

// ── The booking confirmation ─────────────────────────────────────────────────

test("switch unset: the confirmation is today's v2 with today's one param, whatever else is known", () => {
  const saved = process.env.WA_TEMPLATES_V3;
  delete process.env.WA_TEMPLATES_V3;
  try {
    for (const phone of [HER, OWNER]) {
      const withPhone = planBookingConfirmation({ fullName: "Priya Sharma", sessionWhen: WHEN, phone, flag: null });
      const legacy = planBookingConfirmation({ fullName: "Priya Sharma", sessionWhen: WHEN, flag: null });
      assert.deepEqual(withPhone, { template: BOOKING_CONFIRMED_TEMPLATE, params: ["Priya"], reason: "flag_off" });
      assert.deepEqual(withPhone, legacy, "adding her phone changes nothing while off");
    }
    // The partner path is untouched.
    assert.deepEqual(planBookingConfirmation({ fullName: "Priya", partnerOnCall: "yes", sessionWhen: WHEN, flag: "on" }), {
      template: BOOKING_CONFIRMED_PARTNER_TEMPLATE,
      params: [WHEN],
      reason: "partner",
    });
    assert.equal(planBookingConfirmation({ fullName: "Priya", partnerOnCall: "", sessionWhen: WHEN, flag: "on" }).reason, "sole_decider");
  } finally {
    if (saved !== undefined) process.env.WA_TEMPLATES_V3 = saved;
  }
  for (const v3Flag of [null, "", "off", "ON", "yes"]) {
    assert.equal(planBookingConfirmation({ fullName: "Priya", sessionWhen: WHEN, phone: OWNER, flag: null, v3Flag }).template, BOOKING_CONFIRMED_TEMPLATE, String(v3Flag));
  }
});

test("owner: only his test identities get v3; she keeps v2", () => {
  const plan = (fullName: string, phone: string) => planBookingConfirmation({ fullName, sessionWhen: WHEN, phone, flag: null, v3Flag: "owner" });
  assert.equal(plan("Priya Sharma", HER).template, BOOKING_CONFIRMED_TEMPLATE);
  assert.deepEqual(plan("Test Lead", OWNER), {
    template: BOOKING_CONFIRMED_V3_TEMPLATE,
    params: ["Test", `${WHEN} IST`],
    reason: "v3",
  });
  assert.equal(plan("Swapnil Umbarkar", HER).template, BOOKING_CONFIRMED_V3_TEMPLATE);
});

test("on: v3 with first name and slot; no slot keeps v2; v3 wins over the partner template", () => {
  const p = (over: Partial<Parameters<typeof planBookingConfirmation>[0]>) =>
    planBookingConfirmation({ fullName: "Priya Sharma", sessionWhen: WHEN, phone: HER, flag: null, v3Flag: "on", ...over });
  assert.deepEqual(p({}), { template: BOOKING_CONFIRMED_V3_TEMPLATE, params: ["Priya", `${WHEN} IST`], reason: "v3" });
  assert.deepEqual(p({ sessionWhen: "" }), { template: BOOKING_CONFIRMED_TEMPLATE, params: ["Priya"], reason: "flag_off" });
  assert.deepEqual(p({ fullName: "" }).params, ["there", `${WHEN} IST`]);
  // Partner switch on and she is not the sole decider: v3 still wins, so she
  // keeps the Confirm my call / I need to reschedule buttons.
  for (const partnerOnCall of ["yes", "unsure", "no"]) {
    assert.deepEqual(p({ flag: "on", partnerOnCall }), { template: BOOKING_CONFIRMED_V3_TEMPLATE, params: ["Priya", `${WHEN} IST`], reason: "v3" }, partnerOnCall);
  }
  assert.equal(p({ flag: "on", partnerOnCall: "" }).template, BOOKING_CONFIRMED_V3_TEMPLATE, "a sole decider gets v3");
  assert.equal(p({ flag: "on", partnerOnCall: "yes", sessionWhen: "" }).template, BOOKING_CONFIRMED_TEMPLATE);
  // The partner template only where v3 does not cover her: owner mode, not his identity.
  const notCovered = planBookingConfirmation({ fullName: "Priya Sharma", sessionWhen: WHEN, phone: HER, flag: "on", v3Flag: "owner", partnerOnCall: "unsure" });
  assert.deepEqual(notCovered, { template: BOOKING_CONFIRMED_PARTNER_TEMPLATE, params: [WHEN], reason: "partner" });
  const him = planBookingConfirmation({ fullName: "Test Lead", sessionWhen: WHEN, phone: OWNER, flag: "on", v3Flag: "owner", partnerOnCall: "unsure" });
  assert.equal(him.template, BOOKING_CONFIRMED_V3_TEMPLATE, "owner mode: his test identity gets v3 over the partner template");
  // {{2}} is one line with its zone, never doubled.
  assert.equal(v3SessionWhen("Wed,\n9 Dec\tat 7 pm"), "Wed, 9 Dec at 7 pm IST");
  assert.equal(v3SessionWhen("7:00 pm IST"), "7:00 pm IST");
  assert.equal(v3SessionWhen(""), "");
});

// ── The send, against a fake Graph API ───────────────────────────────────────

type Call = { url: string; body: Record<string, unknown> };

async function withMeta(
  answer: (body: Record<string, unknown>) => Response,
  run: (graph: Call[]) => Promise<void>,
  env: Record<string, string | undefined> = {},
) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  const calls: Call[] = [];
  const set: Record<string, string | undefined> = {
    WHATSAPP_TOKEN: "tok",
    WHATSAPP_PHONE_NUMBER_ID: "PNID",
    WHATSAPP_TEMPLATE_LANG: undefined,
    WA_TEMPLATES_V3: undefined,
    WHATSAPP_PARTNER_TEMPLATE: undefined,
    // No Sheets: the inbox mirror fails fast and is swallowed.
    GOOGLE_SERVICE_ACCOUNT_EMAIL: undefined,
    GOOGLE_PRIVATE_KEY: undefined,
    GOOGLE_SHEETS_ID: undefined,
    ...env,
  };
  for (const [k, v] of Object.entries(set)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("https://graph.facebook.com/")) throw new Error(`no network in tests: ${u}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ url: u, body });
    return answer(body);
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
  }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = () => json({ messages: [{ id: "wamid.ok" }] });
type TemplateBody = { template: { name: string; language: { code: string }; components?: { type: string; parameters: { text: string }[] }[] } };
const tpl = (c: Call) => (c.body as unknown as TemplateBody).template;
const paramsOf = (c: Call) => (tpl(c).components ?? []).find((x) => x.type === "body")?.parameters.map((p) => p.text) ?? [];

test("send, switch unset: one Graph call, booking_confirmed_free_v2, one param, no buttons component", async () => {
  await withMeta(ok, async (graph) => {
    const r = await sendBookingConfirmedSlot(HER, "Priya Sharma", { sessionWhen: WHEN, partnerOnCall: "" });
    assert.equal(r.sent, true);
    assert.equal(r.template, BOOKING_CONFIRMED_TEMPLATE);
    assert.equal(graph.length, 1);
    assert.equal(tpl(graph[0]).name, BOOKING_CONFIRMED_TEMPLATE);
    assert.deepEqual(paramsOf(graph[0]), ["Priya"]);
    assert.deepEqual((tpl(graph[0]).components ?? []).map((c) => c.type), ["body"]);
  });
});

test("send, on (from the Worker env): v3 with two params; quick replies need no button component", async () => {
  await withMeta(
    ok,
    async (graph) => {
      const r = await sendBookingConfirmedSlot(HER, "Priya Sharma", { sessionWhen: WHEN, partnerOnCall: "" });
      assert.equal(r.sent, true);
      assert.equal(r.template, BOOKING_CONFIRMED_V3_TEMPLATE);
      assert.equal(r.reason, "v3");
      assert.equal(graph.length, 1);
      assert.equal(tpl(graph[0]).name, BOOKING_CONFIRMED_V3_TEMPLATE);
      assert.deepEqual(paramsOf(graph[0]), ["Priya", `${WHEN} IST`]);
      assert.deepEqual((tpl(graph[0]).components ?? []).map((c) => c.type), ["body"]);
    },
    { WA_TEMPLATES_V3: "on" },
  );
});

test("send, on but Meta refuses v3 (not approved yet): she still gets exactly one confirmation, v2", async () => {
  await withMeta(
    (body) =>
      (body as unknown as TemplateBody).template.name === BOOKING_CONFIRMED_V3_TEMPLATE
        ? json({ error: { code: 132001, message: "Template name does not exist in the translation" } }, 404)
        : ok(),
    async (graph) => {
      const r = await sendBookingConfirmedSlot(HER, "Priya Sharma", { sessionWhen: WHEN, v3Flag: "on" });
      assert.equal(r.sent, true);
      assert.equal(r.template, BOOKING_CONFIRMED_TEMPLATE);
      assert.equal(r.reason, "v3_unavailable");
      const delivered = graph.filter((c) => tpl(c).name === BOOKING_CONFIRMED_TEMPLATE);
      assert.equal(delivered.length, 1);
      assert.deepEqual(paramsOf(delivered[0]), ["Priya"]);
      assert.ok(graph.filter((c) => tpl(c).name === BOOKING_CONFIRMED_V3_TEMPLATE).length <= 4, "each English variant at most once");
    },
  );
});

test("send, owner: her number gets v2, his test number gets v3", async () => {
  await withMeta(
    ok,
    async (graph) => {
      await sendBookingConfirmedSlot(HER, "Priya Sharma", { sessionWhen: WHEN });
      await sendBookingConfirmedSlot("7987880954", "Test Lead", { sessionWhen: WHEN });
      assert.deepEqual(graph.map((c) => tpl(c).name), [BOOKING_CONFIRMED_TEMPLATE, BOOKING_CONFIRMED_V3_TEMPLATE]);
    },
    { WA_TEMPLATES_V3: "owner" },
  );
});

// ── The 1-hour reminder ──────────────────────────────────────────────────────

// ── After a reschedule: booking_rescheduled_v2 ─────────────────────────────

test("rescheduled: first name, new slot with IST, Meet link; no link says where it is; no slot sends nothing", () => {
  const p = planRescheduledMessage({ fullName: "Priya Sharma", sessionWhen: WHEN, meetUrl: MEET })!;
  assert.equal(p.template, BOOKING_RESCHEDULED_TEMPLATE);
  assert.deepEqual(p.params, ["Priya", `${WHEN} IST`, MEET]);
  assert.equal(
    p.text,
    "Hi Priya, our call has moved 🔄\n\n" +
      `📅 New time: ${WHEN} IST\n` +
      `🔗 Google Meet: ${MEET}\n\n` +
      "I will send you a reminder before the call.\n" +
      "If this new time does not suit you, just reply here.",
  );
  assert.ok(
    planRescheduledMessage({ fullName: "Priya", sessionWhen: WHEN, meetUrl: "" })!.text.includes(
      `📅 New time: ${WHEN} IST\n🔗 Your Google Meet link is in your Cal.com email.\n\n`,
    ),
    "no link: where to find it",
  );
  assert.deepEqual(planRescheduledMessage({ fullName: "Priya", sessionWhen: WHEN, meetUrl: "" })!.params[2], RESCHEDULED_NO_MEET_LINK);
  assert.equal(planRescheduledMessage({ fullName: "Priya", sessionWhen: "", meetUrl: MEET }), null);
  assert.equal(planRescheduledMessage({ fullName: "", sessionWhen: WHEN })!.params[0], "there");
});

test("rescheduled send: one Graph call, the template with three params and no button component", async () => {
  await withMeta(ok, async (graph) => {
    const r = await sendBookingRescheduled(OWNER, "Test Lead", { sessionWhen: WHEN, meetUrl: MEET });
    assert.equal(r.sent, true);
    assert.equal(r.template, BOOKING_RESCHEDULED_TEMPLATE);
    assert.equal(graph.length, 1);
    assert.equal(tpl(graph[0]).name, BOOKING_RESCHEDULED_TEMPLATE);
    assert.deepEqual(paramsOf(graph[0]), ["Test", `${WHEN} IST`, MEET]);
    assert.deepEqual((tpl(graph[0]).components ?? []).map((c) => c.type), ["body"]);
  });
});

test("rescheduled send, template not approved yet: the same words once as a free-form text, never both", async () => {
  await withMeta(
    (body) =>
      (body as { type?: string }).type === "template"
        ? json({ error: { code: 132001, message: "Template name does not exist in the translation" } }, 404)
        : ok(),
    async (graph) => {
      const r = await sendBookingRescheduled(OWNER, "Test Lead", { sessionWhen: WHEN, meetUrl: MEET });
      assert.equal(r.sent, true);
      assert.equal(r.template, BOOKING_RESCHEDULED_TEXT);
      assert.equal(r.reason, "template_unavailable");
      const texts = graph.filter((c) => (c.body as { type?: string }).type === "text");
      assert.equal(texts.length, 1);
      const text = (texts[0].body as { text: { body: string } }).text.body;
      assert.equal(text, planRescheduledMessage({ fullName: "Test Lead", sessionWhen: WHEN, meetUrl: MEET })!.text);
    },
  );
});

test("rescheduled send, Meta refuses for another reason: no text fallback (it would not arrive either)", async () => {
  await withMeta(
    () => json({ error: { code: 131026, message: "Message undeliverable" } }, 400),
    async (graph) => {
      const r = await sendBookingRescheduled(OWNER, "Test Lead", { sessionWhen: WHEN, meetUrl: MEET });
      assert.equal(r.sent, false);
      assert.equal(r.template, BOOKING_RESCHEDULED_TEMPLATE);
      assert.equal(graph.filter((c) => (c.body as { type?: string }).type === "text").length, 0);
    },
  );
});

// ── After a cancel: booking_cancelled_v2 ─────────────────────────────────────

const HER_LINK = "https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_test_1";
const cancelText = (link: string) =>
  "Hi Priya, our call on Wednesday, 9 December 2026 at 07:00 pm IST is cancelled.\n\n" +
  `📅 Still want to talk? Pick a new time here:\n${link}\n\n` +
  "If you did not cancel this call, just reply here and I will fix it.";

test("cancelled: first name and the cancelled slot with IST; the text fallback word for word; no slot sends nothing", () => {
  const p = planCancelledMessage({ fullName: "Priya Sharma", sessionWhen: WHEN, bookLink: HER_LINK })!;
  assert.equal(p.template, BOOKING_CANCELLED_TEMPLATE);
  assert.equal(BOOKING_CANCELLED_TEMPLATE, "booking_cancelled_v2");
  assert.deepEqual(p.params, ["Priya", `${WHEN} IST`]);
  assert.equal(p.text, cancelText(HER_LINK));
  assert.equal(planCancelledMessage({ fullName: "Priya", sessionWhen: WHEN })!.text, cancelText("https://www.swapnilumbarkarfitness.in/decode"), "no link of her own: /decode");
  assert.deepEqual(planCancelledMessage({ fullName: "Priya", sessionWhen: `${WHEN} IST` })!.params, ["Priya", `${WHEN} IST`], "IST never doubled");
  assert.equal(planCancelledMessage({ fullName: "Priya", sessionWhen: "" }), null);
  assert.equal(planCancelledMessage({ fullName: "", sessionWhen: WHEN })!.params[0], "there");
  assert.equal(FREE_CALL_BOOKING_URL, "https://cal.com/swapnilumbarkarfitness/60min");
});

test("cancelled send: one Graph call, the template with two params and no button component (the URL is static)", async () => {
  await withMeta(ok, async (graph) => {
    const r = await sendBookingCancelled(OWNER, "Test Lead", { sessionWhen: WHEN, bookLink: HER_LINK });
    assert.equal(r.sent, true);
    assert.equal(r.template, BOOKING_CANCELLED_TEMPLATE);
    assert.equal(r.reason, "template");
    assert.equal(graph.length, 1);
    assert.equal(tpl(graph[0]).name, BOOKING_CANCELLED_TEMPLATE);
    assert.deepEqual(paramsOf(graph[0]), ["Test", `${WHEN} IST`]);
    assert.deepEqual((tpl(graph[0]).components ?? []).map((c) => c.type), ["body"]);
  });
});

test("cancelled send, template not approved yet: the same words once as a free-form text, never both", async () => {
  for (const error of [
    { code: 132001, message: "Template name does not exist in the translation" },
    { code: 132000, message: "Number of parameters does not match the expected number of params" },
  ]) {
    await withMeta(
      (body) => ((body as { type?: string }).type === "template" ? json({ error }, 400) : ok()),
      async (graph) => {
        const r = await sendBookingCancelled(HER, "Priya Sharma", { sessionWhen: WHEN, bookLink: HER_LINK });
        assert.equal(r.sent, true, String(error.code));
        assert.equal(r.template, BOOKING_CANCELLED_TEXT);
        assert.equal(r.reason, "template_unavailable");
        const texts = graph.filter((c) => (c.body as { type?: string }).type === "text");
        assert.equal(texts.length, 1);
        assert.equal((texts[0].body as { text: { body: string } }).text.body, cancelText(HER_LINK));
      },
    );
  }
});

test("cancelled send, Meta refuses for another reason: no text fallback; no slot: no call at all", async () => {
  await withMeta(
    () => json({ error: { code: 131026, message: "Message undeliverable" } }, 400),
    async (graph) => {
      const r = await sendBookingCancelled(HER, "Priya Sharma", { sessionWhen: WHEN });
      assert.equal(r.sent, false);
      assert.equal(r.template, BOOKING_CANCELLED_TEMPLATE);
      assert.equal(graph.filter((c) => (c.body as { type?: string }).type === "text").length, 0);
    },
  );
  await withMeta(ok, async (graph) => {
    const r = await sendBookingCancelled(HER, "Priya Sharma", { sessionWhen: "" });
    assert.equal(r.sent, false);
    assert.equal(r.skipped, "no_session_time");
    assert.equal(graph.length, 0);
  });
});

test("1h, switch unset: today's call_reminder_1h with one param and nothing else", () => {
  for (const meetUrl of [MEET, "", null, undefined]) {
    assert.deepEqual(planCallReminder1h({ name: "Priya Sharma", sessionAt: SLOT, v3: false, meetUrl }), {
      attempts: [{ template: CALL_REMINDER_1H_TEMPLATE, params: ["Priya"] }],
      reason: "v3_off",
    });
  }
  assert.equal(CALL_REMINDER_1H_TEMPLATE, "call_reminder_1h", "the name today's reminder has always used");
});

test("1h, covered: call_reminder_1h_v3 with name, IST time and the Meet link, today's template behind it", () => {
  const plan = planCallReminder1h({ name: "Priya Sharma", sessionAt: SLOT, v3: true, meetUrl: MEET });
  assert.equal(plan.reason, "v3");
  assert.deepEqual(plan.attempts, [
    { template: CALL_REMINDER_1H_V2_TEMPLATE, params: ["Priya", `${formatSessionTimeIST(SLOT)} IST`, MEET] },
    { template: CALL_REMINDER_1H_TEMPLATE, params: ["Priya"] },
  ]);
  assert.match(plan.attempts[0].params[1], /^7:00\s?pm IST$/i);
  assert.equal(plan.attempts.at(-1)?.template, CALL_REMINDER_1H_TEMPLATE, "the last attempt is always today's");
});

test("1h, covered but no usable Meet link: today's template for that booking", () => {
  for (const meetUrl of ["", null, "https://zoom.us/j/123", "http://meet.google.com/abc-defg-hij", `${MEET}\nx`, `${MEET} x`, "meet.google.com/abc"]) {
    const plan = planCallReminder1h({ name: "Priya", sessionAt: SLOT, v3: true, meetUrl });
    assert.deepEqual(plan.attempts, [{ template: CALL_REMINDER_1H_TEMPLATE, params: ["Priya"] }], String(meetUrl));
    assert.equal(plan.reason, "no_meet_link");
  }
  assert.equal(isGoogleMeetUrl(`${MEET}?authuser=0`), true);
});

test("the Meet link is read from Cal.com the way the admin dashboard reads it, Meet links only", () => {
  assert.equal(meetUrlOf({ meetingUrl: MEET }), MEET);
  assert.equal(meetUrlOf({ location: MEET }), MEET);
  assert.equal(meetUrlOf({ metadata: { videoCallUrl: MEET } }), MEET);
  assert.equal(meetUrlOf({ location: "integrations:google:meet", references: [{}, { meetingUrl: MEET }] }), MEET);
  assert.equal(meetUrlOf({ location: "https://zoom.us/j/1", meetingUrl: "https://app.cal.com/video/x" }), "");
  assert.equal(meetUrlOf(null), "");
  const withLink = normaliseUpcoming({ uid: "u1", start: "2026-12-09T13:30:00Z", meetingUrl: MEET });
  assert.equal(withLink?.meetUrl, MEET);
  const without = normaliseUpcoming({ uid: "u2", start: "2026-12-09T13:30:00Z" });
  assert.equal(without && "meetUrl" in without, false, "no key at all when there is no link");
});

function booking(over: Partial<UpcomingBooking> = {}): UpcomingBooking {
  return {
    uid: "bk_123456",
    startMs: SLOT,
    status: "accepted",
    eventSlug: "60min",
    phones: ["9876543210"],
    name: "Priya Sharma",
    email: "priya@example.com",
    rescheduledFromUid: "",
    meetUrl: MEET,
    ...over,
  };
}

test("meetUrlFor: her phone, her slot (within 5 min), a live free call; never another woman's link", () => {
  assert.equal(meetUrlFor([booking()], HER, SLOT), MEET);
  assert.equal(meetUrlFor([booking()], "9876543210", SLOT + 4 * 60000), MEET);
  assert.equal(meetUrlFor([booking()], HER, SLOT + 60 * 60000), "", "a moved slot is not this reminder's");
  assert.equal(meetUrlFor([booking({ phones: ["9000000001"] })], HER, SLOT), "");
  assert.equal(meetUrlFor([booking({ status: "cancelled" })], HER, SLOT), "");
  assert.equal(meetUrlFor([booking({ eventSlug: "paid-call" })], HER, SLOT), "");
  assert.equal(meetUrlFor([booking({ meetUrl: undefined })], HER, SLOT), "");
  assert.equal(meetUrlFor(null, HER, SLOT), "", "Cal.com unreadable");
});

// ── The cron, read as source ─────────────────────────────────────────────────

const CRON = src("app/api/cron/payment-reminder/route.ts");

test("cron: the 1h loop sends what planCallReminder1h planned, and reads Cal.com again only when the switch covers someone", () => {
  assert.match(CRON, /const v3Mode = waTemplatesV3Mode\(process\.env\.WA_TEMPLATES_V3\);/);
  assert.match(
    CRON,
    /const meetBookings = call1Covered\.length\s*\?\s*await readUpcomingCalBookings\(\{ apiKey: process\.env\.CAL_API_KEY \}\)\s*:\s*null;/,
    "unset covers nobody, so no extra read",
  );
  const loop = CRON.indexOf("for (const c of call1Plan.candidates)");
  const write = CRON.indexOf("await writeStamps(call1Stamps)");
  const body = CRON.slice(loop, write);
  assert.match(body, /call1Sends\.get\(c\)/);
  assert.match(body, /sendWhatsAppTemplate\(c\.phone, attempt\.template, attempt\.params, language\)/);
  assert.match(body, /if \(n > 0 && !takeSend\(\)\) break;/, "a fallback asks the budget as a second send");
  assert.match(body, /template: usedTemplate/, "the result names what actually went out");
  assert.doesNotMatch(body, /\[firstNameOf\(c\.name\)\]/, "params come from the plan only");
  // Planned after the opt-out filter, before the dry run answers.
  assert.ok(CRON.indexOf('applyOptOut(call1Plan.candidates, optedOut, "booking")') < CRON.indexOf("const call1Sends"));
  assert.ok(CRON.indexOf("const call1Sends") < CRON.indexOf("if (dryRun)"));
  assert.match(CRON, /wouldUseTemplate: call1Sends\.get\(c\)\?\.attempts\[0\]\?\.template \?\? CALL_TEMPLATE_1H/);
  // The 24h reminder sends what planCallReminder24h planned (call_reminder_24h_v3
  // with the report line, or today's), today's behind it on a config error
  // (lib/report-reminders.test.ts covers the rules).
  const loop24 = CRON.indexOf("for (const c of call24Plan.candidates)");
  const body24 = CRON.slice(loop24, CRON.indexOf("await writeStamps(call24Stamps)"));
  assert.match(body24, /call24Sends\.get\(c\)/);
  assert.match(body24, /await sendTemplateAttempts\(/);
  assert.match(body24, /sendWhatsAppTemplate\(c\.phone, attempt\.template, attempt\.params, language\)/);
  assert.match(body24, /template: usedTemplate/);
  assert.doesNotMatch(body24, /\[firstNameOf\(c\.name\)/, "params come from the plan only");
  assert.ok(CRON.indexOf('applyOptOut(call24Plan.candidates, optedOut, "booking")') < CRON.indexOf("const call24Sends"));
  assert.ok(CRON.indexOf("const call24Sends") < CRON.indexOf("if (dryRun)"));
  // ONE flow-state read for the run, none when the switch covers nobody.
  assert.equal([...CRON.matchAll(/readFlowStates\(/g)].length, 1);
  assert.match(CRON, /flowPhones\.length \? await readFlowStates\(ledgerDb, flowPhones\) : new Map\(\)/);
});

// ── Quick-reply taps on the webhook ──────────────────────────────────────────

const tap = (label: string, over: Partial<WaInbound> = {}): WaInbound => ({
  from: HER,
  id: "wamid.tap1",
  timestamp: String(Math.floor((NOW - 60_000) / 1000)),
  type: "button",
  button: { text: label, payload: label },
  ...over,
});
const asInbound = (m: WaInbound, phone = HER): PrecallInbound => ({
  phone,
  type: String(m.type ?? ""),
  timestampS: Number(m.timestamp) || null,
  message: m,
});

test("the two buttons are recognised from a template tap or an interactive reply, never from typed text", () => {
  assert.equal(quickReplyOf(tap(BOOKING_V3_CONFIRM_BUTTON)), "confirm");
  assert.equal(quickReplyOf(tap(BOOKING_V3_RESCHEDULE_BUTTON)), "reschedule");
  assert.equal(quickReplyOf({ type: "button", button: { text: "  i need to RESCHEDULE " } }), "reschedule");
  assert.equal(quickReplyOf({ type: "interactive", interactive: { button_reply: { id: "x", title: "Confirm my call" } } }), "confirm");
  assert.equal(quickReplyOf({ type: "text", text: { body: "I need to reschedule" } }), null);
  assert.equal(quickReplyOf({ type: "button", button: { text: "Stop promotions" } }), null);
  assert.equal(quickReplyOf(null), null);
});

const storyInput = (inbound: PrecallInbound) => ({
  mode: "on" as const,
  trusted: true,
  inbound,
  optedOut: false,
  bookings: [booking({ startMs: NOW + 26 * HOUR })],
  sentUids: new Set<string>(),
  now: NOW,
});

test("'Confirm my call' is her reply: the pre-call story path takes it (button and interactive)", () => {
  const button = asInbound(tap(BOOKING_V3_CONFIRM_BUTTON));
  assert.equal(inboundSkip("on", true, button, NOW), null);
  assert.equal(decidePrecallStory(storyInput(button)).send, true);
  const interactive = asInbound({ ...tap(""), type: "interactive", button: undefined, interactive: { button_reply: { id: "c", title: BOOKING_V3_CONFIRM_BUTTON } } });
  assert.equal(decidePrecallStory(storyInput(interactive)).send, true);
  // Still gated by PRECALL_STORY_AUTOSEND, exactly as any other reply.
  assert.deepEqual(decidePrecallStory({ ...storyInput(button), mode: "off" }), { send: false, reason: "switch_off" });
  // And the webhook's extraction keeps the tap.
  const list = precallInboundsOf({ entry: [{ changes: [{ value: { messages: [tap(BOOKING_V3_CONFIRM_BUTTON)] } }] }] });
  assert.equal(list.length, 1);
  assert.equal(list[0].type, "button");
});

test("'Confirm my call' tap reaches the story send end to end", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable: the once-only marker needs a ledger");
  const sent: string[] = [];
  const out = await runPrecallStory([asInbound(tap(BOOKING_V3_CONFIRM_BUTTON))], { mode: "on", trusted: true }, {
    readBookings: async () => [booking({ startMs: NOW + 26 * HOUR })],
    isOptedOut: async () => false,
    isMessagesOff: async () => false,
    db: async () => opened.db,
    sendVideo: async (to, link) => {
      sent.push(`${to}|${link}`);
      return { sent: true, messageId: "wamid.v" };
    },
    sendText: async () => assert.fail("the video went"),
    appendMessage: async () => {},
    now: () => NOW,
    log: () => {},
    error: () => {},
  });
  assert.deepEqual(out.map((o) => o.result), ["sent_video"]);
  assert.deepEqual(sent, [`${HER}|${STORY_VIDEO_URL}`]);
});

test("'I need to reschedule' never gets the story", () => {
  const r = asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON));
  assert.equal(inboundSkip("on", true, r, NOW), "reschedule_tap");
  assert.deepEqual(decidePrecallStory(storyInput(r)), { send: false, reason: "reschedule_tap" });
});

const resched = (over: Partial<Parameters<typeof decideRescheduleReply>[0]> = {}) =>
  decideRescheduleReply({
    mode: "on",
    trusted: true,
    inbound: asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON)),
    optedOut: false,
    bookings: [booking({ startMs: NOW + 26 * HOUR })],
    now: NOW,
    ...over,
  });

test("reschedule reply: her Cal.com reschedule link when Cal.com shows her booking", () => {
  const d = resched();
  assert.ok(d.send);
  if (!d.send) return;
  assert.equal(d.booking?.uid, "bk_123456");
  assert.equal(d.text, `No problem 🙂\n\n📅 You can pick a new time for our call here:\n${CAL_RESCHEDULE_BASE}bk_123456\n\nSwapnil`);
  assert.equal(calRescheduleLink("bk_123456"), "https://cal.com/reschedule/bk_123456");
  assert.equal(calRescheduleLink("a b/../x"), "", "only a plain token becomes a link");
  // A call starting in ten minutes can still be moved.
  const soon = resched({ bookings: [booking({ startMs: NOW + 10 * 60000 })] });
  assert.ok(soon.send && soon.text.includes(CAL_RESCHEDULE_BASE));
});

test("reschedule reply: no booking found or Cal.com unreadable, a short line asking for a better time", () => {
  const ask = rescheduleReplyText("");
  for (const bookings of [null, [], [booking({ phones: ["9000000001"] })], [booking({ status: "cancelled" })], [booking({ startMs: NOW - HOUR })]]) {
    const d = resched({ bookings });
    assert.ok(d.send, JSON.stringify(bookings));
    if (d.send) assert.equal(d.text, ask);
  }
  assert.doesNotMatch(ask, /https?:/);
});

test("reschedule reply: off, untrusted, stale, opted out, typed text, and owner mode for her are all no", () => {
  const reason = (d: ReturnType<typeof decideRescheduleReply>) => (d.send ? "send" : d.reason);
  assert.equal(reason(resched({ mode: "off" })), "switch_off");
  assert.equal(reason(resched({ trusted: false })), "untrusted");
  assert.equal(reason(resched({ inbound: asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON, { timestamp: String(Math.floor((NOW - 30 * HOUR) / 1000)) })) })), "window_closed");
  assert.equal(reason(resched({ optedOut: true })), "opted_out");
  assert.equal(reason(resched({ optedOut: null })), "send", "an unreadable list still answers a booking question");
  assert.equal(reason(resched({ inbound: asInbound({ from: HER, type: "text", text: { body: "I need to reschedule" } }) })), "not_reschedule_tap");
  assert.equal(reason(resched({ inbound: asInbound(tap(BOOKING_V3_CONFIRM_BUTTON)) })), "not_reschedule_tap");
  assert.equal(reason(resched({ mode: "owner" })), "not_owner_test");
  const ownerTap = asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON, { from: OWNER }), OWNER);
  assert.equal(reason(resched({ mode: "owner", inbound: ownerTap, bookings: [booking({ phones: ["7987880954"], name: "Test Lead" })] })), "send");
  assert.equal(reason(resched({ mode: "owner", inbound: ownerTap, bookings: null })), "send", "his phone alone is enough");
});

test("rescheduleTapsOf keeps only reschedule taps, the latest per sender", () => {
  const taps = rescheduleTapsOf({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                tap(BOOKING_V3_RESCHEDULE_BUTTON, { id: "a", timestamp: "100" }),
                tap(BOOKING_V3_RESCHEDULE_BUTTON, { id: "b", timestamp: "200" }),
                tap(BOOKING_V3_CONFIRM_BUTTON, { from: "919000000002", id: "c" }),
                { from: "919000000003", id: "d", type: "text", text: { body: "I need to reschedule" } },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.deepEqual(taps.map((t) => t.message.id), ["b"]);
  assert.deepEqual(rescheduleTapsOf(null), []);
});

// ── The reschedule runner, on node:sqlite as D1 ──────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(src("migrations/0008_booking_claims.sql"));
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite };
}

function rescheduleHarness(db: D1Database | null, over: Partial<RescheduleDeps> & { text?: StorySendResult } = {}) {
  const sent: string[] = [];
  const mirrored: string[] = [];
  const calls = { cal: 0 };
  const deps: RescheduleDeps = {
    readBookings: async () => {
      calls.cal++;
      return [booking({ startMs: NOW + 26 * HOUR })];
    },
    isOptedOut: async () => false,
    isMessagesOff: async () => false,
    db: async () => db,
    sendText: async (to, text) => {
      sent.push(`${to}|${text}`);
      return over.text ?? { sent: true, messageId: "wamid.r" };
    },
    appendMessage: async (m) => {
      mirrored.push(`${m.direction}|${m.phone}|${m.text}`);
    },
    now: () => NOW,
    log: () => {},
    error: () => {},
    ...over,
  };
  return { deps, sent, mirrored, calls };
}

test("runner: one reply per tapped message, mirrored into her thread; a repeat delivery is not answered twice", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const h = rescheduleHarness(opened.db);
  const taps = [asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))];
  const first = await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(first.map((o) => o.result), ["sent_link"]);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0], /^919876543210\|No problem 🙂\n\n📅 You can pick a new time for our call here:\nhttps:\/\/cal\.com\/reschedule\/bk_123456/);
  assert.match(h.mirrored[0], /^out\|919876543210\|\[reschedule reply\] No problem/);
  const again = await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(again.map((o) => o.result), ["already_replied"]);
  assert.equal(h.sent.length, 1);
  const rows = opened.sqlite.prepare("SELECT uid, kind FROM booking_claims").all().map(plain);
  assert.deepEqual(rows, [{ uid: "wamid.tap1", kind: RESCHEDULE_CLAIM_KIND }]);
});

test("runner: a refused send frees the marker; no ledger still answers; Cal.com down asks for a time", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const refused = rescheduleHarness(opened.db, { text: { sent: false, error: "131047: window closed" } });
  const taps = [asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))];
  assert.deepEqual((await runRescheduleReplies(taps, { mode: "on", trusted: true }, refused.deps)).map((o) => o.result), ["send_failed"]);
  assert.equal(Number((opened.sqlite.prepare("SELECT COUNT(*) AS n FROM booking_claims").get() as { n: number }).n), 0);
  assert.equal(refused.mirrored.length, 0, "nothing mirrored that did not go");

  const noLedger = rescheduleHarness(null, { readBookings: async () => null });
  assert.deepEqual((await runRescheduleReplies(taps, { mode: "on", trusted: true }, noLedger.deps)).map((o) => o.result), ["sent_ask_time"]);
  assert.match(noLedger.sent[0], /Please reply here with a day and time/);
});

test("runner: switch off or a confirm tap does no lookup and sends nothing", async () => {
  const h = rescheduleHarness(null, {
    readBookings: async () => assert.fail("no Cal.com read"),
    isOptedOut: async () => assert.fail("no opt-out read"),
  });
  const off = await runRescheduleReplies([asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))], { mode: "off", trusted: true }, h.deps);
  assert.deepEqual(off.map((o) => o.result), ["switch_off"]);
  const confirm = await runRescheduleReplies([asInbound(tap(BOOKING_V3_CONFIRM_BUTTON))], { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(confirm.map((o) => o.result), ["not_reschedule_tap"]);
  assert.equal(h.sent.length, 0);
});

test("runner: onAsked is told once per claimed tap, with her booking; a repeat delivery does not tell it again", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  const asked: { id: string; uid: string | null }[] = [];
  const h = rescheduleHarness(opened.db, {
    onAsked: async (tapped, bk) => {
      asked.push({ id: String(tapped.message.id), uid: bk?.uid ?? null });
    },
  });
  const taps = [asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))];
  await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps);
  assert.deepEqual(asked, [{ id: "wamid.tap1", uid: "bk_123456" }]);
  await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps);
  assert.equal(asked.length, 1, "the duplicate delivery is silent");
  assert.equal(h.sent.length, 1, "her reply went once, as before");
});

test("runner: onAsked is not told for a tap that is skipped, and a throw in it never costs her the reply", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  let told = 0;
  const count = async () => { told++; };
  // Switch off, an untrusted delivery, and a confirm tap: nobody asked to reschedule.
  const skipped = rescheduleHarness(opened.db, { onAsked: count });
  await runRescheduleReplies([asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))], { mode: "off", trusted: true }, skipped.deps);
  await runRescheduleReplies([asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))], { mode: "on", trusted: false }, skipped.deps);
  await runRescheduleReplies([asInbound(tap(BOOKING_V3_CONFIRM_BUTTON))], { mode: "on", trusted: true }, skipped.deps);
  assert.equal(told, 0);
  assert.equal(skipped.sent.length, 0);

  const throwing = rescheduleHarness(opened.db, { onAsked: async () => { throw new Error("alert down"); } });
  const out = await runRescheduleReplies([asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))], { mode: "on", trusted: true }, throwing.deps);
  assert.deepEqual(out.map((o) => o.result), ["sent_link"]);
  assert.equal(throwing.sent.length, 1);

  // Not wired at all: the reply is exactly as before.
  const plainRun = rescheduleHarness(null);
  const out2 = await runRescheduleReplies([asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON, { id: "wamid.tap2" }))], { mode: "on", trusted: true }, plainRun.deps);
  assert.deepEqual(out2.map((o) => o.result), ["sent_link"]);
});

// ── The webhook route, read as source ────────────────────────────────────────

const ROUTE = src("app/api/whatsapp-webhook/route.ts");

test("route: the reschedule reply is registered only through after(), only when WA_TEMPLATES_V3 is not off", () => {
  const mode = ROUTE.indexOf("waTemplatesV3Mode(process.env.WA_TEMPLATES_V3)");
  const gate = ROUTE.indexOf('if (v3Mode !== "off")', mode);
  const afterCall = ROUTE.indexOf("after(async () => {", gate);
  const run = ROUTE.indexOf("await runRescheduleReplies(", afterCall);
  assert.ok(mode > 0 && gate > mode && afterCall > gate && run > afterCall, "switch → gate → after() → run");
  assert.ok(ROUTE.indexOf("await processWebhook(") < mode, "her tap is stored first");
  assert.doesNotMatch(ROUTE, /\n\s*runRescheduleReplies\(/, "never a bare promise");
  assert.match(ROUTE, /runRescheduleReplies\(taps, \{ mode: v3Mode, trusted: gate\.trusted \}/);
  // One Cal.com read shared by the story and the reschedule reply.
  assert.equal(ROUTE.split("readUpcomingCalBookings({").length - 1, 1);
  assert.match(ROUTE, /return NextResponse\.json\(\{ ok: true \}\);\n\}\s*$/);
});

// ── The FINAL FOR SUBMISSION blocks against the code ─────────────────────────

const DRAFT = src("docs/whatsapp-templates-draft-2026-12-07.md");

function finalBlock(name: string) {
  const at = DRAFT.indexOf(`## FINAL FOR SUBMISSION: \`${name}\``);
  assert.ok(at > 0, `${name} has a FINAL FOR SUBMISSION block`);
  const next = DRAFT.indexOf("\n## ", at + 5);
  const block = DRAFT.slice(at, next > 0 ? next : undefined);
  const body = block.match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "";
  return { block, body };
}

const BANNED = /\b(unlock\w*|elevat\w*|transform\w*|journey\w*|weigh\w*)\b/i;

/** Every template the code sends under WA_TEMPLATES_V3, plus her quiz result:
 *  the premium copy of 7-Dec-2026. */
const SENT_NOW = [
  BOOKING_CONFIRMED_V3_TEMPLATE,
  BOOKING_RESCHEDULED_TEMPLATE,
  BOOKING_CANCELLED_TEMPLATE,
  CALL_REMINDER_24H_V2_TEMPLATE,
  CALL_REMINDER_1H_V2_TEMPLATE,
  ASSESSMENT_RESULT_TEMPLATE,
];
/** The earlier versions' blocks stay in the draft as history; the wording rules still hold for them. */
const HISTORY = ["booking_confirmed_free_v3", "call_reminder_1h_v2", "booking_rescheduled_v1", "booking_cancelled_v1"];

const PREMIUM = src("docs/whatsapp-premium-copy-2026-12-07.md");
/** The ```text body of `### \`name\`` in Part B of the premium copy. */
function partB(name: string) {
  const start = PREMIUM.indexOf("## Part B.");
  assert.ok(start > 0, "the premium copy has a Part B");
  const at = PREMIUM.indexOf(`### \`${name}\``, start);
  assert.ok(at > 0, `${name} is in Part B`);
  return PREMIUM.slice(at).match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "";
}

test("the code sends the six premium versions submitted 7-Dec-2026, and each block is Part B word for word", () => {
  assert.deepEqual(SENT_NOW, [
    "booking_confirmed_free_v4",
    "booking_rescheduled_v2",
    "booking_cancelled_v2",
    "call_reminder_24h_v3",
    "call_reminder_1h_v3",
    "assessment_result_v2",
  ]);
  for (const name of SENT_NOW) {
    const { block, body } = finalBlock(name);
    assert.match(block, new RegExp(`\\| Name \\| \`${name}\` \\|`), name);
    assert.equal(body, partB(name), `${name}: the FINAL block is the submitted wording`);
  }
  // Her result's own record carries the same body, params and button.
  const approved = src("docs/templates/approved/assessment_result_v2.md");
  assert.equal(approved.match(/```text\n([\s\S]*?)\n```/)?.[1], partB(ASSESSMENT_RESULT_TEMPLATE));
  assert.match(approved, /\| Category \| UTILITY \|/);
  assert.match(approved, /\| Body parameters \| 4 \|/);
  assert.ok(approved.includes("`https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}`"));
});

test("every final block: UTILITY, en, no header, wording rules, no story, no price", () => {
  for (const name of [...SENT_NOW, ...HISTORY]) {
    const { block, body } = finalBlock(name);
    assert.ok(body.length > 20, `${name} has a body`);
    assert.match(block, /\| Category \| UTILITY \|/);
    assert.match(block, /\| Language \| en /);
    assert.match(block, /\| Header \| none \|/);
    assert.doesNotMatch(block, /[—–]/, "no em or en dash");
    assert.doesNotMatch(body, BANNED, "none of the banned words");
    assert.doesNotMatch(body, /₹|rs\.?\s*\d|\brupees?\b|price|fee|offer|discount|\d{2},?\d{3}/i, "no price, no offer");
    assert.doesNotMatch(body, /kshama|story|testimonial|video|image|before and after|kg\b|inches/i, "no client proof: it must stay Utility");
    assert.doesNotMatch(body, /^\{\{\d+\}\}|\{\{\d+\}\}$/, "Meta refuses a body that starts or ends with a variable");
  }
});

test("placeholders match what the code sends: v4 takes 2, 1h v3 takes 3, rescheduled v2 takes 3; the buttons are the webhook's labels", () => {
  const count = (body: string) => {
    const nums = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), "{{1}}, {{2}}, ... in order with no gap");
    return nums.length;
  };
  const v3 = finalBlock(BOOKING_CONFIRMED_V3_TEMPLATE);
  const sentV3 = planBookingConfirmation({ fullName: "Priya", sessionWhen: WHEN, flag: null, v3Flag: "on" });
  assert.equal(count(v3.body), sentV3.params.length);
  assert.ok(v3.block.includes(`\`${BOOKING_V3_CONFIRM_BUTTON}\``) && v3.block.includes(`\`${BOOKING_V3_RESCHEDULE_BUTTON}\``));
  assert.match(v3.block, /Quick reply/);
  for (const label of [BOOKING_V3_CONFIRM_BUTTON, BOOKING_V3_RESCHEDULE_BUTTON]) assert.ok(label.length <= 25, "Meta's quick-reply limit");

  const h1 = finalBlock(CALL_REMINDER_1H_V2_TEMPLATE);
  const sentH1 = planCallReminder1h({ name: "Priya", sessionAt: SLOT, v3: true, meetUrl: MEET }).attempts[0];
  assert.equal(sentH1.template, CALL_REMINDER_1H_V2_TEMPLATE);
  assert.equal(count(h1.body), sentH1.params.length);
  assert.match(h1.block, /`\{\{3\}\}` = `https:\/\/meet\.google\.com\//, "the sample for {{3}} is a Meet link");
  assert.match(h1.block, /\*\*Buttons\*\*: none/);

  const rs = finalBlock(BOOKING_RESCHEDULED_TEMPLATE);
  const sentRs = planRescheduledMessage({ fullName: "Priya", sessionWhen: WHEN, meetUrl: MEET })!;
  assert.equal(count(rs.body), sentRs.params.length);
  assert.ok(rs.block.includes(`\`${BOOKING_V3_CONFIRM_BUTTON}\``) && rs.block.includes(`\`${BOOKING_V3_RESCHEDULE_BUTTON}\``));
  assert.match(rs.block, /Quick reply/);
  assert.match(rs.block, /`\{\{3\}\}` = `https:\/\/meet\.google\.com\//);
  // The free-form fallback carries the same three values (it reads like the
  // booking_rescheduled_v2 words, docs/whatsapp-premium-copy-2026-12-07.md).
  for (const v of sentRs.params) assert.ok(sentRs.text.includes(v), v);

  // 24h v3: the same two params as today's (the time without IST), the same two quick replies.
  const h24 = finalBlock(CALL_REMINDER_24H_V2_TEMPLATE);
  const sent24 = planCallReminder24h({ name: "Priya", phone: HER, sessionAt: SLOT, v3: true, flows: new Map() }).attempts[0];
  assert.equal(sent24.template, CALL_REMINDER_24H_V2_TEMPLATE);
  assert.equal(count(h24.body), 2);
  assert.equal(count(h24.body), sent24.params.length);
  assert.match(h24.body, /\{\{2\}\} IST/, "the body adds IST, so {{2}} is the time alone");
  assert.doesNotMatch(sent24.params[1], /IST/);
  assert.ok(h24.block.includes(`\`${BOOKING_V3_CONFIRM_BUTTON}\``) && h24.block.includes(`\`${BOOKING_V3_RESCHEDULE_BUTTON}\``));
  assert.match(h24.block, /Quick reply/);
});

test("assessment_result_v2: four body values as the code sends them, and one dynamic URL button that takes her lead id", async () => {
  const ar = finalBlock(ASSESSMENT_RESULT_TEMPLATE);
  const nums = [...ar.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  assert.deepEqual(nums, [1, 2, 3, 4], "{{1}} to {{4}} in order with no gap");
  assert.match(ar.block, /Visit website, dynamic URL/);
  assert.doesNotMatch(ar.block, /Quick reply/);
  assert.ok(ar.block.includes("`View my result` → `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}`"));
  await withMeta(ok, async (graph) => {
    const r = await sendAssessmentResult(OWNER, "Test Lead", "dq_1_abc", { score: "43", markers: "3", completedOn: "7 December 2026" });
    assert.equal(r.sent, true);
    assert.equal(graph.length, 1);
    assert.equal(tpl(graph[0]).name, ASSESSMENT_RESULT_TEMPLATE);
    assert.deepEqual(paramsOf(graph[0]), ["Test", "7 December 2026", "43", "3"]);
    assert.equal(paramsOf(graph[0]).length, nums.length);
    const button = (tpl(graph[0]).components ?? []).find((c) => c.type === "button") as unknown as { sub_type: string; parameters: { text: string }[] };
    assert.equal(button.sub_type, "url");
    assert.deepEqual(button.parameters.map((p) => p.text), ["dq_1_abc"], "her lead id fills the button's {{1}}");
  });
});

test("booking_cancelled_v2: two placeholders as the code sends, one static URL button to the free call, the fallback mirrors it", () => {
  const cx = finalBlock(BOOKING_CANCELLED_TEMPLATE);
  const sent = planCancelledMessage({ fullName: "Priya", sessionWhen: WHEN })!;
  const nums = [...cx.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  assert.deepEqual(nums, [1, 2], "{{1}}, {{2}} in order with no gap");
  assert.equal(nums.length, sent.params.length);
  assert.equal(
    cx.body,
    "Hi {{1}}, our call on {{2}} is cancelled.\n\n" +
      "📅 Still want to talk? Pick a new time with the button below.\n\n" +
      "If you did not cancel this call, just reply here and I will fix it.",
  );
  // One static URL button; no quick replies, so no tap to answer.
  assert.match(cx.block, /Visit website, static URL/);
  assert.doesNotMatch(cx.block, /Quick reply/);
  assert.ok(cx.block.includes(`\`${BOOKING_CANCELLED_BUTTON}\` → \`${FREE_CALL_BOOKING_URL}\``));
  assert.ok(BOOKING_CANCELLED_BUTTON.length <= 25, "Meta's button text limit");
  assert.doesNotMatch(FREE_CALL_BOOKING_URL, /\{\{/, "static: nothing is sent for the button");
  assert.match(cx.block, /`\{\{1\}\}` = `Priya`/);
  assert.match(cx.block, /`\{\{2\}\}` = `Wednesday, 9 December 2026 at 06:00 pm IST`/);
  // The free-form fallback reads like the booking_cancelled_v2 words
  // (docs/whatsapp-premium-copy-2026-12-07.md): the same values, the link in
  // the body in place of the button.
  const text = sent.text.split("\n\n");
  assert.equal(text[0], `Hi Priya, our call on ${sent.params[1]} is cancelled.`);
  assert.equal(text[1], `📅 Still want to talk? Pick a new time here:\n${DECODE_PAGE_URL}`);
  assert.equal(text[2], "If you did not cancel this call, just reply here and I will fix it.");
});

test("the free-form text after a reschedule follows the same wording rules", () => {
  for (const meetUrl of [MEET, ""]) {
    const s = planRescheduledMessage({ fullName: "Priya", sessionWhen: WHEN, meetUrl })!.text;
    assert.doesNotMatch(s, /[—–]/);
    assert.doesNotMatch(s, BANNED);
    assert.doesNotMatch(s, /₹|price|fee/i);
  }
});

test("the free-form text after a cancel follows the same wording rules", () => {
  const s = planCancelledMessage({ fullName: "Priya", sessionWhen: WHEN })!.text;
  assert.doesNotMatch(s, /[—–]/);
  assert.doesNotMatch(s, BANNED);
  assert.doesNotMatch(s, /₹|price|fee/i);
});

test("the reschedule replies follow the same wording rules", () => {
  for (const s of [rescheduleReplyText(""), rescheduleReplyText(calRescheduleLink("bk_123456"))]) {
    assert.doesNotMatch(s, /[—–]/);
    assert.doesNotMatch(s, BANNED);
    assert.doesNotMatch(s, /₹|price|fee/i);
    assert.match(s, /\n\nSwapnil$/);
    assert.doesNotMatch(s, /- Swapnil/);
  }
});

// ── The pre-call story: one place, the owner's words ─────────────────────────

test("the story lives in one block, and the caption is the owner's 7-Dec words, under WhatsApp's caption limit", () => {
  assert.equal(STORY_VIDEO_URL, PRECALL_STORY.videoUrl);
  assert.equal(STORY_VIDEO_BYTES, PRECALL_STORY.videoBytes);
  assert.equal(PRECALL_STORY.id, "kshama-handa-2-weeks");
  assert.ok(STORY_VIDEO_BYTES < WHATSAPP_VIDEO_MAX_BYTES);
  assert.equal(
    STORY_CAPTION,
    "Before our call, watch Kshama's story. It is 90 seconds.\n\n" +
      "She is 55, and half her thyroid was removed. Nothing she tried had worked.\n\n" +
      'In her first 15 days with me: 1.5 kg down and 3 inches off her waist. In her words: "Already people are noticing the change."\n\n' +
      "Watch it, and bring your own questions to our call.\n\n" +
      "- Swapnil",
  );
  assert.equal(WHATSAPP_CAPTION_MAX_CHARS, 1024);
  assert.ok(STORY_CAPTION.length <= WHATSAPP_CAPTION_MAX_CHARS, `caption is ${STORY_CAPTION.length} characters`);
  // The fallback: the same words, the link on its own line right after the first paragraph.
  assert.equal(
    STORY_TEXT_FALLBACK,
    STORY_CAPTION.replace("It is 90 seconds.\n\n", `It is 90 seconds.\n${STORY_VIDEO_URL}\n\n`),
  );
  assert.equal(STORY_TEXT_FALLBACK.split("\n")[1], STORY_VIDEO_URL);
  for (const s of [STORY_CAPTION, STORY_TEXT_FALLBACK]) {
    assert.doesNotMatch(s, /[—–]/, "no em or en dash");
    assert.doesNotMatch(s, /₹|rs\.?\s*\d|\brupees?\b|price|\bfee\b/i, "no price");
  }
});

test("runner: on his do-not-message list he still hears she asked, and she gets no reply", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite unavailable");
  let told = 0;
  const h = rescheduleHarness(opened.db, { isMessagesOff: async () => true, onAsked: async () => { told++; } });
  const taps = [asInbound(tap(BOOKING_V3_RESCHEDULE_BUTTON))];
  assert.deepEqual((await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps)).map((o) => o.result), ["messages_off"]);
  await runRescheduleReplies(taps, { mode: "on", trusted: true }, h.deps);
  assert.deepEqual([told, h.sent.length], [1, 0]);
});
