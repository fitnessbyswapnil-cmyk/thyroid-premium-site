/**
 * The score screen of /decode/quiz (2-Jan-2027, one phone screen): the white
 * score card, what may stand under it, and the small print at the end of the
 * page. The parts of the bar and the short names of the signs are in
 * lib/score-card.test.ts, the call times in lib/time-picker.test.ts.
 *
 * Three ways of checking it:
 *  - app/decode/ScoreReport.tsx is RENDERED (as lib/legal/footer.test.ts does),
 *    in each mode and with any signs, and its words are read.
 *  - The booking card is RENDERED too: what it asks, and what it does not.
 *  - The quiz, the booking card and /session-booked are read as source text:
 *    who is given which mode, and where a call time may go.
 *
 * The two "not now" groups must never get a booking button. The rule
 * is lib/decode-gate.ts; what it opens on the page is held here and in
 * lib/decode-not-now.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BUDGET_NOT_NOW, BUDGET_RANGES } from "./budget-answers.ts";
import { homeTalkHref } from "./business-whatsapp.ts";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { SIGNS } from "./call-snapshot.ts";
import { gateOutcome, NURTURE_INSTAGRAM_URL, NURTURE_MONEY_ANSWER, NURTURE_MONEY_RETURN_PATH, NURTURE_TIMING_ANSWERS } from "./decode-gate.ts";
import { chipsOf, zoneOf } from "./score-card.ts";
import { gatesOn } from "./test-support/gates-on.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Code and copy only: comments may explain what is missing. */
const code = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
/** From one marker to the next. Fails when either is gone, so no check runs on nothing. */
const between = (src: string, from: string, to: string): string => {
  const start = src.indexOf(from);
  assert.ok(start > -1, `not found: ${from}`);
  const end = src.indexOf(to, start + from.length);
  assert.ok(end > -1, `not found after it: ${to}`);
  return src.slice(start, end);
};

const QUIZ = code(read("app/decode/DecodeQuiz.tsx"));
const REPORT = code(read("app/decode/ScoreReport.tsx"));
const TALK = code(read("app/decode/TalkFirst.tsx"));
const WORDS = code(read("lib/score-card.ts"));
const CSS = read("app/decode/premium/score-scale.css").replace(/\/\*[\s\S]*?\*\//g, "");
const CARD = code(read("app/schedule/ScheduleClient.tsx"));
const BOOKED = code(read("app/session-booked/page.tsx"));
const FREE_TIMES_ROUTE = code(read("app/api/free-times/route.ts"));

// ── Drawing the screen ──────────────────────────────────────────────────────

type Mode = "book" | "later" | "plain";
const MODES: Mode[] = ["book", "later", "plain"];
type Marker = { label: string; hit: boolean };
type Props = {
  canBook: boolean;
  score100: number; hits: number; markers: Marker[] | null; mode: Mode;
  noTimes?: boolean; talkFirst?: () => void; range?: string;
};

/** A .tsx file as a module node can load, with the .tsx files it imports. */
function asModule(file: string): string {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    // Node itself does not know "@/", so a file that uses it is read here too.
    const inner = found.slice(root.length + 1);
    return found.endsWith(".tsx") || /from "@\//.test(read(inner)) ? asModule(inner) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(read(file), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q}`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

const { default: ScoreReport, BookingPlace, ScoreFoot } = (await import(asModule("app/decode/ScoreReport.tsx"))) as {
  default: FC<Props>;
  BookingPlace: FC<{ children?: ReactNode }>;
  ScoreFoot: FC<{ canBook: boolean; children?: ReactNode }>;
};
const { default: BookingCard } = (await import(asModule("app/schedule/ScheduleClient.tsx"))) as {
  default: FC<CardProps>;
};

/** The quiz's marker labels, in its order, read off its own list. */
const LABELS = [...between(QUIZ, "function markers(a: A)", "\n}\n").matchAll(/\{ label: "([^"]+)"/g)].map((m) => m[1]);
const [DIAGNOSIS, TABLET, YEAR, EATING, , KILOS, AGE] = LABELS;
const marked = (hit: string[]): Marker[] => LABELS.map((label) => ({ label, hit: hit.includes(label) }));

/** Every set of signs she can have. */
const EVERY = Array.from({ length: 2 ** LABELS.length }, (_, bits) => LABELS.filter((__, i) => bits & (1 << i)));
/** Her score, as the quiz works it out (lib/score-card.test.ts holds its line). */
const scoreOf = (hits: number) => Math.round((hits / LABELS.length) * 100);

function draw(over: Partial<Props> & { found?: string[] } = {}): string {
  const { found = [YEAR, EATING, KILOS], ...props } = over;
  const markers = props.markers === undefined ? marked(found) : props.markers;
  const hits = props.hits ?? (markers ? markers.filter((m) => m.hit).length : 3);
  return renderToStaticMarkup(createElement(ScoreReport, { score100: scoreOf(hits), hits, mode: "book", canBook: (props.mode ?? "book") === "book", ...props, markers }));
}
const foot = (canBook: boolean, children?: ReactNode) => renderToStaticMarkup(createElement(ScoreFoot, { canBook }, children));

/** The words on it, spaced as a browser would show them. */
const words = (html: string) =>
  html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The inside of the first element that carries this class. */
const inside = (html: string, cls: string, tag: string): string =>
  html.match(new RegExp(`<${tag}\\b[^>]*class="${cls}(?: [^"]*)?"[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
/** The card's one line about her signs. */
const line = (html: string) => words(inside(html, "scale-start", "p"));
const chips = (html: string) => [...inside(html, "scale-chips", "ul").matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);

const LEGAL = "From your answers, not a diagnosis. Coaching does not replace your doctor or medicine.";

const CHANGE = "You can change your time up to 12 hours before the call.";

// ── Who is offered the call ─────────────────────────────────────────────────

/** Anything that books, or shows a time. */
const BOOKING = /pick-time|#next-step|cal\.com|session-booked|₹|\d{1,2}:\d{2} (?:am|pm)/i;

test("a woman who cannot book gets no times, no pay button and no 'We start with', whatever her signs", () => {
  for (const mode of ["later", "plain"] as const) {
    for (const found of EVERY) {
      const html = draw({ mode, found });
      assert.doesNotMatch(html, BOOKING, `${mode}, ${found.length} signs`);
      assert.doesNotMatch(html, /<button\b/, mode);
      assert.doesNotMatch(words(html), /We start with|We find out why|We go through it/, mode);
    }
    for (let hits = 0; hits <= LABELS.length; hits++) {
      const html = draw({ mode, markers: null, hits });
      assert.doesNotMatch(html, BOOKING, `${mode}, answers not stored`);
      assert.doesNotMatch(words(html), /We start with|We find out why|We go through it/, mode);
    }
  }
  assert.ok(!words(foot(false)).includes(CHANGE), "and the small print says nothing about her time");
  // The screen itself books nothing in any mode: the payment stands under it.
  assert.doesNotMatch(draw({ mode: "book" }), BOOKING);
});

test("'not right now' and 'already booked' see the card only: no question, no link, no talk of the call", () => {
  for (const found of EVERY) {
    const html = draw({ mode: "plain", found });
    assert.doesNotMatch(html, /<a\b/);
    assert.doesNotMatch(words(html), /\bcall\b|\bbook\b|comes first|do next|30 days|Instagram/i);
    assert.match(html, /^<div class="scale-screen" data-mode="plain"><div class="scale-card" data-clarity-mask="true">/);
    assert.match(html, /<p class="scale-note">[^<]*<\/p><\/div><\/div>$/, "nothing under the card");
  }
});

test("'starts later' sees the owner's line, the way back to /decode and Instagram, and nothing to book", () => {
  const html = draw({ mode: "later" });
  assert.match(words(html), /Which one comes first\? I answer that on the call, when you can start within 30 days\. Book when I am ready/);
  const links = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(links.map((l) => l.match(/href="([^"]*)"/)?.[1]), [NURTURE_MONEY_RETURN_PATH, NURTURE_INSTAGRAM_URL]);
  assert.match(links[0], /class="scale-cta scale-cta--quiet"/, "not the yellow button");
  assert.match(links[1], /target="_blank"/);
  assert.match(links[1], /rel="noopener noreferrer"/);
  // globals.css resets every link, so colour and underline are inline.
  assert.match(links[1], /style="color:[^"]*text-decoration:underline/);
  assert.match(words(html), /Follow @heal_thyroid_with_swapnil on Instagram/);
});

test("the quiz: only an eligible, unbooked woman is ever in 'book' mode or has the times read", gatesOn(() => {
  // The page's own three lines, run for every combination.
  const own = (name: string) => {
    const at = QUIZ.indexOf(`const ${name} = `);
    assert.ok(at > -1, `${name} was not found; rewrite this test, do not delete it`);
    return QUIZ.slice(at + `const ${name} = `.length, QUIZ.indexOf(";", at));
  };
  const decide = new Function(
    "done", "atGate", "already", "shownGate", "resumeLoading", "noScore", "a", "gateOutcome",
    `const gatedOut = ${own("gatedOut")}; const moneyGated = ${own("moneyGated")};
     const booking = ${own("booking")}; const mode = ${own("mode")}; const wantTimes = ${own("wantTimes")};
     return { booking, mode, wantTimes };`,
  ) as (...args: unknown[]) => { booking: boolean; mode: string; wantTimes: boolean };

  const yes = { timing: "This week", budget: "Yes" };
  for (const already of [null, { sessionDate: "" }]) {
    for (const gate of ["eligible", "nurture_timing", "nurture_money"]) {
      for (const resumeLoading of [false, true]) {
        for (const noScore of [false, true]) {
          const got = decide(true, false, already, gate, resumeLoading, noScore, yes, gateOutcome);
          const canBook = gate === "eligible" && !already;
          const label = JSON.stringify({ already, gate, resumeLoading, noScore });
          assert.equal(got.booking, canBook, label);
          assert.equal(got.mode, canBook ? "book" : gate === "nurture_timing" && !already ? "later" : "plain", label);
          assert.equal(got.wantTimes, canBook && !resumeLoading && !noScore, label);
        }
      }
    }
  }
  // At the gate, before her score: read early only for a woman who will be offered the call.
  const atGate = (a: object) => decide(false, true, null, "eligible", false, false, a, gateOutcome).wantTimes;
  assert.equal(atGate(yes), true);
  for (const timing of NURTURE_TIMING_ANSWERS) assert.equal(atGate({ ...yes, timing }), false, timing);
  assert.equal(atGate({ ...yes, budget: NURTURE_MONEY_ANSWER }), false);
  // While she is still answering, nothing is read.
  assert.equal(decide(false, false, null, "eligible", false, false, yes, gateOutcome).wantTimes, false);

  assert.match(QUIZ, /if \(!wantTimes \|\| timesAsked\.current\) return;\s*timesAsked\.current = true;/, "read once");
  assert.equal(QUIZ.split("/api/free-times").length - 1, 1);
  const props = between(QUIZ, "<ScoreReport", "/>");
  for (const p of ["mode={mode}", "noTimes={noTimes}", "markers={resumed ? null : ms}", "hits={shownHits}", "score100={score100}"]) {
    assert.ok(props.includes(p), p);
  }
  // The payment is there for a booking only, and never beside "Talk at home first." or a full calendar.
  assert.match(QUIZ, /const payPlace = booking && !askTalk && !noTimes && !cardWaits \? \(\s*<BookingPlace>/);
  // "You can change your time" is said only while she can take one.
  const can = QUIZ.match(/const canBook = ([^;]*);/)?.[1] ?? "";
  const canBook = new Function("booking", "noTimes", "offerOver", `return ${can};`) as (...args: unknown[]) => boolean;
  for (const booking of [false, true]) for (const noTimes of [false, true]) for (const over of [false, true]) {
    assert.equal(canBook(booking, noTimes, over), booking && !noTimes && !over, JSON.stringify({ booking, noTimes, over }));
  }
  assert.ok(props.includes("canBook={canBook}"), "the card's line");
  assert.match(QUIZ, /<ScoreFoot canBook=\{canBook\}>/, "the small print");
}));

// ── The words ───────────────────────────────────────────────────────────────

test("the card: her score, the marker at it, the three parts with hers in bold, and the small line", () => {
  for (let hits = 0; hits <= LABELS.length; hits++) for (const mode of MODES) for (const markers of [marked(LABELS.slice(0, hits)), null]) {
    const score = scoreOf(hits);
    const html = draw({ markers, hits, mode });
    const label = `${score}, ${mode}`;
    assert.ok(words(html).startsWith(`Your thyroid score ${score} /100 You Low Medium High `), label);
    assert.match(html, new RegExp(`<h2>Your thyroid score</h2><p class="scale-num">${score}<span>/100</span></p>`), label);
    assert.match(html, new RegExp(`<div class="scale-bar" style="--at:${score}"><span class="scale-you">You</span>`), label);
    assert.deepEqual([...html.matchAll(/<b>([^<]*)<\/b>/g)].map((m) => m[1]), [hits <= 2 ? "Low" : hits <= 4 ? "Medium" : "High"], label);
    assert.equal(words(inside(html, "scale-note", "p")), "Lower is better. Not a diagnosis.", label);
  }
});

test("the line when she can book: few signs, or the three drawn under it", () => {
  for (const found of EVERY) {
    const html = draw({ found });
    const few = found.length <= 2;
    assert.equal(line(html), few ? "Few signs, still stuck? We find out why." : "We start with these 3", found.join(", "));
    assert.equal(chips(html).length, few ? found.length : 3, "the line never promises more signs than are drawn");
  }
});

test("the line when she cannot book: how many signs were found", () => {
  for (const mode of ["later", "plain"] as const) for (const found of EVERY) {
    const n = found.length;
    const want = n === 0 ? "No signs found" : n === 1 ? "1 sign found" : `${n} signs found`;
    assert.equal(line(draw({ mode, found })), want);
    assert.equal(line(draw({ mode, markers: null, hits: n })), want, "also when her answers are not stored");
  }
});

test("her pay button is gone: the card in 'book' mode only counts her signs", () => {
  for (const found of EVERY) {
    const html = draw({ found, canBook: false });
    assert.equal(line(html), line(draw({ mode: "plain", found })), found.join(", "));
    assert.doesNotMatch(words(html), /We start with|We find out why|We go through it/);
  }
});

test("no open time: one line says so, and only to a woman who can book", () => {
  for (const found of [[], [YEAR], LABELS]) {
    const html = draw({ mode: "book", noTimes: true, found });
    assert.match(html, /<h3>New times open soon\.<\/h3>/);
    assert.equal(html.replace(/<div class="scale-call">[\s\S]*?<\/div>/, ""), draw({ mode: "book", found }), "and changes nothing else");
    for (const mode of ["later", "plain"] as const) assert.equal(draw({ mode, noTimes: true, found }), draw({ mode, found }), mode);
  }
});

test("'starts later' keeps its question; a woman who can book gets no heading of this screen", () => {
  for (const [found, ask] of [[[], "What should you do next?"], [[YEAR], "What should you do next?"], [[YEAR, AGE], "Which one comes first?"], [LABELS, "Which one comes first?"]] as const) {
    assert.equal(words(draw({ mode: "later", found: [...found] }).match(/<h3>(.*?)<\/h3>/)?.[1] ?? ""), ask, `${found.length}`);
    for (const mode of ["book", "plain"] as const) assert.doesNotMatch(draw({ mode, found: [...found] }), /<h3|scale-call|scale-cta|"scale-go"/, mode);
  }
});

test("the chips: only signs she tapped, by their short names, three at most, and no explanation beside them", () => {
  assert.deepEqual(LABELS, SIGNS.map((s) => s.label), "the quiz and the PDF name the same signs");
  for (const mode of MODES) for (const found of EVERY) {
    const html = draw({ mode, found });
    assert.deepEqual(chips(html), chipsOf(marked(found)), found.join(", "));
    // The stored label and its reason (lib/call-snapshot.ts) are in no element of the page.
    for (const s of SIGNS) assert.ok(!html.includes(s.label) && !html.includes(s.why), s.label);
  }
  assert.deepEqual(chips(draw({ found: LABELS })), ["Diet", "Thyroid", "Past plans"]);
});

test("no signs: no chips and no empty list", () => {
  for (const mode of MODES) for (const markers of [marked([]), []]) {
    assert.doesNotMatch(draw({ mode, markers, hits: 0 }), /<[uo]l\b|<li\b|scale-chips/, mode);
  }
});

test("the card speaks of her thyroid and her tablet only when she told the quiz so, and calls nothing unhealthy", () => {
  for (const found of EVERY) {
    const html = draw({ found, mode: "plain" });
    if (!found.includes(DIAGNOSIS)) assert.ok(!chips(html).includes("Thyroid"), found.join(", "));
    if (!found.includes(TABLET)) assert.ok(!chips(html).includes("Tablet"), found.join(", "));
  }
  assert.doesNotMatch(REPORT + WORDS + QUIZ + CSS, /healthy thyroid/i);
});

test("answers not stored: her score and its part of the bar, with no chips and no signs named", () => {
  for (let hits = 0; hits <= LABELS.length; hits++) for (const mode of MODES) {
    const html = draw({ markers: null, hits, mode });
    assert.match(html, new RegExp(`<p class="scale-num">${scoreOf(hits)}<`));
    assert.doesNotMatch(html, /scale-chips|<[uo]l\b|<li\b/);
    assert.doesNotMatch(words(html), /We start with/);
    if (mode === "book") assert.equal(line(html), hits <= 2 ? "Few signs, still stuck? We find out why." : "We go through it on your call.");
  }
});

test("the number of signs comes from the list: it is typed in none of these files", () => {
  for (const [name, src] of [["ScoreReport.tsx", REPORT], ["score-card.ts", WORDS], ["DecodeQuiz.tsx", QUIZ]] as const) {
    assert.doesNotMatch(src, /(?:\/|\bof|===?|<=?|>=?|length:|signs:|seven)\s*7\b|\bseven (?:signs|markers)\b/i, `${name}: a hardcoded count of signs`);
  }
});

test("the small print: her masked number, the change line when she can book, the standing line, and nothing after", () => {
  const sent = createElement("p", null, "Sent to WhatsApp 98xxxxxx12.");
  assert.equal(words(foot(true, sent)), `Sent to WhatsApp 98xxxxxx12. ${CHANGE} ${LEGAL}`);
  assert.equal(words(foot(false, sent)), `Sent to WhatsApp 98xxxxxx12. ${LEGAL}`);
  assert.equal(words(foot(true)), `${CHANGE} ${LEGAL}`);
  assert.equal(words(foot(false)), LEGAL);
  // Said there and nowhere else on the score screen.
  for (const mode of MODES) for (const markers of [marked(LABELS), null]) assert.ok(!words(draw({ mode, markers })).includes(LEGAL), mode);
  // It stands on every result screen, as the last thing on the page.
  assert.equal(QUIZ.split("<ScoreFoot").length - 1, 1);
  assert.match(QUIZ, /\) : payPlace\}\s*<ScoreFoot [^>]*>\{sentLine\}<\/ScoreFoot>\s*<\/Shell>/);
  // What the quiz hands over is the masked number (lib/quiz-gate-consent.test.ts holds the rest).
  assert.match(QUIZ, /const sentTo = resumed \? "" : maskIndianMobile\(sent\?\.digits \?\? ""\);/);
});

test("no price, no promise, no fake urgency, on any score", () => {
  const MONEY = /₹|\bRs\.?\s?\d|\d{2},\d{3}|\bfee\b|\bprice\b|\bcosts?\b/i;
  const PROMISE = /guarantee|\bpromise\b|\bin \d+ (?:days|weeks|months)|\bcure|\bheal(?:s|ed)?\b|\breverse/i;
  const URGENCY = /\bonly \d+\b|\d+ (?:left|spots?|slots? left|seats?)\b|hurry|last chance|just booked|someone (?:just )?booked|limited|expires?|countdown|sample time/i;
  for (const mode of MODES) for (const markers of [...EVERY.map(marked), null]) for (const more of [{}, { noTimes: true }, { talkFirst: () => {} }]) {
    const text = `${words(draw({ mode, markers, ...more }))} ${words(foot(mode === "book"))}`.replace("@heal_thyroid_with_swapnil", "");
    for (const banned of [MONEY, PROMISE, URGENCY, /[—!]/, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u]) assert.doesNotMatch(text, banned, `${mode}: ${text}`);
    // The one weight on the screen is a sign she tapped, by its name.
    assert.doesNotMatch(text.replaceAll("10 kg+", ""), /\bkg\b|kilo/i);
  }
  // Nor in the words around it, whichever way they are built.
  for (const src of [REPORT, WORDS, CSS, FREE_TIMES_ROUTE]) {
    assert.doesNotMatch(src, /guarantee|\bonly \d+ left|just booked|countdown|sample time/i);
  }
  // The guards, both ways.
  assert.match("Only 2 left", URGENCY);
  assert.match("Guaranteed results", PROMISE);
  assert.match("Lose it in 90 days", PROMISE);
  assert.doesNotMatch("when you can start within 30 days", PROMISE);
});

test("the booking card's place: where the page moves to for the payment, with no heading of its own", () => {
  const html = renderToStaticMarkup(createElement(BookingPlace, null, "the card"));
  assert.match(html, /^<div id="next-step" tabindex="-1" role="group" aria-label="Book your call"/);
  assert.equal(words(html), "the card");
});

test("the quiz holds one score card and one booking card, straight under it, and no list of times", () => {
  for (const tag of ["ScoreReport", "ScheduleClient", "BookingPlace", "CallOffer"]) {
    assert.equal((QUIZ.match(new RegExp(`<${tag}\\b`, "g")) ?? []).length, 1, tag);
  }
  assert.doesNotMatch(QUIZ, /TimePicker|AnswerBlock|onPick|slot=/);
  assert.match(QUIZ, /\{!noScore && \(\s*<ScoreReport\b/, "the score card is there only with a score");
  assert.doesNotMatch(QUIZ, /next-step/, "the quiz itself never moves her to the payment");
});

test("the score screen has no times and no pay step of its own", () => {
  for (const src of [REPORT, CSS]) assert.doesNotMatch(src, /scale-(?:cal\b|days?\b|times?\b|week|pay|together)|co-form|calendarWeeks|CALL_FEE/);
});

test("the card is all there at once: nothing is drawn by a script, timed or revealed", () => {
  assert.doesNotMatch(REPORT, /useState|set(?:Timeout|Interval)|requestAnimationFrame|IntersectionObserver|canvas/i);
  assert.ok(!existsSync(join(root, "app/decode/score-scale.ts")));
  // Only the marker slides, once, from the start of the bar to her score.
  assert.deepEqual([...CSS.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]), ["scale-you"]);
  assert.deepEqual([...CSS.matchAll(/animation:([^;]*);/g)].map((m) => m[1].trim()), ["scale-you 0.7s cubic-bezier(0.2, 0.7, 0.2, 1) both", "none"]);
});

// ── "Talk at home first." ───────────────────────────────────────────────────

const TALK_TITLE = "Talk at home first.";
const TALK_TEXT = "You decide this together. Tell them the amount now, so the call can end with a clear answer.";
const asked = { mode: "book", talkFirst: () => {} } as const;

test("talk at home first: the block, word for word, after the card", () => {
  for (const found of EVERY) {
    const html = draw({ ...asked, found });
    assert.ok(words(html).endsWith(` ${TALK_TITLE} ${TALK_TEXT} Send it on WhatsApp We have talked. Book my call`));
    assert.doesNotMatch(html, BOOKING, `${found.length} signs: no time beside it`);
    // Her score is the same as without it.
    const plain = draw({ ...asked, talkFirst: undefined, found });
    assert.equal(html.replace(/<div class="scale-call scale-talk">[\s\S]*?<\/div>/, ""), plain);
  }
});

test("talk at home first: only when she is asked, and only a woman who can book", () => {
  const talk = new RegExp(`${TALK_TITLE}|Send it on WhatsApp|We have talked`);
  assert.doesNotMatch(words(draw({ mode: "book" })), talk, "not asked");
  for (const mode of ["later", "plain"] as const) {
    assert.equal(draw({ mode, talkFirst: () => {} }), draw({ mode }), `${mode}: handed the prop, it draws nothing new`);
  }
  assert.doesNotMatch(words(draw({ ...asked, noTimes: true })), /New times/, "one card at a time");
});

test("talk at home first: WhatsApp opens from her tap, and the page's own link holds no words", () => {
  const html = draw(asked);
  const link = html.match(/<a\b[^>]*>Send it on WhatsApp<\/a>/)?.[0] ?? "";
  assert.match(link, /href="https:\/\/wa\.me\/"/, "no number and no words");
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
  // globals.css resets every link, so colour and underline are inline.
  assert.match(link, /style="color:[^"]*text-decoration:none/);
  assert.equal((html.match(/<a\b/g) ?? []).length, 1);
  // 28-Dec-2026: the message names the range she chose. The page is the same with it and without it.
  for (const range of [undefined, ...BUDGET_RANGES, BUDGET_NOT_NOW]) {
    const card = draw({ ...asked, range });
    assert.equal(card, html, `${range}: her answer changes nothing on the page`);
    assert.doesNotMatch(card, /wa\.me\/[^"]|\?text=|₹|%E2%82%B9|\d{2},\d{3}|2 parts|invest/, "the message is in no element of the page");
    if (range) assert.ok(!card.includes(range));
  }
  assert.match(TALK, /onClick=\{\(e\) => openOnTap\(e, homeTalkHref\(range\)\)\}/);
});

test("talk at home first: her tap opens the message with the range she chose", async () => {
  type Link = { props: { href?: string; onClick?(e: { preventDefault(): void }): void; children?: Link[] } };
  const { default: TalkFirst } = (await import(asModule("app/decode/TalkFirst.tsx"))) as {
    default(props: { range?: string; onTimes(): void }): Link;
  };
  const g = globalThis as { document?: unknown };
  const had = g.document;
  try {
    for (const range of [...BUDGET_RANGES, undefined]) {
      const opened: string[] = [];
      g.document = { createElement: () => ({ href: "", click() { opened.push(this.href); } }) };
      const link = TalkFirst({ range, onTimes: () => {} }).props.children?.find((c) => c.props.href);
      let stopped = 0;
      link?.props.onClick?.({ preventDefault: () => { stopped++; } });
      assert.deepEqual(opened, [homeTalkHref(range)]);
      assert.equal(stopped, 1, "the page's own wordless link stays shut");
    }
  } finally {
    if (had === undefined) delete g.document; else g.document = had;
  }
});

test("talk at home first: the second button is a real button, never disabled, and asks for the times", () => {
  const button = draw(asked).match(/<button\b[^>]*>We have talked\. Book my call<\/button>/)?.[0] ?? "";
  assert.match(button, /^<button type="button"/);
  assert.doesNotMatch(button, /disabled/);
  assert.match(TALK, /<button type="button" className="[^"]*" onClick=\{onTimes\}>/);
  assert.match(REPORT, /<TalkFirst range=\{range\} onTimes=\{talkFirst\} \/>/);
  assert.match(CSS, /\.scale-talk \.scale-cta--quiet \{\s*min-height: 50px;/, "tall enough to tap");
  // It keeps nothing about the first button, so it cannot wait for it.
  assert.doesNotMatch(TALK, /useState|useRef|disabled|\bsent\b/);
});

test("when the payment comes, her place on the page moves to it, gently, and only then", () => {
  const move = between(REPORT, "const asking = ", "}, [asking, mode]);");
  assert.match(move, /if \(asking\) \{ wasAsking\.current = true; return; \}/);
  assert.match(move, /if \(!wasAsking\.current\) return;/, "a woman who was never asked is not moved");
  assert.match(move, /if \(mode !== "book"\) return;/);
  assert.match(move, /getElementById\("next-step"\)/);
  assert.match(move, /\.focus\(\{ preventScroll: true \}\)/);
  assert.match(move, /scrollIntoView\(\{ behavior: reducedMotion\(\) \? "auto" : "smooth", block: "start" \}\)/);
});

// ── Free times ───────────────────────────────────────────────

test("no call time is written into the page, the route or the quiz", () => {
  assert.match(QUIZ, /setNoTimes\(Array\.isArray\(d\?\.times\) && d\.times\.length === 0 && !d\.failed\);/, "only a list that was read, and is empty, is a full calendar");
  for (const src of [REPORT, WORDS, FREE_TIMES_ROUTE, QUIZ, CARD]) assert.doesNotMatch(src, /["'`>]\s*\d{1,2}:\d{2}\s?(?:am|pm)/i);
});

test("nothing she reads after the quiz calls the call free", () => {
  const FREE = /\bfree\b/i;
  for (const mode of MODES) assert.doesNotMatch(`${words(draw({ mode }))} ${words(foot(mode === "book"))}`, FREE);
  // The quiz: "free help" for a woman who is not booking is the only one left.
  assert.deepEqual(QUIZ.replaceAll("free-times", "").match(/[^.>"`]*\bfree\b[^.<"`]*/gi)?.map((x) => x.trim()), ["Here is some free help in the meantime"]);
});

test("the call's amount is typed in no file: it comes from app/lib/pricing.ts", () => {
  for (const src of [QUIZ, REPORT, WORDS, TALK, CARD]) assert.doesNotMatch(src, /199/);
  for (const src of [REPORT, WORDS, TALK, CARD]) assert.doesNotMatch(src, /₹/);
});

test("the chips are words, not controls, and are masked in session recordings", () => {
  for (const mode of MODES) for (const found of [[YEAR], LABELS]) {
    const html = draw({ mode, found });
    assert.match(html, /<ul class="scale-chips" data-clarity-mask="true"><li>/);
    assert.doesNotMatch(html, /<(?:input|button|select|label)\b/, mode);
    // No sign is named outside the masked list.
    const outside = words(html.replace(/<ul class="scale-chips" data-clarity-mask="true">[\s\S]*?<\/ul>/, ""));
    for (const name of chips(html)) assert.ok(!outside.split(" ").includes(name) && !(name.includes(" ") && outside.includes(name)), name);
  }
});

test("a screen reader hears one sentence with the score, and reads the card without the bar", () => {
  assert.equal((QUIZ.match(/aria-live=/g) ?? []).length, 1);
  assert.match(QUIZ, /: scoreSentence\(score100\);/);
  const sentence = between(QUIZ, "const scoreSentence = ", ";\n").replace("const scoreSentence = ", "").replace(/: number/g, "");
  const say = new Function("zoneOf", `return ${sentence}`)(zoneOf) as (score: number) => string;
  assert.equal(say(43), "Your score is 43 of 100, medium. Lower is better.");
  assert.equal(say(0), "Your score is 0 of 100, low. Lower is better.");
  assert.equal(say(100), "Your score is 100 of 100, high. Lower is better.");
  for (const mode of MODES) {
    const html = draw({ mode });
    assert.doesNotMatch(html, /aria-live|role="status"/, "one voice: the quiz's");
    const silent = html.match(/<div aria-hidden="true">[\s\S]*?<\/div><\/div><div class="scale-names">[\s\S]*?<\/div><\/div>/)?.[0] ?? "";
    assert.equal(words(silent), "You Low Medium High");
    assert.equal((html.match(/aria-hidden/g) ?? []).length, 1, "nothing else is silent");
  }
});

test("the stylesheet: scoped to the night look, last in the order, nothing blurred, still under reduced motion", () => {
  const rules = CSS.replace(/@keyframes [^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "");
  for (const m of rules.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)) {
    assert.match(m[1], /\.scale-/, `${m[1].trim()} reaches past the score screen`);
    // The one rule on the section around it is for the section that holds this screen.
    if (m[1].trim() === ".theme-clinic.decode-premium.look-night.decode-quiz-page > section:has(> .scale-screen)") continue;
    for (const sel of m[1].replace(/\([^)]*\)/g, "").split(",")) {
      assert.match(sel.trim(), /^\.theme-clinic\.decode-premium\.look-night \S*[\s\S]*$/, sel.trim());
    }
  }
  const imports = [...read("app/decode/layout.tsx").matchAll(/^import "\.\/premium\/([\w-]+\.css)";$/gm)].map((m) => m[1]);
  assert.equal(imports.at(-1), "score-scale.css");
  assert.doesNotMatch(CSS, /filter:|blur\(/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{ \.theme-clinic\.decode-premium\.look-night \.scale-you \{ animation: none; \} \}/);
  assert.doesNotMatch(CSS, /transition:/);
  // The old report's rules went with it.
  for (const f of ["score-sticky.css", "night-quiz.css", "night.css"]) {
    assert.doesNotMatch(read(`app/decode/premium/${f}`), /\.(?:score-report|score-gauge|score-bands|score-arc|next-steps__(?:item|num|title|body|now))\b/, f);
  }
});

test("the night look makes text light: every text on the white card names its own dark colour", () => {
  const scope = ".theme-clinic.decode-premium.look-night ";
  assert.ok(between(CSS, `${scope}.scale-card {`, "}").includes("background: #ffffff;"));
  for (const part of [".scale-head h2", ".scale-num", ".scale-num span", ".scale-names", ".scale-names b", ".scale-start", ".scale-chips li", ".scale-note"]) {
    assert.match(between(CSS, `${scope}${part} {`, "}"), /[{;]\s*color: #(?:171614|6d675c);/, part);
  }
});

// ── Tracking, and where a call time may go ──────────────────────────────

test("every event is the one it was: same names, same data, same places", () => {
  const sent = (src: string) =>
    [...src.matchAll(/\b(?:pushDL|trackLead|trackPurchase|clarityTag|fbq|gtag|sendServerEvent|generateEventId)\((?!\))[^;]*;|dispatchEvent\([^;]*;/g)].map((m) => m[0].replace(/\s+/g, " "));
  // Taken from the quiz as it was before this screen, less the lead_tier tag (25-Dec-2026),
  // and with one gate event for both gates (29-Dec-2026).
  // The one-tap start from /decode sends the same answer event by its own line.
  assert.deepEqual(sent(QUIZ), [
    'pushDL({ event: "decode_quiz_start" });',
    'clarityTag("funnel_stage", "quiz_started");',
    'pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: q.id });',
    'pushDL({ event: "decode_quiz_answer", quiz_step: String(QUESTIONS.indexOf(ONE_TAP) + 1), quiz_question: ONE_TAP.id });',
    'pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: "partner_on_call" });',
    'dispatchEvent(new Event("decode-quiz-done"));',
    'pushDL({ event: "decode_gate_nurture" });',
    'generateEventId("lead");',
    "trackLead(leadUser, leadEventId);",
    'pushDL({ event: "decode_gate_submitted" });',
    "trackLead(leadUser, leadEventId);",
    'clarityTag("funnel_stage", "quiz_completed");',
    'pushDL({ event: "decode_quiz_start" });',
    'clarityTag("funnel_stage", "quiz_started");',
  ]);
  assert.deepEqual(sent(CARD), ['pushDL({ event: "schedule_lead_captured" });', 'pushDL({ event: "schedule_free_booking_started" });']);
  assert.deepEqual(sent(BOOKED), [], "the call's fee is no Purchase");
  // The new files send, store and ask for nothing. (The route's one read is Cal.com's public list.)
  for (const [name, src] of [["ScoreReport.tsx", REPORT], ["TalkFirst.tsx", TALK], ["score-card.ts", WORDS], ["free-times.ts", code(read("lib/free-times.ts"))]] as const) {
    assert.deepEqual(sent(src), [], name);
    assert.doesNotMatch(src, /\bfetch\(|sendBeacon|dataLayer|localStorage|sessionStorage|document\.cookie|window\.location|history\.|analytics|tracking/, name);
  }
  assert.doesNotMatch(FREE_TIMES_ROUTE, /console\.|process\.env|cookies|headers\(\)|sendServerEvent|graph\.facebook/);
});

test("her call time goes to the times, the payment page and this device, and to no event and no row", () => {
  for (const m of QUIZ.matchAll(/\b(?:pushDL|trackLead|clarityTag|persistUserIdentity)\([^;]*;/g)) assert.doesNotMatch(m[0], /picked|slot|times|email|hers|pattern/, m[0]);
  assert.doesNotMatch(between(QUIZ, "const bookingAnswers = {", "};"), /times|picked|slot|email/);
  assert.doesNotMatch(between(QUIZ, 'postWithBotCheck(bot, "/api/quiz-lead", {', "});"), /times|picked|slot/);
  for (const m of QUIZ.matchAll(/(?:window\.location[^;]*=[^;=][^;]*;|history\.\w+State\([^;]*;)/g)) assert.doesNotMatch(m[0], /picked|slot|email/, m[0]);
});

type CardProps = { bare?: boolean; existingLeadId?: string; initial?: { name?: string; phone?: string }; slot?: string; email?: string };
const card = (props: CardProps) => renderToStaticMarkup(createElement(BookingCard, { existingLeadId: "dq_test", ...props }));
const payButtons = (html: string) => [...html.matchAll(/<button\b[^>]*>([^<]*)/g)].map((m) => m[1]);

test("the booking card without a time: no field and no box, only the pay button", () => {
  const given = { name: "Test Name", phone: "9000000000" };
  // From the quiz, on her link (a first name alone), and with nothing known.
  for (const initial of [given, { name: "Test" }, undefined]) for (const bare of [true, false]) {
    const html = card({ bare, initial });
    const label = JSON.stringify({ initial, bare });
    assert.doesNotMatch(html, /<(?:input|select|textarea|form)\b|contenteditable/i, label);
    assert.deepEqual(payButtons(html), [`Book my call, ${CALL_FEE_TEXT}`], label);
    assert.doesNotMatch(words(html), /\bname\b|\bnumber\b|e-?mail/i, label);
    // What is known about her is not shown, nor put in an element of the page.
    assert.doesNotMatch(html, /Test|9000000000|90x+|dq_test/, label);
  }
});

test("the booking card with her time: one field, her email, masked in recordings", () => {
  const html = card({ bare: true, initial: { name: "Test Name", phone: "9000000000" }, slot: "2027-01-05T13:30:00.000Z", email: "a@example.test" });
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  assert.equal(inputs.length, 1);
  assert.match(inputs[0], /type="email"/);
  assert.match(html, /<div data-clarity-mask="true"[^>]*><label [^>]*>Your email, for the calendar invite<\/label><input\b/);
  assert.deepEqual(payButtons(html), [`Pay ${CALL_FEE_TEXT} and book my time`]);
  assert.doesNotMatch(html, /Test Name|9000000000|dq_test|<select|<textarea|type="checkbox"/);
  // A value that is not a real time is no time.
  assert.doesNotMatch(card({ bare: true, slot: "soon" }), /<input\b/);
});

test("the booking card: her time and email go into no event and no address, and an older time is dropped", () => {
  for (const m of CARD.matchAll(/\b(?:pushDL|persistUserIdentity)\([^;]*;|window\.location[^;]*;/g)) assert.doesNotMatch(m[0], /slot|\btime\b|mail/i, m[0]);
  const write = between(CARD, "const raw = localStorage.getItem(NATIVE_BOOKING_KEY);", "} catch");
  const dropped = write.indexOf("delete (prev as { slot?: string }).slot;");
  assert.ok(dropped > -1 && dropped < write.indexOf("localStorage.setItem"), "before the key is written");
  const posts = [...CARD.matchAll(/fetch\("([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(posts, ["/api/quiz-lead", "/api/call-fee/pick"]);
});

test("the calendar page reads no picked time and asks for none: the times come behind the server's answer about her fee, and a slot goes only to the booking", () => {
  assert.doesNotMatch(BOOKED, /\/api\/free-times|prefillEmail|email: p/);
  // Cal.com's calendar gets neither a time nor her email.
  const embed = between(BOOKED, "function CalcomStep({", "export default function SessionBooked()");
  assert.match(embed, /<Cal\n/);
  assert.doesNotMatch(embed, /\bslot\b(?=[:,}])|\bemail\b/);
  // The one place that hands a slot on: the request of her tap on "Book".
  assert.match(between(BOOKED, "await bookTime(leadId, {", "});"), /^\s*slot,$/m);
  assert.equal(BOOKED.match(/\bslot\b(?=[:,}])/g)?.length, 2, "the tap's own slot, and the request");
  assert.match(BOOKED, /const opened = view\.screen === "open";/);
  assert.match(BOOKED, /\{opened && books !== null && \(/);
});

test("the calendar page gives the picked time to nobody: no event, no hand-off, no booking metadata", () => {
  const calls = [...BOOKED.matchAll(/(?:trackPurchase|writeHandoff|persistUserIdentity|calMetadataConfig)\([\s\S]*?\);?\n/g)].map((m) => m[0]);
  assert.ok(calls.length >= 4);
  for (const c of calls) assert.doesNotMatch(c, /\bslot\b|\bpicked\b/, c);
  assert.doesNotMatch(between(BOOKED, "...calMetadataConfig({", "}),"), /\bslot\b|\bpicked\b/);
  for (const m of BOOKED.matchAll(/window\.location\.href = [^;]*;/g)) assert.doesNotMatch(m[0], /slot|picked/);
  assert.doesNotMatch(BOOKED, /pushDL|dataLayer|history\.(?:push|replace)State/);
});
