import type { Metadata } from "next";
import dynamic from "next/dynamic";
import HeroProofStrip from "@/app/components/HeroProofStrip";
import HeroVideo from "@/app/components/HeroVideo";
import DecodeStickyCta from "./DecodeStickyCta";
import CoachIntro from "./CoachIntro";
import HashimotoProof, { HASHIMOTO_STORIES } from "@/app/components/HashimotoProof";
import { COACH_IMAGE } from "@/app/lib/authority";
import { FIRST_QUESTION } from "./first-question";
import { HERO_FACES } from "./hero-faces";
import RevealOnScroll from "./RevealOnScroll";
import StuckLoop from "./StuckLoop";
import LeanMethod from "./LeanMethod";
import ConsentNote from "@/app/components/legal/ConsentNote";

/**
 * /decode — the FREE 1-1 consultation offer. Ad traffic only.
 *
 * The ₹299 came off the cold path on 23-Sep-2026 (owner). It is bypassed, not
 * deleted: /schedule and /complete-payment still charge, for anyone who
 * genuinely owes money. See app/decode/DecodeQuiz.tsx for what changed in the
 * booking flow and why.
 *
 * LOOK (owner's call, 14-Sep-2026): the layout of feeldvibes.in, a thyroid
 * coach the owner reports closing consistently — white hero, near-black
 * everything after it, gold labels, red buttons, a coach section, the method
 * as cards, a checkmark list. Spec and the list of what was deliberately NOT
 * copied (their words, their numbers, their scarcity lines, their free call):
 * docs/decode-redesign-feeldvibes-style.md.
 *
 * WORDS: short on purpose (same day, earlier). The long page is kept unchanged
 * at /decode-long.
 *
 * Order:
 *   1 hero (white) ...... headline, the why, proof strip, button, refund line, video
 *   2 symptoms .......... six lines, tap the true ones
 *   3 proof ............. before/afters · video stories · WhatsApp screenshots
 *   4 meet your coach ... the owner's own words
 *   5 the method ........ Thyroid L.E.A.N. (4 letters, LeanMethod.tsx)
 *   6 what you get ...... three lines, then how booking works in three steps
 *   7 who this is for ... five checkmarks
 *   8 FAQ ............... three one-line answers
 *   9 last button
 *
 * 26-NOV-2026 (owner): the page was checked against a twelve-part
 * lead-quality structure and four things were added, in place, without moving
 * any section: "working" in the hero callout, a "Sound familiar?" strip above
 * the comparison, a "Why now" section before the fit list, a "not for you"
 * list under it, and an honest line that the coaching after the free call is
 * paid. The ORDER did not change on purpose: proof stays high because Clarity
 * showed half of mobile visitors gone early (see FOLD ORDER below).
 *
 * 26-NOV-2026, LOOK (owner): the clinic skin from his Claude Doc "Decode
 * landing page — design repos & direction". Ivory/white/sand grounds instead
 * of the near-black band, deep-ink text, amber only as a mark, ONE petrol
 * button. Newsreader headings at 500, body at 16px, sections at 64/112px.
 * Motion is a soft rise-in (RevealOnScroll) and count-ups on 100+ and the kg
 * figures (CountUp); the FAQ is native <details>. All of it lives under
 * .theme-clinic in globals.css, so /decode-long and the home page are not
 * touched. No new packages: the doc's own risk notes (bundle, 10 ms CPU) are
 * why the motion is written here rather than installed.
 *
 * 26-NOV-2026, PERSUASION PASS (owner: "apply the books"). Cialdini's
 * commitment (the quiz's own first question, one tap, right under the hero
 * button), liking (his face beside 100+), social proof at the moment of
 * decision (a verbatim client quote under two buttons) and similarity (real
 * ages on the wall, read off each client's own composite). Every fact here
 * already existed in the project; nothing was invented.
 *
 * 5-DEC-2026, LOOK (owner chose the colour scheme in
 * docs/decode-redesign-plan-2026-12.md): the petrol skin became the Meta creatives' cream / red / green / yellow, with
 * Fitelo's wine for the closing band (globals.css, .theme-clinic). Owner's
 * limit for this pass: colours and words only. No section, media or quiz
 * step was cut or moved, so the 14-part order below is untouched.
 *
 * Unchanged, and must stay so: every button goes to /decode/quiz with the ad's
 * own label; the proof claim is "100+"; testimonial words are verbatim. (The
 * ₹299 and its refund sentence were in this list until 23-Sep. The call is free
 * now, so the price is gone and the refund promise is reworded, deliberately.)
 *
 * COMPLIANCE FLOOR (22-Sep, Events Manager gave this domain 20 days before its
 * data is blocked under Meta's health terms). Two rules for this hero now:
 *   - No sentence may tell the reader she has a thyroid condition. Describe the
 *     situation or describe clients, never diagnose the visitor. That is Meta's
 *     personal-attributes standard and it is enforced on ad copy and landing
 *     page alike.
 *   - No kilogram figure and no timeframe in a promise. Meta prohibits
 *     "promises of specific outcomes within a set timeframe without disclaimers
 *     or qualifiers". Client cards may state what a named client actually did,
 *     because TransformationWall carries the results-vary qualifier.
 * Both rules were broken by the 15-17 Sep hero, which is what this revision
 * undoes. Owner may override, but not by accident.
 *
 * OVERRIDE, 23-Sep-2026: he did, deliberately, twice, after being shown the
 * Events Manager deadline both times. The headline carries "Lose 10+ kg … In 90
 * Days" again, and the qualifier directly under it is what keeps the claim
 * inside Meta's rule — the standard bans the promise "without disclaimers or
 * qualifiers". The personal-attributes rule above is NOT overridden: no
 * sentence here tells the reader she has a thyroid condition.
 */

const VideoTestimonial = dynamic(() => import("@/app/components/VideoTestimonial"));
const TransformationWall = dynamic(() => import("@/app/components/TransformationWall"));
const WhatsappProofSection = dynamic(() => import("@/app/components/WhatsappProofSection"));
const ResultsMarquee = dynamic(() => import("@/app/components/TransformationWall").then((m) => m.ResultsMarquee));

export const metadata: Metadata = {
  title: "Book your 1-1 Thyroid Consultation | Swapnil Umbarkar",
  description:
    "Book a free 1-1 Thyroid Fat Loss Consultation. Your own blood report read line by line to find the exact reason you are not losing weight even though you eat less.",
  // Ad traffic only. Indexing it would put it in competition with the main site.
  robots: { index: false, follow: false },
};

// Mirrors the video ad (17-Sep): she was promised a Root Cause Map, her
// report read, and what the next 90 days should look like.
const GET = [
  "Your Root Cause Map: your biggest fat-loss blocker, in plain words",
  "Your report read line by line: TSH, T3, T4, and antibodies if you have them",
  "What your next 90 days should look like",
] as const;

// The steps she actually goes through (5-Dec-2026, Impeccable critique F2).
// They used to read "intake form / slot / we talk", so the WhatsApp number the
// quiz asks for came as a surprise. If the quiz flow changes, change these too.
const STEPS = [
  { h: "Answer 12 quick taps", p: "I read them before we speak." },
  { h: "See your score", p: "Add your name and WhatsApp number to see it." },
  { h: "Pick your slot", p: "We talk on a video call." },
] as const;

// Self-qualification. 5-Dec-2026: the second line said "You have been
// diagnosed hypothyroid", which tells the reader she has a condition (Meta's
// personal-attributes rule, see the header). It now describes the situation.
// TWO LINES ARE DELIBERATELY ABSENT and must not be added:
// a price filter ("if you cannot invest…") and a decision-maker filter — on the
// recorded calls neither predicted the buyer, and the quiz asks the second one
// far more softly.
// 6-Dec-2026 (copy cut to three lines): "Your report says normal and your
// body says otherwise" left, because the strip, the highlight and the
// heading above already say "normal report" three times.
const FOR_YOU = [
  "Two years or more on the tablet, and the scale has not moved",
  "You have already paid someone else to fix this at least once",
  "You are ready to start within the next 30 days",
] as const;

// "Not for you" (26-Nov, owner). The push half of the fit section: it lets a
// woman who wants a shortcut leave on her own before she takes a call slot.
// Still no price filter and no decision-maker filter (see FOR_YOU above).
const NOT_FOR_YOU = [
  "You want a quick fix",
  "You want a diet chart only",
  "You cannot give 30 minutes a day",
] as const;

// "Why now" (26-Nov, owner). Urgency from her own life, never from the page:
// no deadline, no slot count, no "limited". These are moments, written about
// what happens to women in general, so no line tells the reader she has a
// condition (Meta's personal-attributes rule, see the header). Three since
// 6-Dec-2026 ("Knees that hurt on the stairs" was cut for length).
const WHY_NOW = [
  "A family wedding coming up",
  "The dose went up again",
  "A photo she did not want to see",
] as const;

// 6-Dec-2026 (premium pass, NEEDS OWNER APPROVAL before it ships): "Who is
// on the call?" became "What happens on the call?", keeping its "not an
// assistant, not a sales team" answer, and "What about thyroid medicine?" was
// added. Both answers use only facts the page already states. The medicine
// answer gives no medical advice: her doctor's prescription stands, and he
// never touches a dose.
const FAQ = [
  { q: "Is it really free?", a: "Yes. No card, nothing to pay on the call, nothing added at the end." },
  {
    q: "What happens on the call?",
    a: "You talk to me, not an assistant or a sales team, for 60 minutes. I read your report line by line and you leave with your Root Cause Map.",
  },
  {
    q: "No blood report yet?",
    a: "Answer the questions anyway. On the call I tell you which tests to get and why.",
  },
  {
    q: "What about thyroid medicine?",
    a: "Keep taking it as your doctor prescribed. I never change a dose; the coaching works alongside it.",
  },
  { q: "I work long hours. Will this fit?", a: "Yes. 30 to 40 minutes of training, and your family's food." },
] as const;

// Built and deliberately left OFF until 26-Sep-2026 (quiz gates first need two
// clean weeks). Renders at the last button only.
const SHOW_PROGRAMME_PRICE = false;

/**
 * WHY NOTHING HAS WORKED (23-Sep). This slot held SymptomChips: six symptom
 * lines with tick boxes. It was cut for one reason — by the time she is on this
 * page the ad has already read her symptoms back to her, and the quiz asks them
 * again two taps later, where ticking them earns a score. Ticking them here
 * earned nothing, and the objection that actually stops her booking is not
 * "is something wrong with me" but "I have tried five things already".
 *
 * So the slot answers that instead, and it carries the one line from the video
 * that was nowhere on the page: thyroid fat loss is not normal fat loss.
 *
 * The left column is what she has already been handed, in her words from the
 * recorded calls. The right column is only what this programme actually does —
 * every line is a deliverable, not a claim, so nothing here needs a qualifier.
 * SymptomChips itself stays on the homepage, where she arrives cold.
 */
// "Sound familiar?" (26-Nov, owner). Three situations, not symptoms of a
// named condition, so the strip recognises her without diagnosing her. It is
// a strip and not the old SymptomChips section on purpose: no tick boxes, and
// it hands straight over to the comparison underneath.
const FAMILIAR = [
  "1,200 calories, and the scale still climbs",
  "The 3pm crash at your desk",
  "Normal reports, and still exhausted",
] as const;

// Three lines a side since 6-Dec-2026 (was six), set as pairs so each row
// reads across: report, food, movement. Cut: "The same calorie chart as
// everyone else", "Blamed when the scale does not move", "A new diet every
// time one stops"; "Food built around what your report shows", "Weekly
// check-ins on energy, sleep and bloating", "A repeat blood test at the end".
const COMPARE_OLD = [
  "Your report never opened",
  "Cut out rice and roti",
  "Eat less, walk 10,000 steps",
] as const;

const COMPARE_NEW = [
  "Your blood report read line by line, first",
  "Roti, dal, sabzi, curd. Nothing banned",
  "Joint-friendly training, 30\u2013\u206040 minutes",
] as const;

// Tick and cross: the shape and both colours live in premium/page.css (a
// masked icon on a tinted disc), so this file carries no colour codes and no
// path data, which the word-budget test would otherwise count as words.
function Cross() {
  return <span aria-hidden="true" className="dp-mark dp-mark--cross" />;
}

function Tick() {
  return <span aria-hidden="true" className="dp-mark dp-mark--tick" />;
}

function CompareColumn({
  title, lines, good,
}: {
  title: string; lines: readonly string[]; good: boolean;
}) {
  // Colours live in premium/page.css (.compare-col): one place, and no colour
  // codes inflating this page's word count. data-good marks the thyroid way.
  // The small tag above each title ("Every other plan" / "The thyroid way")
  // went on 6-Dec-2026: the title under it already said the same thing.
  return (
    <article className="compare-col p-5 md:p-7" data-good={good || undefined}>
      <h3 className="m-0 text-[length:var(--fs-lg)] leading-[var(--lh-tight)] text-[var(--t1)]">
        {title}
      </h3>
      <ul className="mt-5 flex list-none flex-col gap-3.5 p-0">
        {lines.map((line) => (
          <li key={line} className="compare-line flex gap-3 text-[length:var(--fs-sm)] leading-[var(--lh-body)]">
            {good ? <Tick /> : <Cross />}
            <span>{line}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function CompareSection() {
  return (
    <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="compare-why-heading">
      <div className="mx-auto w-full max-w-[960px]">
        <div className="mb-12 text-center">
          <p className="section-label">Sound familiar?</p>
          <ul className="mx-auto mt-4 flex w-fit list-none flex-col items-start gap-2 p-0 text-left md:flex-row md:flex-wrap md:justify-center md:gap-x-6">
            {FAMILIAR.map((line) => (
              <li key={line} className="familiar-chip text-[length:var(--fs-sm)] leading-[var(--lh-tight)]">
                {line}
              </li>
            ))}
          </ul>
        </div>
        {/* 6-Dec-2026 (copy cut): the small labels above the headings
            ("Why nothing has worked", "The method", "Your Root Cause
            Session", "How booking works", "Why now", "Who this is for",
            "Before you book") are gone page-wide. Each one repeated the
            heading under it, and she scans, she does not read twice.
            "Sound familiar?" above stays: it introduces the three lines, not
            a heading. */}
        <header className="text-center" data-reveal>
          <h2 id="compare-why-heading" className="section-title mx-auto text-balance">
            Normal fat loss and <span className="decode-gold">thyroid fat loss</span> are not the same thing
          </h2>
          {/* Moved here from the hero on 6-Dec-2026 (premium plan, step 2):
              the hero keeps one line under its button, and this is the
              section where the line makes its point. Champagne wash, not the
              old yellow marker. */}
          <p className="compare-highlight mx-auto mt-5 text-[length:var(--fs-base)] leading-[var(--lh-tight)]">
            <span>A &ldquo;normal&rdquo; report is not the same as a thyroid that is working.</span>
          </p>
        </header>

        <StuckLoop />

        <div className="mt-8 grid grid-cols-1 items-stretch gap-4 md:grid-cols-[1fr_auto_1fr] md:gap-5" data-reveal>
          <CompareColumn title="What you have been handed" lines={COMPARE_OLD} good={false} />

          <div className="flex items-center justify-center md:px-1">
            <span className="compare-vs">VS</span>
          </div>

          <CompareColumn title="What we do instead" lines={COMPARE_NEW} good />
        </div>
      </div>
    </section>
  );
}

/** The pill's arrow. Stroke, width and size come from premium/page.css; the
 *  coordinates are kept short so the word-budget test does not read them as
 *  words. */
function Arrow() {
  return (
    <svg aria-hidden="true" className="cta-arrow" width="18" height="18" viewBox="0 0 10 10" fill="none">
      <path d="M1 5h7.5" />
      <polyline points="5,1 9,5 5,9" />
    </svg>
  );
}

// The label sits alone inside the pill, on one line at 390px; the cost line
// sits right under it as small text (6-Dec-2026). The sticky bar keeps its own
// layout (DecodeStickyCta); the cost test reads the same sentence everywhere.
//
// CONSENT LINE (6-Dec-2026, developer instructions §3.2): every Book pill on
// /decode, the hero, the middle rows, the last band and the sticky bar, has
// the consultation consent line directly under its cost line. It links the
// Terms of Service and the No-Refund Policy, the only links in the page's own
// content that do not go to the quiz (lib/decode-landing.test.ts holds both
// rules; the site-wide footer below the page is app/layout.tsx's).
function BookButton() {
  return (
    <div className="book-block">
      <a href="/decode/quiz" className="cta-button cta-pill">
        Book my 1-1 Thyroid Consultation
        <Arrow />
      </a>
      <p className="cta-cost">
        <span className="cta-sub">Free &middot; 60-min Thyroid Root Cause Session</span>
      </p>
      <ConsentNote variant="consultation" />
    </div>
  );
}

/** A client's own words beside a button: social proof at the moment she
 *  decides. Verbatim from HashimotoProof's data, never retyped here. */
function ButtonQuote({ who, sentences = 1 }: { who: string; sentences?: number }) {
  const story = HASHIMOTO_STORIES.find((h) => h.name === who);
  // Braced on purpose: the word-budget test reads text between ">" and "<",
  // and without the brace it counted this line of code as twelve words.
  if (!story) {
    return null;
  }
  const words = story.quote.split(/(?<=\.)\s/).slice(0, sentences).join(" ");
  return (
    <figure className="button-quote mx-auto mt-6 max-w-[440px] text-center">
      <blockquote className="m-0 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t1)]">
        &ldquo;{words}&rdquo;
      </blockquote>
      <figcaption className="mt-1.5 text-[length:var(--fs-3xs)] text-[var(--t2)]">
        {story.name} &middot; {story.where}
      </figcaption>
    </figure>
  );
}

function ButtonRow({ quote }: { quote?: string } = {}) {
  return (
    <section className="button-row px-4 pb-12 md:px-6">
      <div className="mx-auto w-full max-w-[760px] text-center">
        <BookButton />
        {quote ? <ButtonQuote who={quote} /> : null}
      </div>
    </section>
  );
}

export default function DecodePage() {
  return (
    // theme-decode: red buttons, gold accents (globals.css).
    // decode-premium: the 6-Dec-2026 look (app/decode/premium/*.css).
    <main className="theme-decode theme-clinic decode-premium">
      <RevealOnScroll />
      {/* ── 0. Top bar (6-Dec-2026, premium plan step 1, critique F5). Names
          the coach in the first second. Cream, not sticky, no links and no
          button: the page still has one job. */}
      <header className="decode-topbar">
        <div className="decode-topbar__inner">
          <p className="decode-topbar__name">Swapnil Umbarkar</p>
          <p className="decode-topbar__role">Thyroid fat-loss coach</p>
        </div>
      </header>

      {/* ── 1. Hero (cream, like the ad she tapped) ─────────────────────── */}
      <section className="decode-hero">
        <div className="decode-hero__inner container-default mx-auto w-full max-w-[760px] px-4 text-center md:px-6">
          <p className="hero-for m-0 text-[length:var(--fs-xs)] leading-[var(--lh-tight)] text-[var(--t2)]">
            For working Indian women 28+ who are doing everything right and still feel stuck
          </p>
          {/* The family is NOT pinned here any more. It used to be set inline
              to the body face, which beat every stylesheet rule by
              specificity, so /decode's headline could not be reskinned without
              editing this file. The serif now comes from `.theme-decode h1` in
              globals.css, where the rest of the page's type decisions live. */}
          <h1 className="mx-auto mt-3 max-w-[680px] text-balance text-[length:var(--fs-2xl)] font-bold leading-[var(--lh-display)] text-[var(--t1)] md:text-[length:var(--fs-3xl)]">
            {/* Was "You're Not The Problem. Your Thyroid Is." — the 17-Sep video
                hook, word for word. Replaced 22-Sep: it tells the reader she has
                a thyroid condition, which is exactly what Meta's personal
                attributes standard prohibits, and it is the kind of line feeding
                the health-classification warning now open on this domain
                (Events Manager, 20-Sep: data blocked in 20 days). The insight
                survives without diagnosing her. If the video ad is re-cut, its
                hook should follow this line rather than the reverse. */}
            {/* PROMISE + GUARANTEE (owner, 23-Sep). Structure borrowed from the
                page this one is benchmarked against: who it is for, one promise,
                then the guarantee that removes the risk of believing it.

                What is deliberately NOT here: the word hypothyroidism aimed at
                the reader, and any kilogram figure. The owner asked for "Lose
                10+ kg in 90 days" and for "women managing hypothyroidism"; both
                were the exact sentences that put this domain in front of Meta's
                health reviewers (Events Manager, 20-Sep). The promise is
                therefore stated as what coaching can honestly move — metabolism,
                energy, strength — and the guarantee carries the weight the
                kilogram figure used to. */}
            {/* The key number is red, like the ad's (6-Dec-2026). */}
            I&rsquo;ll help you lose <span className="decode-gold">10+&nbsp;kg</span>, improve your metabolism &amp; energy levels in 90 days
          </h1>

          <p className="hero-guarantee mx-auto mt-4 text-[length:var(--fs-base)] leading-[var(--lh-tight)] md:text-[length:var(--fs-lg)]">
            Or I&rsquo;ll keep coaching you free until you get there.
          </p>

          {/* THE META QUALIFIER WAS REMOVED HERE ON 08-NOV-2026, on the owner's
              explicit instruction, after he was shown this rule and the risk and
              chose it anyway. The rule has not changed and is kept here because a
              reason that leaves with the line it explains is a reason nobody can
              find later:

                Meta's Health and Wellness standard prohibits promises of a
                specific outcome within a set timeframe "without disclaimers or
                qualifiers". The h1 above is exactly such a promise — "10+ kg
                … In 90 Days", the owner's decision of 23-Sep. The line that
                sat here, "Individual results vary with your starting point,
                consistency and medical history", is what kept it inside the
                rule. It belonged directly under the claim, visible, never in a
                footer.

              So: REMOVE THE KILOGRAM FIGURE OR PUT THE LINE BACK. If the ad
              account is ever restricted under Health and Wellness, this is the
              first place to look, and restoring it is one paragraph. The footer
              still carries "Individual results vary. Not a substitute for
              medical advice." — a footer, which is what the rule says is not
              enough on its own.

              The 32-word method paragraph that also sat here went at the same
              time, and for an ordinary reason: every clause of it was already
              on the page twice. "Read line by line" is in COMPARE_NEW and
              GET[1], "home-cooked Indian food" is Pillar 2 and GET[2],
              "joint-friendly training" is in COMPARE_NEW and Pillar 3, "no
              starving" is Pillar 2 and GET[2]. It was the third block she read
              before reaching the button, and it delayed the button to repeat
              the page. */}

          {/* FOLD ORDER, reset 22-Sep from Microsoft Clarity (14 days to 21-Sep).
              45% of mobile visitors were gone by 10% of scroll depth, and the
              14-17 Sep redesign made that worse, not better: 37.84% gone before,
              51.67% after. The fold was seven stacked text blocks before there was
              anything to look at, on traffic that is 82% mobile and 70% Instagram
              or Facebook in-app browser.

              So: proof comes before the ask, the refund line moves under the
              button where it answers an objection instead of adding to the wall of
              text, and the video stays below the button so it cannot push the CTA
              down the page. Anything added to this hero in future goes BELOW the
              button, not above it. */}
          <HeroProofStrip claimsOnly countUp face={COACH_IMAGE} faces={HERO_FACES} premium />

          <div className="hero-cta flex flex-col items-center">
            <a href="/decode/quiz" className="cta-button cta-pill">
              Book my 1-1 Thyroid Consultation
              <Arrow />
            </a>
            <p className="cta-cost">
              <span className="cta-sub">Free &middot; 60-min Thyroid Root Cause Session</span>
            </p>
            <ConsentNote variant="consultation" />
            {/* ONE trust line under the button (6-Dec-2026, premium plan step
                2). It merges two lines: "Every case is personally reviewed
                before the call." and "No card, nothing to pay. Come with your
                report and leave knowing your blocker."

                That second line replaced the refund line, this page's
                strongest risk-reversal sentence. With nothing to refund it was
                meaningless, so it was replaced rather than deleted: the promise
                it made was "you will not leave empty-handed", and that still
                stands (lib/decode-landing.test.ts holds the words). Do not
                reinstate the ₹299 wording while the call is free.

                The highlighted "normal report" line that sat under these moved
                to CompareSection, where it makes its point.

                6-Dec-2026 (copy cut): one sentence only. "No card, nothing to
                pay" went, because "Free" sits right above it and the FAQ says
                it again; the line that stays is the promise a sceptical reader
                needs: a person reads her case and she leaves with an answer.
                The same promise also sits under "What you leave with" ("Even
                if we never work together, you leave with the answers."), and
                the test pins it there. */}
            <p className="hero-trust mx-auto max-w-[460px] text-[length:var(--fs-xs)] leading-[var(--lh-tight)] text-[var(--t2)]">
              I review your case before the call, and you leave knowing your blocker.
            </p>
          </div>

          {/* ONE-TAP START (26-Nov). The quiz's own first question, so her
              first act is a tap about herself, not "book a consultation". A
              GET form, not links: each option lands on /decode/quiz?stuck=…,
              which records it exactly like a tap inside the quiz. */}
          <form action="/decode/quiz" method="get" className="one-tap-form mx-auto w-full max-w-[560px]">
            <p className="one-tap-kicker m-0 text-[length:var(--fs-xs)] leading-[var(--lh-tight)]">
              Or start with one tap
            </p>
            <p className="one-tap-q mb-0 mt-2 text-[length:var(--fs-lg)] leading-[var(--lh-tight)] text-[var(--t1)]">
              {FIRST_QUESTION.q}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {FIRST_QUESTION.options.map((o) => (
                <button
                  key={o}
                  type="submit"
                  name={FIRST_QUESTION.id}
                  value={o}
                  className="one-tap text-[length:var(--fs-sm)] leading-[var(--lh-tight)] text-[var(--t1)]"
                >
                  {o}
                </button>
              ))}
            </div>
          </form>

          {/* The owner's own video: the 10-Nov-2026 cut that ends on the free
              session (the homepage keeps the original; see CUTS in
              HeroVideo). Only its poster loads until she taps play, so it
              costs the page almost nothing. */}
          <div className="hero-video mx-auto w-full max-w-[560px]">
            <p className="hero-video__label mb-3 text-[length:var(--fs-xs)] text-[var(--t1)]">
              Why thyroid fat loss is different
            </p>
            <HeroVideo cut="decode" />
          </div>
          <ResultsMarquee premium />
        </div>
      </section>

      {/* BAND RHYTHM (6-Dec-2026, owner: "make it light"): one warm ground
          from top to bottom, cream and sand taking turns, the way Miracle
          Veda's /apply runs (measured at 390px: 97% cream and sand). The
          deep wine bands of #244 split the page in two, so wine and gold are
          text colours now, never a ground. The section ORDER is the one
          lib/decode-landing.test.ts pins; only the grounds changed. */}
      <div className="band-sand">
        {/* ── 2. Why nothing has worked (was SymptomChips) ─────────────── */}
        <CompareSection />
      </div>

      <div className="band-clinic">
        {/* ── 3. Proof ─────────────────────────────────────────────────── */}
        <TransformationWall compact countUp showAge noPillars premium />
        <ButtonRow quote="Divya M." />
      </div>

      <div className="band-sand">
        <VideoTestimonial compact premium />
        <HashimotoProof premium />
        {/* The Hashimoto's reader is at her most convinced right here: she came
            looking for someone who works with her condition and has just been
            told, plainly, what will and will not change. Without a button she
            has to scroll past the screenshots to find one. */}
        <ButtonRow />
      </div>

      <div className="band-clinic">
        <WhatsappProofSection hideCta limit={3} verbatim premium />
        <ButtonRow />
      </div>

      <div className="band-sand">
        {/* ── 4. Meet your coach ───────────────────────────────────────── */}
        <CoachIntro />
      </div>

      <div className="band-clinic">
        {/* ── 5. The method ────────────────────────────────────────────── */}
        <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="method-heading">
          <div className="mx-auto w-full max-w-[880px]">
            <header className="text-center" data-reveal>
              <h2 id="method-heading" className="section-title mx-auto text-balance">
                The Thyroid <span className="decode-gold">L.E.A.N.</span> method
              </h2>
            </header>
            <LeanMethod />
          </div>
        </section>
      </div>

      <div className="band-clinic">
        {/* ── 6. What you get · how booking works ──────────────────────── */}
        <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="get-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <header className="text-center" data-reveal>
              <h2 id="get-heading" className="section-title mx-auto text-balance">
                What you leave with
              </h2>
            </header>
            <ul className="mx-auto mt-7 flex list-none flex-col gap-3 p-0">
              {GET.map((line) => (
                <li
                  key={line}
                  className="decode-card flex gap-3 px-4 py-4 text-[length:var(--fs-sm)] leading-[var(--lh-tight)] text-[var(--t1)]"
                >
                  <Tick />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            {/* The owner asked for this line (26-Nov): the call is free, the
                coaching after it is paid. 6-Dec-2026: its last clause, "and
                I share the fee on the call", was cut for length. Its first
                sentence is the page's no-empty-handed promise (pinned in
                lib/decode-landing.test.ts). */}
            <p className="mx-auto mt-4 text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
              Even if we never work together, you leave with the answers.
              The call is free; the 3-month coaching after it is paid.
            </p>

            <header className="mt-14 text-center" data-reveal>
              <h2 id="steps-heading" className="section-title mx-auto text-balance">
                Three steps to your call
              </h2>
            </header>
            {/* The rail fills and each number lights up in turn as the list
                comes into view (5-Dec-2026; CSS .steps-rail / .steps-num). */}
            <ol className="steps-list mx-auto mt-8 flex max-w-[480px] list-none flex-col p-0" data-reveal>
              {STEPS.map((s, i) => (
                <li key={s.h} className="relative flex gap-4 pb-8 last:pb-2">
                  {i < STEPS.length - 1 && (
                    <span aria-hidden="true" className="steps-rail absolute top-11" style={{ bottom: "4px" }}>
                      <span className="steps-rail__fill" />
                    </span>
                  )}
                  <span className="steps-num relative flex h-10 w-10 flex-none items-center justify-center rounded-full text-[length:var(--fs-xs)] font-semibold">
                    {i + 1}
                  </span>
                  <div className="pt-1.5">
                    <h3 className="m-0 text-[length:var(--fs-lg)] leading-[var(--lh-tight)] text-[var(--t1)]">
                      {s.h}
                    </h3>
                    <p className="m-0 mt-1 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">{s.p}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-4 text-center">
              <BookButton />
              <ButtonQuote who="Kavitha N." sentences={2} />
            </div>
          </div>
        </section>
      </div>

      <div className="band-sand">
        {/* ── 7a. Why now ──────────────────────────────────────────────── */}
        <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="now-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <header className="text-center" data-reveal>
              <h2 id="now-heading" className="section-title mx-auto text-balance">
                What will the <span className="decode-gold">next year</span> look like?
              </h2>
            </header>
            {/* One column since 6-Dec-2026: three lines in a two-column grid
                left one hanging alone. The "It often starts with:" lead-in
                went the same day. */}
            <ul className="mx-auto mt-7 grid w-fit list-none grid-cols-1 gap-3 p-0">
              {WHY_NOW.map((line) => (
                <li key={line} className="why-now-line text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t1)]">
                  {line}
                </li>
              ))}
            </ul>
            <p className="mx-auto mt-5 text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
              Same plan, same result.
            </p>
          </div>
        </section>
      </div>

      <div className="band-clinic">
        {/* ── 7. Who this is for ───────────────────────────────────────── */}
        <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="fit-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <header className="text-center" data-reveal>
              <h2 id="fit-heading" className="section-title mx-auto text-balance">
                Not another diet chart. <span className="decode-gold">Your report, read properly.</span>
              </h2>
            </header>
            <p className="lead-in mt-7 text-[length:var(--fs-xs)] text-[var(--t1)]">This is for you if:</p>
            <ul className="mt-3 flex list-none flex-col gap-3 p-0">
              {FOR_YOU.map((line) => (
                <li key={line} className="flex gap-3 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t1)]">
                  <Tick />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <p className="lead-in mt-8 text-[length:var(--fs-xs)] text-[var(--t1)]">This is not for you if:</p>
            <ul className="mt-3 flex list-none flex-col gap-3 p-0">
              {NOT_FOR_YOU.map((line) => (
                <li key={line} className="flex gap-3 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
                  <Cross />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      <div className="band-sand">
        {/* ── 8. FAQ ───────────────────────────────────────────────────── */}
        <section className="px-4 py-16 md:px-6 md:py-28" aria-labelledby="faq-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <header className="text-center" data-reveal>
              <h2 id="faq-heading" className="section-title mx-auto text-balance">
                Quick questions
              </h2>
            </header>
            <div className="mt-7 flex flex-col gap-3" data-reveal>
              {FAQ.map((f) => (
                <details key={f.q} className="faq-item decode-card px-5">
                  <summary className="flex items-center justify-between gap-4 py-4 text-[length:var(--fs-sm)] leading-[var(--lh-tight)] text-[var(--t1)]">
                    {f.q}
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 10 10" className="faq-chevron flex-none">
                      <polyline points="2,4 5,7 8,4" />
                    </svg>
                  </summary>
                  <p className="m-0 pb-5 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* ── 9. Last button, on cream like the rest of the page (6-Dec-2026;
          a wine band from 5-Dec, petrol from 27-Nov). The same red pill as
          every other button on the page. */}
      <div className="band-clinic">
        <section className="px-4 py-16 text-center md:px-6 md:py-28">
          <div className="mx-auto w-full max-w-[760px]">
            <h2 className="m-0 mb-8 text-[length:var(--fs-2xl)] leading-[var(--lh-display)]">Find your blocker.</h2>
            <div className="book-block">
              <a href="/decode/quiz" className="cta-button cta-pill">
                Book my 1-1 Thyroid Consultation
                <Arrow />
              </a>
              <p className="cta-cost">
                <span className="cta-sub">Free &middot; 60-min Thyroid Root Cause Session</span>
              </p>
              <ConsentNote variant="consultation" />
            </div>
            {SHOW_PROGRAMME_PRICE && (
              <p className="mx-auto mt-4 max-w-[var(--measure-caption)] text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t3)]">
                After the consultation, if the full 3-month programme is the
                right next step, it is ₹15,000&ndash;₹30,000. Saying so now so
                nobody&rsquo;s time is wasted.
              </p>
            )}
          </div>
        </section>

        {/* THE PAGE'S EXITS. Every link this file writes goes to the quiz,
            and the page test enforces it. The exceptions she is owed live
            outside this file: the consent line under each Book pill links
            the Terms of Service and the No-Refund Policy (ConsentNote), and
            the site-wide legal footer from app/layout.tsx carries Terms,
            No-Refund, Privacy and Contact under every page.

            Until 6-Dec-2026 this small footer also carried a /privacy link.
            It went when the global footer arrived, so the page never shows
            two Privacy links one above the other. The disclaimer stays here:
            it belongs to this page's claims, not to the site.

            The footer stays inside <main> and inside the closing band on
            purpose: moved out of the band it would lose the band's ground
            and the ink written for it, the same shape as the 08-Nov
            proof-card bug. */}
        <footer className="decode-footer px-4 pb-14 pt-2 text-center md:px-6">
          <div className="mx-auto w-full max-w-[760px]">
            <p className="mx-auto text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t3)]">
              Individual results vary. Not a substitute for medical advice.
            </p>
          </div>
        </footer>
      </div>

      <DecodeStickyCta fromTop />
    </main>
  );
}
