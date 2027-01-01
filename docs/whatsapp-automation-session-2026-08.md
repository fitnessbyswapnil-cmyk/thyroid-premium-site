# WhatsApp automation build — session record, 17–19 Aug 2026

Everything in this file is the state of the funnel automation **after** PRs #117–#133.
It exists so a future session does not have to re-derive decisions, and does not
re-make mistakes that were already made and fixed here.

---

## 0. What this file does NOT cover — read this first

This document plus the repo covers the backend, the automation, and the reasoning
behind both. It does not cover everything about the business. Four things live
elsewhere, and a session working only from this file will have blind spots.

**The two handover documents — now IN this repo, read them.**
`docs/business-handover.md` and `docs/meta-ads-whatsapp-strategy.md` describe the
business model, the funnel from ad click to booked call, the tracking
architecture, the ad creative strategy, and the copy rules (no em dashes, no
"not X but Y", never invent client names or figures, "blocker" is proprietary
vocabulary).

They were originally PDFs handed to a session, and were subsequently **lost from
the owner's machine** — transcribed into markdown on 2026-08-19 from a session
that had read them in full, precisely so that cannot happen again. Treat them as
authoritative for the business and the funnel; treat THIS file as authoritative
wherever the two disagree about the automation, since the strategy doc's WhatsApp
section predates the rebuild and is explicitly marked superseded.

**PR #116 is OPEN and unmerged.** It adds a second, standalone 14-question quiz at
`/quiz` plus `/api/quiz` — 10 files, ~1,640 lines, on branch
`add-quiz-blocker-score-page`. It is fully built, typechecks, builds, and was
verified in-browser, but `app/quiz/` does NOT exist on `main` and nothing links to
it. The live quiz is the 7-question one at `/assessment`. Decide whether to merge
or close it; leaving a large open PR is a trap for the next session, which will
otherwise find two quiz implementations and not know which is real.

**Meta Ads Manager state is not in code.** Campaign objective (Leads), conversion
event (Schedule), budget, audience, the six creatives A1–A6, and the account
spending-limit warning all live in Ads Manager only.

**WhatsApp template contents are not in code.** The code knows template names and
how many body params each takes. The actual body copy and button URLs live in
WhatsApp Manager on WABA `976081968452524`. If a button URL is wrong, the fix is
there, not here.

---

## 1. The WhatsApp sequence as it now stands

Seven templates, six of them wired to code. All live on WABA `976081968452524`
("Heal Thyroid With Swapnil", +91 79784 60386).

| Trigger | Template | Timing | Fallback |
|---|---|---|---|
| Quiz unlock-gate submit | `welcome_lead_link` | instant | `welcome_lead` |
| Unpaid | `payment_reminder_link` | 5min–24h | `payment_reminder` |
| Still unpaid | `payment_reminder_day2` | 24h–72h | none, by design |
| Cashfree payment success | `booking_confirmation` | instant | — |
| Paid, unbooked | `booking_nudge_1h` | 1h–24h | `booking_confirmation` |
| Still unbooked | `booking_nudge_day3` | 72h–7d | none, by design |
| Call booked | `call_reminder_24h` | 24h before | none |
| Call booked | `call_reminder_1h` | 1h before | none |

`rebook_after_noshow` is **approved in Meta but deliberately NOT wired** — see §4.

`welcome_lead_link` takes THREE body params (name, score, top symptom).
`call_reminder_24h` takes TWO (name, session time in IST). Everything else takes one.
Sending the wrong count fails the whole message with error 132000.

The cron (`/api/cron/payment-reminder`) runs four jobs in one pass. It is polled
every 5 minutes by cron-job.org — **not** by Vercel Cron, which on the Hobby plan
caps at once per day. `vercel.json` still holds a daily run as a safety net.

**Messages to the owner himself (Dec 2026).** `lib/owner-alert.ts` and
`lib/owner-summary.ts` send one more template, `owner_alert_v1` (one body
param; Meta filed it as Marketing on 9-Dec), to ONE number only: the one in the
env var `OWNER_ALERT_PHONE`. Never to a lead. An alert carries a fixed reason,
her first name and a call time, never her words. Both sit behind the switches
"Owner alerts" and "Nightly summary" on the admin screen (`lib/send-modes.ts`:
`off | owner | on`), which start off. The nightly summary rides on the hourly
cron trigger (`/api/cron/owner-summary`); no trigger was added. It goes out on
`owner_alert_v1` too: a separate five-number summary template was never
submitted, because Meta would only take it as Marketing.

**Two more replies inside her open window (Dec 2026, BK-01 and WA-08).** Both
are plain replies, never templates, sent only after her own message, and both
live in `lib/confirm-reply.ts` inside the `WA_TEMPLATES_V3` block of the
WhatsApp webhook. Each has a switch on the admin screen that starts on "Only
me" (`lib/send-modes.ts`: `confirm_text`, `partner_ask`).
- `confirm_text`: the booked page's "Confirm on WhatsApp" button pre-types a
  sentence (`lib/business-whatsapp.ts`). A typed message that still contains
  "Confirming I will be there." now gets the same reply as a "Confirm my call"
  tap, with the same once-per-message claim and the same story rule. The owner
  alert for a lead's reply skips that sentence.
- `partner_ask`: when she books, `lib/booking-state.ts` reads "Decision Maker"
  on her Leads row and, for a shared decider whose partner is not already
  joining, stores one marker row in D1 `booking_claims` (kind
  `decides_shared`, the booking uid only). After the reply to her first
  Confirm, that marker earns ONE question with two buttons, once per booking
  (kind `partner_ask`). Her tap (`partner_yes` / `partner_no`) writes yes or no
  into the one "Partner On Call" cell on her row, found by header
  (`lib/partner-ask.ts`), and gets one line back. The Today badge reads that
  column already. Neither reply adds a Meta event or a cron job.

**Four show-up messages around a booked call (Dec 2026, WA-02, BK-03, WA-09).**
Four new templates to a lead, each with its own switch on the admin screen
(`lib/send-modes.ts`) that starts on "Only me". None goes until Meta has
approved its template: a refused template frees its claim, stops that stage for
the run and logs one line.

| Switch | Template | When | Parameters |
|---|---|---|---|
| `morning_of` | `call_morning_of_v1` | The poll, 08:30 to 10:00 IST on the day of her call, call two hours or more away, booking six hours or more old | first name, slot time; quick reply "Confirm my call" |
| `starting_10m` | `call_starting_10m_v1` | The poll, more than 4 and at most 15 minutes before the call, only with a Google Meet link | first name, Meet link |
| `waiting_nudge` | `call_waiting_v1` | His tap "She has not joined" on Today, from the slot's start to 30 minutes after | first name, Meet link; quick replies "Joining in 5 minutes", "I need a new time" |
| `noshow_rebook` | `noshow_rebook_v1` | The poll, 2 to 24 hours after the slot of a call he marked "No, no-show", 09:00 to 21:00 IST | first name; URL button ending in her lead id |

- The rules live in `lib/show-up.ts` (the three poll stages) and
  `lib/waiting-nudge.ts` (his tap, `POST /api/admin/waiting-nudge`, and her
  tap on its buttons in the WhatsApp webhook).
- Once per booking: a row in D1 `booking_claims` (uid = the Cal.com booking
  uid; kinds `morning_of`, `starting_10m`, `waiting`, `noshow_rebook`) is
  claimed BEFORE the send. No ledger, no send. A send Meta refuses frees the
  claim; an unknown outcome keeps it. Nothing is stamped in the Leads sheet.
- The poll makes no extra Cal.com call for these: it plans from the bookings
  it already read (`CalState.pollBookings`). All three poll stages ask the
  run's send budget (`takeSend`); `MAX_SENDS_PER_RUN` is unchanged. Order:
  10 minutes, 1 hour, morning-of, 24 hour, welcome, no-show, the rest.
- "No, no-show" on Today stores a row of kind `noshow_marked` whose `at` is
  the slot start (`app/api/admin/call-outcome`, after the response); "Yes"
  removes it. The index for that read is `migrations/0029`, which the worker
  also creates itself on first use.
- Two rules for the reminders that already existed: a booking under six hours
  old gets no 24-hour reminder yet, and a 1-hour reminder with under 20
  minutes left is dropped when the 10-minute message will carry the link.
- STOP: each template is treated as marketing by `lib/wa-optout.ts` until its
  name is added to `UTILITY_TEMPLATES`, which is done once WhatsApp Manager
  shows it approved as Utility. Either way a number that replied STOP gets
  none of the four.
- Her tap on "Joining in 5 minutes" alerts him (reason `joining_5m`); "I need
  a new time" alerts him and gets one free-form line with a link to pick a new
  time. Verified deliveries only, once per tapped message.
- `GET /api/cron/payment-reminder?dryRun=1&at=<ISO>` prints the plan for
  another moment. A live run ignores `at`. No Meta event, no cron trigger and
  no sheet column were added.

**The ₹199 call fee (29-Dec-2026). Valid once the call fee is live.**
The 60-minute call costs ₹199. She picks a time first, then pays on Cashfree. The path
is quiz, two filters, score with real call times, payment, call; the calendar
is the fallback when her time could not be booked. The
amount is `CALL_FEE` in `app/lib/pricing.ts`; the rules are in `lib/call-fee.ts`.

- **Two filters.** "Not right now" (money) and "Just exploring for now" (timing)
  see no pay button. "In a month or two" may pay and book. The score turns nobody
  away. Her newest finished quiz decides.
- **The gate.** `/session-booked` opens the calendar only for a paid or waived fee
  (`lib/fee-state.ts`). Bookings made before the fee stay valid.
- **Her picked time is booked on the fee she pays** (`lib/call-pick.ts`, D1
  `call_picks`). The time goes with the order she pays, so an older one is never
  booked. Cal.com is asked once. Without an answer in 12 seconds nobody knows, and
  the page does not show the calendar: her booking is looked for in Cal.com's list
  and in `/api/cal-webhook`'s bookings, by her page and by the five-minute job.
  After 30 seconds she reads that her time is confirmed on WhatsApp, and he has
  the card "Paid, booking not confirmed". The calendar opens when Cal.com says no,
  or when its list, read 10 minutes later, does not hold the booking.
- **One fee covers one call** and is valid for 30 days. A cancel 12 hours or more
  before the call keeps it for one more booking. A later cancel, a second cancel
  or a no-show uses it. When he cancels or misses the call it stays valid and the
  desk offers a refund. A cancel after the call has started changes nothing: for a
  call he missed there is "I missed this call".
- **An expired fee is his to decide.** A new booking does not use it until he
  gives it 30 more days.
- **A booking waits up to an hour for a payment that is still on its way**, so its
  `Schedule` is decided once, by the five-minute job.
- **Where it is kept.** D1 `call_fees` and `call_fee_bookings`, order id
  `fee_<leadId>_<ms>`. Never in Paid, Paid Amount, Paid At, Payment Ref or Status,
  and never in revenue.

| Message | When | Switch |
|---|---|---|
| `call_fee_received_v1` (Utility), button "Pick my time" to `/session-booked?leadId={{1}}` | Paid, no time picked: 10 minutes after the payment, and the next morning at 10. Not once she has said that no time suits her | `fee_received_template_approved` |
| `call_nudge_day1_v1`, `call_nudge_day3_v1` (Marketing) | Quiz done, nothing paid, no call booked: from 20 hours after the quiz, and from day 3 to day 10. Never to a woman with a call fee | `call_nudge_templates_approved` |
| Her own payment link, plain text (`lib/pay-link-reply.ts`) | She writes "Please send me my payment link for the 60-minute call (₹199). Ref: <leadId>" | none: she wrote first |

- Both switches start off. He turns each on after Meta approves its templates.
  Off: nothing goes and nothing is stamped.
- The two call nudges replace `free_booking_nudge_v2` and
  `free_booking_nudge_day3_v2`, at the same times, never both within 24 hours.
  Their button "Pick a time" opens `/decode/quiz?leadId={{1}}`, her result page.
- **Desk cards** (`FEE_CARD_KINDS`): booking not confirmed, paid twice, no time suits her, refund offer,
  fee past 30 days, paid but no time picked, late cancel, call moved twice, and a
  booking with no fee. "Let her book without the fee" waives it for one woman.

**The cancel button and photo replies (29-Dec-2026).**
`booking_cancelled_v3` is written in `docs/templates`, for the owner to submit. Its
switch on the admin screen (`lib/automation-flags.ts`) starts off, and he turns it
on after Meta approves the template.

| Switch | Template | Off | On |
|---|---|---|---|
| "Cancel message with our own page" (`cancel_page_template_approved`) | `booking_cancelled_v3` (Utility) | `booking_cancelled_v2` goes | v3 goes when her lead id is known, else v2 |

- Its button "Pick a new time" opens `/session-booked?leadId={{1}}`, with her lead
  id put in at send time.
- `booking_cancelled_v3` has v2's two parameters and its body with one line
  reworded. If Meta refuses that template, a paused one too, v2 goes, then the
  free-form text.
- A photo or PDF she sends is sorted first (`lib/photo-kind.ts`). Her report gets
  the "I have your report now" reply. A payment, or a file we cannot place, gets
  only "Got it, I will check this." One such reply a day, whichever it is.
  With no words on it, a photo counts as her report only when she answered yes
  to the report question for a call that is still ahead.
- `lib/free-call-templates.test.ts` holds the template documents to the code.

---

## 2. Decisions already made — do not re-litigate without new information

**Cashfree hosted forms are the programme payment path** (owner decision,
20-Dec-2026; this replaces the earlier decision against them). He makes one form
per programme price, and one for the ₹2,000 token, and saves each link on the
desk (`lib/payment-links.ts`, D1 `settings`, keys `paylink:<amount>`). The token
is not a price: it is kept apart from the price tiers. Saving a form's link reads
the form's page once and refuses a form that does not exist or that charges
another amount.

A payment made on a form is recorded through the gateway webhook: Cashfree sends
`PAYMENT_SUCCESS_WEBHOOK` with an order id `CFPay_…` and the form's id in
`order_tags.cf_form_id`, `lib/cashfree-payload.ts` reads it as source `ORDER`, and
`/api/cashfree-webhook` writes it to her Leads row and the D1 payments ledger.
Real form payments confirm it. Cashfree also sends a separate
`PAYMENT_FORM_ORDER_WEBHOOK` copy, which is skipped; nothing is lost. A `CFPay_…`
reference carries no lead id (only `thyroid_<leadId>_<timestamp>` and the call fee's
`fee_<leadId>_<ms>` do), so her row is found by her phone, then her email. Nothing goes to her WhatsApp from that
webhook. Since 25-Dec-2026 it sends Meta one Purchase for a payment of ₹10,000 or
more when exactly one woman matches; otherwise a card waits on the desk
(`docs/tracking-cutover-plan.md` §1.3).

**Every stage handoff must pass through our own domain first.** WhatsApp buttons
point at `/complete-payment?leadId={{1}}` and `/session-booked?leadId={{1}}`, never
at `payments.cashfree.com` or `cal.com` directly. That is what keeps `leadId`
attached across the handoff. Identity then resolves in three layers
(`lib/lead-sheet.ts::findLeadRowNumber`): leadId, then phone last-10, then email.

**Ads optimise for `Schedule`, not `Lead`.** Once the call fee is live
(29-Dec-2026) a Schedule is the first booking on a paid ₹199 fee; the fee itself
sends nothing to Meta (`docs/tracking-cutover-plan.md` §1.3). An earlier attempt at Lead produced
form-fillers who never paid. At the time of writing the account produces 3–4
schedules/day on ₹3,000/day. An earlier recommendation in this session to switch
back to Lead was **wrong** — it was based on `alreadyBooked: 5` read from the Leads
sheet, which badly undercounts because the Make.com Cal.com→Sheets scenario drops
most write-backs. Trust Cal.com for booking counts, not the sheet.

**Reminder dedup is per-row for REMINDED, cross-row for PAID.** Owner decision,
2026-08-18. A phone reminded on one row no longer blocks a different row, so a
genuine retake earns its own reminder. A phone that PAID on any row still settles
every row she owns. Accepted trade-off: a woman who retakes the quiz twice across
two different 5-minute polls can be messaged twice.

**Budget and decisionMaker never touch the Thyroid Score.** `computeParts()` reads
only symptoms, tried, duration, diagnosis, medication. Two women with identical
symptoms must see identical scores regardless of what they can pay.

**Added 30-Nov-2026 (webhook hardening).**
- *STOP is honoured.* An inbound message that is only a stop phrase (STOP,
  unsubscribe, Meta's "Stop promotions" button, "band karo"...) puts her number's
  hash in D1 `wa_optout` (`lib/wa-optout.ts`), only from a trusted request (a
  POST that failed the signature check in report mode is stored but never
  recorded as an opt-out). No reply is sent. Every automated
  sender skips her: the free nudges, the welcome, broadcasts and marketing
  templates from send-template always; the booking confirmation and the call
  reminders too while `OPTED_OUT_GETS_BOOKING_MESSAGES` is false (an owner
  decision). His inbox replies are never blocked. The match is on the WHOLE
  message, so "I can't stop eating" is not an opt-out.
- *Every delivery status is kept* in D1 `wa_status` (`lib/wa-status.ts`), one
  row per wamid, moving only forward. Failures are still mirrored into the
  Messages tab. #131049 (Meta's marketing frequency cap) is counted per template
  on Today and `/api/admin/whatsapp-status`, and is never retried.
- *After a #131049, no marketing template to that number for 24 hours*
  (Dec 2026, WA-10; `lib/wa-cap.ts`, the rule is `holdForCap` in
  `lib/wa-delivery.ts`). The poll reads who was capped once per run that has
  a marketing candidate and leaves those women out of the two free nudges and
  a welcome that has no score to send: not sent, not stamped, nothing taken
  from the send budget, so a later run picks them up. The quiz result's
  marketing fallbacks, `/api/admin/send-template` and `/api/admin/broadcast`
  ask the same question (409 `capped_24h` on his click). A Utility template
  is never held: the confirmation, both call reminders and her result go as
  before. If the list cannot be read, nobody is held. The run summary and the
  dry run count the holds as `heldForCap`.
- *Meta's template category notice reaches him* (Dec 2026, WA-10;
  `lib/wa-template-category.ts`, `lib/wa-template-moves.ts`). The webhook
  also takes the field `template_category_update` (subscribe to it in the Meta
  app, beside `messages`). A trusted notice stores one `settings` row
  `tplcat:<template>` and, while the "Owner alerts" switch is on, sends one
  `owner_alert_v1` to `OWNER_ALERT_PHONE`: "Meta moved template … to …".
  Today shows a line until the code's list agrees with Meta (when they
  already agree, for 14 days). `UTILITY_TEMPLATES` is
  never changed at run time: a template Meta moved to Marketing comes off the
  list in the next pull request. Do not appeal, and do not resubmit it under
  a new name.
- *The webhook checks Meta's signature* when `WHATSAPP_APP_SECRET` is set
  (`lib/wa-signature.ts`), over the raw body; unset, it answers 503 and
  processes nothing (`lib/webhook-gate.ts`), as the Cal.com, Fathom and
  Cashfree webhooks do for their own secrets.
- *One failed Sheets append no longer loses the rest of a batch*
  (`lib/wa-webhook.ts`), and logs carry the last four digits and the message
  type only.

---

## 3. Bugs found and fixed — the failure modes worth remembering

**Un-awaited work dies when the serverless invocation freezes.** `/api/quiz-lead`
fired `sendWelcomeLead()` as a bare promise after returning the response, so the
WhatsApp send frequently never completed — and logged nothing, because the whole
execution context was gone. Now wrapped in `after()` from `next/server`. Any new
post-response side effect must do the same.

**Error 132001 means two different things.** Meta returns it for both "no such
template" and "template exists but not in this language". WhatsApp Manager stores
"English" as `en`, `en_US` or `en_GB` depending on how it was picked.
`sendTryingLanguages()` tries the configured default, then `en`, `en_US`, `en_GB`.
Plain `en` is listed explicitly — if `WHATSAPP_TEMPLATE_LANG` is ever set to a
variant, `en` would otherwise never be attempted and every send would silently
fall back to the older template.

**A hardcoded question index skipped the last quiz question.** The advance handler
had `qi === 5` as "last question". Adding a seventh made it render with a correct
"Q7 · 0 to go" counter and then discard the answer. Now derived from `QS.length`.
Anything indexed off the question list must be derived, never hardcoded.

**Budget scoring had been silently dead.** `SCORING.investment` in
`lib/lead-scoring.ts` is keyed on the label string. The quiz's old budget labels
matched none of its keys, so the strongest single buying signal (30 of 100 points)
scored 0 for every quiz lead. Fixed in #131 by matching the labels exactly. **If
you change a quiz option label, check whether a scoring map keys on it.**

**Vercel cron schedules are UTC only.** `"20 5 * * *"` was intended as 05:20 IST
and actually fired at 10:50 IST for months. Now `"50 23 * * *"`.

**A template was once created on the wrong WABA.** The portfolio contains four
similarly-named WhatsApp accounts. Always confirm name **and** WABA ID
`976081968452524` **and** phone before creating anything.

---

## 4. Open items

**`rebook_after_noshow` is approved but not wired.** The sheet has a `Showed`
column and no distinct no-show marker — `app/api/admin/mark` writes only `showed`.
An unmarked cell means "not marked yet" as often as "did not attend", so
automating it would tell women who attended that we missed each other. Needs an
explicit no-show field first.

**Bookings are not reaching the Leads sheet.** Cal.com produces 3–4 bookings/day;
the sheet showed one upcoming session. Consequences: call reminders cannot fire for
bookings the sheet does not know about, and `planBookingNudges` may send
"your call time is not picked yet" to someone who already booked. The durable fix
is to read bookings from the Cal.com API (`api.cal.com/v2/bookings`, the pattern
`app/api/admin/_lib.ts` already uses) rather than from sheet columns written by
Make.com.

**28 unreadable Session Dates.** `parseSheetTime` handles ISO, Sheets serials and
locale strings; 28 rows match none. Those rows can never receive a call reminder.
Needs one real sample value to extend the parser.

**Purchase and InitiateCheckout duplicate in Events Manager.** Closed. Both
belonged to the ₹299 checkout, which was retired in Nov 2026, and the server
container was cancelled the same month. `InitiateCheckout` is no longer sent, and
`Purchase` is now the programme sale, with one server sender and no browser tag
(`docs/tracking-cutover-plan.md`).

**Account spending limit** on the Meta ad account throttles delivery. Long-standing.

---

## 5. Configuration that lives outside this repo

- **cron-job.org** — polls `/api/cron/payment-reminder` every 5 minutes with
  `Authorization: Bearer <CRON_SECRET>`. Free account. Its "Test Run" hits the LIVE
  endpoint and really sends; use `?dryRun=1` to inspect without sending.
- **Cal.com webhook** — `https://www.swapnilumbarkarfitness.in/api/cal-webhook`,
  trigger "Booking created" only, HMAC secret must equal `CAL_WEBHOOK_SECRET` on
  the worker. In Aug 2026 a second, disabled webhook pointed at a host that no longer
  exists (cancelled in Nov 2026). It does nothing.
- **Meta templates** — created in WhatsApp Manager. Category is Meta's call, not
  ours; `booking_nudge_day3` was submitted as Utility and reclassified to Marketing.
- **Vercel env vars** are write-only once marked Sensitive. `WHATSAPP_TOKEN` and
  `CAL_WEBHOOK_SECRET` cannot be read back — mint a new value rather than trying to
  recover the old one. A WhatsApp token is issued by Meta and cannot be invented.
- **`PRECALL_STORY_AUTOSEND`** (Worker secret, added 7-Dec-2026, OFF by default).
  When a woman with an upcoming call messages us, the webhook sends Kshama's
  story video once per booking, free-form inside her 24-hour window, never as a
  template (`lib/precall-story.ts`; once-only marker in D1 `booking_claims`, kind
  `precall_story`). Values: unset = off; `owner` = only his test identities;
  `on` = everyone with an upcoming call. Turn on with
  `npx wrangler secret put PRECALL_STORY_AUTOSEND`, off with
  `npx wrangler secret delete PRECALL_STORY_AUTOSEND`. Try `owner` first.
  The story itself (id, video link, size, words) is the one `PRECALL_STORY`
  block in `lib/precall-story.ts`.
- **`WA_TEMPLATES_V3`** (Worker secret, added 7-Dec-2026, OFF by default).
  Switches to the two Utility templates in
  `docs/whatsapp-templates-draft-2026-12-07.md` ("FINAL FOR SUBMISSION"):
  `booking_confirmed_free_v3` (first name + slot, quick replies "Confirm my
  call" / "I need to reschedule") instead of `booking_confirmed_free_v2`, and
  `call_reminder_1h_v2` (first name + time + her Google Meet link from Cal.com)
  instead of `call_reminder_1h`. Values: unset = today's templates, unchanged;
  `owner` = only his test identities (`lib/owner-filter`); `on` = everyone.
  No slot / no Meet link / Meta refusing the new name = today's template for
  that message. A "Confirm my call" tap is her reply, so it reaches the
  pre-call story (still gated by `PRECALL_STORY_AUTOSEND`); "I need to
  reschedule" gets one free-form reply with her Cal.com reschedule link
  (`cal.com/reschedule/<uid>`), or a line asking for a better time when
  Cal.com does not show her booking. Turn on **only after Meta approves both
  as Utility**: `npx wrangler secret put WA_TEMPLATES_V3` (type `owner`, test,
  then `on`); off with `npx wrangler secret delete WA_TEMPLATES_V3`. When
  approved, also add both names to `UTILITY_TEMPLATES` in `lib/wa-optout.ts`
  (until then the admin send-template tool treats them as marketing).
  Since 7-Dec-2026 the same switch also covers the message after a
  reschedule: Cal.com BOOKING_RESCHEDULED (a NEW booking uid) sends
  `booking_rescheduled_v1` (first name + new slot + Meet link, the same two
  quick replies) once per new uid (`booking_claims` kind `rescheduled`),
  never the confirmation and never Schedule. Until Meta approves it, the same
  words go as a free-form text, which arrives because she has just tapped
  "I need to reschedule" (her window is open).
  **Since 7-Dec-2026 (the booked-call flow, same switch):**
  - Every "Confirm my call" tap gets exactly one reply, tied to the right
    booking. The tap's `context.id` is the wamid of the message she tapped;
    `lib/wa-flow-state` `wa_message_map` holds wamid → booking uid + slot for
    the confirmation and the rescheduled message. First tap: the slot, the
    Meet link and the report question with three buttons (Yes, I will send
    it / No report yet / Only an old one), then the pre-call story. Later
    taps: "You are all set", and "Your call was moved" when she tapped a
    message about an older slot. No live booking: the booking link. Call
    within 30 min: the join line. Cal.com down: a safe line, no question.
  - The pre-call story for covered women goes only on the first Confirm tap
    or her first report, never on typed text, and once per lead in 30 days
    (`wa_flow_state.story_at`), so a reschedule chain gets it once.
  - Her answer is stored in `wa_flow_state` (hashed phone, the same key as
    `drive_files.phone_key`). A report file saved to Drive stamps
    `report_received_at` and gets "Got it, thank you" at most once a day.
  - Report reminders, at most two per booking: one free-form nudge 6 h after
    "yes"/"old" while her window is open and no report came, and the 24 h
    reminder `call_reminder_24h_v2` (report line, same two quick replies)
    unless her report is in or she said no. Until Meta approves v2 the cron
    falls back to `call_reminder_24h` in the same run.
  - A cancelled call (Cal.com BOOKING_CANCELLED that is not part of a
    reschedule) sends `booking_cancelled_v1` once per uid (static "Pick a
    new time" button), text fallback until approved. Never Schedule, never
    any Meta event.
  - The partner template no longer beats v3: when v3 covers her and her slot
    is readable, v3 goes.
  `booking_cancelled_v1` and `call_reminder_24h_v2` were approved as
  Utility on 7-Dec-2026 and are on `UTILITY_TEMPLATES`, as is
  `booking_rescheduled_v1` (approved as Utility the same day).
- **STOP** (since 7-Dec-2026): a newly recorded opt-out gets one reply,
  "Done ✅ You will not get any more messages from us.", once per number.
- **Her report and her score stay with us** (9-Dec-2026, WA-06). Three small
  things, all in code:
  - `ReportReceived` to Meta is GONE: first switched off (the constant
    `REPORT_RECEIVED_TO_META`), then the sender itself was removed from
    `lib/wa-webhook.ts`, the webhook route and `/api/admin/capi-test`, so
    there is no switch left to turn. A report photo or PDF is still stored,
    saved to her Drive folder and answered exactly as before
    (`lib/wa-webhook.test.ts` holds that). Do not bring the event back, and
    never send anything to Meta to make up for the past.
  - The Cal.com embed on `/session-booked` no longer carries a quiz score.
    Its metadata is the lead id, the order id, fbc, fbp and visitor_id, and a
    test in `lib/cal-metadata.test.ts` holds that list. The ideal-client badge
    never needed it: `/api/cal-webhook` reads her Leads row.
  - The first Confirm reply (`firstTapText` in `lib/confirm-reply.ts`) ends
    with "I may use a private AI tool to read the numbers."

---

## 6. Verification commands

Dry run — inspects all four cron jobs, sends nothing:

```
curl -s "https://www.swapnilumbarkarfitness.in/api/cron/payment-reminder?dryRun=1" \
  -H "Authorization: Bearer $CRON_SECRET"
```

`wouldUseTemplate` on each candidate reports which template would actually go out;
a `(fallback)` value means the newer template is not resolving. `callReminderSkipped
.h24.unparseableTime` above 0 means the Session Date format has drifted.

After any commit, the standing check from `AGENTS.md`:

```
git diff --stat origin/main -- app/booking-confirmed app/api/cal-webhook \
  app/api/events middleware.ts app/lib/pricing.ts app/api/create-cashfree-order
```

`app/api/create-cashfree-order` was touched once in this session, deliberately and
narrowly, to set `IS_TEST_MODE = false` after QA. It is the only switch that
changes what a customer is charged. `SESSION_PRICE` remains 299.
