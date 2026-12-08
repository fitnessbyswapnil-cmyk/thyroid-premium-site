import type { Metadata } from "next";
import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import HeroProofStrip from "@/app/components/HeroProofStrip";
import HeroVideo from "@/app/components/HeroVideo";
import DecodeStickyCta from "./DecodeStickyCta";
import CoachIntro from "./CoachIntro";
import HashimotoProof from "@/app/components/HashimotoProof";
import { COACH_IMAGE } from "@/app/lib/authority";
import { FIRST_QUESTION, QUESTION_COUNT } from "./first-question";
import { HERO_FACES } from "./hero-faces";
import RevealOnScroll from "./RevealOnScroll";
import StuckLoop from "./StuckLoop";
import LeanMethod from "./LeanMethod";
import { programmePrice } from "@/lib/offer";
import { PROMISE_SHORT } from "@/lib/legal/promise";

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
 * Order (7-Dec-2026, owner approved: Aakash Varma's coaching-funnel order,
 * docs/aakash-varma-framework-plan-2026-12-07.md). Who it is for, a headline
 * that names the method, the video right under it, the button, then a lot of
 * proof before any argument:
 *   1 hero (cream) ...... who-it's-for pill, headline with the method's name,
 *                         the written promise (short form), how he works, the
 *                         owner's video, button, the 5-calls line, one-tap
 *                         start, stat tiles
 *   2 results (sand) .... every woman's before/after and messages + button
 *   3 video stories ..... three client videos (cream)
 *   4 who it's for ...... for you / not for you + button (sand)
 *   5 why my method works  the diet loop, handed-vs-instead, then the way
 *                         out: Thyroid L.E.A.N. (cream, one band)
 *   6 your coach ........ short (sand)
 *   7 Hashimoto's ....... named stories (cream)
 *   8 how it works ...... three steps, what she leaves with + button (sand)
 *   9 FAQ (cream)
 *  10 last button + disclaimer (sand)
 *
 * The 6-Dec-2026 order it replaced (phase 2): hero, the problem, results,
 * who it's for, coach, the method, video stories + Hashimoto's, WhatsApp
 * screenshots, how it works, FAQ, last button. The results still under the
 * hero video (ResultsMarquee) and the WhatsApp band (ClientMessages) went on
 * 7-Dec: the results wall now comes straight after the hero, and the
 * WhatsApp cards sit inside it (CaseWall).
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
 *
 * 8-DEC-2026 (WP-A2): the override ended. The headline promises his work and
 * carries no kilogram figure; see the notes at the h1.
 *
 * 9-DEC-2026 (WP-A5: LP-01, LP-02, LP-03). The first screen. The button says
 * what the tap does ("Find what is blocking my weight", with the taps and the
 * call under it), the call has one name in the whole funnel ("Thyroid Root
 * Cause Call"), and the proof opens with a first view and keeps the rest one
 * tap away. Notes at BookButton, in DecodeStickyCta and in proof/CaseWall.
 * The hero's "I take only 5 calls a week." is unchanged here: it is the
 * owner's line, and whether it stays is his decision.
 *
 * 9-DEC-2026 (WP-A8: LP-04, experiment E3). Four more answers in the FAQ
 * (cost, online or gym, who sees her reports, family on the call) and the
 * price line switched on above the last button, as a measured test. The one
 * price comes from lib/offer.ts. Notes at FAQ and at SHOW_PROGRAMME_PRICE.
 *
 * WP-A11 (OFF-02). The line under the headline is the written promise, short
 * form, read from lib/legal/promise.ts: the same promise as the Terms of
 * Service v1.1 and the after-call summary. It replaced the week-4 line. The
 * full promise is not on this page (the word budget); it is in the Terms.
 */

// The proof blocks (7-Dec-2026, owner picked each look from three):
// CaseWall (every woman's before/after, with the WhatsApp messages folded in
// since the Aakash order) and ClientStories (videos). They read their data
// from the shared components, which the homepage keeps.
const CaseWall = dynamic(() => import("./proof/CaseWall"));
const ClientStories = dynamic(() => import("./proof/ClientStories"));

export const metadata: Metadata = {
  // One name for the call in the whole /decode funnel since 9-Dec-2026
  // (WP-A5, LP-02): "Thyroid Root Cause Call". The title said "1-1 Thyroid
  // Consultation" and the description "1-1 Thyroid Fat Loss Consultation".
  title: "Book your Thyroid Root Cause Call | Swapnil Umbarkar",
  description:
    "Book a free Thyroid Root Cause Call. I go through your own blood report with you, in plain words, to find what is blocking your weight.",
  // Ad traffic only. Indexing it would put it in competition with the main site.
  robots: { index: false, follow: false },
};


// Mirrors the video ad (17-Sep): she was promised a Root Cause Map, her
// report read, and what the next 90 days should look like.
// 6-Dec-2026 (phase 2): three short ticks under the booking steps, no longer
// a section of their own. Cut from each: ": your biggest fat-loss blocker, in
// plain words" and ": TSH, T3, T4, and antibodies if you have them".
const GET = [
  "Your blood report, gone through with you in plain words",
  "Your Root Cause Map",
  "What your next 90 days should look like",
] as const;

// The steps she actually goes through (5-Dec-2026, Impeccable critique F2).
// They used to read "intake form / slot / we talk", so the WhatsApp number the
// quiz asks for came as a surprise. If the quiz flow changes, change these too.
// 9-Dec-2026 (WP-A5): the number of taps is the quiz's own question count
// (QUESTION_COUNT), no longer a "12" typed here.
const STEPS = [
  { h: `Answer ${QUESTION_COUNT} quick taps`, p: "I read them before we speak." },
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
// 7-Dec-2026 (Aakash order, owner approved): six lines. The three above stay
// word for word; three more in the voice of a busy working woman 35+, the
// audience the hero pill now names. Each describes her day, never a
// diagnosis.
const FOR_YOU = [
  "You are 35+, working long days, and the weight keeps creeping up",
  "Two years or more on the tablet, and the scale has not moved",
  "You eat less than everyone at home and still gain",
  "By evening you are too tired to train, and there is no time left anyway",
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
// never from a slots-left count or a deadline; lib/decode-landing.test.ts
// keeps that rule on the lists that remain. ONE stated limit is allowed
// (owner, 7-Dec-2026): the hero's "I take only 5 calls a week.", a marketing
// line by his decision. Cal.com stays uncapped and every booking is taken
// (owner, 7-Dec). Never a countdown, and in the hero only.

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
// 7-Dec-2026 (Aakash order, owner approved): "Will you try to sell me
// something?" answers the fear a free call raises, straight after "Is it
// really free?". No price, on purpose.
// 7-Dec-2026 (later): ", read line by line," left the "Tried diets" answer to
// make room in the word budget for the week-4 promise and the 5-calls line.
// The page still says "line by line" three times.
// 9-Dec-2026 (WP-A4, LEG-03): it no longer says it at all. He goes through
// her report with her, in plain words, and tells her which tests are worth
// asking her doctor about. lib/decode-landing.test.ts holds the words.
// 9-Dec-2026 (WP-A8, LP-04): four questions women ask on the calls, straight
// after the two fixed ones: what it costs, online or gym, who sees her
// reports, whether her family can join. The words are the audit's, word for
// word. The cost answer is the ONE answer that may state a price, and it
// reads the figure from lib/offer.ts (never typed here); the test holds
// both. "Who sees my reports?" is a promise: it has to stay true to the
// privacy page and to what he really does with a report.
const FAQ = [
  { q: "Is it really free?", a: "Yes. No card, nothing to pay on the call. The 3-month coaching after it is paid." },
  {
    q: "Will you try to sell me something?",
    a: "If you are a good fit, at the end of the call I show you how my 3-month coaching works. If you are not, I tell you that honestly.",
  },
  {
    q: "What does the programme cost?",
    a: `The 3-month coaching is ${programmePrice()}, or two parts. The call is free, and you decide after it. There is no pressure on the call.`,
  },
  {
    q: "Is it online? Do I need a gym?",
    a: "Everything is online, from home. Calls are on Google Meet. Your plan is built around your kitchen and 30 to 40 minutes a day.",
  },
  {
    q: "Who sees my reports?",
    a: "Only me. I use them to prepare your call and your plan. I never share them, and I delete them if you do not join. You can ask me to delete them at any time.",
  },
  {
    q: "Can my husband or family join the call?",
    a: "Yes, please. If they are part of the decision, have them join the last 15 minutes. It saves you a second call.",
  },
  {
    q: "Tried diets and dietitians before. What is different?",
    a: "Most plans start with your plate. I start with your blood report before we change anything.",
  },
  {
    q: "What happens on the call?",
    a: "You talk to me, not an assistant or a sales team, for 60 minutes. I go through your report with you, in plain words, and you leave with your Root Cause Map.",
  },
  {
    q: "No blood report yet?",
    a: "Answer the questions anyway. On the call I tell you which tests are worth asking your doctor about.",
  },
  {
    q: "What about thyroid medicine?",
    a: "Keep taking it as your doctor prescribed. I never change a dose; the coaching works alongside it.",
  },
  { q: "I work long hours. Will this fit?", a: "Yes. 30 to 40 minutes of training, and your family's food." },
] as const;

// THE PRICE LINE, above the last button only. Built and deliberately left OFF
// from Sep-2026 (the quiz gates first needed two clean weeks).
//
// ON since WP-A8 as EXPERIMENT E3 (LP-04): does a price line on the page
// remove non-buyers without losing buyers? The line reads its figure from
// lib/offer.ts. A price on the page is allowed; it never goes into an ad or
// into the page's metadata description.
//   DATE ON ...... not live yet. This was built on 9-Dec-2026, ahead of its
//                  merge. The clock starts the day the line is live, ads are
//                  funded, and the first-screen changes (WP-A2, WP-A5) have
//                  been live for a few days. Write that date here.
//   METRIC ....... cost per HELD call; second, the share of calls where
//                  budget is the objection.
//   READ ......... 4 weeks on, against the 4 weeks before. A before-and-after
//                  read on small numbers, not a split test. No other page
//                  change in those four weeks.
//   STOP RULE .... if bookings fall by more than 40% and held calls do not
//                  rise, remove the line.
// To end the test: set this back to false (one line).
const SHOW_PROGRAMME_PRICE = true;

/**
 * WHY MY METHOD WORKS (7-Dec-2026, Aakash order, owner approved). The old
 * "The problem" band and "The method" band are one band now: the diet loop,
 * the handed-vs-instead cards, then the way out, Thyroid L.E.A.N. The
 * problem's title was "Normal fat loss and thyroid fat loss are not the same
 * thing"; the method's was "The Thyroid L.E.A.N. method", which is now the
 * band's small h3 over LeanMethod. One h2 for the band (method-heading).
 *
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
  "Your blood report, gone through with you first",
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
//
// 9-Dec-2026 (WP-A5, LP-02): the label says what the tap does. It read "Book
// my 1-1 Thyroid Consultation" and opened a quiz, not a calendar. The line
// under it read "Free · 60-min call · 100+ thyroid women coached"; it now
// says what happens next: the taps, then her call time. The number is the
// quiz's own question count (QUESTION_COUNT), so it follows the quiz. That
// the call is free is still said in the FAQ's first answer, and the 100+
// count in the coach section.
function BookButton() {
  return (
    <div className="book-block">
      <a href="/decode/quiz" className="cta-button cta-pill">
        Find what is blocking my weight
        <Arrow />
      </a>
      <p className="cta-cost">
        <span className="cta-sub">{QUESTION_COUNT} quick taps, then pick your call time</span>
      </p>
    </div>
  );
}

// THE BUTTON QUOTE WENT on 7-Dec-2026. ButtonQuote set Kavitha N.'s first two
// sentences (from HashimotoProof's data) under the steps' Book button. The
// Hashimoto band now prints her words and Divya M.'s in full, a little
// higher up the page, so the quote under the button only repeated them.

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
      {/* Left-aligned copy since 6-Dec-2026 (phase 2): pill, headline,
          the written promise (short form), how he works, button, the 5-calls
          line and trust line read down one left edge. The one-tap start and the video stay panels.

          7-Dec-2026 (Aakash order, owner approved): who it is for in a red
          pill, a headline that names the method, the video straight under
          the copy, then the button. The grey qualifier this pill replaced
          read "For working Indian women 28+ who are doing everything right
          and still feel stuck"; its second half now opens the line under
          the guarantee. The pill names her situation, never a condition. */}
      <section className="decode-hero">
        <div className="decode-hero__inner container-default">
          <p className="hero-for">For busy working women 35+</p>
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
            {/* ONE red phrase in the headline, as since 6-Dec-2026: the
                method's name is set in ink (7-Dec-2026), so the section
                system's one-key-word rule holds here too.

                8-Dec-2026 (WP-A2, LEG-01): the headline promises his work,
                what he finds and the plan he builds, and carries no kilogram
                figure, so it lines up with Terms 15.2. The red phrase moved
                from the figure to "what is blocking it". From 7-Dec until
                then it read "I'll help you lose 10+ kg and get your energy
                back in 90 days with my Thyroid L.E.A.N. Method". One headline
                ships: the old one is not kept as a variant. "90-day" is
                kept on one line: a wide screen broke it after the hyphen. */}
            Thyroid weight stuck? I&rsquo;ll find <span className="decode-gold">what is blocking it</span> and build your <span className="whitespace-nowrap">90-day</span> plan with my Thyroid L.E.A.N.&nbsp;Method.
          </h1>

          {/* THE PROOF SENTENCE GOES HERE, directly under the headline, and
              is NOT on the page yet (8-Dec-2026, WP-A2). It states the range
              of kilos his clients lost in 90 days, then that results differ
              from woman to woman. The two figures are the owner's, from his
              client records; nobody else fills them in and no placeholder
              ships. The exact sentence and its place (between this headline
              and the promise line) are pinned in lib/decode-landing.test.ts,
              beside a todo that says what to change when it goes in. Client
              results stay proof, never the promise. Do not give it the class
              hero-proof: that one is the stat tiles' (premium/hero-media.css). */}

          {/* THE WRITTEN PROMISE, SHORT FORM (WP-A11, OFF-02). One promise,
              the same on this page, in the Terms of Service v1.1 (clause
              15.4, lib/legal/terms-v1-1.ts) and on the after-call summary.
              The words are not typed here: they come from
              lib/legal/promise.ts, so the three cannot drift. The short form
              says nothing the full promise does not. It promises more
              coaching, which is his to give, on a condition she controls;
              it does not promise a result (Terms 15.2 stands in v1.1). The
              figure and the weeks in it are the condition of that remedy,
              not a result promised: the COMPLIANCE FLOOR at the top of this
              file still governs every other line of the hero.

              History of this line. Until 7-Dec-2026: "Or I'll keep coaching
              you free until you get there.", which promised an outcome. From
              7-Dec-2026 (owner approved) until WP-A11: "Follow the plan, and
              if your weight hasn't moved by week 4, I rebuild it with you at
              no extra cost.", a promise that was on this page and nowhere in
              the Terms. Same element and style throughout; the class keeps
              its old name so the order test and premium/page.css still find
              it. */}
          <p className="hero-guarantee mt-4 text-[length:var(--fs-base)] leading-[var(--lh-tight)] md:text-[length:var(--fs-lg)]">
            {PROMISE_SHORT}
          </p>

          {/* 8-Dec-2026 (WP-A2, OFF-04): three true sentences about how he
              works. They replaced "L.E.A.N. works on 4 things: Labs Decoded,
              Eat for Hormones, Activate Metabolism and Nourish Recovery."
              (7-Dec-2026); the four names are still on the page, in the
              method block (LeanMethod). Set as one paragraph on purpose: on
              a 390px phone it is three lines, the same height as the line
              it replaced, so the video and the button do not move down for
              it. One sentence to a line costs one more line (28px). */}
          <p className="hero-sub mb-0 mt-3 text-[length:var(--fs-base)] leading-[var(--lh-body)] text-[var(--t2)]">
            Thyroid only. I coach you myself, every week. I work alongside your doctor and never touch your medicine.
          </p>

          {/* THE META QUALIFIER WAS REMOVED HERE ON 08-NOV-2026, on the owner's
              explicit instruction, after he was shown this rule and the risk and
              chose it anyway. The rule has not changed and is kept here because a
              reason that leaves with the line it explains is a reason nobody can
              find later:

                Meta's Health and Wellness standard prohibits promises of a
                specific outcome within a set timeframe "without disclaimers or
                qualifiers". The h1 that stood above until 8-Dec-2026 was
                exactly such a promise — "10+ kg
                … In 90 Days", the owner's decision of 23-Sep. The line that
                sat here, "Individual results vary with your starting point,
                consistency and medical history", is what kept it inside the
                rule. It belonged directly under the claim, visible, never in a
                footer.

              8-DEC-2026 (WP-A2): the kilogram figure left the headline, so
              the headline no longer needs this line. The rule below still
              stands for any later headline, and lib/decode-landing.test.ts
              now holds it: a kilogram figure in the hero without "Results
              differ from person to person. This is coaching, not medical
              treatment." directly under it fails the suite.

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

              The 22-Sep answer was: proof before the ask, and the video BELOW
              the button so it could not push the CTA down the page.

              7-DEC-2026, REVERSED ON PURPOSE (owner approved Aakash Varma's
              order): the video sits straight under the copy, the button under
              the video, then the one-tap start and the stat tiles. The video
              is now the thing to look at on the first screen, which answers
              the same Clarity finding a different way. The risk is the one
              above: the button falls below the first screen on a phone. If
              Clarity shows mobile drop-off rising again after this ships,
              this is the first thing to check. */}

          {/* The owner's own video: the 26-Nov-2026 cut that ends on the free
              session (the homepage keeps the original; see CUTS in
              HeroVideo). It runs 6:02, hence the label. Only its poster loads
              until she taps play (never autoplay), so it costs the page
              almost nothing. Was labelled "Why thyroid fat loss is different"
              until 7-Dec-2026. */}
          <div className="hero-video mx-auto w-full max-w-[560px] text-center">
            <p className="hero-video__label mb-3 text-[length:var(--fs-xs)] text-[var(--t1)]">
              Watch this before you book &middot; 6 min
            </p>
            <HeroVideo cut="decode" />
          </div>

          <div className="hero-cta">
            <BookButton />
            {/* FIVE CALLS A WEEK (owner's line, 7-Dec-2026). A marketing line
                only: Cal.com stays uncapped, every booking is taken. It
                sits under the cost line because that line ends on the call,
                and it reads straight into "I review your case" below, which is
                why there are only 5. Quiet on purpose (premium/page.css,
                .hero-calls): muted ink, no red, no motion. Hero only, not in
                BookButton, so the other buttons do not repeat it. */}
            <p className="hero-calls text-[length:var(--fs-xs)] leading-[var(--lh-tight)] text-[var(--t2)]">
              I take only 5 calls a week.
            </p>
            {/* ONE trust line under the button and the 5-calls line
                (6-Dec-2026, premium plan step 2). It merges two lines: "Every
                case is personally reviewed before the call." and "No card,
                nothing to pay. Come with your report and leave knowing your
                blocker."

                That second line replaced the refund line, this page's
                strongest risk-reversal sentence. With nothing to refund it was
                meaningless, so it was replaced rather than deleted: the promise
                it made was "you will not leave empty-handed", and that still
                stands (lib/decode-landing.test.ts holds the words). Do not
                reinstate the ₹299 wording while the call is free.

                6-Dec-2026 (copy cut): one sentence only. Since 7-Dec-2026 this
                is the page's only no-empty-handed line, and the test pins it
                here. The line that repeated it under "Three steps to your
                call" ("Even if we never work together, you leave with the
                answers.") went that day (owner): it told her the free call was
                all she needed, which gave away the reason to buy. */}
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

          {/* The stat tiles close the hero since 7-Dec-2026 (they sat above
              the button until then). The results still that followed the
              video (ResultsMarquee) went the same day: the results wall now
              comes straight after the hero. */}
          <HeroProofStrip claimsOnly countUp face={COACH_IMAGE} faces={HERO_FACES} premium />
        </div>
      </section>

      {/* BAND RHYTHM (6-Dec-2026, owner: "make it light"): one warm ground
          from top to bottom, cream and sand taking turns, one section (and
          its button) per band, so each section reads as one block. The
          vertical padding is the same for every section (premium/page.css).
          The section ORDER is the one lib/decode-landing.test.ts pins.
          7-Dec-2026 (Aakash order): the hero is cream, so the bands now run
          sand, cream, sand... from the results wall down to the last
          button. ClientStories paints its own cream, so it sits on cream. */}
      <div className="band-sand">
        {/* ── 2. Results: every woman's before/after and her messages ──── */}
        <CaseWall />
        <ButtonRow />
      </div>

      <div className="band-clinic">
        {/* ── 3. Video stories ─────────────────────────────────────────── */}
        <ClientStories />
        {/* Aakash repeats the button after every proof block (7-Dec check). */}
        <ButtonRow />
      </div>

      <div className="band-sand">
        {/* ── 4. Who it's for: right after the proof, while she is asking
            "is this me?" (6-Dec-2026 phase 2; six lines since 7-Dec). */}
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
        {/* ── 5. Why my method works: the diet loop, what she has been
            handed against what we do, then the way out (L.E.A.N.). One band
            since 7-Dec-2026; see WHY MY METHOD WORKS above COMPARE_OLD. */}
        <section className="px-4 md:px-6" aria-labelledby="method-heading">
          <div className="mx-auto w-full max-w-[960px]">
            {/* The one highlighted phrase is the ads' yellow, ink type. */}
            <SectionHead
              id="method-heading"
              label="Why my method works"
              sub={
                <>
                  A <span className="dp-hl">&ldquo;normal&rdquo; report</span> does not always explain why the weight is stuck.
                </>
              }
            >
              Why diets stop working with <span className="decode-gold">thyroid</span>, and what works instead
            </SectionHead>

            <StuckLoop />

            <div className="compare-grid" data-reveal>
              <ListCard title="What you have been handed" lines={COMPARE_OLD} good={false} />
              <span className="compare-vs">VS</span>
              <ListCard title="What we do instead" lines={COMPARE_NEW} good />
            </div>

            <h3 className="dp-subhead" data-reveal>
              The way out: the Thyroid L.E.A.N. method
            </h3>
            <LeanMethod />
          </div>
        </section>
      </div>

      <div className="band-sand">
        {/* ── 6. Your coach ────────────────────────────────────────────── */}
        <CoachIntro />
      </div>

      <div className="band-clinic">
        {/* ── 7. Hashimoto's: named stories, its own band since 7-Dec-2026
            (it shared the video band until then). */}
        <HashimotoProof premium />
      </div>

      <div className="band-sand">
        {/* ── 8. How it works, and what she leaves with ────────────────── */}
        {/* The sub line says what the call is: 60 minutes on Google Meet, at
            a time that suits her work day (owner, 7-Dec-2026; pinned in
            lib/decode-landing.test.ts). Until then it was the no-empty-handed
            promise, "Even if we never work together, you leave with the
            answers.", cut because it gave away the value of buying; that
            promise lives in the hero trust line now. "What you leave with"
            was a section of its own until 6-Dec-2026; it is three ticks in
            the same card now, under the steps that get her there. */}
        <section className="px-4 md:px-6" aria-labelledby="steps-heading">
          <div className="mx-auto w-full max-w-[640px]">
            <SectionHead
              id="steps-heading"
              label="How it works"
              sub="60 minutes on Google Meet, at a time that suits your work day."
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
            </div>
          </div>
        </section>
      </div>

      <div className="band-clinic">
        {/* ── 9. FAQ ───────────────────────────────────────────────────── */}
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

      {/* ── 10. Last button, on sand since 7-Dec-2026 so the bands keep
          taking turns after the new order (cream from 6-Dec, a wine band
          from 5-Dec, petrol from 27-Nov). The site's legal footer under it
          is cream, so the page's own end still reads as an edge. The same
          red pill as every other button on the page. */}
      <div className="band-sand">
        <section className="dp-close px-4 md:px-6" aria-labelledby="close-heading">
          <div className="mx-auto w-full max-w-[760px]">
            <SectionHead id="close-heading" label="Next step">
              Find your <span className="decode-gold">blocker</span>.
            </SectionHead>
            {/* Experiment E3 (WP-A8): the price line, ABOVE the last button
                since 9-Dec-2026. Until then it sat under the button and read
                "After the consultation, if the full 3-month programme is the
                right next step, it is [price]. Saying so now so nobody's time
                is wasted." The notes are at SHOW_PROGRAMME_PRICE. */}
            {SHOW_PROGRAMME_PRICE && (
              <p className="mx-auto mb-4 max-w-[var(--measure-caption)] text-center text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t3)]">
                The 3-month coaching is {programmePrice()}. The call is free.
              </p>
            )}
            <BookButton />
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
