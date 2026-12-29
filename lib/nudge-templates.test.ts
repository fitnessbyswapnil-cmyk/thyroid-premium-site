/**
 * The two booking nudges: call_nudge_day1_v1 (the next morning) and
 * call_nudge_day3_v1 (day 3 to day 10).
 *
 * What is held here: the words are the owner's, word for word, with the price
 * from app/lib/pricing.ts; neither nudge goes in any form until the flag
 * call_nudge_templates_approved is on; a woman with a call fee never gets one;
 * the button and the free-form text both open her own result page, so a row
 * with no usable lead id is left out; and a woman stamped by an older nudge
 * never gets the same stage again. Who is due at all is tested in
 * lib/free-booking-nudge.test.ts.
 *
 * The route loads through "@/", so its wiring is read as source, like
 * lib/wa-cap.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FREE_NUDGE_STAGE1,
  FREE_NUDGE_STAGE2,
  FREE_NUDGE_TEXT,
  freeNudgeText,
  gateFreeNudges,
  planFreeBookingNudges,
  sendFreeNudge,
  withoutFeePayers,
  type FreeBookingNudgeColumns,
} from "./reminder-plan.ts";
import { feePhoneKey, readPayers, recordOrder, settlePaid, waiveFee } from "./call-fee-store.ts";
import { feeOrderId } from "./call-fee.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { gateOutcome } from "./decode-gate.ts";
import { readFlags, setFlag } from "./automation-flags.ts";
import { RESUME_BASE } from "./draft-message.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import type { D1Database } from "./ledger.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import { isMarketingTemplate } from "./wa-optout.ts";

const CRON = readFileSync(join(import.meta.dirname, "..", "app/api/cron/payment-reminder/route.ts"), "utf8");

const DAY1 = "call_nudge_day1_v1";
const DAY3 = "call_nudge_day3_v1";

// ── The words ────────────────────────────────────────────────────────────────

test("the two bodies are the owner's words exactly, under the new names only", () => {
  assert.deepEqual(FREE_NUDGE_TEXT, {
    [DAY1]:
      "Hi {{1}}, you finished the thyroid quiz but did not pick a call time. It is 60 minutes, one to one with me, and we go through your latest blood report. The call is ₹199. Book only if you can join on time.",
    [DAY3]:
      "Hi {{1}}, many women ask me: my reports are normal, so why is my weight not moving? On the call we look at your report, food and routine together, and I say honestly if I can help. The call is ₹199.",
  });
  for (const body of Object.values(FREE_NUDGE_TEXT)) assert.doesNotMatch(body, /[\u2013\u2014\n]/, "one paragraph, no long dash");
  for (const old of ["free_booking_nudge_v1", "free_booking_nudge_v2", "free_booking_nudge_day3_v2"]) {
    assert.equal(freeNudgeText(old, "Test Lead", "dq_test_1"), "", "an old name has no words left to send");
  }
});

test("the price in both comes from the one price in app/lib/pricing.ts", () => {
  for (const body of Object.values(FREE_NUDGE_TEXT)) assert.equal(body.split(CALL_FEE_TEXT).length, 2);
  assert.equal(readFileSync(join(import.meta.dirname, "reminder-plan.ts"), "utf8").match(/FREE_NUDGE_TEXT[\s\S]*?\n\};/)?.[0].includes("199"), false);
});

test("both are marketing to our own rules: the STOP list and the 24-hour cap hold apply", () => {
  for (const t of [DAY1, DAY3]) assert.equal(isMarketingTemplate(t), true, t);
});

// ── Her own result page ──────────────────────────────────────────────────────

test("the text ends with the page the button opens: her own result page", () => {
  assert.equal(RESUME_BASE, "https://www.swapnilumbarkarfitness.in/decode/quiz?leadId=");
  for (const t of [DAY1, DAY3]) {
    assert.equal(freeNudgeText(t, "Test Lead", "dq_test_1").split("\n\n")[1], `${RESUME_BASE}dq_test_1`, t);
    assert.ok(freeNudgeText(t, "Test Lead", "a b&c").endsWith(`${RESUME_BASE}a%20b%26c`), t);
  }
});

const COLS: FreeBookingNudgeColumns = {
  createdAt: 0, leadId: 1, name: 2, phone: 3, paid: 4, bookingStatus: 5, sessionDate: 6, email: 7, nudgeSent: 8, gateOutcome: 9,
};
const NOW = Date.parse("2026-12-29T06:00:00.000Z");
const row = (o: { id?: string; phone: string; age: number; stamped?: string }) => [
  new Date(NOW - o.age * 3600_000).toISOString(), o.id ?? "", "Test Lead", o.phone, "", "", "", "", o.stamped ?? "", "eligible",
];
const plan = (rows: string[][], stage = FREE_NUDGE_STAGE1, over: Partial<Parameters<typeof planFreeBookingNudges>[0]> = {}) =>
  planFreeBookingNudges({ rows, cols: COLS, now: NOW, cal: { bookedPhones: new Set() }, isLeadId: isLeadIdShape, ...stage, ...over });

test("a due woman carries her lead id; one whose id is blank or malformed is skipped and counted, and the others still go", () => {
  for (const [stage, age] of [[FREE_NUDGE_STAGE1, 24], [FREE_NUDGE_STAGE2, 96]] as const) {
    const p = plan(
      [
        row({ phone: "9999900001", age }),
        row({ id: "  ", phone: "9999900002", age: age + 1 }),
        row({ id: "not an id", phone: "9999900003", age: age + 2 }),
        row({ id: "dq_test_4", phone: "9999900004", age: age + 3 }),
      ],
      stage,
      { limit: 1 },
    );
    assert.deepEqual(p.candidates.map((c) => [c.phone, c.leadId]), [["9999900004", "dq_test_4"]], "and she takes no place in the limit");
    assert.equal(p.skipped.noLeadId, 3);
    assert.equal(p.skipped.overCap, 0);
  }
});

test("with no lead id column to read, nobody is planned rather than everybody", () => {
  const p = plan([row({ id: "dq_test_1", phone: "9999900001", age: 24 })], FREE_NUDGE_STAGE1, { cols: { ...COLS, leadId: -1 } });
  assert.deepEqual([p.candidates.length, p.skipped.noLeadId], [0, 1]);
});

test("a row that is not due anyway is not counted as missing a lead id", () => {
  const p = plan([row({ phone: "9999900001", age: 1 }), row({ phone: "9999900002", age: 24, stamped: "Y" })]);
  assert.equal(p.skipped.noLeadId, 0);
  assert.deepEqual([p.skipped.tooNew, p.skipped.alreadyNudged], [1, 1]);
});

test("the two nudges are a day apart: the day-3 one waits 24 hours after the first, on any of her rows", () => {
  const cols = { ...COLS, priorNudgeAt: 10 };
  const at = (hoursAgo: number) => new Date(NOW - hoursAgo * 3600_000).toISOString();
  const due = (phone: string, sentHoursAgo: number | null) => [...row({ id: "dq_test_1", phone, age: 73 }), sentHoursAgo === null ? "" : at(sentHoursAgo)];
  const p = plan([due("9999900001", 1), due("9999900002", 23), due("9999900003", 25), due("9999900004", null)], FREE_NUDGE_STAGE2, { cols });
  assert.deepEqual(p.candidates.map((c) => c.phone).sort(), ["9999900003", "9999900004"]);
  assert.equal(p.skipped.tooSoonAfterFirst, 2);

  const retook = plan([due("9999900005", null), [...row({ id: "dq_test_2", phone: "9999900005", age: 30, stamped: "" }), at(2)]], FREE_NUDGE_STAGE2, { cols });
  assert.equal(retook.candidates.length, 0, "the first nudge sits on her newer row");
});

test("a woman due for both in one run gets the first only", () => {
  const c = (phone: string) => ({ rowNumber: 2, name: "Test Lead", phone, ageMinutes: 1, leadId: "dq_test_1" });
  const g = gateFreeNudges({ stage1: [c("9999900001")], stage2: [c("919999900001"), c("9999900002")] }, true);
  assert.deepEqual([g.stage1.map((x) => x.phone), g.stage2.map((x) => x.phone)], [["9999900001"], ["9999900002"]]);
});

test("the poll reads when the first nudge went for the day-3 list", () => {
  const from = CRON.indexOf("const freeNudge2Cols: FreeBookingNudgeColumns = {");
  assert.match(CRON.slice(from, CRON.indexOf("};", from)), /priorNudgeAt: findCol\(header, FREE_NUDGE_AT_TITLE\),/);
});

test("a woman stamped by an older nudge does not get the new one for the same stage", () => {
  const p = plan([row({ id: "dq_test_1", phone: "9999900001", age: 24, stamped: "Y" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyNudged, 1);
  // The stamp is found by its column title, so the titles stay as they were.
  assert.match(CRON, /const FREE_NUDGE_SENT_TITLE = "Free Booking Nudge Sent";/);
  assert.match(CRON, /const FREE_NUDGE_AT_TITLE = "Free Booking Nudge At";/);
  assert.match(CRON, /const FREE_NUDGE2_SENT_TITLE = "Free Booking Nudge 2 Sent";/);
  assert.match(CRON, /const FREE_NUDGE2_AT_TITLE = "Free Booking Nudge 2 At";/);
});

test("In a month or two: eligible on a new quiz is nudged, an older row that says nurture_timing stays shut", () => {
  const gated = (r: string[], gate: string) => [...r.slice(0, COLS.gateOutcome), gate];
  const p = plan([
    gated(row({ id: "dq_test_1", phone: "9999900001", age: 24 }), gateOutcome({ timing: "In a month or two" })),
    gated(row({ id: "dq_test_2", phone: "9999900002", age: 25 }), "nurture_timing"),
  ]);
  assert.deepEqual(p.candidates.map((c) => c.leadId), ["dq_test_1"]);
  assert.equal(p.skipped.nurtureTiming, 1);
});

// ── Held until he says Meta approved them ────────────────────────────────────

const due = () => ({
  stage1: plan([row({ id: "dq_test_1", phone: "9999900001", age: 24 }), row({ id: "dq_test_2", phone: "9999900002", age: 25 })]).candidates,
  stage2: plan([row({ id: "dq_test_3", phone: "9999900003", age: 96 })], FREE_NUDGE_STAGE2).candidates,
});

test("not approved: neither stage has anyone to send to, and both are counted", () => {
  for (const approved of [false, null, undefined]) {
    assert.deepEqual(gateFreeNudges(due(), approved), { stage1: [], stage2: [], held: { stage1: 2, stage2: 1 } }, String(approved));
  }
});

test("approved: both lists go through untouched and nothing is counted as held", () => {
  const d = due();
  const g = gateFreeNudges(d, true);
  assert.deepEqual(g.held, { stage1: 0, stage2: 0 });
  assert.ok(g.stage1.length === 2 && g.stage1.every((c, i) => c === d.stage1[i]));
  assert.ok(g.stage2.length === 1 && g.stage2[0] === d.stage2[0]);
});

test("the stored switch decides: never set, unreadable or off holds both nudges, on lets them go", async () => {
  const heldNow = async (db: D1Database | null) => gateFreeNudges(due(), (await readFlags(db)).call_nudge_templates_approved).held;
  const saved = console.error;
  console.error = () => {};
  try {
    const broken = { prepare: () => { throw new Error("D1 down"); } } as unknown as D1Database;
    for (const db of [null, broken]) assert.deepEqual(await heldNow(db), { stage1: 2, stage2: 1 });
  } finally {
    console.error = saved;
  }
  const { db } = sqliteD1({ schema: [] });
  assert.deepEqual(await heldNow(db), { stage1: 2, stage2: 1 }, "never set");
  await setFlag("call_nudge_templates_approved", true, db);
  assert.deepEqual(await heldNow(db), { stage1: 0, stage2: 0 });
  await setFlag("call_nudge_templates_approved", false, db);
  assert.deepEqual(await heldNow(db), { stage1: 2, stage2: 1 });
});

test("held: no text even in an open window, no template, no place in the send budget; approved: both forms go", async () => {
  const run = async (approved: boolean) => {
    const calls: string[] = [];
    let budget = 8;
    const g = gateFreeNudges(due(), approved);
    for (const [template, list] of [[DAY1, g.stage1], [DAY3, g.stage2]] as const) {
      for (const c of list) {
        budget--;
        await sendFreeNudge(
          { phone: c.phone, name: c.name, leadId: c.leadId ?? "", template, channel: c.phone === "9999900001" ? "text" : "template", capped: false },
          {
            sendText: async (_to, text) => { calls.push(`text ${text.split("\n\n")[1]}`); return { sent: true }; },
            sendTemplate: async (_to, name) => { calls.push(`template ${name} ${c.leadId}`); return { sent: true }; },
            mirror: async () => {},
            takeSend: () => true,
          },
        );
      }
    }
    return { calls, budget };
  };
  assert.deepEqual(await run(false), { calls: [], budget: 8 });
  assert.deepEqual(await run(true), {
    calls: [`text ${RESUME_BASE}dq_test_1`, `template ${DAY1} dq_test_2`, `template ${DAY3} dq_test_3`],
    budget: 5,
  });
});

// ── A woman with a call fee ──────────────────────────────────────────────────

const PAID_AT = NOW - 3600_000;
const payersOf = (db: D1Database) => () => readPayers(db);
/** An order of hers, paid. */
async function pay(db: D1Database, leadId: string, phone: string) {
  const orderId = feeOrderId(leadId, PAID_AT)!;
  await recordOrder(db, { orderId, leadId, phoneKey: await feePhoneKey(phone), amount: 199, now: PAID_AT, sessionId: "session_test" });
  assert.equal(await settlePaid(db, { orderId, amount: 199, paidAt: PAID_AT, now: PAID_AT }), "paid");
}

test("a woman who paid never gets either nudge: known by her lead id, or by her phone on another quiz", async () => {
  const { db } = await testDb();
  await pay(db, "dq_test_1", "9000000099"); // the first woman's lead id, on another phone
  await pay(db, "dq_other_9", "+91 99999 00003"); // the third woman's phone, on another quiz
  const r = await withoutFeePayers(due(), payersOf(db), feePhoneKey);
  assert.deepEqual([r.stage1.map((c) => c.phone), r.stage2], [["9999900002"], []]);
  assert.deepEqual([r.paid, r.held], [{ stage1: 1, stage2: 1 }, { stage1: 0, stage2: 0 }]);
});

test("a woman he let in without the fee gets none either; an order nobody paid stops nothing", async () => {
  const { db } = await testDb();
  await waiveFee(db, { leadId: "dq_test_1", phoneKey: "", now: PAID_AT });
  await recordOrder(db, { orderId: feeOrderId("dq_test_2", PAID_AT)!, leadId: "dq_test_2", phoneKey: "", amount: 199, now: PAID_AT, sessionId: "session_test" });
  const r = await withoutFeePayers(due(), payersOf(db), feePhoneKey);
  assert.deepEqual([r.stage1.map((c) => c.leadId), r.stage2.map((c) => c.leadId)], [["dq_test_2"], ["dq_test_3"]]);
});

test("the payers cannot be read: every nudge of the run waits, and is counted", async () => {
  const saved = console.error;
  console.error = () => {};
  try {
    for (const read of [payersOf(brokenDb()), async () => null]) {
      assert.deepEqual(await withoutFeePayers(due(), read, feePhoneKey), {
        stage1: [], stage2: [], paid: { stage1: 0, stage2: 0 }, held: { stage1: 2, stage2: 1 },
      });
    }
  } finally {
    console.error = saved;
  }
});

test("nobody due: the payers are not read", async () => {
  const r = await withoutFeePayers({ stage1: [], stage2: [] }, async () => assert.fail("read for nobody"), feePhoneKey);
  assert.deepEqual([r.stage1, r.stage2], [[], []]);
});

// ── The poll (source) ────────────────────────────────────────────────────────

test("the poll names only the new templates", () => {
  assert.match(CRON, /const FREE_NUDGE_TEMPLATE = "call_nudge_day1_v1";/);
  assert.match(CRON, /const FREE_NUDGE_TEMPLATE2 = "call_nudge_day3_v1";/);
  assert.doesNotMatch(CRON, /free_booking_nudge(_day3)?_v\d/);
  assert.doesNotMatch(CRON, /[^_]nudge_templates_approved/, "the old switch lets nothing go");
});

test("the poll reads the flag only when a nudge is due, and settles the hold before any other read or send for the nudges", () => {
  assert.match(
    CRON,
    /const nudgeTemplatesApproved = freeNudgePlan\.candidates\.length \|\| freeNudge2Plan\.candidates\.length\s*\? \(await readFlags\(\)\)\.call_nudge_templates_approved\s*: null;/,
  );
  const at = (s: string) => {
    const i = CRON.indexOf(s);
    assert.ok(i > 0, s);
    return i;
  };
  const gate = at("const nudgeGate = gateFreeNudges({ stage1: freeNudgePlan.candidates, stage2: freeNudge2Plan.candidates }, nudgeTemplatesApproved);");
  assert.ok(gate > at("const freeNudge2Plan = planFreeBookingNudges({"));
  assert.ok(at("freeNudgePlan.candidates = nudgePayers.stage1;") > gate);
  const applied = at("freeNudge2Plan.candidates = nudgePayers.stage2;");
  assert.ok(at("const nudgePayers = await withoutFeePayers(") > gate);
  assert.ok(applied > gate);
  // The STOP read, the cap read, the Messages tab read, the columns and the sends all come after.
  for (const later of ["const everyone = [", "const capHold = await readCapHold(", 'range: "Messages!A2:C"', "const nothingToDo =", "const takeSend = ", "const freeStages"]) {
    assert.ok(applied < at(later), later);
  }
});

test("the run's summary says the nudges are held because the templates are not approved, in counts, live and dry", () => {
  const summary = CRON.slice(CRON.indexOf("const summary = {"), CRON.indexOf("const describe = "));
  const from = summary.indexOf("freeNudgeApproval: {");
  assert.ok(from > 0, "freeNudgeApproval is in the summary");
  const block = summary.slice(from, summary.indexOf("freeNudgeGate: {", from));
  assert.match(block, /approved: nudgeTemplatesApproved,/);
  assert.match(block, /"held: the nudge templates are not approved"/);
  assert.match(block, /held: nudgeGate\.held,/);
  assert.match(block, /noLeadId: \{ stage1: freeNudgePlan\.skipped\.noLeadId, stage2: freeNudge2Plan\.skipped\.noLeadId \},/);
  assert.match(block, /paidFee: nudgePayers\.paid,/);
  assert.match(block, /heldForPayers: nudgePayers\.held,/);
  assert.match(CRON, /if \(dryRun\) \{[\s\S]{0,300}?return NextResponse\.json\(\{\s*\.\.\.summary,/, "a dry run returns the same summary");
});

test("each send carries her lead id: the button's value, and the link at the end of the text", () => {
  const base = CRON.slice(CRON.indexOf("const freeNudgeColsBase = {"), CRON.indexOf("const nudgeableRows"));
  assert.match(base, /leadId: MATCH_COLUMNS\.leadId,/, "both stages plan with the lead id column");
  for (const name of ["freeNudgePlan", "freeNudge2Plan"]) {
    const from = CRON.indexOf(`const ${name} = planFreeBookingNudges({`);
    assert.match(CRON.slice(from, CRON.indexOf("});", from)), /isLeadId: isLeadIdShape,/, name);
  }
  const loop = CRON.slice(CRON.indexOf("for (const stage of civilHour ? freeStages : [])"), CRON.indexOf("await writeStamps(stageStamps)"));
  assert.match(loop, /sendWhatsAppTemplate\(to, name, params, language, c\.leadId \|\| undefined\)/);
  assert.match(loop, /phone: c\.phone, name: c\.name, leadId: c\.leadId \?\? "", template: stage\.template,/);
});
