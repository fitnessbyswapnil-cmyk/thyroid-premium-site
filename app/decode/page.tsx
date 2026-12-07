import type { Metadata } from "next";
import type { ReactNode } from "react";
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
 * Order (6-Dec-2026, phase 2: a shorter page, every section opening the
 * same way; see the note above DecodePage):
 *   1 hero (cream) ...... headline, stat tiles, button, trust line,
 *                         one-tap start, the owner's video, the results still
 *   2 the problem ....... title, the diet loop, handed-vs-instead cards
 *   3 real results ...... before/afters + button
 *   4 who it's for ...... for you / not for you + button
 *   5 your coach ........ the owner's own words
 *   6 the method ........ Thyroid L.E.A.N. (4 letters, LeanMethod.tsx)
 *   7 video stories ..... client videos + Hashimoto's, one band
 *   8 WhatsApp .......... three screenshots
 *   9 how it works ...... three steps, what she leaves with + button
 *  10 FAQ
 *  11 last button + disclaimer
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
 *     because the before/after cards (CaseWall) carry the results-vary qualifier.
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

// The three proof blocks (7-Dec-2026, owner picked each look from three):
// CaseWall (before/after), ClientStories (videos), ClientMessages (WhatsApp).
// They read their data from the shared components, which the homepage keeps.
const CaseWall = dynamic(() => import("./proof/CaseWall"));
const ClientStories = dynamic(() => import("./proof/ClientStories"));
const ClientMessages = dynamic(() => import("./proof/ClientMessages"));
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
// 6-Dec-2026 (phase 2): three short ticks under the booking steps, no longer
// a section of their own. Cut from each: ": your biggest fat-loss blocker, in
// plain words" and ": TSH, T3, T4, and antibodies if you have them".
const GET = [
  "Your blood report read line by line",
  "Your Root Cause Map",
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

// "WHY NOW" WAS CUT on 6-Dec-2026 (phase 2, a shorter page): "What will the
// next year look like?" over three moments (a family wedding, the dose going
// up, a photo). Urgency on this page still comes only from her own life,
// never from a slot count or a deadline; lib/decode-landing.test.ts keeps
// that rule on the lists that remain.

// 6-Dec-2026 (premium pass, NEEDS OWNER APPROVAL before it ships): "Who is
// on the call?" became "What happens on the call?", keeping its "not an
// assistant, not a sales team" answer, and "What about thyroid medicine?" was
// added. Both answers use only facts the page already states. The medicine
// answer gives no medical advice: her doctor's prescription stands, and he
// never touches a dose.
// 6-Dec-2026 (phase 2): "Is it really free?" now carries the owner's honest
// line from 26-Nov, "the 3-month coaching after it is paid", which sat under
// "What you leave with" until that section became three ticks. It replaced
// "nothing added at the end", which said less.
const FAQ = [
  { q: "Is it really free?", a: "Yes. No card, nothing to pay on the call. The 3-month coaching after it is paid." },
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
 * THE PROBLEM (6-Dec-2026, phase 2). One section where there were three
 * pieces: the "Sound familiar?" strip, "Normal fat loss and thyroid fat loss
 * are not the same thing" with the diet loop, and the handed-vs-instead
 * comparison.
 *
 * Cut in the merge: the three "Sound familiar?" lines. "1,200 calories, and
 * the scale still climbs" is the loop's own picture (eat less, the scale
 * stops); "Normal reports, and still exhausted" is the highlighted line under
 * the title; "The 3pm crash at your desk" was the weakest of the three.
 *
 * History of the slot (23-Sep): it held SymptomChips, six symptom lines with
 * tick boxes, cut because the ad had already read her symptoms back to her and
 * the quiz asks them again two taps later. The objection that stops her
 * booking is "I have tried five things already", so the slot answers that, and
 * carries the one line from the video that was nowhere on the page: thyroid
 * fat loss is not normal fat loss. The left column is what she has already
 * been handed, in her words from the recorded calls. The right column is only
 * what this programme actually does: every line is a deliverable, not a
 * claim, so nothing here needs a qualifier. SymptomChips itself stays on the
 * homepage, where she arrives cold.
 */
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
  "Joint-friendly training, 30–⁠40 minutes",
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

/**
 * THE SECTION SYSTEM (6-Dec-2026, phase 1; app/decode/premium/base.css). Every
 * section this file writes opens the same way, which is most of what makes a
 * page read as premium: a small pill label of two or three words, the title
 * with ONE key word in red (.decode-gold, written by the caller), and at most
 * one short line under it. Centred; text inside cards is left-aligned.
 */
function SectionHead({ id, label, sub, children }: {
  id: string; label: string; sub?: ReactNode; children: ReactNode;
}) {
  return (
    <header className="section-header dp-head" data-reveal>
      <p className="section-label">{label}</p>
      <h2 id={id} className="section-title mx-auto">
        {children}
      </h2>
      {sub ? <p className="dp-sub">{sub}</p> : null}
    </header>
  );
}

/** A list of ticks or crosses. Colours live in premium/page.css. */
function MarkList({ lines, good }: { lines: readonly string[]; good: boolean }) {
  return (
    <ul className="dp-marks">
      {lines.map((line) => (
        <li key={line}>
          {good ? <Tick /> : <Cross />}
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}

/** One card in the page's one card style (.decode-card), a title over a
 *  tick or cross list. data-good marks the thyroid way / the yes list. */
function ListCard({ title, lines, good }: { title: string; lines: readonly string[]; good: boolean }) {
  return (
    <article className="decode-card dp-list-card" data-good={good || undefined}>
      <h3 className="dp-list-card__title">{title}</h3>
      <MarkList lines={lines} good={good} />
    </article>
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

// THE ONE BOOK BUTTON. Since 6-Dec-2026 (phase 2) every Book button on the
// page is this component, the hero's and the last one included, so the label
// and the cost line are written exactly once and cannot drift apart. The
// sticky bar keeps its own layout (DecodeStickyCta) with the same two
// strings; lib/decode-landing.test.ts holds both to the same words.
//
// The cost line (6-Dec-2026, phase 2): "Free · 60-min call · 100+ thyroid
// women coached". Was "Free · 60-min Thyroid Root Cause Session": the session
// name meant nothing to her yet, and the count is the reason to trust it.
//
// NO CONSENT LINE under the pills (owner, 6-Dec-2026: it cluttered every
// button). The Terms / No-Refund notice sits once, in the site-wide legal
// footer at the end of the page (app/layout.tsx).
function BookButton() {
  return (
    <div className="book-block">
      <a href="/decode/quiz" className="cta-button cta-pill">
        Book my 1-1 Thyroid Consultation
        <Arrow />
      </a>
      <p className="cta-cost">
        <span className="cta-sub">Free &middot; 60-min call &middot; 100+ thyroid women coached</span>
      </p>
    </div>
  );
}

/** A client's own words beside a button: social proof at the moment she
 *  decides. Verbatim from HashimotoProof's data, never retyped here.
 *  6-Dec-2026 (phase 2): ONE on the page, under the booking steps, where she
 *  decides whether the call is worth an hour. Divya M.'s, under the wall,
 *  went: the wall above it already makes that point. */
function ButtonQuote({ who, sentences = 1 }: { who: string; sentences?: number }) {
  const story = HASHIMOTO_STORIES.find((h) => h.name === who);
  // Braced on purpose: the word-budget test reads text between ">" and "<",
  // and without the brace it counted this line of code as twelve words.
  if (!story) {
    return null;
  }
  const words = story.quote.split(/(?<=\.)\s/).slice(0, sentences).join(" ");
  return (
    <figure className="button-quote">
      <blockquote className="m-0">&ldquo;{words}&rdquo;</blockquote>
      <figcaption>
        {story.name} &middot; {story.where}
      </figcaption>
    </figure>
  );
}

/** A Book button straight under the section before it, in the same band. */
function ButtonRow() {
  return (
    <section className="button-row px-4 md:px-6">
      <div className="mx-auto w-full max-w-[760px]">
        <BookButton />
      </div>
    </section>
  );
}

/**
 * PHASE 2 (6-Dec-2026, owner approved the direction: "highly premium",
 * "highly convertible", "good quality leads"). Studied against Fittr's
 * consultation page: what reads as premium there is one repeated section
 * pattern, one card style and a short page. Our light colours stay.
 *
 * What changed here:
 *   - The top bar ("Swapnil Umbarkar · Thyroid fat-loss coach") went: the
 *     headline is the first thing she sees. His name and face are in the
 *     stat tiles and the coach section.
 *   - The hero copy is left-aligned, and the h1 leads (34px phones).
 *   - Every section opens with SectionHead (label, title with one red word,
 *     at most one line under it), and every card is .decode-card.
 *   - The order is shorter: the fit list moved up to sit right after the
 *     wall; "Why now" and "What you leave with" as sections are gone; the
 *     problem is one section; one quote under one button.
 *   - One rhythm: every section in a band gets the same vertical padding
 *     (premium/page.css), and the bands take turns, cream then sand, so each
 *     section reads as one block.
 */
export default function DecodePage() {
  return (
    // theme-decode: red buttons, gold accents (globals.css).
    // decode-premium: the 6-Dec-2026 look (app/decode/premium/*.css).
    <main className="theme-decode theme-clinic decode-premium">
      <RevealOnScroll />

      {/* ── 1. Hero (cream, like the ad she tapped) ─────────────────────── */}
      {/* Left-aligned copy since 6-Dec-2026 (phase 2): eyebrow, headline,
          guarantee, button and trust line read down one left edge. The
          one-tap start and the video below stay centred panels. */}
      <section className="decode-hero">
        <div className="decode-hero__inner container-default">
          <p className="hero-for m-0 text-[length:var(--fs-xs)] leading-[var(--lh-tight)] text-[var(--t2)]">
            For working Indian women 28+ who are doing everything right and still feel stuck
          </p>
          {/* The family is NOT pinned here any more. It used to be set inline
              to the body face, which beat every stylesheet rule by
              specificity, so /decode's headline could not be reskinned without
              editing this file. The face comes from premium/base.css and the
              size from premium/page.css (.hero-h1). */}
          <h1 className="hero-h1 text-[var(--t1)]">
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

          <p className="hero-guarantee mt-4 text-[length:var(--fs-base)] leading-[var(--lh-tight)] md:text-[length:var(--fs-lg)]">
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
              on the page twice. It was the third block she read before reaching
              the button, and it delayed the button to repeat the page. */}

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

          <div className="hero-cta">
            <BookButton />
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

                6-Dec-2026 (copy cut): one sentence only. The same promise also
                sits under "Three steps to your call" ("Even if we never work
                together, you leave with the answers."), and the test pins it
                there. */}
            <p className="hero-trust text-[length:var(--fs-xs)] leading-[var(--lh-tight)] text-[var(--t2)]">
              I review your case before the call, and you leave knowing your blocker.
            </p>
          </div>

          {/* ONE-TAP START (26-Nov). The quiz's own first question, so her
              first act is a tap about herself, not "book a consultation". A
              GET form, not links: each option lands on /decode/quiz?stuck=…,
              which records it exactly like a tap inside the quiz. */}
          <form action="/decode/quiz" method="get" className="one-tap-form mx-auto w-full max-w-[560px] text-center">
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
          <div className="hero-video mx-auto w-full max-w-[560px] text-center">
            <p className="hero-video__label mb-3 text-[length:var(--fs-xs)] text-[var(--t1)]">
              Why thyroid fat loss is different
            </p>
            <HeroVideo cut="decode" />
          </div>
          <ResultsMarquee premium />
        </div>
      </section>

      {/* BAND RHYTHM (6-Dec-2026, owner: "make it light"): one warm ground
          from top to bottom, cream and sand taking turns, one section (and
          its button) per band, so each section reads as one block. The
          vertical padding is the same for every section (premium/page.css).
          The section ORDER is the one lib/decode-landing.test.ts pins. */}
      <div className="band-sand">
        {/* ── 2. The problem ───────────────────────────────────────────── */}
        <section className="px-4 md:px-6" aria-labelledby="problem-heading">
          <div className="mx-auto w-full max-w-[960px]">
            {/* The one highlighted phrase is the ads' yellow, ink type. */}
            <SectionHead
              id="problem-heading"
              label="The problem"
              sub={
                <>
                  A <span className="dp-hl">&ldquo;normal&rdquo; report</span> is not the same as a thyroid that is working.
                </>
              }
            >
              Normal fat loss and <span className="decode-gold">thyroid</span> fat loss are not the same thing
            </SectionHead>

            <StuckLoop />

            <div className="compare-grid" data-reveal>
              <ListCard title="What you have been handed" lines={COMPARE_OLD} good={false} />
              <span className="compare-vs">VS</span>
              <ListCard title="What we do instead" lines={COMPARE_NEW} good />
            </div>
          </div>
        </section>
      </div>

      <div className="band-clinic">
        {/* ── 3. Real results ──────────────────────────────────────────── */}
        <CaseWall />
        <ButtonRow />
      </div>

      <div className="band-sand">
        {/* ── 4. Who it's for (moved up, 6-Dec-2026 phase 2): right after the
            proof, while she is asking "is this me?", and before the coach. */}
        <section className="px-4 md:px-6" aria-labelledby="fit-heading">
          <div className="mx-auto w-full max-w-[880px]">
            <SectionHead id="fit-heading" label="Who it’s for">
              Is this <span className="decode-gold">right</span> for you?
            </SectionHead>
            <div className="fit-grid" data-reveal>
              <ListCard title="This is for you if" lines={FOR_YOU} good />
              <ListCard title="This is not for you if" lines={NOT_FOR_YOU} good={false} />
            </div>
          </div>
        </section>
        <ButtonRow />
      </div>

      <div className="band-clinic">
        {/* ── 5. Your coach ────────────────────────────────────────────── */}
        <CoachIntro />
      </div>

      <div className="band-sand">
        {/* ── 6. The method ────────────────────────────────────────────── */}
        <section className="px-4 md:px-6" aria-labelledby="method-heading">
          <div className="mx-auto w-full max-w-[880px]">
            <SectionHead id="method-heading" label="The method">
              The Thyroid <span className="decode-gold">L.E.A.N.</span> method
            </SectionHead>
            <LeanMethod />
          </div>
        </section>
      </div>

      <div className="band-clinic">
        {/* ── 7. Video stories + Hashimoto's, one band ─────────────────── */}
        <ClientStories />
        <HashimotoProof premium />
      </div>

      <div className="band-sand">
        {/* ── 8. WhatsApp screenshots ──────────────────────────────────── */}
        <ClientMessages />
      </div>

      <div className="band-clinic">
        {/* ── 9. How it works, and what she leaves with ────────────────── */}
        {/* The sub line is the page's no-empty-handed promise (pinned in
            lib/decode-landing.test.ts). "What you leave with" was a section
            of its own until 6-Dec-2026; it is three ticks in the same card
            now, under the steps that get her there. */}
        <section className="px-4 md:px-6" aria-labelledby="steps-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <SectionHead
              id="steps-heading"
              label="How it works"
              sub="Even if we never work together, you leave with the answers."
            >
              Three steps to your <span className="decode-gold">call</span>
            </SectionHead>
            {/* The rail fills and each number lights up in turn as the card
                comes into view (5-Dec-2026; CSS .steps-rail / .steps-num). */}
            <div className="decode-card steps-card" data-reveal>
              <ol className="steps-list">
                {STEPS.map((s, i) => (
                  <li key={s.h} className="relative flex gap-4 pb-7 last:pb-0">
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
              <div className="steps-get">
                <h3 className="dp-list-card__title">You leave with</h3>
                <MarkList lines={GET} good />
              </div>
            </div>
            <div className="steps-cta">
              <BookButton />
              <ButtonQuote who="Kavitha N." sentences={2} />
            </div>
          </div>
        </section>
      </div>

      <div className="band-sand">
        {/* ── 10. FAQ ──────────────────────────────────────────────────── */}
        <section className="px-4 md:px-6" aria-labelledby="faq-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <SectionHead id="faq-heading" label="Questions">
              Before you <span className="decode-gold">book</span>
            </SectionHead>
            <div className="flex flex-col gap-3" data-reveal>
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

      {/* ── 11. Last button, on cream like the rest of the page (6-Dec-2026;
          a wine band from 5-Dec, petrol from 27-Nov). The same red pill as
          every other button on the page. */}
      <div className="band-clinic">
        <section className="dp-close px-4 md:px-6" aria-labelledby="close-heading">
          <div className="mx-auto w-full max-w-[760px]">
            <SectionHead id="close-heading" label="Next step">
              Find your <span className="decode-gold">blocker</span>.
            </SectionHead>
            <BookButton />
            {SHOW_PROGRAMME_PRICE && (
              <p className="mx-auto mt-4 max-w-[var(--measure-caption)] text-center text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t3)]">
                After the consultation, if the full 3-month programme is the
                right next step, it is ₹15,000&ndash;₹30,000. Saying so now so
                nobody&rsquo;s time is wasted.
              </p>
            )}
          </div>
        </section>

        {/* THE PAGE'S EXITS. Every link this file writes goes to the quiz,
            and the page test enforces it. The exits she is owed live outside
            this file, once, at the end of the page: the site-wide legal
            footer from app/layout.tsx carries Terms, No-Refund, Privacy,
            Contact and the agreement notice under every page.

            Until 6-Dec-2026 this small footer also carried a /privacy link.
            It went when the global footer arrived, so the page never shows
            two Privacy links one above the other. The disclaimer stays here:
            it belongs to this page's claims, not to the site.

            The footer stays inside <main> and inside the closing band on
            purpose: moved out of the band it would lose the band's ground
            and the ink written for it, the same shape as the 08-Nov
            proof-card bug. */}
        <footer className="decode-footer px-4 text-center md:px-6">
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
