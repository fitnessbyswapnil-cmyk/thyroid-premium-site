# /decode redesign plan (4-Dec-2026)

**Status, 5-Dec-2026:** the owner chose the colour scheme below and limited the
first pass to colours and words ("dont cut media or quiz length or anything
else, u can modify text only"). Shipped that way. The structure changes in
"New page", the quiz reorder, the Besley font and the VSL re-encode are NOT
approved and were not built. The qualifier under the hero claim was left out
because the owner removed it deliberately on 08-Nov; it waits on his answer.

Goal: more free consultation bookings from Meta ads. The page should look like the ad
she just tapped, borrow Fitelo's premium structure, and carry far less text.

## Evidence it is built on

- Traffic: 100% of ad clicks come from the Facebook/Instagram mobile app (Windsor, 4-Dec).
  The owner's brief adds: 45% of mobile visitors leave before scrolling 10% of the page.
- Funnel, 4-Dec (one day only, rough): 53 clicks → 40 landing views (75%) →
  23 quiz starts (58%) → **5 leads (22% of starts)** → 1–2 bookings.
  90 days: 101 leads, 41 booked (41%).
- **Biggest leak: the 12-question quiz before the name/WhatsApp gate.** Per-question
  drop is not measured yet (`decode_quiz_answer` stays in GTM).
- Page today: ~1,240 visible words, ~20 phone screens, 6 identical CTAs + sticky bar,
  petrol/ivory "clinic" skin (Newsreader + Inter). The ads are cream/red/green/yellow
  (Poppins + Caveat), so the click lands on what looks like a different brand.

## Design system (replaces the 26-Nov petrol skin, scoped to /decode + quiz)

| Token | Hex | Source | Use |
|---|---|---|---|
| Cream | #FBF7F0 | ad background | page ground |
| Sand | #F3EEDD | Fitelo | alternate bands, stat tiles |
| White | #FFFFFF | | cards |
| Ink | #22090F | Fitelo | headings, body |
| Muted | #5B4E48 | Fitelo | secondary text (7.5:1 on cream) |
| Wine | #4F0716 | Fitelo hero | proof band, final band |
| Action red | #B01030 | ad red | CTA pill (white text 7.1:1), 1–2 key words per heading |
| Green | #1B7F52 | ad green | ticks, "−12 kg" chips (4.7:1) |
| Marker | #FFD75E | ad highlight | one highlighted phrase per screen, max |

- Fonts: headings **Besley 500** (Fitelo's serif, OFL, self-host via next/font/local),
  body **Inter** (already loaded; close to Fitelo's Zalando Sans), **Caveat** only for one
  hand-circled word (both the ads and Fitelo do this). Drop Newsreader.
- Spacing: 20px phone gutters, 64px section rhythm on phone / 88px desktop (Fitelo),
  24px card radius, pill buttons (999px) 52px tall, content max 640px, wide max 1200px.
- Coral #FF4739 (Fitelo's CTA) is NOT used: white on it is ~3.2:1 and it does not match the ads.

## New page, phone, top to bottom (target ≤350 visible words, ≤8 screens)

1. **Hero (first screen, matches the ad):** small pill; H1 ≤8 words echoing the winning ad
   ("Lose 8–10 kg in 3 months. No crash diets." with "8–10 kg" in red) and
   "Individual results vary" right under it; coach photo + 3 client faces + "100+ women coached";
   one red pill CTA. Nothing else above the fold.
2. **Proof, not promises:** 3 sand stat tiles, real numbers only (100+ coached, 5 years thyroid-only,
   4 certifications).
3. **Real results:** the 4 transformation cards in ONE horizontal swipe row (was stacked,
   ~1,900px), green kg chip, qualifier line under the row.
4. **In their own words:** the 3 video stories as 9:16 tiles in a swipe row, play on tap.
5. **How it works:** 3 cards. Step 1 holds the live one-tap first question (moved out of the hero),
   step 2 pick a time, step 3 the 60-min call. Sets honest expectations before the quiz.
6. **Meet Swapnil:** photo, 2 lines, badges ACE · INFS · AIHM · AHA BLS.
7. **What they sent afterwards:** 3 WhatsApp screenshots in a swipe row.
8. **FAQ:** 4 collapsed items; Hashimoto's becomes one FAQ answer (was a 207-word section).
9. **Wine band:** "Find your blocker." + CTA.
- Sticky bar: slim (≈56px) red pill, appears after the hero.
- Cut or merge: results marquee (duplicate), compare columns (keep 3 side-by-side pairs max or cut),
  method pillars, "what you leave with" (merge into step 3), why now, who-this-is-for (3 ticks max),
  duplicate quotes.

## Quiz (the biggest leak)

- Phase 0, first: send each answer step to Clarity (`clarity('set', 'quiz_step', n)` or an event)
  so per-question drop is visible. Code-side only, no GTM/Meta change.
- Ask ≤6 questions before the gate (stuck how long, what happens, age, kg goal, report, when to start),
  then name + WhatsApp, then the qualifying ones (city, profession, paid before, budget,
  who decides, diagnosis) as "help Swapnil prepare your call". Question ids and option labels
  stay identical (they are scoring weights); only order changes. Check QualifiedSchedule scoring
  still has its inputs.
- Same palette as the page.

## Compliance fixes bundled in

- H1 kg + time claim gets its qualifier back, adjacent.
- FOR_YOU "You have been diagnosed hypothyroid…" and the "If you have Hashimoto's" heading
  address the reader's condition: rewrite as situations or client descriptions.
- HashimotoProof contrast bug (#ffc91e / #ff8a8a on ivory, ~1.5:1).
- Em dashes and "— " eyebrow prefix removed (handover §9).

## Speed

- VSL is a 98.5 MB single MP4: compress to a ≤15 MB 720p cut on R2 (new file name, see
  VSL hosting memory) and keep it poster-only until tap, below the hero.
- Remove the infinite marquee and blur reveals; Caveat loads only if used above the fold.

## Must not break

- Events: page_view, decode_quiz_start/answer, decode_gate_submitted, lead pair, QuizComplete,
  schedule_* , Schedule/QualifiedSchedule (cal-webhook, guarded), Clarity funnel_stage/lead_tier,
  HeroVideo cut="decode" events.
- DOM: `.cta-button`, `.cta-sticky`, `[data-reveal]`, `decode-quiz-done`, form GET /decode/quiz
  `name="stuck"` with exact Q1 strings, `#quiz`, `#next-step`, gate ids, localStorage keys,
  resume link.
- Guarded paths untouched. `NEXT_PUBLIC_DIRECT_PIXEL` stays off. No price on the page.
- `lib/decode-landing.test.ts` locks section order, "never cut" proof, CTA label, word budget 700,
  etc. The redesign changes these tests in the SAME PR, with the owner's sign-off.

## Order and timing

1. Now: build on a branch, preview locally, nothing live (the creative test runs to 11-Dec).
2. 12-Dec: ship page + quiz in one PR (branch → PR → squash-merge; main auto-deploys).
3. After: per-ad top line via `?a=` URL tag for the 1–2 winning ads.
4. Judge 14 days after ship vs before: landing→quiz start (58%), quiz start→lead (22%, target 40%+),
   lead→booking (41%), cost per booking (₹502 historical, target under ₹400).
