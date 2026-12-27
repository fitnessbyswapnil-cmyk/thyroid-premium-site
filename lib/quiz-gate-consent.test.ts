/**
 * The quiz gate (QZ-04, LEG-04): a number WhatsApp can reach, one box she
 * ticks herself, and her number shown back under the score.
 *
 * The rule itself is tested in lib/phone-check.test.ts and the stored row in
 * lib/consent.test.ts. This file holds the WIRING, read as source text the way
 * every app/ file is: where the rule runs in the gate and in the route, and
 * that nothing about the Lead event moved.
 *
 * The two tests the review asks for by name:
 *   BLOCKS: "an invalid number: no lead write and no send, in the browser or on the server"
 *   LETS THROUGH: "a valid number: the same lead write and the same Lead id as before"
 *
 * Every number here is made up. Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { indianMobileDigits, isIndianMobile } from "./phone-check.ts";
import { CONSENT_WORDING, QUIZ_GATE_PRIVACY_LINK } from "./consent-wording.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a test reads what runs and not what is explained. */
const code = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const QUIZ = code(read("app/decode/DecodeQuiz.tsx"));
const ROUTE = code(read("app/api/quiz-lead/route.ts"));
/** The row writer (the route hands it the payload as posted). */
const ROW = code(read("lib/quiz-lead-row.ts"));

/** The gate's submit handler, from its first line to its dependency list. */
const GATE = QUIZ.slice(QUIZ.indexOf("const submitGate = useCallback("), QUIZ.indexOf("}, [a, gate, gateBusy, bot, leadId]);"));
/** The route's check on her number: from the read to the end of the refusal. */
const GUARD_FROM = ROUTE.indexOf("const phoneDigits = indianMobileDigits(payload.phone);");
const GUARD_TO = ROUTE.indexOf('return NextResponse.json({ error: "invalid_phone" }, { status: 400 });');

/** Where `needle` first appears in `src`; the test fails if it is missing. */
const at = (src: string, needle: string): number => {
  const i = src.indexOf(needle);
  assert.ok(i >= 0, `"${needle}" not found: this test needs rewriting, not deleting`);
  return i;
};

test("the gate and the route apply the one rule from lib/phone-check", () => {
  assert.ok(GATE.length > 0, "submitGate not found: this test needs rewriting, not deleting");
  assert.match(QUIZ, /import \{[^}]*\bisIndianMobile\b[^}]*\} from "@\/lib\/phone-check";/);
  assert.match(ROUTE, /import \{[^}]*\bisIndianMobile\b[^}]*\} from "@\/lib\/phone-check";/);
  assert.match(GATE, /const phone10 = indianMobileDigits\(gate\.phone\);/);
  assert.match(GATE, /if \(!isIndianMobile\(phone10\)\) \{ setGateErr\(PHONE_ERROR\); return; \}/);
  assert.ok(GUARD_FROM > 0 && GUARD_TO > GUARD_FROM, "the route's check on her number is in one piece");
  assert.match(ROUTE.slice(GUARD_FROM, GUARD_TO), /if \(!isIndianMobile\(phoneDigits\)\) \{/);
  // The old length-only check is gone from both sides.
  assert.doesNotMatch(QUIZ, /phone10\.length !== 10/);
  assert.doesNotMatch(QUIZ, /Enter a 10-digit WhatsApp number/);
});

// ── Both ways ───────────────────────────────────────────────────────────────

test("an invalid number: no lead write and no send, in the browser or on the server", () => {
  // The same reading of her input on both sides refuses every one of these.
  for (const typed of ["5876543210", "1234567890", "9999999999", "987654321", "98765432100", "", "+91 99999 99999", "0000000000"]) {
    assert.equal(isIndianMobile(indianMobileDigits(typed)), false, JSON.stringify(typed));
  }

  // Server: the refusal returns before the bot check, before the sheet is
  // opened or written, before anything is scheduled with after(), and before
  // every Meta and WhatsApp call.
  for (const later of [
    "await checkTurnstile(",
    "await getSheetsClient()",
    "await saveQuizLead(",
    "writeQuizLeadRow(",
    "after(",
    "await recordConsent(",
    "await saveBookingHint(",
    'sendCAPIEvent("QuizComplete"',
    'sendCAPIEvent("Lead"',
    "await sendQuizResult(",
  ]) {
    assert.ok(GUARD_TO < at(ROUTE, later), `the refusal comes before ${later}`);
  }
  // It is a real return with a 400, straight after the check, with no branch
  // that could carry on.
  const guard = ROUTE.slice(GUARD_FROM, GUARD_TO);
  assert.equal(guard.split("\n").filter((l) => l.trim()).length, 3, "the read, the check and one log line, nothing else");
  // The log line names the reason and the lead id, never the number.
  const log = guard.slice(guard.indexOf("console.warn("));
  assert.match(log, /\$\{phoneProblem\(phoneDigits\)\}/);
  assert.doesNotMatch(log.replace("phoneProblem(phoneDigits)", ""), /phoneDigits|payload\.phone|payload\.name|payload\.email/);
  // Nothing after the refusal reads the checked digits, so they decide one
  // thing only: pass or refuse.
  assert.ok(!ROUTE.slice(GUARD_TO).includes("phoneDigits"));

  // Browser: the refusal returns before the lead id or the Lead id is minted,
  // before her identity is kept, before any dataLayer push and before the post.
  const refuse = at(GATE, "if (!isIndianMobile(phone10)) { setGateErr(PHONE_ERROR); return; }");
  for (const later of [
    "setGateBusy(true)",
    "const id = leadId ||",
    "rememberGateOutcome(",
    "persistUserIdentity(",
    'generateEventId("lead")',
    "trackLead(",
    "pushDL(",
    "postWithBotCheck(",
    "setLeadId(",
    "clarityTag(",
  ]) {
    assert.ok(refuse < at(GATE, later), `the gate refuses before ${later}`);
  }
});

test("a valid number: the same lead write and the same Lead id as before", () => {
  // Every format the gate accepted before is still accepted, as the same ten
  // digits (lib/phone-check.test.ts compares the two readings input by input).
  for (const typed of ["9876543210", "98765 43210", "+91 98765 43210", "919876543210", "6000000001"]) {
    assert.equal(isIndianMobile(indianMobileDigits(typed)), true, typed);
  }
  assert.equal(indianMobileDigits("+91 98765 43210"), "9876543210");

  // Browser: one Lead id, minted or reused exactly as before, fired and
  // posted exactly as before.
  assert.equal([...GATE.matchAll(/generateEventId\(/g)].length, 1, "one mint per submission");
  assert.match(GATE, /const leadEventId = \(resubmit && leadEventIdRef\.current\) \|\| generateEventId\("lead"\);/);
  assert.match(GATE, /if \(!bot\.enabled && !resubmit\) trackLead\(leadUser, leadEventId\);/);
  assert.match(GATE, /if \(bot\.enabled && counted && !resubmit\) trackLead\(leadUser, leadEventId\);/);
  assert.equal([...GATE.matchAll(/trackLead\(/g)].length, 2, "no third Lead call");
  assert.match(GATE, /const leadUser = \{ first_name: firstName, phone: phone10, email: "" \};/);
  assert.match(GATE, /leadId: id, name: gate\.name\.trim\(\), phone: phone10, email: "", leadEventId,/);
  assert.match(GATE, /const id = leadId \|\| `dq_\$\{Date\.now\(\)\}_/);
  // `counted` still comes from the server's verdict alone; the new `saved`
  // flag is read for the "Sent to WhatsApp" line and nothing else.
  assert.match(GATE, /if \(bot\.enabled\) counted = await leadCounted\(res\);/);
  assert.equal([...GATE.matchAll(/\bsaved\b/g)].length, 3, "declared, set from res.ok, read once for the line");
  assert.match(GATE, /const onItsWay = saved && counted;/);
  // No new event of any kind from the gate.
  assert.deepEqual(
    [...GATE.matchAll(/pushDL\(\{ event: "([^"]+)"/g)].map((m) => m[1]),
    ["decode_gate_submitted"],
  );

  // Server: her row gets the number exactly as posted, and the check above
  // changes nothing it is given.
  assert.equal([...ROW.matchAll(/set\("Phone", str\(payload\.phone\)\);/g)].length, 1);
  assert.doesNotMatch(ROW, /payload\.phone\s*=[^=]/, "the row writer never rewrites the posted number");
  assert.doesNotMatch(ROUTE, /payload\.phone\s*=[^=]/, "the posted number is never rewritten");
  assert.doesNotMatch(ROUTE.slice(GUARD_FROM, GUARD_TO), /payload\.\w+\s*=[^=]/);
  // The Lead send: only when handed the browser's id, with that id, inside the
  // bot-check fence, hashed from the posted number.
  const fence = at(ROUTE, "if (str(payload.phone) && !unverified) {");
  const lead = at(ROUTE, 'sendCAPIEvent("Lead", {');
  assert.ok(lead > fence);
  assert.match(ROUTE, /const leadEventId = str\(payload\.leadEventId\);\s*\n\s*if \(leadEventId\) \{/);
  assert.match(ROUTE.slice(lead, lead + 400), /eventId: leadEventId,/);
  assert.match(ROUTE.slice(fence, lead), /const phone = str\(payload\.phone\);/);
  assert.match(ROUTE.slice(lead, lead + 600), /userData: buildUserData\(\{ phone, /);
  assert.match(ROUTE, /eventId: `quiz_\$\{leadId\}`,/, "QuizComplete keeps its id too");
  // Exactly the two sends there were, and no other event name.
  assert.deepEqual([...ROUTE.matchAll(/sendCAPIEvent\("([^"]+)"/g)].map((m) => m[1]), ["QuizComplete", "Lead"]);
  // An accepted submission gets the reply it always got.
  // (Built by lib/quiz-lead-answer.ts since TRK-05; queued added only for a kept lead.)
  assert.match(ROUTE, /queuedReply\(quizLeadAnswer\(\{ botCheck: unverified \? UNVERIFIED : undefined, ownerTest: isOwnerRouting\(metaRouting\) \}\), kept\)/);
});

// ── The one box ─────────────────────────────────────────────────────────────

test("the box starts empty, only her tap fills it, and the button is off only while it sends", () => {
  assert.match(QUIZ, /const \[agreed, setAgreed\] = useState\(false\);/, "starts unticked");
  assert.doesNotMatch(QUIZ, /defaultChecked/, "never pre-ticked");
  assert.equal([...QUIZ.matchAll(/setAgreed\(/g)].length, 1, "set in one place only: her own tap");
  const box = at(QUIZ, 'id="gate-agree"');
  const input = QUIZ.slice(QUIZ.lastIndexOf("<input", box), QUIZ.indexOf("/>", box));
  assert.match(input, /type="checkbox"/);
  assert.match(input, /checked=\{agreed\}/);
  assert.match(input, /onChange=\{\(e\) => setAgreed\(e\.target\.checked\)\}/);
  assert.match(input, /\brequired\b/);
  // One box in the gate, above the button.
  const form = QUIZ.slice(at(QUIZ, "<form className={s.form}"), at(QUIZ, "</form>"));
  assert.equal([...form.matchAll(/type="checkbox"/g)].length, 1, "one tick, not two");
  assert.ok(form.indexOf('id="gate-agree"') < form.indexOf('type="submit"'));
  // Without the tick the button can be tapped and says what is missing
  // (lib/decode-quiz-walk.test.ts taps it), so it never looks off either.
  const button = form.slice(at(form, 'type="submit"'), at(form, "</button>"));
  assert.match(button, /disabled=\{gateBusy\}/);
  assert.match(button, /style=\{\{ opacity: gateBusy \? 0\.7 : 1 \}\}/);
  assert.match(QUIZ, /const TICK_ERROR = "Please tick the box above to see your score\.";/);
  assert.match(form, /<\/label>\s*\{tickMissing && <p id="gate-agree-error" className=\{s\.err\} role="alert">\{TICK_ERROR\}<\/p>\}/, "straight under the box");
  // Its own name. The per-button consent lines were removed on purpose and
  // do not come back under this change.
  assert.match(form, /className=\{s\.agree\}/);
  assert.doesNotMatch(QUIZ, /ConsentNote|consent-note/);
});

test("the box's words come from the stored wording, with the privacy page one tap away", () => {
  assert.match(QUIZ, /const GATE_AGREE = quizGateLabelParts\(\);/);
  assert.ok(!QUIZ.includes(CONSENT_WORDING.quiz_gate.text), "the sentence is not retyped in the quiz");
  assert.ok(!QUIZ.includes("I am 18 or older"), "nor any part of it");
  const form = QUIZ.slice(at(QUIZ, "<form className={s.form}"), at(QUIZ, "</form>"));
  const label = form.slice(at(form, "<label className={s.agree}"), form.indexOf("</label>", at(form, "<label className={s.agree}")));
  assert.match(label, /\{GATE_AGREE\.before\}[\s\S]*\{GATE_AGREE\.link\}[\s\S]*\{GATE_AGREE\.after\}/);
  const link = label.slice(at(label, "<a"), at(label, "</a>"));
  assert.match(link, /href=\{QUIZ_GATE_PRIVACY_LINK\.href\}/);
  assert.equal(QUIZ_GATE_PRIVACY_LINK.href, "/privacy");
  assert.match(link, /target="_blank"/, "a new tab, so her answers stay on this one");
  assert.match(link, /rel="noopener noreferrer"/);
  // globals.css resets every link, so colour and underline are inline.
  assert.match(link, /style=\{\{ color: "var\(--clinic-red\)", textDecoration: "underline"/);
  // The one link in the gate: the line under the button carries none.
  assert.equal([...form.matchAll(/<a\b/g)].length, 1);
  assert.match(QUIZ, /const GATE_NOTE = "Your answers stay private\. I use them for your score, your call and my WhatsApp messages to you\.";/);
  assert.match(form, /<p className=\{s\.gateNote\}>\{GATE_NOTE\}<\/p>/);
  assert.doesNotMatch(QUIZ, /No spam, reply stop any time/);
});

test("the post carries her tick and the version she saw, and cannot be made without the tick", () => {
  // One caller, and it hands over the box's state.
  assert.deepEqual([...QUIZ.matchAll(/submitGate\(([^)]*)\)/g)].map((m) => m[1]), ["agreed"]);
  const submit = QUIZ.slice(at(QUIZ, "const onGateSubmit ="), at(QUIZ, "void submitGate(agreed);"));
  assert.match(submit, /if \(!agreed\) \{[^}]*\breturn;\s*\}/);
  assert.match(QUIZ, /const submitGate = useCallback\(async \(ticked: boolean\) => \{/);
  assert.ok(at(GATE, "if (!ticked) return;") < at(GATE, "postWithBotCheck("));
  assert.ok(at(GATE, "if (!ticked) return;") < at(GATE, 'generateEventId("lead")'), "no Lead id for an unticked box either");
  assert.match(GATE, /consent: ticked, consentVersion: CONSENT_WORDING\.quiz_gate\.version,/);
  // The wording file imports nothing, so the quiz pulls no database code into
  // the browser by reading it.
  assert.match(QUIZ, /from "@\/lib\/consent-wording";/);
  assert.doesNotMatch(QUIZ, /from "@\/lib\/consent"/);
  assert.doesNotMatch(code(read("lib/phone-check.ts")), /^\s*import\s/m);
});

// ── Her number, shown back ──────────────────────────────────────────────────

test("the words she reads at the gate and under her score are the approved ones", () => {
  assert.match(QUIZ, /const PHONE_ERROR = "Please check the number\. It should be your 10-digit WhatsApp number\.";/);
  const line = QUIZ.slice(at(QUIZ, "<p className={s.sentTo}>"), QUIZ.indexOf("</p>", at(QUIZ, "<p className={s.sentTo}>")));
  // Rendered, it reads: "Sent to WhatsApp 98xxxxxx12. Wrong number? Change it."
  const words = line
    .replace(/<p className=\{s\.sentTo\}>/, "")
    .replace(/<span data-tabular>\{sentTo\}<\/span>/, "98xxxxxx12")
    .replace(/\{changeOpen && \(/, "")
    .replace(/\{" "\}/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\)\}/g, "")
    .replace(/\s+/g, " ")
    // JSX drops the line break between the button and the full stop.
    .replace(/ \./g, ".")
    .trim();
  assert.equal(words, "Sent to WhatsApp 98xxxxxx12. Wrong number? Change it.");
});

test("the line sits under the button, above the standing line, and only the quiz puts it there", () => {
  assert.match(QUIZ, /const sentLine = sentTo \? \(\s*<p className=\{s\.sentTo\}>/);
  assert.match(QUIZ, /<ScoreReport[\s\S]*?under=\{sentLine\}\s*\/>/);
  const report = code(read("app/decode/ScoreReport.tsx"));
  // lib/score-screen.test.ts reads the order off the drawn page.
  assert.equal([...report.matchAll(/\{under\}/g)].length, 1, "drawn once");
  // The report itself knows nothing about a number: it draws what it is handed.
  assert.doesNotMatch(report, /phone|sentTo|maskIndianMobile/i);
});

test("her number is shown masked, only on the visit she typed it, and goes nowhere else", () => {
  assert.match(QUIZ, /const sentTo = resumed \? "" : maskIndianMobile\(sent\?\.digits \?\? ""\);/);
  // Set from what she typed, in one place, and only when her result is on its way.
  assert.deepEqual(
    [...QUIZ.matchAll(/setSent\(([^;]*)\);/g)].map((m) => m[1]),
    ["onItsWay ? { digits: phone10, at: startedAt } : null"],
  );
  // The page never asks the server for a number: a return link still reads a
  // first name and nothing else.
  const leads = QUIZ.slice(at(QUIZ, "fetch(`/api/leads/"), at(QUIZ, "fetch(`/api/lead-status"));
  assert.doesNotMatch(leads, /phone/i);
  // Nothing about her number, masked or not, is pushed to the dataLayer or
  // put in an address.
  for (const m of QUIZ.matchAll(/pushDL\(\{[^}]*\}\)/g)) assert.doesNotMatch(m[0], /phone|sent|digits/i, m[0]);
  assert.doesNotMatch(QUIZ, /(location|history)[^\n]*(phone|sentTo|digits)/);
});

test("'Change it' returns to the gate, corrects the same lead, and is offered only while her result has not gone", () => {
  const change = QUIZ.slice(at(QUIZ, "const changeNumber = () => {"), at(QUIZ, "const onKey ="));
  assert.match(change, /if \(!sent \|\| Date\.now\(\) - sent\.at > NUMBER_CHANGE_WINDOW_MS\) \{ setChangeOpen\(false\); return; \}/);
  assert.match(change, /setI\(QUESTIONS\.length\);/, "the gate's place, counted off the list");
  // It mints nothing and sends nothing: the resubmit goes through submitGate,
  // which reuses her lead id and her Lead event id (lib/decode-lead-once.test.ts).
  assert.doesNotMatch(change, /setLeadId|leadEventIdRef|generateEventId|trackLead|pushDL|fetch\(|setGate\(/);
  assert.match(QUIZ, /const NUMBER_CHANGE_WINDOW_MS = NUMBER_CHANGE_WINDOW_MINUTES \* 60_000;/);
  // The window is timed from before the post, so it closes ahead of the
  // server's own clock on her row.
  assert.ok(at(GATE, "const startedAt = Date.now();") < at(GATE, "postWithBotCheck("));
  // The control is drawn only while the window is open.
  const line = QUIZ.slice(at(QUIZ, "<p className={s.sentTo}>"), QUIZ.indexOf("</p>", at(QUIZ, "<p className={s.sentTo}>")));
  assert.ok(at(line, "{changeOpen && (") < at(line, "onClick={changeNumber}"));
});
