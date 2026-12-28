/**
 * The 60-minute call is free (D1, audit/intended-flow.md), and every public
 * page has to say so in the same words. Until 30-Nov-2026 the homepage priced
 * the free call at ₹299 on seven buttons, promised a written summary that has
 * never been sent (C10), named a programme floor that is not the owner's price
 * (C7), counted clients three different ways (C16), and addressed women 30+
 * while /decode says 28+. The booking path told her "rescheduling is not
 * possible", showed a payment spinner, and counted steps three different ways.
 *
 * Source-shape assertions, like lib/free-call-tracking.test.ts: the failure
 * they guard against is a later edit quietly putting old copy back. Comments
 * are stripped first, so a file may explain the history in prose.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const exists = (p: string) => existsSync(join(ROOT, p));
/** Every source file under a folder, sub-folders included, as repo paths. */
const filesUnder = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const p = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(p);
    return /\.(tsx?|css)$/.test(entry.name) ? [p] : [];
  });

/** Code and copy only. Block comments (JSX ones too) and // line comments go;
 *  the `[^:]` guard keeps the "//" of a URL from being read as a comment. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/**
 * Every app file the homepage renders, followed through its imports: the
 * dynamic() sections, and what they import in turn (SectionCta -> CtaButton ->
 * ScarcityProvider, Hero -> HeroVideo, ...). Only files under app/components
 * and app/context are followed: that is where the page's words live.
 */
function homepageFiles(): string[] {
  const seen = new Set<string>(["app/page.tsx"]);
  const queue = ["app/page.tsx"];
  while (queue.length) {
    const file = queue.shift()!;
    const src = read(file);
    for (const m of src.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/g)) {
      const spec = m[1];
      let base: string;
      if (spec.startsWith("@/")) base = spec.slice(2);
      else if (spec.startsWith(".")) base = relative(ROOT, resolve(ROOT, dirname(file), spec));
      else continue;
      const hit = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]
        .map((ext) => base + ext)
        .find((p) => /\.(tsx|ts)$/.test(p) && exists(p));
      if (!hit || seen.has(hit)) continue;
      if (!/^app\/(components|context)\//.test(hit)) continue;
      seen.add(hit);
      queue.push(hit);
    }
  }
  return [...seen].sort();
}

const HOME = homepageFiles();

test("the homepage walk reaches every section and the nested buttons", () => {
  for (const f of [
    "app/components/Hero.tsx",
    "app/components/SymptomChips.tsx",
    "app/components/CallAgenda.tsx",
    "app/components/TransformationWall.tsx",
    "app/components/WhatsappProofSection.tsx",
    "app/components/PostTestimonialCta.tsx",
    "app/components/FitFilter.tsx",
    "app/components/FAQSection.tsx",
    "app/components/StickyBookingBar.tsx",
    "app/components/SectionCta.tsx",
    "app/components/CtaButton.tsx",
    "app/context/ScarcityProvider.tsx",
  ]) {
    assert.ok(HOME.includes(f), `${f} is not reached from app/page.tsx; rewrite the walk, do not delete this test`);
  }
});

test("nothing the homepage renders puts a price on the free call", () => {
  for (const f of HOME) {
    const live = code(read(f));
    assert.doesNotMatch(live, /₹\s*299|&#8377;\s*299|Rs\.?\s*299/i, `${f}: the call is free (D1)`);
  }
  // The seven CTA sublabels say what the call is instead.
  for (const f of ["Hero", "SymptomChips", "CallAgenda", "WhatsappProofSection", "FAQSection", "PostTestimonialCta"]) {
    assert.match(read(`app/components/${f}.tsx`), /Free · 60 minutes · one to one/, f);
  }
  assert.match(read("app/components/StickyBookingBar.tsx"), /Free · 60 minutes/);
});

test("no page promises a written summary (C10: never sent live)", () => {
  for (const f of HOME) {
    const live = code(read(f));
    assert.doesNotMatch(live, /written summary|summary (with)?in 24 hours/i, f);
    assert.doesNotMatch(live, /blocker, written down/i, `${f}: "written down" promises a written deliverable`);
  }
  // CallAgenda keeps six steps: its desktop row is lg:grid-cols-6.
  const agenda = read("app/components/CallAgenda.tsx");
  assert.equal((agenda.match(/\{ n: \d, when:/g) ?? []).length, 6);
});

test("the programme price line matches C7, not the old ₹25,000 floor", () => {
  const fit = code(read("app/components/FitFilter.tsx"));
  assert.doesNotMatch(fit, /25,000/);
  assert.match(fit, /&#8377;15,000&ndash;&#8377;30,000/);
});

test("one client count everywhere: 100+ thyroid women coached (C16)", () => {
  const OLD = /200\+ women|Indian Women Coached|Indian women with hypothyroidism coached/;
  for (const f of [...HOME, "app/components/HeroProofStrip.tsx", "app/booking-confirmed/page.tsx"]) {
    assert.doesNotMatch(code(read(f)), OLD, f);
  }
  assert.match(read("app/components/TransformationWall.tsx"), /100\+ thyroid women coached, one to one\./);
  assert.match(read("app/components/HeroProofStrip.tsx"), /\n\s+Thyroid Women Coached\n/);
  assert.match(read("app/booking-confirmed/page.tsx"), /"100\+ thyroid women coached"/);
});

test("one age band: 28+, as on /decode and in intended-flow §1", () => {
  assert.match(read("app/components/Hero.tsx"), /For busy professional women 28\+/);
  for (const f of [...HOME, "app/schedule/ScheduleClient.tsx"]) {
    assert.doesNotMatch(code(read(f)), /women 30\+/, f);
  }
});

test("the homepage has a footer with the privacy link, in this page's own ink", () => {
  const page = read("app/page.tsx");
  const footer = page.slice(page.indexOf("<footer"), page.indexOf("</footer>"));
  assert.ok(footer.length > 0, "no <footer> on the homepage");
  assert.match(footer, /href="\/privacy"/);
  // globals.css resets every link with an unlayered rule that beats Tailwind
  // utilities, so colour and underline have to be inline.
  assert.match(footer, /style=\{\{ color: "var\(--t2\)", textDecoration: "underline"/);
  assert.ok(page.indexOf("<footer") > page.indexOf("<FAQSection />"), "the footer closes the page");
});

test("the confirmation page lets her move the slot, as Cal.com does", () => {
  const live = code(read("app/booking-confirmed/page.tsx"));
  assert.doesNotMatch(live, /rescheduling is not\s+possible/);
  // Since 19-Dec-2026 one short line at the foot of the page.
  assert.match(live, /Can&rsquo;t make it\? Reschedule from your confirmation email\./);
});

test("the confirmation page carries no untraceable quotes, no em dash, and a video that waits for her tap", () => {
  const live = code(read("app/booking-confirmed/page.tsx"));
  // Priya M. (Pune) and Rekha S. (Mumbai) could not be traced to a real client.
  assert.doesNotMatch(live, /Priya M\.|Rekha S\.|QUOTES/);
  assert.doesNotMatch(live, /—/, "no em dash in the page's copy");
  assert.match(live, /One last step<[\s\S]*Confirm on WhatsApp/);
  const video = live.slice(live.indexOf("<video"), live.indexOf("/>", live.indexOf("<video")));
  assert.match(video, /preload="none"/);
  assert.doesNotMatch(video, /autoPlay/);
});

test("the calendar page shows no payment wording and formats the slot in India time", () => {
  const sb = read("app/session-booked/page.tsx");
  const live = code(sb);
  assert.doesNotMatch(live, /Confirming your payment/);
  assert.match(live, /Opening your calendar…/);
  // Both halves of the slot: shown under "India Standard Time" on
  // /booking-confirmed and posted to /api/booking.
  for (const call of ["toLocaleDateString", "toLocaleTimeString"]) {
    const at = sb.indexOf(`dt.${call}("en-IN", {`);
    assert.ok(at > -1, `${call} not found`);
    const opts = sb.slice(at, sb.indexOf("});", at));
    assert.match(opts, /timeZone: "Asia\/Kolkata"/, `${call} must not use the device's zone`);
  }
});

test("one step model from the score to the calendar", () => {
  // The heading above the booking card. Its three numbered rows went with the
  // new score screen (24-Dec-2026, the owner's brief): the free times under her
  // score do that job, so nothing here counts steps any more.
  const score = code(read("app/decode/ScoreReport.tsx"));
  const at = score.indexOf("export function NextSteps()");
  assert.ok(at > -1, "NextSteps was not found; rewrite this test, do not delete it");
  // Read to the end of the function: its closing brace is the first one in column 0.
  const next = score.slice(at, score.indexOf("\n}", at));
  assert.match(next, /id="next-step"/, "the button under her score lands here");
  assert.match(next, />\s*Your next step\s*</);
  assert.match(next, />\s*Book your free Thyroid Root Cause Session\s*</);
  assert.doesNotMatch(next, /<ol|<ul|<li|\.map\(|You are here|Send your report|Get your answer/);

  // The booking card on every result screen: the same words on each, and no
  // counter. It said "Step 1 of 3" until 9-Dec-2026, then "Step 2 of 3" until
  // 11-Dec-2026.
  const quiz = code(read("app/decode/DecodeQuiz.tsx"));
  const uses = (quiz.match(/<ScheduleClient\b/g) ?? []).length;
  // Two since 24-Dec-2026: the "not now" screen offers no booking any more.
  assert.equal(uses, 2, "the two eligible result screens each carry a booking card");
  // Every card takes its shared words from the one object, and none sets a
  // counter of its own, so the counter cannot differ between results.
  assert.equal((quiz.match(/<ScheduleClient\s+\{\.\.\.BOOKING_CARD\}/g) ?? []).length, uses);
  assert.doesNotMatch(quiz, /\beyebrow=/, "no booking card passes its own eyebrow");
  const cardAt = quiz.indexOf("const BOOKING_CARD = {");
  assert.ok(cardAt > -1, "BOOKING_CARD was not found; rewrite this test, do not delete it");
  const card = quiz.slice(cardAt, quiz.indexOf("} as const;", cardAt));
  // Since 11-Dec-2026 the card carries no counter.
  assert.match(card, /\n  eyebrow: "",\n/);
  assert.match(card, /\n  heading: "Pick your time",\n/);
  assert.match(card, /\n  ctaLabel: "Book my free session",\n/);
  // And no second count anywhere in the quiz: that line is the only
  // "Step N of M". The question screens said "Step 1 of 2" until 30-Nov.
  assert.equal(quiz.match(/Step \d+ of \d+/g), null, "the quiz carries no step counter");
  // The tab title carries no count at all.
  const quizPage = code(read("app/decode/quiz/page.tsx"));
  assert.match(quizPage, /title: "Book your consultation \| Swapnil Umbarkar",/);
  assert.doesNotMatch(quizPage, /Step \d/);
  // No file in the quiz or the booking card counts "of 2", and the only count
  // any of them carries is the booking card's.
  const counted = [...filesUnder("app/decode"), ...filesUnder("app/schedule")];
  for (const must of ["app/decode/page.tsx", "app/decode/quiz/page.tsx", "app/decode/DecodeQuiz.tsx", "app/decode/ScoreReport.tsx", "app/schedule/ScheduleClient.tsx"]) {
    assert.ok(counted.includes(must), `${must} must be read`);
  }
  for (const f of counted) {
    const live = code(read(f));
    assert.doesNotMatch(live, /\bsteps?\s*\d+\s*(?:of|\/)\s*2\b/i, `${f}: a step counter that says "of 2"`);
    assert.deepEqual(
      live.match(/\bStep \d+ of \d+/gi) ?? [],
      [],
      `${f}: no "Step N of M" counter on the quiz or booking screens`,
    );
  }
  // The booking card's own default (never shown: the quiz always passes the
  // line above) carries no count either.
  const schedule = code(read("app/schedule/ScheduleClient.tsx"));
  assert.doesNotMatch(schedule, /Step \d/);
  // An empty eyebrow draws nothing, so no blank line sits above the heading.
  assert.match(schedule, /\{eyebrow \? \(/);

  // /session-booked: the three steps from the calendar on, with her on the
  // first, as before.
  const sb = read("app/session-booked/page.tsx");
  const block = sb.slice(sb.indexOf("const STEPS = ["), sb.indexOf("];", sb.indexOf("const STEPS = [")));
  const labels = [...block.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["Pick your time", "Send your report", "Get your answer"]);
  assert.match(sb, /<ProgressStepper activeStep=\{1\} \/>/);
  assert.doesNotMatch(code(sb), /Last step: pick your call time/);
});

test("the quiz drops the ₹299 rationale and the paid-resume screen", () => {
  const live = code(read("app/decode/DecodeQuiz.tsx"));
  assert.doesNotMatch(live, /It used to be/);
  assert.doesNotMatch(live, /₹\s*299/);
  // Paid=Y now means a programme payment (D6). It must not tell a programme
  // client her consultation is paid, or send her to a bare Cal.com page.
  // ("Already paid for help that did not hold" is a quiz marker, and stays.)
  assert.doesNotMatch(live, /payment is already received|session is already paid for|Nothing more to pay/i);
  assert.doesNotMatch(live, /cal\.com\//, "no direct cal.com links on the site (C6)");
  assert.doesNotMatch(live, /d\.paid/, "the resume screen does not read Paid");
  // Both booking cards say why the call is free and that the coaching is paid,
  // from the one shared object. Since 28-Dec-2026 (owner) they name no amount:
  // the fee depends on her plan, and he tells her on the call.
  const card = live.slice(live.indexOf("const BOOKING_CARD = {"), live.indexOf("} as const;", live.indexOf("const BOOKING_CARD = {")));
  assert.match(card, /\n  rationaleTitle: "Why it is free",\n/);
  assert.ok(card.includes('"The first call is free so we can both see if I can help you. The 3-month coaching is paid. The fee depends on your plan. I tell you on the call."'));
  assert.doesNotMatch(live, /rationale(?:Title|Body)=/, "no card says it differently");
  assert.doesNotMatch(live, /that is the whole price|Only a few slots open/);
});

test("the quiz names no programme price", () => {
  // The amounts typed in the quiz are what she has already paid other people
  // (the "tried" options). The three ranges come from lib/budget-answers.
  const live = code(read("app/decode/DecodeQuiz.tsx"));
  assert.deepEqual(
    live.match(/(?:₹|&#8377;|\bRs\.?|\bINR)\s*\d[\d,]*|\b\d+,\d{3}\b/g),
    ["₹10,000", "₹10,000", "₹25,000", "₹25,000"],
  );
  assert.match(live, /options: \["No, never", "Yes, under ₹10,000", "Yes, ₹10,000 to ₹25,000", "Yes, more than ₹25,000"\],/);
  assert.match(live, /options: \[\.\.\.BUDGET_ANSWERS\],/);
});

test("the shared CTA context carries no payment fallback", () => {
  const sp = read("app/context/ScarcityProvider.tsx");
  assert.doesNotMatch(sp, /CONSULTATION_FORM_URL|payments\.cashfree\.com/);
  assert.doesNotMatch(code(sp), /scarcityLine|scarcityShort/, "nothing read them");
  assert.match(sp, /window\.location\.href = "\/decode\/quiz";/, "every CTA still goes to the free quiz");
  // Its only user, the Cashfree checkout target, is set aside with it.
  assert.ok(!exists("lib/checkout-target.ts"));
  assert.ok(exists("retired/2026-11/lib/checkout-target.ts"));
});

test("the booking pages stay out of search results", () => {
  for (const p of ["app/session-booked/layout.tsx", "app/booking-confirmed/layout.tsx"]) {
    assert.ok(exists(p), `${p} is missing`);
    assert.match(read(p), /robots: \{ index: false, follow: false \}/, p);
  }
});
