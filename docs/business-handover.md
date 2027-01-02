# Thyroid Premium Site — business handover

> **Provenance.** Transcribed 2026-08-19 from `thyroid-business-handover.pdf`
> (compiled 17 Aug 2026), which was supplied to a session and has since been lost
> from the owner's machine. Committed here so it cannot be lost again. If the
> original PDF resurfaces and disagrees with this file, the PDF wins, except in
> the parts updated since: §1 offer, §2, §3, §4, §5, §6, §7 and the button texts
> in §9.
>
> **Call fee, 29-Dec-2026.** The ₹199 call fee is described here as it works once
> it is live. Until then the call is free and she books without paying.
> Contains NO secret values — env vars are named, never valued.

System handover: business model, funnel, backend, tracking and working
conventions. swapnilumbarkarfitness.in · Next.js on Cloudflare Workers ·
repo `fitnessbyswapnil-cmyk/thyroid-premium-site`.

---

## 1. The business

A one-person online coaching practice for Indian women aged 30+ who have
hypothyroidism, are already on thyroid medication, and still cannot lose weight.
It is deliberately hyper-niched: the site targets the medicated-but-stuck woman,
not general fat loss.

| Item | Detail |
|---|---|
| Coach | Swapnil Umbarkar. ACE, INFS and AIHM certified. Instagram `@heal_thyroid_with_swapnil` |
| Front-end offer | Free Thyroid Score quiz at `/decode/quiz` |
| The call | Private 60-minute 1-on-1 thyroid consultation, ₹199, paid on Cashfree before she picks a time (once the call fee is live; written 29-Dec-2026). Separate from the coaching fee and not taken off it. History: ₹299 until autumn 2026, then free. |
| Paid offer | 3-month coaching from ₹20,000, in one payment or 2 parts. She hears the exact fee before she decides. Paid on a Cashfree hosted form. |
| Promise of the call | She leaves knowing her blocker. The ₹199 comes back in full if he cancels or misses the call, or if no available time suits her. It is not returned for a late cancel, a second cancel or a no-show (Terms v1.2, clause 5.6). |
| Method | Home page: T.H.Y.R.O.I.D. Lean Method, presented as 3 pillars: Fix the Root, Fuel the Body, Flow into Fitness. /decode (since 5-Dec-2026): the Thyroid L.E.A.N. Method, Labs Decoded · Eat for Hormones · Activate Metabolism · Nourish Recovery, as an ink-drawn monogram (app/decode/LeanMethod.tsx). Names only, never numbers or how-to: the owner does not want the programme given away on the page |
| Core promise | "Your weight isn't stuck. It's blocked." The tablet corrects TSH; it does not rebuild metabolism. |
| Proprietary word | **blocker** — used on the CTA, the quiz, the guarantee and the pillars. Keep it. |

### Editorial rule, enforced in code

`TransformationWall.tsx` documents a **women-only rule** for all on-page proof.
Several composites in `public/transformations` and `public/MoreThanFatLossSection`
are male clients and are excluded deliberately. Do not "helpfully" surface unused
images.

**Filenames are unreliable:** `nitin.png` is captioned "Meet Raghu". Always verify
by opening the image.

---

## 2. Stack and deployment

| Layer | Detail |
|---|---|
| Framework | Next.js App Router, TypeScript, Tailwind. Deps deliberately few: `@calcom/embed-react`, `framer-motion`, `googleapis`, `next`, `react` |
| Host | Cloudflare Workers since 11-Sep-2026 (worker `thyroid-funnel`; `AGENTS.md`, "Hosting and deploys"). Vercel is the rollback copy only. |
| Production branch | `main` |
| Cron | `CRON_ROUTES` in `custom-worker.js`: `journey` daily, `payment-reminder` every 5 minutes, `meta-retry` and `thyrowell-invites` every 15 minutes, `ads-refresh` and `owner-summary` hourly |

### Two things past sessions got wrong

- **There is no `HANDOFF.md`.** It has never existed in this repo. Do not look for it.
- **Production serves `main`**, not any `claude/*` branch. A local clone may be far behind — always `git fetch` before
  reasoning about what is live.

---

## 3. Route map

### Pages

| Route | Purpose |
|---|---|
| `/` | Landing page. Hero + VSL, symptom chips, certifications, 3 pillars, transformation wall, video testimonials, WhatsApp proof, written testimonials, fit filter, FAQ, sticky booking bar. |
| `/decode` | The page the ads open: his photo, proof, the steps to the call. The 6-minute video leaves this page with the call fee |
| `/decode/quiz` | The quiz: 12 questions, the name and WhatsApp gate, the score screen |
| `/session-booked` | After the call fee she picks a day and a time here. The picker opens only for a paid or waived fee. Cal.com's calendar stands in when the open times cannot be read |
| `/booking-confirmed` | The slot is booked |
| `/payment-success` | Where an older Cashfree link can return her: it checks the order, then opens `/session-booked` |
| `/map/<token>`, `/r/<token>` | One client's private pages: her Blocker Map and her roadmap |
| `/admin`, `/inbox` | The private desk and the WhatsApp inbox. Never indexed. |
| `/privacy`, `/refund-policy`, `/terms-of-service` | Policies |

The ₹299 pages (`/assessment`, `/book`, `/book-confirmed`, `/payment`,
`/how-it-works` and others) are retired: the code is in `retired/2026-11/` and
`next.config.ts` redirects the old addresses to `/decode` or `/decode/quiz`.

### API routes

| Group | Routes |
|---|---|
| Payments | `/api/cashfree-webhook`, and `/api/verify-payment` (used by `/payment-success`) |
| Call fee | `/api/call-fee/order`, `/api/call-fee/book`, `/api/call-fee/pick`, `/api/call-fee/no-time`, `/api/call-fee/schedule`, and `/api/admin/call-fee` for the desk |
| Booking | `/api/booking-access`, `/api/free-times`, `/api/booking-activity`, `/api/cal-webhook` |
| Leads | `/api/leads/[leadId]`, `/api/quiz-lead` (`/api/lead` and `/api/leads` were retired: 410 on 30-Nov-2026, removed 9-Dec-2026) |
| Tracking | `/api/events` — the server copy of PageView, nothing else |
| WhatsApp | `/api/whatsapp-webhook`, and under `/api/admin/`: messages, send-template, templates, wa-account, whatsapp-status (broadcast was retired on 9-Dec-2026) |
| Call recordings | `/api/fathom-webhook` |
| Admin / cron | `/api/admin/*` (dashboard, today, mark, call-outcome, ads and more), `/api/cron/*` (see §2) |

---

## 4. The funnel, end to end

```
Meta ad
  → /decode                               PageView
  → "Book my 1-1 Thyroid Consultation"
  → /decode/quiz, 12 questions            QuizStart
  → GATE: name, WhatsApp number           Lead (browser + server), QuizComplete
  → no filter since 2-Jan-2027            every woman may pay and book (GATES in lib/decode-gate.ts, both off)
  → score, "Next: book your call", and under it the payment with the 4 books
  → pays ₹199 on Cashfree                 nothing goes to Meta
  → /session-booked → our own picker      she picks a time; the server books it at Cal.com
  → /booking-confirmed + /api/cal-webhook Schedule (browser + server), first booking of a paid fee
  → WhatsApp reminders + her Google Sheet row
  → the call                              CallHeld
  → she pays on a Cashfree hosted form
  → /api/cashfree-webhook                 Purchase, for the amount she paid
```

Every landing-page button goes to the quiz (`ScarcityProvider.tsx`). The call is
offered on the score screen, once she has a score and a reason to book, rather
than blind on first click.

The picker (`app/session-booked/TimePicker.tsx`) reads the open times from
`/api/free-times`. Her tap asks `/api/call-fee/order` with `bookOnly`, which ties
the time to the fee she has open and never makes an order. The page then asks
`/api/call-fee/book`, which books it at Cal.com. Cal.com's embed stands in when the times cannot be read or the booking needs the calendar.

The steps she sees on every screen are Quiz, Pay, Time, Talk. One book, the one
for her question, opens when her time is booked. The pages open the other three
after the call, on her own `/session-booked` link.

The ₹199 call fee stands in front of the picker (29-Dec-2026, valid once the
call fee is live). Her score and her answers turn nobody away. The fee is kept apart from coaching money: it is never revenue, a
part payment or a sale. The rules are in `lib/call-fee.ts`, the amount is
`CALL_FEE` in `app/lib/pricing.ts`, and the messages and desk cards are in
`docs/whatsapp-automation-session-2026-08.md` §1.

### Lead scoring

`lib/lead-scoring.ts` scores each quiz lead and assigns a tier: Best / Average /
Worst. Budget is captured in the quiz but **deliberately excluded from the visible
Thyroid Score** — two women with identical symptoms must see the same score
regardless of what they can pay. Budget is a private sales field surfaced only on
the admin dashboard.

---

## 5. Tracking architecture

| Component | Detail |
|---|---|
| Pixel / dataset | `1004294955172584` |
| Browser | GTM container `GTM-P3S5BXQB`, loaded from `www.googletagmanager.com` |
| Server | `lib/server-tracking.ts` posts to `graph.facebook.com/<META_PIXEL_ID>/events` |
| Bridge | `/api/events` sends the server copy of PageView. Lead goes from `/api/quiz-lead`, Schedule from `/api/cal-webhook` |
| Dedup | The browser copy and the server copy of one event carry the same `event_id` |
| Match quality | 9.3/10 on Lead in Aug 2026. Hashed email, phone, first name, plus IP, UA, fbp, external_id |

### Events and where they fire

| Event | Fires at |
|---|---|
| Lead | The quiz gate (`DecodeQuiz.tsx` and `/api/quiz-lead`) |
| QuizComplete | The same submit, server only |
| Schedule | `/booking-confirmed` and `/api/cal-webhook`, contract `schedule_<uid>`. Once the call fee is live: only for the first booking of a paid fee |
| CallHeld | When the call is marked as held, server only |
| Purchase | When she pays for the programme, server only, `program_<Lead ID>` |

The full table, with ids, values and what stops a second send, is
`docs/tracking-cutover-plan.md`.

### Known state, Aug 2026

- `fbc` (click ID) is absent from events. The code reads the `_fbc` cookie
  correctly; the cookie is empty because there has been almost no ad traffic. It
  should populate once delivery starts. **Not a bug.**
- A custom conversion "Quiz Completion" (`1847679389532264`) exists but is
  Inactive with 0 events. Lead-family events are only selectable under the Leads
  objective, not Sales.

---

## 6. Integrations

| Service | Role |
|---|---|
| Cashfree | The ₹199 call fee, as one order the server creates (`fee_<leadId>_<ms>`). Programme payments on hosted forms, whose links are set on the desk. The webhook records each payment. |
| Cal.com | Slot booking, embedded. The webhook confirms the booking and sends Schedule. |
| WhatsApp Cloud API | Templates, reminders, inbound webhook, inbox. |
| Google Sheets | Lead sheet via service account. `lib/lead-sheet.ts` formats rows and tiers. |
| Meta Ads API | `/api/admin/ads` reads spend. Windsor.ai key also present. |

### Environment variables (names only)

`ADMIN_DASH_KEY`, `CAL_API_KEY`, `CAL_WEBHOOK_SECRET`, `CASHFREE_APP_ID`,
`CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_LINK_WEBHOOK_SECRET`,
`CRON_SECRET`,
`GOOGLE_PRIVATE_KEY`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SHEETS_ID`,
`META_ADS_TOKEN`, `META_AD_ACCOUNT_ID`, `META_CAPI_TOKEN`, `META_PIXEL_ID`,
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GTM_ID`,
`NEXT_PUBLIC_VSL_URL`, `NEXT_PUBLIC_WHATSAPP_NUMBER`, `WHATSAPP_PHONE_NUMBER_ID`,
`WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_TOKEN`, `WHATSAPP_VERIFY_TOKEN`,
`WHATSAPP_WABA_ID`, `WINDSOR_API_KEY`

Meta's Test Events code is not an environment variable. The owner pastes it on
the desk, it works for 2 hours, and it is stored in D1 (table `settings`, key
`meta_test_code`). Without it the server sends none of his own test events to
Meta. Meta does not drop an event for carrying a code: it still counts in the
dataset (`docs/tracking-cutover-plan.md` §0).

---

## 7. Guarded paths — do not edit without explicit instruction

These carry money and attribution. Any change risks silently breaking payment or
double-counting revenue.

```
app/booking-confirmed
app/api/cal-webhook
app/api/events
middleware.ts
app/lib/pricing.ts
app/api/cashfree-webhook
```

### Verification to run after every commit

```bash
git diff --stat origin/main -- app/booking-confirmed app/api/cal-webhook \
  app/api/events middleware.ts app/lib/pricing.ts app/api/cashfree-webhook
# must be EMPTY, unless the change was asked for

grep -n "FREE_CALL_VALUE = " app/lib/pricing.ts      # expect 0
npm test && npx tsc --noEmit && npm run build
curl -s -o /dev/null -w "%{http_code}" https://www.swapnilumbarkarfitness.in/decode  # expect 200, after a deploy
```

---

## 8. Working conventions

- **Never push to `main` directly.** Branch off `origin/main`, open a PR,
  squash-merge. Every production commit in this repo is a squash-merged PR.
- Archived sections live in `retired/2026-11/app/components/_archived/` with a README recording
  why each was removed. Read it before rebuilding anything — three separate
  "results section" attempts were archived for the same reason (they duplicate
  `TransformationWall`).
- Tests are colocated: `lib/*.test.ts`, run with `npm test` (node --test).
- `AGENTS.md` warns that this Next.js version has breaking changes vs training
  data; read `node_modules/next/dist/docs/` before writing framework code.

---

## 9. Copy and brand rules

- **No em dashes** in headlines or body copy. Rewrite as a full stop or comma,
  never a hyphen.
- Avoid "It's not X, it's Y" constructions, rhetorical triplets, and the words
  **unlock / elevate / transform / journey / dive into**.
- Client testimonials are **verbatim**. Punctuation may be normalised; words may
  not be changed.
- **Never invent client names, weights or timeframes.** All figures are
  transcribed from the composites.
- Palette: cream `#faf7f0` · ink `#2b2620` · teal `#0b8f80` · coral `#c2453a` ·
  gold `#b8934a`.
- Main button: `/` says **"Schedule My 1-1 Thyroid Consultation"**, sublabel "Free ·
  60 minutes · one to one". `/decode` says **"Book my 1-1 Thyroid Consultation"**,
  sublabel "60-minute call ₹199 · 3-month coaching is separate" (once the call fee is live).

---

## 10. Current state as of the PDF (Aug 2026)

- Landing page live with the copy sweep applied and the CTA renamed.
- Stage 1 Meta campaign built as a draft: `Stage1 | Cold | Quiz | Metros`, one ad
  set, 6 ads.
- Open items at time of writing: ad set optimising for InitiateCheckout;
  Advantage+ sales campaign ON and should be off; account near its spending limit,
  which interrupts the learning phase.
- Volume benchmark: Lead ≈ 32/week, InitiateCheckout ≈ 17/week. Meta needs
  ~50/week per ad set to exit learning.

> Much of §10 has since changed. See
> `docs/whatsapp-automation-session-2026-08.md` for the current state.
