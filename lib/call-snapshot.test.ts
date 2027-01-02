import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUDGET_ANSWERS, BUDGET_ONE_PAYMENT } from "./budget-answers.ts";
import { bookingIsHers, callWhen, CALL_CHECKLIST, questionsFor, sharesDecision, SIGNS, signsOf, startWith, storyNameFor, toldOf } from "./call-snapshot.ts";
import { HER_QUESTIONS, TIRED } from "./her-question.ts";
import { chipsOf } from "./score-card.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("SOURCE: the signs are the quiz's own seven, in its order, and each has a line of plain words", () => {
  const quiz = read("app/decode/DecodeQuiz.tsx");
  const from = quiz.indexOf("function markers(");
  const list = quiz.slice(from, quiz.indexOf("\n}", from));
  assert.equal(SIGNS.length, 7);
  assert.deepEqual(SIGNS.map((s) => s.label), [...list.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]));
  assert.equal(new Set(SIGNS.map((s) => s.why)).size, 7, "a line of its own");
  for (const s of SIGNS) {
    assert.match(s.why, /^[A-Z][^!₹\u2014]+\.$/, s.label);
    assert.doesNotMatch(s.why, /\b(?:heal|cure|reverse|guarantee)/i, s.label);
    // The score card names each of these signs by a short name of its own.
    assert.equal(chipsOf([{ label: s.label, hit: true }]).length, 1, s.label);
  }
});

test("BEHAVIOUR: signs come from her answers, at most four, in order", () => {
  const a = { diagnosis: "Yes, hypothyroid and on medication", stuck: "More than 3 years", pattern: "I eat less, and the weight still goes up", tried: "Yes, under ₹10,000", goal: "15 to 20 kg", age: "41 to 50" };
  const got = signsOf(a).map((s) => s.label);
  assert.deepEqual(got, ["A thyroid diagnosis", "Weight stuck even on the tablet", "Stuck for more than a year", "Eating less did not move it"]);
  assert.deepEqual(signsOf({ diagnosis: "No", stuck: "Less than 6 months" }), []);
  assert.deepEqual(signsOf(null), []);
});

test("BEHAVIOUR: what she told me leaves out empty answers and never mentions money or a report", () => {
  const lines = toldOf({ goal: "5 to 10 kg", tried: "Yes, more than ₹25,000", budget: "I can invest ₹50,000", timing: "This week" });
  assert.deepEqual(lines.map((l) => l.label), ["You want to lose", "Before this", "You want to start"]);
  assert.ok(!JSON.stringify(lines).includes("₹"), "no rupee amount on the PDF");
  assert.equal(toldOf({ tried: "No, never" })[0].value, "No coach or programme yet");
  assert.deepEqual(toldOf(undefined), []);
});

test("BEHAVIOUR: her money answer changes none of the printed words", () => {
  const a = { goal: "5 to 10 kg", stuck: "1 to 3 years", pattern: "I eat less, and the weight still goes up", tried: "No, never", timing: "This week", decision: "Yes, I decide on my own", diagnosis: "Yes, hypothyroid and on medication", age: "41 to 50" };
  const printed = (x: typeof a & { budget?: string }) => [toldOf(x), signsOf(x, 7), questionsFor(x), storyNameFor(x), sharesDecision(x)];
  for (const budget of [...BUDGET_ANSWERS, BUDGET_ONE_PAYMENT, "I can invest ₹50,000"]) {
    assert.deepEqual(printed({ ...a, budget }), printed(a), budget);
    assert.ok(!JSON.stringify([printed({ ...a, budget }), CALL_CHECKLIST]).includes(budget), budget);
  }
});

test("SOURCE: her money answer sits in the owner's no-print box, never on the three sheets", () => {
  const page = read("app/admin/snapshot/page.tsx");
  const box = page.indexOf('<div className="no-print" style={bar}>');
  const end = page.indexOf("{card ? <Snapshot card={card} link={link} /> : null}");
  const line = page.indexOf("{moneyLine(card.answers)} (only you see this, it is not in the PDF)");
  assert.ok(box > 0 && box < line && line < end, "inside the box");
  assert.match(page, /\.no-print \{ display: none !important; \}/);
  const sheets = page.slice(page.indexOf("function Snapshot("));
  assert.ok(sheets.includes('className="sheet"'));
  assert.doesNotMatch(sheets, /moneyLine|budget/, "the printed sheets never read it");
});

test("BEHAVIOUR: the story is chosen by her goal", () => {
  assert.equal(storyNameFor({ goal: "More than 20 kg" }), "Namrata");
  assert.equal(storyNameFor({ goal: "5 to 10 kg" }), "Vaidehi");
  assert.equal(storyNameFor({ goal: "10 to 15 kg" }), "Surekha");
  assert.equal(storyNameFor(null), "Surekha");
  const wall = read("app/components/TransformationWall.tsx");
  for (const n of ["Namrata", "Vaidehi", "Surekha"]) assert.ok(wall.includes(`name: "${n}"`), n);
});

test("BEHAVIOUR: a Meet link is used only for her own booking", () => {
  const her = { name: "Asha Kulkarni", phoneKey: "9000000001" };
  assert.deepEqual(bookingIsHers(her, { name: "asha k", phones: ["9000000001"] }), { ok: true, phone: true, name: true });
  assert.equal(bookingIsHers(her, { name: "Meena Joshi", phones: ["9000000001"] }).ok, false, "another woman's name");
  assert.equal(bookingIsHers(her, { name: "Asha", phones: ["9000000002"] }).ok, false, "another phone");
  assert.equal(bookingIsHers({ name: "", phoneKey: "" }, { name: "", phones: [""] }).ok, false, "nothing to match");
});

test("BEHAVIOUR: call time is India time; checklist, questions, partner line", () => {
  assert.deepEqual(callWhen(Date.parse("2026-12-11T05:30:00Z")), { day: "Friday, 11 December", time: "11:00 am" });
  assert.deepEqual(callWhen(NaN), { day: "", time: "" });
  assert.equal(CALL_CHECKLIST.length, 4);
  assert.ok(CALL_CHECKLIST.some((x) => /quiet/i.test(x)) && CALL_CHECKLIST.some((x) => /internet/i.test(x)) && CALL_CHECKLIST.some((x) => /notebook and pen/i.test(x)));
  assert.match(questionsFor({ goal: "10 to 15 kg" })[0], /10 to 15 kg/);
  assert.equal(sharesDecision({ decision: "Yes, I decide on my own" }), false);
  assert.equal(sharesDecision({ decision: "No, I need to discuss it with my spouse or family" }), true);
});

test("SOURCE: the snapshot never shows a price or asks for a report, and the link lookup is owner-only", () => {
  const page = read("app/admin/snapshot/page.tsx") + read("lib/call-snapshot.ts");
  assert.doesNotMatch(page, /30,000|₹\s?\d|blood report|your report/i);
  const route = read("app/api/admin/booking-link/route.ts");
  assert.match(route, /if \(!checkAdminKey\(req\)\) return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\);/);
  assert.match(route, /if \(!check\.ok\) return/);
  assert.ok(!read("lib/admin-key.ts").includes("/api/admin/booking-link"), "the Duet key cannot use it");
});

test("BEHAVIOUR: each of her five questions has his first sentence; any other stored text has none", () => {
  for (const q of HER_QUESTIONS) {
    const s = startWith(` ${q.stored} `);
    assert.equal(s?.ask, q.ask);
    assert.match(s?.say ?? "", /^You asked why [^!]+\. Let us start there\.$/, q.stored);
  }
  assert.equal(new Set(HER_QUESTIONS.map((q) => startWith(q.stored)?.say)).size, 5);
  assert.equal(startWith(HER_QUESTIONS[0].stored)?.say, "You asked why your weight goes up when you eat less. Let us start there.");
  for (const other of ["", undefined, null, "Hair fall, Brain fog", "I eat less and it won't move"]) assert.equal(startWith(other), null, String(other));
});

test("BEHAVIOUR: the tired answer is quoted as she gave it and is no sign of anything", () => {
  assert.deepEqual(toldOf({ pattern: TIRED }), [{ label: "What happens", value: `“${TIRED}”` }]);
  assert.deepEqual(signsOf({ pattern: TIRED }), []);
});

test("SOURCE: her question stands on the desk cards, the notes page and the snapshot, masked in Clarity", () => {
  const block = read("app/admin/StartWithQuestion.tsx");
  assert.match(block, /data-clarity-mask="true"[\s\S]*Start with her question:/);
  for (const f of ["JourneyCard", "Aaj", "PrecallTools", "snapshot/page", "root-cause/page", "duet/page"]) {
    assert.match(read(`app/admin/${f}.tsx`), /<StartWithQuestion stored=/, f);
  }
  const sheets = read("app/admin/snapshot/page.tsx").split("function Snapshot(")[1];
  assert.match(sheets, /data-clarity-mask="true"[\s\S]*We start with your question:[\s\S]*asked\.ask[\s\S]*asked\.say/);
  assert.doesNotMatch(sheets, /Start with her question/, "the sheets speak to her");
});
