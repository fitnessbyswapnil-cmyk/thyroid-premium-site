# "Not now" follow-up: handoff

Branch `feat/not-now-timing`, built on `2263f83`. **On hold until the tracking
work is live.** No PR yet. Do not merge until the owner writes "live kar do".
Delete this file before the merge.

## What is built

| Her answer | What happens |
|---|---|
| Money: "Not right now" (`nurture_money`) | Unchanged. Score only, no follow-up. |
| Timing: "In a month or two" / "Just exploring for now" (`nurture_timing`) | Day 7 to 10: one client story. Day 30 to 34: "Are you ready to start now?" with her link. |

- **They stop** on a booking, a payment, a STOP reply, the do-not-message list,
  or new answers on the day 30 link that open the calls or close them for money.
  If any of these cannot be read, nothing is sent in that run.
- **Day 30 link:** `/decode/quiz?again=1&leadId=…` asks only the money and timing
  questions. If she can pay and start within 30 days, she sees the call times. A
  lead closed by money never opens. `lib/decode-gate.ts` is not changed.
- **QualifiedLead:** if she now passes `lib/ideal-client`, sent once from the
  server as `qlead_<leadId>`. This path sends no Lead and no QuizComplete.
- **Switch:** `timing_followup`, on the desk as "Not ready yet: day 7 and day
  30". It starts at `owner`.
- **Templates:** `timing_story_day7_v1` and `timing_ready_day30_v1`. The owner
  approved both texts as written on 25-Dec-2026. **Not submitted to Meta.**

## Files

- New: `lib/timing-followup.ts` (who, when, sending), `lib/timing-reopen.ts` (the
  two answers), `lib/timing-followup.test.ts` (tests for both),
  `app/decode/AgainQuestions.tsx` (the two-question screen), and
  `docs/templates/timing_story_day7_v1.md`, `docs/templates/timing_ready_day30_v1.md`.
- Changed: `app/api/quiz-lead/route.ts` (new `PUT`; `POST` as before),
  `app/decode/DecodeQuiz.tsx`, `app/api/cron/payment-reminder/route.ts`,
  `lib/send-modes.ts`, `app/admin/AutomationToggles.tsx`,
  `lib/meta-custom-data.ts` (`qualifiedLeadCustomData`).
- Tests updated: `fbc`, `free-booking-nudge`, `lead-outbox`, `no-health-words`,
  `owner-test-routing`, `quiz-gate-consent`, `quiz-lead-write`, `send-modes`,
  `show-up-cap`, `thank-you`, `wa-optout` (all `lib/*.test.ts`).

## The 8 fixes from the review

1. The job runs in one poll per half hour, so a message Meta refuses cannot hold
   up the other automatic jobs.
2. A quiz the bot check could not verify counts as her latest one, but is never
   messaged.
3. "Already sent" is checked for every lead id, in groups of 80.
4. The limit of 3 per run is applied after the booked and already messaged women
   are taken out.
5. If the sheet saves her answers but the reply is lost, the row is read again,
   so QualifiedLead is still sent.
6. A phone where she reopened stays open, though `/api/lead-status` can answer up
   to a minute late.
7. If her row cannot be read, the day 30 link asks the two questions and shows no
   times.
8. A double tap on the first question cannot answer the second.

## State when put on hold

3,918 tests: 3,915 pass, 0 fail, 3 to-dos. Type check clean. Phone checks passed
at 390 px, and the main paths at 360 px. Worker: 3,070.52 KiB gzip.

## Steps left, once the owner says the tracking work is live

1. Rebase on `main`. Use the tracking branch's QualifiedLead functions and remove
   the copy here (`qualifiedLeadCustomData` in `lib/meta-custom-data.ts`).
   Clashes to expect: `app/api/quiz-lead/route.ts`, `app/decode/DecodeQuiz.tsx`,
   `lib/meta-custom-data.ts`.
2. Update two tests in `lib/timing-followup.test.ts`: the one that says a finished
   quiz never sends QualifiedLead, and the blank-city case, if the tracking work
   changes that rule in `lib/ideal-client.ts`.
3. Run all tests, the type check and the phone checks again. The worker must be
   **3,065 KiB or less**.
4. Open the PR. The switch stays at `owner`. Merge only on "live kar do".
5. After it is live: give the owner the steps to submit both templates. He
   submits them. Not before, because the day 30 link needs this code live.
