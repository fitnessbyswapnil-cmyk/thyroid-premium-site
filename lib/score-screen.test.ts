/**
 * The score screen of /decode/quiz (24-Dec-2026, the owner's brief): the dial
 * and flame, the signs, the open call times and the button.
 *
 * Three ways of checking it, strongest first:
 *  - app/decode/ScoreReport.tsx is RENDERED (as lib/legal/footer.test.ts does),
 *    in each mode and at each moment of the picture, and its words are read.
 *  - app/decode/score-scale.ts is RUN on a stand-in canvas and a hand-moved
 *    clock, so its timing and its final number are read, not guessed.
 *  - The quiz, the booking card and /session-booked are read as source text:
 *    who is given which mode, and where the picked time may go.
 *
 * The two "not now" groups must never get times or a booking button. The rule
 * is lib/decode-gate.ts; what it opens on the page is held here and in
 * lib/decode-not-now.test.ts.
 */
import { after, before, test } from "node:test";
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
import { SIGNS } from "./call-snapshot.ts";
import { gateOutcome, NURTURE_INSTAGRAM_URL, NURTURE_MONEY_ANSWER, NURTURE_MONEY_RETURN_PATH, NURTURE_TIMING_ANSWERS } from "./decode-gate.ts";
import { pointerAfter, startScale, type ScaleHandle } from "../app/decode/score-scale.ts";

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
const SCALE = code(read("app/decode/score-scale.ts"));
const CSS = read("app/decode/premium/score-scale.css").replace(/\/\*[\s\S]*?\*\//g, "");
const CARD = code(read("app/schedule/ScheduleClient.tsx"));
const BOOKED = code(read("app/session-booked/page.tsx"));
const FREE_TIMES_ROUTE = code(read("app/api/free-times/route.ts"));

// ── Drawing the screen ──────────────────────────────────────────────────────

type Mode = "book" | "later" | "plain";
const MODES: Mode[] = ["book", "later", "plain"];
type Marker = { label: string; hit: boolean };
type Picture = { sign: number; landed: number; ended: boolean; sel: number; view: "score" | "goal" | "after" | "booked" };
type Props = {
  score100: number; hits: number; total: number; markers: Marker[] | null; mode: Mode;
  times: string[]; noTimes?: boolean; unread?: boolean; picked: string; onPick(iso: string): void; together?: boolean; talkFirst?: () => void; range?: string; under?: ReactNode;
};

const slot = globalThis as { __scorePicture?: Picture };

/** A .tsx file as a module node can load, with the .tsx files it imports. */
function asModule(file: string, change: (source: string) => string = (source) => source): string {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(root.length + 1)) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(change(read(file)), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q}`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

/** ScoreReport.tsx, drawn at any moment: its picture's state starts from
 *  __scorePicture when a test sets it. */
async function loadReport(): Promise<{ default: FC<Props>; BookingPlace: FC<{ children?: ReactNode }> }> {
  return import(asModule("app/decode/ScoreReport.tsx", (source) => {
    assert.equal(source.split("useState(START)").length, 2, "the picture's state was not found; rewrite loadReport, do not delete it");
    return source.replace("useState(START)", "useState(globalThis.__scorePicture ?? START)");
  }));
}
const { default: ScoreReport, BookingPlace } = await loadReport();

/** The quiz's marker labels, in its order, read off its own list. */
const LABELS = [...between(QUIZ, "function markers(a: A)", "\n}\n").matchAll(/\{ label: "([^"]+)"/g)].map((m) => m[1]);
const [DIAGNOSIS, TABLET, YEAR, EATING, PAID, KILOS, AGE] = LABELS;
const marked = (hit: string[]): Marker[] => LABELS.map((label) => ({ label, hit: hit.includes(label) }));

const TIMES = ["2026-12-25T13:30:00.000Z", "2026-12-26T05:30:00.000Z", "2026-12-26T11:30:00.000Z"];

/** The end of the reveal, the first sign chosen. */
const ENDED = (signs: number): Picture => ({ sign: signs - 1, landed: signs, ended: true, sel: signs ? 0 : -1, view: "score" });

function draw(over: Partial<Props> & { found?: string[] } = {}, picture?: Picture): string {
  const { found = [YEAR, EATING, KILOS], ...props } = over;
  const markers = props.markers === undefined ? marked(found) : props.markers;
  const hits = props.hits ?? (markers ? markers.filter((m) => m.hit).length : 3);
  const total = props.total ?? markers?.length ?? LABELS.length;
  slot.__scorePicture = picture;
  try {
    return renderToStaticMarkup(
      createElement(ScoreReport, {
        score100: Math.round((hits / total) * 100), hits, total, mode: "book",
        times: TIMES, picked: "", onPick: () => {}, ...props, markers,
      }),
    );
  } finally {
    delete slot.__scorePicture;
  }
}

/** The words on it, spaced as a browser would show them. */
const words = (html: string) =>
  html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The inside of the first element that carries this class. */
const inside = (html: string, cls: string, tag: string): string =>
  html.match(new RegExp(`<${tag}\\b[^>]*class="${cls}(?: [^"]*)?"[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
const headline = (html: string) => words(inside(html, "scale-head", "p"));
const subline = (html: string) => words(inside(html, "scale-sub", "p"));
const chips = (html: string) => [...html.matchAll(/<label class="scale-chip[^"]*">[\s\S]*?<span>([^<]*)<\/span>/g)].map((m) => m[1]);
const timeChips = (html: string) => [...html.matchAll(/<label class="scale-time"[^>]*>([\s\S]*?)<\/label>/g)].map((m) => words(m[1]));
/** The calendar's days: each one's name, whether she can pick it, and whether it is chosen. */
const dayBoxes = (html: string) => [...html.matchAll(/<input[^>]*name="scale-day"[^>]*>/g)].map(([i]) => ({
  name: i.match(/aria-label="([^"]*)"/)?.[1] ?? "", open: !/disabled/.test(i), chosen: /checked/.test(i),
}));

const LEGAL = "From your answers, not a diagnosis. Coaching does not replace your doctor or medicine.";

/** Every moment of the picture for `n` signs. */
const moments = (n: number): Picture[] => [
  { sign: -1, landed: 0, ended: false, sel: -1, view: "score" },
  ...Array.from({ length: n }, (_, j): Picture => ({ sign: j, landed: j + 1, ended: false, sel: j, view: "score" })),
  ENDED(n),
  { ...ENDED(n), view: "goal" },
  { ...ENDED(n), view: "after" },
];

// ── Who is offered the call ─────────────────────────────────────────────────

/** Anything that books, or shows a time. */
const BOOKING = /scale-(?:time|day|cal\b)|type="radio" name="scale-time"|#next-step|cal\.com|session-booked|₹|\d{1,2}:\d{2} (?:am|pm)|Open call times/i;
/** The line over the calendar, and the button that stands there when the times could not be read. */
const CALL_LINE = "60 minutes, ₹199";
const PAY = "Pay ₹199 and pick your time";

test("the two not-now groups get no times and no booking button, at any moment, even if handed times", () => {
  for (const mode of ["later", "plain"] as const) {
    for (const found of [[], [YEAR], [YEAR, EATING, KILOS], LABELS]) {
      for (const at of [undefined, ...moments(found.length)]) {
        const html = draw({ mode, found, times: TIMES, picked: TIMES[1] }, at);
        assert.doesNotMatch(html, BOOKING, `${mode}, ${found.length} signs`);
      }
    }
    assert.doesNotMatch(draw({ mode, markers: null, hits: 3 }), BOOKING, `${mode}, answers not stored`);
  }
  // The pattern itself: it does match a woman who can book.
  assert.match(draw({ mode: "book" }), BOOKING);
  assert.match(draw({ mode: "book", times: [], unread: true }), BOOKING);
});

test("'not right now' and 'already booked' see the picture only: no question, no link, no talk of the call", () => {
  for (const at of [undefined, ...moments(3)]) {
    const html = draw({ mode: "plain" }, at);
    assert.doesNotMatch(html, /<a\b/);
    assert.doesNotMatch(words(html), /\bcall\b|\bbook\b|comes first|do next|30 days|Instagram/i);
  }
  assert.equal(subline(draw({ mode: "plain" }, { ...ENDED(3), view: "after" })), "Hold the flame to see the goal.");
});

test("'starts later' sees the owner's line, the way back to /decode and Instagram, and nothing to book", () => {
  const html = draw({ mode: "later" }, ENDED(3));
  assert.match(words(html), /Which one comes first\? I answer that on the call, when you can start within 30 days\. Book when I am ready/);
  const links = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(links.map((l) => l.match(/href="([^"]*)"/)?.[1]), [NURTURE_MONEY_RETURN_PATH, NURTURE_INSTAGRAM_URL]);
  assert.match(links[1], /target="_blank"/);
  assert.match(links[1], /rel="noopener noreferrer"/);
  // globals.css resets every link, so colour and underline are inline.
  assert.match(links[1], /style="color:[^"]*text-decoration:underline/);
  assert.match(words(html), /Follow @heal_thyroid_with_swapnil on Instagram/);
  assert.equal(subline(draw({ mode: "later" }, { ...ENDED(3), view: "after" })), "The call is where we plan the way there.");
});

test("the quiz: only an eligible, unbooked woman is ever in 'book' mode or has the times read", () => {
  // The page's own three lines, run for every combination.
  const line = (name: string) => {
    const at = QUIZ.indexOf(`const ${name} = `);
    assert.ok(at > -1, `${name} was not found; rewrite this test, do not delete it`);
    return QUIZ.slice(at + `const ${name} = `.length, QUIZ.indexOf(";", at));
  };
  const decide = new Function(
    "done", "atGate", "already", "shownGate", "resumeLoading", "noScore", "a", "gateOutcome",
    `const gatedOut = ${line("gatedOut")}; const moneyGated = ${line("moneyGated")};
     const booking = ${line("booking")}; const mode = ${line("mode")}; const wantTimes = ${line("wantTimes")};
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
  for (const p of ["mode={mode}", "times={times}", "picked={picked}", "onPick={setPicked}", "markers={resumed ? null : ms}", "hits={shownHits}", "total={MARKER_COUNT}", "score100={score100}"]) {
    assert.ok(props.includes(p), p);
  }
});

// ── The words ───────────────────────────────────────────────────────────────

test("the reveal's words: full flame, then each sign by name, last in the list first, then the count", () => {
  const found = [YEAR, EATING, KILOS];
  assert.equal(headline(draw({ found })), "Full fat burning.");
  const [start, ...rest] = moments(3);
  assert.equal(headline(draw({ found }, start)), "Full fat burning.");
  assert.deepEqual(rest.slice(0, 3).map((at) => headline(draw({ found }, at))), ["10 kg or more to lose", "Eating less did not work", "Stuck over a year"]);
  assert.equal(headline(draw({ found }, ENDED(3))), "3 signs slow fat loss.");
  assert.equal(subline(draw({ found }, ENDED(3))), "Hold the flame to see the goal.");
  assert.equal(headline(draw({ found: [YEAR] }, ENDED(1))), "1 sign slows fat loss.");
  assert.equal(headline(draw({ found: [] }, ENDED(0))), "No signs found.");
  const goal = draw({ found }, { ...ENDED(3), view: "goal" });
  assert.deepEqual([headline(goal), subline(goal)], ["This is the goal.", "Healthy thyroid. More fat burning."]);
  assert.equal(subline(draw({ found }, { ...ENDED(3), view: "after" })), "The call is where we plan the way there.");
  const booked = draw({ found, picked: TIMES[0] }, { ...ENDED(3), view: "booked" });
  assert.deepEqual([headline(booked), subline(booked)], ["Your time is picked.", ""]);
  for (const mode of MODES) assert.match(words(draw({ mode })), /^Your thyroid quiz result /);
});

test("over the calendar: what it is and what it costs. 'Starts later' keeps the question", () => {
  for (const [found, ask] of [[[], "What should you do next?"], [[YEAR], "What should you do next?"], [[YEAR, AGE], "Which one comes first?"], [LABELS, "Which one comes first?"]] as const) {
    const title = (mode: Mode) => words(draw({ mode, found: [...found] }).match(/<h3>(.*?)<\/h3>/)?.[1] ?? "");
    assert.equal(title("later"), ask, `${found.length}`);
    assert.equal(title("book"), "Pick your call time");
  }
  assert.ok(words(draw({ mode: "book" })).includes(`Pick your call time ${CALL_LINE} Mon Tue Wed Thu Fri Sat Sun`), "nothing between them");
});

test("each sign has the brief's short name and one line: the PDF's own words, or this picture's three", () => {
  const SHORT: Record<string, string> = {
    [DIAGNOSIS]: "Thyroid diagnosis",
    [TABLET]: "Stuck despite the tablet",
    [YEAR]: "Stuck over a year",
    [EATING]: "Eating less did not work",
    [PAID]: "Paid help did not last",
    [KILOS]: "10 kg or more to lose",
    [AGE]: "Over 40",
  };
  const OWN_LINE: Record<string, string> = {
    [DIAGNOSIS]: "Your thyroid helps set how fast you burn energy.",
    [EATING]: "Eating too little can slow your burning further.",
    [AGE]: "Muscle drops with age, and fat burning slows with it.",
  };
  assert.deepEqual(LABELS, SIGNS.map((s) => s.label), "the quiz, the PDF and this screen name the same signs");
  assert.deepEqual(chips(draw({ found: LABELS })), [...LABELS].reverse().map((l) => SHORT[l]));
  for (const s of SIGNS) {
    const html = draw({ found: [s.label] }, ENDED(1));
    assert.deepEqual(chips(html), [SHORT[s.label]], "only the signs found are drawn");
    assert.equal(words(inside(html, "scale-why", "p")), OWN_LINE[s.label] ?? s.why, s.label);
    // The PDF's words are still in the file, word for word (lib/call-snapshot.test.ts).
    assert.ok(REPORT.includes(`"${s.label}": "${s.why}"`), s.label);
  }
  // One line at a time: the chosen sign's.
  const chosen = { ...ENDED(3), sel: 2 };
  assert.equal(words(inside(draw({ found: [YEAR, EATING, KILOS] }, chosen), "scale-why", "p")), SIGNS.find((s) => s.label === YEAR)?.why);
});

test("'Unhealthy thyroid' is said only to a woman who told the quiz she has a diagnosis", () => {
  const right = (html: string) => words(inside(html, "scale-bad", "b"));
  // Every combination of the signs.
  for (let bits = 0; bits < 2 ** LABELS.length; bits++) {
    const found = LABELS.filter((_, i) => bits & (1 << i));
    const html = draw({ found, mode: "plain" });
    assert.equal(right(html), found.includes(DIAGNOSIS) ? "Unhealthy thyroid" : "Stuck weight", found.join(", "));
    assert.equal(/unhealthy/i.test(html), found.includes(DIAGNOSIS));
  }
  // Answers not stored: the count alone says nothing about a diagnosis.
  for (const hits of [0, 1, 3, 7]) for (const mode of MODES) {
    const html = draw({ markers: null, hits, mode });
    assert.equal(right(html), "Stuck weight");
    assert.doesNotMatch(html, /unhealthy/i);
  }
  assert.equal((REPORT.match(/Unhealthy/g) ?? []).length, 1, "one place in the file");
  assert.doesNotMatch(SCALE + QUIZ + CSS, /unhealthy/i);
});

test("answers not stored: the score and the picture, with no names and no lines", () => {
  for (const mode of MODES) {
    for (const at of [undefined, ...moments(3)]) {
      const html = draw({ markers: null, hits: 3, mode }, at);
      assert.doesNotMatch(html, /scale-chip|scale-why|name="scale-sign"/);
      for (const s of SIGNS) assert.ok(!html.includes(s.why) && !html.includes(s.label), s.label);
    }
  }
  const heads = moments(3).slice(1, 5).map((at) => headline(draw({ markers: null, hits: 3 }, at)));
  assert.deepEqual(heads, ["1 sign found.", "2 signs found.", "3 signs found.", "3 signs slow fat loss."]);
});

test("the number of signs comes from the list: a longer or shorter list draws as many as it holds", () => {
  for (const n of [1, 2, 5, 9, 12]) {
    const markers = Array.from({ length: n }, (_, i) => ({ label: `Made-up sign ${i + 1}`, hit: true }));
    const html = draw({ markers }, ENDED(n));
    assert.equal(chips(html).length, n);
    assert.equal(headline(html), n === 1 ? "1 sign slows fat loss." : `${n} signs slow fat loss.`);
    for (let j = 0; j < n; j++) assert.equal(pointerAfter(j, n, 100), (j + 1) / n);
  }
  assert.match(REPORT, /startScale\(canvas, \{\s*score: score100,\s*signs,/);
  for (const [name, src] of [["ScoreReport.tsx", REPORT], ["score-scale.ts", SCALE], ["DecodeQuiz.tsx", QUIZ]] as const) {
    assert.doesNotMatch(src, /(?:\/|\bof|===?|<=?|>=?|length:|total=\{?|signs:|seven)\s*7\b|\bseven (?:signs|markers)\b/i, `${name}: a hardcoded count of signs`);
  }
});

test("the standing line is under every score, with her masked number above it", () => {
  const sent = createElement("p", null, "Sent to WhatsApp 98xxxxxx12.");
  for (const mode of MODES) {
    for (const found of [[], LABELS]) {
      const text = words(draw({ mode, found, under: sent }));
      assert.equal(text.split(LEGAL).length - 1, 1, `${mode}: once`);
      assert.ok(text.endsWith(`Sent to WhatsApp 98xxxxxx12. ${LEGAL}`), `${mode}: her number, then the line, and nothing after`);
    }
    assert.equal(words(draw({ mode, markers: null, hits: 2 })).split(LEGAL).length - 1, 1, `${mode}: also when her answers are not stored`);
  }
  // Under the calendar, not over it.
  const text = words(draw({ under: sent }));
  assert.ok(text.indexOf("7:00 pm") > -1 && text.indexOf("7:00 pm") < text.indexOf("Sent to WhatsApp"));
  // What the quiz hands over is the masked number (lib/quiz-gate-consent.test.ts holds the rest).
  assert.match(QUIZ, /const sentTo = resumed \? "" : maskIndianMobile\(sent\?\.digits \?\? ""\);/);
  assert.match(between(QUIZ, "<ScoreReport", "/>"), /under=\{sentLine\}/);
});

test("no price but the call's own over the calendar, no promise, no fake urgency, on any screen at any moment", () => {
  const MONEY = /₹|\bRs\.?\s?\d|\d{2},\d{3}|\bfee\b|\bprice\b|\bcosts?\b/i;
  const PROMISE = /guarantee|\bpromise\b|\bin \d+ (?:days|weeks|months)|\bcure|\bheal(?:s|ed)?\b|\breverse/i;
  const URGENCY = /\bonly \d+\b|\d+ (?:left|spots?|slots? left|seats?)\b|hurry|last chance|just booked|someone (?:just )?booked|limited|expires?|countdown|sample time/i;
  for (const mode of MODES) for (const markers of [marked(LABELS), marked([]), null]) {
    const hits = markers ? markers.filter((m) => m.hit).length : 3;
    for (const at of [undefined, ...moments(hits)]) {
      const text = words(draw({ mode, markers, hits, picked: mode === "book" ? TIMES[0] : "" }, at)).replace("@heal_thyroid_with_swapnil", "")
        // The one amount: what the call costs.
        .replace(mode === "book" ? CALL_LINE : "", "");
      for (const banned of [MONEY, PROMISE, URGENCY, /—/, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u]) assert.doesNotMatch(text, banned, `${mode}: ${text}`);
      // The one weight on the screen is a sign she tapped, by its name.
      assert.doesNotMatch(text.replaceAll("10 kg or more to lose", ""), /\bkg\b|kilo/i);
    }
  }
  // Nor in the words around it, whichever way they are built.
  for (const src of [REPORT, SCALE, CSS, FREE_TIMES_ROUTE]) {
    assert.doesNotMatch(src, /guarantee|\bonly \d+ left|just booked|countdown|sample time/i);
  }
  // The guards, both ways.
  assert.match("Only 2 left", URGENCY);
  assert.match("Guaranteed results", PROMISE);
  assert.match("Lose it in 90 days", PROMISE);
  assert.doesNotMatch("when you can start within 30 days", PROMISE);
});

test("the booking form is where a tapped time and the button land, with no heading of its own", () => {
  const html = renderToStaticMarkup(createElement(BookingPlace, null, "the form"));
  assert.match(html, /^<div id="next-step" tabindex="-1" role="group" aria-label="Book your call"/);
  assert.equal(words(html), "the form");
  assert.match(draw({ times: [], unread: true }), /<a href="#next-step" class="scale-cta">/);
  assert.equal((QUIZ.match(/<BookingPlace onReach=\{reachForm\}>\s*(?:\{resumeNote\}\s*)?\{inOffer\(<ScheduleClient\b/g) ?? []).length, 2, "around each booking card");
  assert.ok(QUIZ.indexOf("<BookingPlace") > QUIZ.indexOf(") : gatedOut ? ("), "after both not-now branches");
});

test("the last open time went after she picked one: her score stops saying it is picked", () => {
  const html = draw({ times: [], picked: TIMES[0], noTimes: true }, { ...ENDED(3), view: "booked" });
  assert.ok(words(html).includes("New times open soon"));
  assert.doesNotMatch(words(html), /Your time is picked/);
});

test("one tap on a time goes to the form: nothing to confirm on the way", () => {
  const html = draw({ picked: TIMES[1] }, { ...ENDED(3), view: "booked" });
  assert.doesNotMatch(html, /scale-cta|"scale-go"|<a\b/, "no button under the calendar, before or after her tap");
  assert.doesNotMatch(draw(), /scale-cta|"scale-go"|<a\b/);
  const input = between(REPORT, 'name="scale-time"', "/>");
  assert.match(input, /onChange=\{\(\) => pickTime\(iso\)\}/);
  assert.match(input, /onClick=\{\(\) => \{ if \(!byArrow\.current && stillOpen\(iso\)\) setGoes\(\(x\) => x \+ 1\); \}\}/, "also on the time already chosen");
  // A time that has passed since the page was opened is taken away, not picked.
  assert.match(REPORT, /const stillOpen = \(iso: string\) => Date\.parse\(iso\) > Date\.now\(\);/);
  assert.match(REPORT, /if \(!stillOpen\(iso\)\) \{\s*setAfter\(Date\.now\(\)\);\s*if \(!times\.some\(stillOpen\)\) onNoneLeft\?\.\(\);\s*return;\s*\}\s*onPick\(iso\);/);
  assert.match(REPORT, /calendarWeeks\(times\.filter\(\(t\) => Date\.parse\(t\) > after\)\)/);
  // The arrow keys move between the times without leaving them.
  assert.match(input, /byArrow\.current = e\.key\.startsWith\("Arrow"\);/);
  assert.match(input, /onKeyUp=\{\(\) => \{ byArrow\.current = false; \}\}/);
  assert.match(REPORT, /if \(goes\) goToForm\(\);\s*\}, \[goes\]\);/);
  const go = between(REPORT, "function goToForm()", "\n}\n");
  assert.match(go, /focus\(\{ preventScroll: true \}\)/);
  assert.match(go, /reducedMotion\(\) \? "auto" : "smooth"/);
});

// ── "Talk at home first." ───────────────────────────────────────────────────

const TOGETHER = "You decide together. Pick a time when they can join for 15 minutes.";
const TALK_TITLE = "Talk at home first.";
const TALK_TEXT = "You decide this together. Tell them the amount now, so the call can end with a clear answer.";
const asked = { mode: "book", together: true, talkFirst: () => {} } as const;

test("talk at home first: the block, word for word, in the place of the times and the booking button", () => {
  for (const found of [[], [YEAR], [YEAR, EATING, KILOS], LABELS]) {
    for (const at of [undefined, ...moments(found.length)]) {
      const html = draw({ ...asked, found }, at);
      assert.equal(words(html).split(`${TALK_TITLE} ${TALK_TEXT} Send it on WhatsApp We have talked. Show me the times`).length - 1, 1);
      assert.doesNotMatch(html, BOOKING, `${found.length} signs: no time and no booking button beside it`);
      assert.doesNotMatch(words(html), /You decide together|Pick your call time/, "one heading, and the line is not said twice");
      // Her score and the small print around it are the same as without it.
      const plain = draw({ ...asked, talkFirst: undefined, found }, at);
      const above = (h: string) => between(h, "<div", '<div class="scale-call');
      assert.equal(above(html), above(plain));
      assert.ok(words(html).endsWith(LEGAL));
    }
  }
});

test("talk at home first: only when she is asked, and only a woman who can book", () => {
  const talk = new RegExp(`${TALK_TITLE}|Send it on WhatsApp|We have talked`);
  assert.doesNotMatch(words(draw({ mode: "book", together: true })), talk, "not asked: today's screen");
  for (const mode of ["later", "plain"] as const) {
    assert.equal(draw({ mode, talkFirst: () => {} }), draw({ mode }), `${mode}: handed the prop, it draws nothing new`);
  }
  // Once she has talked, it is the screen of a woman who comes alone: the line, the times, the button.
  const after = draw({ ...asked, talkFirst: undefined }, ENDED(3));
  assert.ok(words(after).includes(TOGETHER));
  assert.deepEqual(timeChips(after), ["7:00 pm"]);
  assert.ok(words(after).includes(CALL_LINE));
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
  const button = draw(asked).match(/<button\b[^>]*>We have talked\. Show me the times<\/button>/)?.[0] ?? "";
  assert.match(button, /^<button type="button"/);
  assert.doesNotMatch(button, /disabled/);
  assert.match(TALK, /<button type="button" className="[^"]*" onClick=\{onTimes\}>/);
  assert.match(REPORT, /<TalkFirst range=\{range\} onTimes=\{talkFirst\} \/>/);
  assert.match(CSS, /\.scale-talk \.scale-cta--quiet \{\s*min-height: 50px;/, "tall enough to tap");
  // It keeps nothing about the first button, so it cannot wait for it.
  assert.doesNotMatch(TALK, /useState|useRef|disabled|\bsent\b/);
});

test("when the times come back, her place on the page moves to them, gently, and only then", () => {
  const move = between(REPORT, "const asking = ", "}, [asking, mode]);");
  assert.match(move, /if \(asking\) \{ wasAsking\.current = true; return; \}/);
  assert.match(move, /if \(!wasAsking\.current\) return;/, "a woman who was never asked is not moved");
  assert.match(move, /if \(mode !== "book"\) return;/);
  assert.match(move, /\.focus\(\{ preventScroll: true \}\)/);
  assert.match(move, /scrollIntoView\(\{ behavior: reducedMotion\(\) \? "auto" : "smooth", block: "start" \}\)/);
});

// ── Free times and the button ───────────────────────────────────────────────

test("the calendar shows the days and times handed over, none is made up", () => {
  const html = draw({}, ENDED(3));
  assert.deepEqual(dayBoxes(html).map((d) => d.name), ["Mon, 21 Dec", "Tue, 22 Dec", "Wed, 23 Dec", "Thu, 24 Dec", "Fri, 25 Dec", "Sat, 26 Dec", "Sun, 27 Dec"]);
  assert.deepEqual(dayBoxes(html).filter((d) => d.open).map((d) => d.name), ["Fri, 25 Dec", "Sat, 26 Dec"], "a day with no open time cannot be picked");
  // It opens on the first open day; a picked time opens its own day.
  assert.deepEqual(dayBoxes(html).filter((d) => d.chosen).map((d) => d.name), ["Fri, 25 Dec"]);
  assert.deepEqual(timeChips(html), ["7:00 pm"]);
  const picked = draw({ picked: TIMES[2] }, ENDED(3));
  assert.deepEqual(dayBoxes(picked).filter((d) => d.chosen).map((d) => d.name), ["Sat, 26 Dec"]);
  assert.deepEqual(timeChips(picked), ["11:00 am", "5:00 pm"]);
  assert.match(picked, /aria-label="Open call times, Sat, 26 Dec"/);
  assert.equal((picked.match(/name="scale-time"[^>]*checked=""/g) ?? []).length, 1);
  // Every time of a long day, and weeks for as long as there are times.
  const long = Array.from({ length: 12 }, (_, h) => new Date(Date.parse("2026-12-25T02:30:00.000Z") + h * 3_600_000).toISOString());
  assert.equal(timeChips(draw({ times: long })).length, 12);
  assert.equal(dayBoxes(draw({ times: [TIMES[0], "2027-01-20T05:30:00.000Z"] })).length, 35);
  assert.match(QUIZ, /const open = Array\.isArray\(d\?\.times\) \? d\.times\.filter\(isSlot\) : \[\];/);
  assert.match(QUIZ, /setTimes\(open\);/);
  assert.match(between(QUIZ, "<ScoreReport", "/>"), /noTimes=\{noTimes\}/);
  assert.match(QUIZ, /const \[times, setTimes\] = useState<string\[\]>\(\[\]\);/, "none until the calendar has answered");
  // No time is written into the page, the route or the quiz.
  for (const src of [REPORT, SCALE, FREE_TIMES_ROUTE, QUIZ, CARD]) assert.doesNotMatch(src, /["'`>]\s*\d{1,2}:\d{2}\s?(?:am|pm)/i);
});

test("times that could not be read: no calendar, and the button to the form", () => {
  // Not while they are still on their way.
  assert.doesNotMatch(draw({ times: [] }, ENDED(3)), /scale-cta|scale-cal"/);
  const html = draw({ times: [], unread: true }, ENDED(3));
  assert.deepEqual([dayBoxes(html), timeChips(html)], [[], []]);
  assert.equal(words(html).split(PAY).length - 1, 1);
});

test("no free time in the calendar: 'New times open soon', no times and nothing to pay, at any moment", () => {
  for (const found of [[], [YEAR], [YEAR, EATING, KILOS], LABELS]) for (const together of [false, true]) {
    for (const at of [undefined, ...moments(found.length)]) {
      const html = draw({ found, together, times: [], noTimes: true }, at);
      assert.equal(words(html).split("New times open soon").length - 1, 1);
      assert.doesNotMatch(html, BOOKING);
      assert.doesNotMatch(html, /<a\b|"scale-go"/, "no button at all");
      assert.doesNotMatch(words(html), /Pick a time/, "nothing asks her to pick one");
    }
  }
  // It is said only to a woman who could book, and only once she is past "Talk at home first."
  for (const mode of ["later", "plain"] as const) assert.equal(draw({ mode, noTimes: true }), draw({ mode }), mode);
  assert.equal(draw({ ...asked, noTimes: true }), draw(asked));
  // A list that could not be read is not a full calendar: the button stays.
  assert.doesNotMatch(words(draw({ times: [] })), /New times open soon/);
});

test("nothing she reads after the quiz calls the call free", () => {
  const FREE = /\bfree\b/i;
  for (const mode of MODES) for (const noTimes of [false, true]) for (const picked of ["", TIMES[0]]) {
    assert.doesNotMatch(words(draw({ mode, noTimes, picked }, ENDED(3))), FREE);
  }
  assert.match(code(read("app/decode/quiz/page.tsx")), />\s*Your Thyroid Root Cause Session\s*</);
  // The quiz: "free help" for a woman who is not booking is the only one left.
  assert.deepEqual(QUIZ.replaceAll("free-times", "").match(/[^.>"`]*\bfree\b[^.<"`]*/gi)?.map((x) => x.trim()), ["Here is some free help in the meantime"]);
});

test("what the call costs, in his words, beside the booking card", () => {
  const card = new Function("CALL_FEE_TEXT", `return ${between(QUIZ, "const BOOKING_CARD = {", "} as const;").replace("const BOOKING_CARD = ", "")}}`)("₹199") as Record<string, string>;
  assert.equal(card.rationaleTitle, "What does it cost?");
  assert.equal(card.rationaleBody, "The 60-minute call is ₹199. The 3-month coaching is separate, and you can pay it in 2 parts. The fee depends on your plan. I tell you on the call, before you decide.");
  // The amount comes from app/lib/pricing.ts, never typed again.
  for (const src of [QUIZ, REPORT, TALK]) assert.doesNotMatch(src, /199/);
});

test("signs, days and times are radios, not buttons, and are masked in session recordings", () => {
  const html = draw({ times: ["2026-12-25T11:30:00.000Z", "2026-12-25T12:30:00.000Z", "2026-12-25T13:30:00.000Z"] }, ENDED(3));
  // The one button is the hold control, and it has a name but no text.
  const buttons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0][0], /aria-label="Hold to see the goal"/);
  assert.equal(buttons[0][1], "");
  for (const name of ["scale-sign", "scale-time"]) {
    const inputs = [...html.matchAll(new RegExp(`<input[^>]*name="${name}"[^>]*>`, "g"))].map((m) => m[0]);
    assert.equal(inputs.length, 3, name);
    for (const [n, input] of inputs.entries()) {
      assert.match(input, /type="radio"/);
      assert.match(input, new RegExp(`value="${n}"`), "its place in the row, never the sign or the time");
    }
  }
  assert.ok([...html.matchAll(/<input[^>]*name="scale-day"[^>]*>/g)].every(([i], n) => i.includes('type="radio"') && i.includes(`value="${n}"`)));
  for (const cls of ["scale-say", "scale-signs", "scale-why", "scale-cal"]) {
    assert.match(html.match(new RegExp(`<\\w+ [^>]*class="${cls}[ "][^>]*>`))?.[0] ?? "", /data-clarity-mask="true"/, cls);
  }
});

test("a screen reader hears one sentence with the score, and the goal only while she holds", () => {
  assert.equal((QUIZ.match(/aria-live=/g) ?? []).length, 1);
  assert.match(QUIZ, /: scoreSentence\(score100, shownHits\);/);
  const sentence = between(QUIZ, "const scoreSentence = ", ";\n").replace("const scoreSentence = ", "").replace(/: number/g, "");
  const say = new Function(`return ${sentence}`)() as (score: number, signs: number) => string;
  assert.equal(say(43, 3), "Your score is 43 of 100. 3 signs slow fat loss.");
  assert.equal(say(14, 1), "Your score is 14 of 100. 1 sign slows fat loss.");
  assert.equal(say(0, 0), "Your score is 0 of 100. No signs found.");
  // Everything that moves is silent.
  const live = (html: string) => words([...html.matchAll(/<p class="sr-only" aria-live="polite">([^<]*)<\/p>/g)].map((m) => m[1]).join("|"));
  for (const at of moments(3)) {
    const html = draw({}, at);
    assert.equal(live(html), at.view === "goal" ? "This is the goal. Healthy thyroid. More fat burning." : "");
    assert.equal((html.match(/aria-live=/g) ?? []).length, 1);
    assert.match(html, /<canvas[^>]*aria-hidden="true"/);
    assert.match(html, /<div class="scale-say[^"]*" aria-hidden="true"/);
  }
});

test("the flame can be held by finger, mouse and keys, and a scroll that starts on it still scrolls", () => {
  const hold = between(REPORT, 'className="scale-hold"', "/>");
  for (const on of ["onPointerDown", "onPointerUp", "onPointerCancel", "onLostPointerCapture", "onKeyDown", "onKeyUp", "onBlur", "onContextMenu"]) {
    assert.ok(hold.includes(`${on}={`), on);
  }
  assert.match(hold, /onPointerCancel=\{\(\) => hold\(false\)\}/, "the browser taking the touch for a scroll lets go");
  assert.match(hold, /e\.key !== " " && e\.key !== "Enter"/);
  assert.match(CSS, /\.scale-hold \{[^}]*touch-action: pan-y;/);
  assert.match(CSS, /\.scale-hold \{[^}]*user-select: none;/);
});

test("the stylesheet: scoped to the night look, last in the order, nothing blurred, still under reduced motion", () => {
  const rules = CSS.replace(/@keyframes [^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "");
  for (const m of rules.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)) {
    assert.match(m[1], /\.scale-/, `${m[1].trim()} reaches past the score screen`);
    for (const sel of m[1].replace(/\([^)]*\)/g, "").split(",")) {
      assert.match(sel.trim(), /^\.theme-clinic\.decode-premium\.look-night \S*[\s\S]*$/, sel.trim());
    }
  }
  const imports = [...read("app/decode/layout.tsx").matchAll(/^import "\.\/premium\/([\w-]+\.css)";$/gm)].map((m) => m[1]);
  assert.equal(imports.at(-1), "score-scale.css");
  assert.doesNotMatch(CSS, /filter:|blur\(/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation: none;[\s\S]*transition: none !important;/);
  // The old report's rules went with it.
  for (const f of ["score-sticky.css", "night-quiz.css", "night.css"]) {
    assert.doesNotMatch(read(`app/decode/premium/${f}`), /\.(?:score-report|score-gauge|score-bands|score-arc|next-steps__(?:item|num|title|body|now))\b/, f);
  }
});

// ── The dial, run on a stand-in canvas ──────────────────────────────────────

/** A clock moved by hand, with the few browser things the dial asks for. */
function stage(o: { score: number; signs: number; reduced?: boolean }) {
  let now = 0;
  let ids = 0;
  type Job = { at: number; run: () => void; every?: number };
  const jobs = new Map<number, Job>();
  const frames = new Map<number, (t: number) => void>();
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const target = (name: string) => ({
    addEventListener: (type: string, f: (e: unknown) => void) => {
      const key = `${name}:${type}`;
      listeners.set(key, (listeners.get(key) ?? new Set()).add(f));
    },
    removeEventListener: (type: string, f: (e: unknown) => void) => { listeners.get(`${name}:${type}`)?.delete(f); },
  });
  const texts: string[] = [];
  let paints = 0;
  const pen = new Proxy({} as Record<string, unknown>, {
    get(at, k: string) {
      if (k in at) return at[k];
      if (k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k === "fillText") return (t: string) => { texts.push(t); };
      if (k === "clearRect") return () => { paints++; };
      return () => {};
    },
    set(at, k: string, v) { at[k] = v; return true; },
  });
  const makeCanvas = (name: string) => ({
    ...target(name), width: 0, height: 0, getContext: () => pen,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 222 }),
  });
  const document = { ...target("document"), hidden: false, createElement: () => makeCanvas("stud") };
  let seen: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
  const watching = { on: false };
  class Observer {
    constructor(f: (entries: { isIntersecting: boolean }[]) => void) { seen = f; }
    observe() { watching.on = true; }
    disconnect() { watching.on = false; }
  }
  const add = (run: () => void, ms: number, every?: number) => { jobs.set(++ids, { at: now + ms, run, every }); return ids; };
  const fakes: Record<string, unknown> = {
    window: {
      devicePixelRatio: 3,
      setTimeout: (run: () => void, ms: number) => add(run, ms),
      setInterval: (run: () => void, ms: number) => add(run, ms, ms),
      clearTimeout: (id: number) => jobs.delete(id),
      clearInterval: (id: number) => jobs.delete(id),
    },
    document,
    IntersectionObserver: Observer,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame: (f: (t: number) => void) => { frames.set(++ids, f); return ids; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  };
  for (const [k, v] of Object.entries(fakes)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  const calls: { what: string; sign?: number; at: number }[] = [];
  const faces: number[] = [];
  const canvas = makeCanvas("canvas");
  const handle: ScaleHandle = startScale(canvas as unknown as HTMLCanvasElement, {
    score: o.score, signs: o.signs, reduced: !!o.reduced,
    onSign: (sign) => calls.push({ what: "sign", sign, at: now }),
    onStud: (sign) => calls.push({ what: "stud", sign, at: now }),
    onEnd: () => calls.push({ what: "end", at: now }),
    onFace: (p) => faces.push(p),
    onTapStud: (sign) => calls.push({ what: "tap", sign, at: now }),
  });
  /** Let `ms` pass: timers when they are due, a frame every 16 ms. */
  const pass = (ms: number) => {
    const until = now + ms;
    for (let nextFrame = now + 16; now < until; ) {
      now += 1;
      for (const [id, job] of [...jobs]) {
        if (job.at > now || !jobs.has(id)) continue;
        if (job.every) job.at += job.every; else jobs.delete(id);
        job.run();
      }
      if (now >= nextFrame) {
        nextFrame += 16;
        const due = [...frames.values()];
        frames.clear();
        for (const f of due) f(now);
      }
    }
  };
  const fire = (key: string, e: unknown = {}) => { for (const f of listeners.get(key) ?? []) f(e); };
  const number = () => texts.filter((t) => /^\d+$/.test(t)).at(-1);
  const onScreen = (on: boolean) => { assert.ok(seen); seen([{ isIntersecting: on }]); };
  const left = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  return { handle, calls, faces, pass, fire, number, document, onScreen, jobs, frames, watching, left, paints: () => paints, canvas };
}

const GLOBALS = ["window", "document", "IntersectionObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"];
const kept = new Map<string, PropertyDescriptor | undefined>();
before(() => { for (const k of GLOBALS) kept.set(k, Object.getOwnPropertyDescriptor(globalThis, k)); });
after(() => {
  for (const [k, d] of kept) {
    if (d) Object.defineProperty(globalThis, k, d);
    else delete (globalThis as Record<string, unknown>)[k];
  }
});

test("the pointer rests at her real score, and never past it on the way", () => {
  for (let signs = 0; signs <= 9; signs++) for (const score of [0, 14, 29, 43, 57, 71, 86, 100]) {
    const end = pointerAfter(signs - 1, signs, score);
    assert.ok(Math.abs(end - score / 100) < 1e-12, `${score} with ${signs}`);
    for (let j = 0; j < signs; j++) assert.ok(pointerAfter(j, signs, score) <= end + 1e-12);
  }
});

test("the reveal: each sign, its stud, then the end, on the design's clock, ending on her number", () => {
  for (const [signs, score, gap] of [[1, 14, 1250], [3, 43, 1250], [5, 71, 950], [7, 100, 740]] as const) {
    const s = stage({ score, signs });
    s.pass(9000);
    assert.deepEqual(s.calls.map((c) => c.what), [...Array.from({ length: signs }, () => ["sign", "stud"]).flat(), "end"]);
    assert.deepEqual(s.calls.filter((c) => c.what === "sign").map((c) => [c.sign, c.at]), Array.from({ length: signs }, (_, j) => [j, 1450 + j * gap]));
    assert.deepEqual(s.calls.filter((c) => c.what === "stud").map((c) => [c.sign, c.at]), Array.from({ length: signs }, (_, j) => [j, 1660 + j * gap]));
    assert.equal(s.calls.at(-1)?.at, 1450 + signs * gap + 60);
    assert.equal(s.number(), String(score), "the number under the flame");
    assert.ok(Math.abs(s.faces.at(-1)! - score / 100) < 0.06, `the pointer: ${s.faces.at(-1)} for ${score}`);
    s.handle.stop();
  }
  const none = stage({ score: 0, signs: 0 });
  none.pass(3000);
  assert.deepEqual(none.calls, [{ what: "end", at: 1900 }]);
  assert.equal(none.number(), "0");
  none.handle.stop();
});

test("holding shows the goal, letting go brings her own score back", () => {
  const s = stage({ score: 43, signs: 3 });
  s.handle.peek(true);
  s.pass(300);
  s.handle.peek(false);
  s.pass(5700);
  assert.equal(s.number(), "43", "a hold before the end changes nothing");
  s.handle.peek(true);
  s.pass(1500);
  assert.equal(s.number(), "0");
  assert.ok(s.faces.at(-1)! < 0.06);
  s.handle.peek(false);
  s.pass(2000);
  assert.equal(s.number(), "43");
  s.handle.booked();
  s.pass(2000);
  assert.equal(s.number(), "43", "the flare for a picked time changes no number");
  s.handle.stop();
});

test("reduced motion: the finished picture at once, with no loop", () => {
  const s = stage({ score: 43, signs: 3, reduced: true });
  assert.deepEqual(s.calls.map((c) => c.what).filter((w) => w !== "sign"), ["stud", "stud", "stud", "end"]);
  assert.ok(s.calls.every((c) => c.at === 0));
  assert.equal(s.number(), "43");
  assert.equal(s.frames.size, 0);
  assert.equal(s.jobs.size, 0);
  s.handle.peek(true);
  assert.equal(s.number(), "0");
  s.handle.peek(false);
  assert.equal(s.number(), "43");
  s.handle.stop();
});

test("the loop stops while the tab is hidden or the dial is off screen, the reveal still ends, and stop() leaves nothing", () => {
  const s = stage({ score: 43, signs: 3 });
  s.pass(500);
  assert.equal(s.frames.size, 1);
  s.document.hidden = true;
  s.fire("document:visibilitychange");
  assert.equal(s.frames.size, 0, "hidden: no frame asked for");
  const drawn = s.paints();
  s.pass(8000);
  assert.equal(s.paints(), drawn, "and nothing drawn");
  assert.equal(s.calls.at(-1)?.what, "end", "the button's screen arrives all the same");
  s.document.hidden = false;
  s.fire("document:visibilitychange");
  s.pass(200);
  assert.equal(s.number(), "43", "back: her score");
  s.onScreen(false);
  assert.equal(s.frames.size, 0, "scrolled away: no frame asked for");
  s.onScreen(true);
  assert.equal(s.frames.size, 1);
  s.handle.stop();
  assert.deepEqual([s.frames.size, s.jobs.size, s.left(), s.watching.on], [0, 0, 0, false]);
});

test("the canvas is drawn at two to three pixels a pixel, with no shadow and no library", () => {
  const s = stage({ score: 43, signs: 3 });
  assert.deepEqual([s.canvas.width, s.canvas.height], [390 * 3, 222 * 3]);
  s.handle.stop();
  assert.match(SCALE, /Math\.min\(3, Math\.max\(2, window\.devicePixelRatio \|\| 1\)\)/);
  assert.doesNotMatch(SCALE, /shadowBlur|\.filter\s*=|^\s*import\b/m);
});

// ── Tracking, and where the picked time may go ──────────────────────────────

test("every event is the one it was: same names, same data, same places", () => {
  const sent = (src: string) =>
    [...src.matchAll(/\b(?:pushDL|trackLead|trackPurchase|clarityTag|fbq|gtag|sendServerEvent|generateEventId)\((?!\))[^;]*;|dispatchEvent\([^;]*;/g)].map((m) => m[0].replace(/\s+/g, " "));
  // Taken from the quiz as it was before this screen, less the lead_tier tag (25-Dec-2026),
  // and with one gate event for both gates (29-Dec-2026).
  assert.deepEqual(sent(QUIZ), [
    'pushDL({ event: "decode_quiz_start" });',
    'clarityTag("funnel_stage", "quiz_started");',
    'pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: q.id });',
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
  for (const [name, src] of [["ScoreReport.tsx", REPORT], ["TalkFirst.tsx", TALK], ["score-scale.ts", SCALE], ["free-times.ts", code(read("lib/free-times.ts"))]] as const) {
    assert.deepEqual(sent(src), [], name);
    assert.doesNotMatch(src, /\bfetch\(|sendBeacon|dataLayer|localStorage|sessionStorage|document\.cookie|window\.location|history\.|analytics|tracking/, name);
  }
  assert.doesNotMatch(FREE_TIMES_ROUTE, /console\.|process\.env|cookies|headers\(\)|sendServerEvent|graph\.facebook/);
});

test("the quiz passes the picked time to the picture, the offer and the booking card, and nowhere else", () => {
  const rest = QUIZ
    .replace("Your slot: <strong>", "") // the booked card's own words, about the call she already has
    .replace('const [picked, setPicked] = useState("");', "")
    .replace("picked={picked}", "")
    .replace("onPick={setPicked}", "")
    .replace("time={picked && timeLabel(picked)}", "") // the offer's line, masked (lib/call-offer.test.ts)
    .replace("const cardWaits = resumed && !booksHeard && !picked && !unread;", "")
    .replace("const picksFirst = booking && !noScore && !picked && !unread;", "")
    .replaceAll("slot={picked || undefined}", "");
  assert.doesNotMatch(rest, /\bpicked\b|\bsetPicked\b|\bslot\b/);
  assert.equal(QUIZ.split("slot={picked || undefined}").length - 1, 2, "both booking cards");
  // Her answers for the sheet carry neither.
  assert.doesNotMatch(between(QUIZ, "const bookingAnswers = {", "};"), /picked|slot|times/);
  assert.doesNotMatch(between(QUIZ, 'postWithBotCheck(bot, "/api/quiz-lead", {', "});"), /picked|slot|times/);
});

test("the booking card keeps the picked time on this device and posts it to be booked: not in an address, an event or another post", () => {
  for (const m of CARD.matchAll(/pushDL\([^;]*;|persistUserIdentity\([^;]*;|window\.location[^;]*;/g)) assert.doesNotMatch(m[0], /slot|picked/i, m[0]);
  const posts = [...CARD.matchAll(/fetch\([\s\S]*?\}\)\.catch/g)].map((m) => m[0]);
  assert.equal(posts.length, 2, "the consent post and the lead post");
  for (const p of posts) assert.doesNotMatch(p, /\bslot\b|pickedTime/);
  // It goes with the order she pays, and is kept by itself only when she leaves this browser to pay.
  assert.match(CARD, /pick\.current = null;\s*if \(isSlot\(slot\)\) \{\s*const \{ utm, \.\.\.adIds \} = readBookingSignals\(\);\s*pick\.current = \{ leadId, slot,/);
  assert.match(CARD, /chosen=\{\(\) => \(pick\.current \? \{ pick: pick\.current \} : \{\}\)\}\s*beforeLeave=\{\(\) => keepPick\(\)\}/);
  assert.equal(CARD.split('"/api/call-fee/pick"').length - 1, 1);
  assert.match(CARD, /window\.location\.href = `\/session-booked\$\{kept \? "" : `\?leadId=\$\{encodeURIComponent\(leadId\)\}`\}`;/);
  // The one place it is written, and an older one always goes first.
  const write = between(CARD, "const raw = localStorage.getItem(NATIVE_BOOKING_KEY);", "} catch");
  assert.ok(write.indexOf("delete (prev as { slot?: string }).slot;") > -1);
  assert.ok(write.indexOf("delete (prev as { slot?: string }).slot;") < write.indexOf("localStorage.setItem"));
  assert.match(write, /\.\.\.\(isSlot\(slot\) && \{ slot \}\),/);
  // A tap on another time after the form was filled is the one that is stored.
  assert.match(CARD, /const now = JSON\.stringify\(\[f, recordingOk, slot, leadId\]\);\s*if \(saved\.current === now\) \{/);
});

test("the booking card's words: her time is its title once she has picked one", () => {
  assert.match(CARD, /const pickedTime = isSlot\(slot\) \? timeLabel\(slot\) : "";/);
  assert.match(CARD, /<h1 data-clarity-mask=\{pickedTime \? "true" : undefined\}[^>]*>\s*\{pickedTime \|\| heading\}/, "masked in recordings");
  assert.match(CARD, /\{pickedTime \? "60 minutes, one to one with Swapnil" : subheading\}/);
  assert.match(CARD, /timePicked=\{!!pickedTime\}/);
  assert.match(code(read("app/schedule/PayStep.tsx")), /`Pay \$\{CALL_FEE_TEXT\} and \$\{timePicked \? "book" : "pick your time"\}`/);
  assert.doesNotMatch(CARD, /Confirm your time|confirm this time/);
});

test("the calendar page asks again before it uses the picked time, and falls back to the normal calendar", () => {
  const check = between(BOOKED, "const picked: unknown", "ctl.abort();\n    };");
  assert.match(check, /if \(isSlot\(picked\) && Date\.parse\(picked\) > Date\.now\(\)\) \{\s*const res = await fetch\(`\/api\/free-times\?at=\$\{encodeURIComponent\(picked\)\}`, \{ cache: "no-store", signal: ctl\.signal \}\);/);
  assert.match(check, /if \(json\.open === true\) open = picked;/);
  assert.equal(BOOKED.split("/api/free-times").length - 1, 1, "with no stored time nothing is asked");
  assert.match(BOOKED, /setTimeout\(\(\) => ctl\.abort\(\), 5000\);/);
  assert.match(BOOKED, /let open = "";/);
  assert.match(BOOKED, /if \(!cancelled\) setSlot\(open\);/);
  // Held until the answer, and the calendar is still behind the server's answer about her fee.
  assert.match(BOOKED, /const waiting = [^;]*\(opened && \(books === null \|\| slot === null\)\);/);
  assert.match(BOOKED, /\{opened && books !== null && slot !== null && \(/);
  assert.match(BOOKED, /const opened = view\.screen === "open";/);
  // Two lines change with a time; without one they are today's.
  assert.match(BOOKED, /\{slot \? "Confirm your time" : "Choose a time that works for you"\}/);
  assert.match(BOOKED, /\{offered \? `Confirm your time below: \$\{timeLabel\(offered\)\}\.` : "Pick your call time below\."\}/);
  assert.match(BOOKED, /\.\.\.\(slot \? \{ slot \} : \{\}\),/);
});

test("the calendar page gives the picked time to the calendar only: no event, no hand-off, no booking metadata", () => {
  const calls = [...BOOKED.matchAll(/(?:trackPurchase|writeHandoff|persistUserIdentity|calMetadataConfig)\([\s\S]*?\);?\n/g)].map((m) => m[0]);
  assert.ok(calls.length >= 4);
  for (const c of calls) assert.doesNotMatch(c, /\bslot\b|\bpicked\b/, c);
  assert.doesNotMatch(between(BOOKED, "...calMetadataConfig({", "}),"), /\bslot\b|\bpicked\b/);
  for (const m of BOOKED.matchAll(/window\.location\.href = [^;]*;/g)) assert.doesNotMatch(m[0], /slot|picked/);
  assert.doesNotMatch(BOOKED, /pushDL|dataLayer|history\.(?:push|replace)State/);
});
