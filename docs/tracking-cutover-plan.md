# Meta tracking: the current map

Updated 29-Dec-2026. This is the one map of what the site sends to the Meta
dataset `1004294955172584`. Read it before changing any Meta tracking. It was
checked against the code and against the live version (v529) of the web GTM
container `GTM-P3S5BXQB`, which loads from `www.googletagmanager.com`. There is
no server container. The site's own server sends go through
`lib/server-tracking.ts`.

Parts marked "History" say how it got here. They do not describe today. Lines
marked "call fee" are valid once the ₹199 call fee is live. Until then every new
booking of the 60-minute call is a Schedule.

Nothing in this file contains a secret. Console changes are done by the owner:
code cannot reach GTM or Meta.

---

## 0. Every event Meta gets

| Event | Sender | Channel | Event id | Value | What stops a second send |
|---|---|---|---|---|---|
| **PageView**, page load | GTM tag 75; `PageViewServerLeg.tsx` → `/api/events` | Browser + server | `pv_<ms>_<rand>`, the same on both | none | One per page load on each side; the shared id pairs them |
| **PageView**, move inside the site | `RouteTracker.tsx` → `/api/events` | Server only | a new `pv_…` each time | none | One per move; there is no browser copy to pair with |
| **QuizStart** | GTM tag 210, on `decode_quiz_start` from `DecodeQuiz.tsx`; `/api/events`, behind the desk switch "QuizStart server copy", which is off | Browser only while the switch is off | `qs_<ms>_<rand>`, on the push and on the server copy. Tag 210 does not read it until §4-C is published | none | Once per page load; not pushed when a result link is opened. With §4-C done, the shared id pairs the two |
| **VSLWatch50**, **VSLWatch75** | GTM tags 201 and 202, on `video_progress_50` / `_75` from `HeroVideo.tsx` | Browser only | none | none | Once per page load. Call fee: `/decode` no longer carries this video, so they come from `/` only |
| **Lead** | GTM tag 96, on `lead` from `DecodeQuiz.tsx`; `/api/quiz-lead` | Browser + server | `lead_<unix>_<rand4>`, made in the browser and posted to the server | ₹0 | A resubmit reuses the id and pushes nothing; tag 96 fires once per tab; claim + ledger |
| **QuizComplete** | `/api/quiz-lead` | Server only | `quiz_<leadId>` | ₹0 | Claim + ledger |
| **Schedule** | GTM tag 77, on `schedule` from `/booking-confirmed`; `/api/cal-webhook` | Browser + server | `schedule_<Cal.com uid>` | ₹0 | Call fee: one per paid fee (§1.3); `claimScheduleOnce`, one per booking per browser; claim + ledger |
| **CallHeld** | `lib/call-held.ts` | Server only | `call_<Cal.com uid>` | none | Claim + ledger |
| **Purchase** | `lib/meta-conversion.ts` | Server only | `program_<Lead ID>` | the amount she paid, INR | "Meta Sent" on any of her rows; claim + ledger |

**Claim + ledger**: before a send, the server claims the event id in D1 for 60
seconds, so two requests cannot send it at the same moment. After it, the ledger
keeps the id, and an id that reached Meta is not sent again. A failed send is
retried by `/api/cron/meta-retry` with its first id and first time, at 15 min,
30 min, 1 h, 2 h, 4 h, 8 h and then every 12 h, until 6 days after the event.
Lead and Schedule stop within 48 hours: the browser sends them too, and Meta
counts the two copies once only when both arrive in that time (§1.2). The desk's Meta check goes red once an event has failed 5 tries. PageView and QuizStart are not in the ledger and are not retried.

**Rules for every event**
- Only `www.swapnilumbarkarfitness.in` sends (`lib/tracking-host.ts`).
  `/admin`, `/crm`, `/inbox`, `/map` and `/r` load no tracking.
- `/premium-plans` and everything under it load no tracking either
  (`UNTRACKED_PATHS`): no GTM, so no GA4, Clarity or Meta pixel, no server
  PageView, no route tracker, and no cookie from `middleware.ts`. It is a public
  page and keeps its footer. A payment on a plan form is ignored by
  `/api/cashfree-webhook` before any write (`lib/plan-payment.ts`).
- Only a booking of the 60-minute Cal.com event is a Schedule. Cal.com names the
  event in `payload.type`; a booking that names none counts as that call.
- Call fee: only the first booking of a paid fee is a Schedule. The ₹199 itself
  sends nothing: no event, no value, and it is never a Purchase.
- An event older than 7 days is never sent, and never given a newer date.
- The owner's own tests: he pastes the code from Meta's Test Events page on the
  desk. It works for 2 hours, and for that time his server events carry it.
  Without a working code (none saved, its time over, or the row cannot be read)
  the server sends nothing of his. The code is one row in the D1 table
  `settings`, key `meta_test_code` (`lib/meta-test-code.ts`). Who he is comes
  first (`lib/owner-filter.ts`), and the row is read only for him: a visitor's
  event never reads it and never carries a code. A test event that fails is not
  retried. There is no worker secret for the code any more. A test code does not
  keep an event out of the live data: Meta says events sent with
  `test_event_code` are not dropped, and are used for targeting and measurement.
  For a test that must stay out, save no code (Stop on the desk removes a saved
  one) or use a separate test dataset. On his own devices the browser pushes
  `owner_test` in place of `lead` and `schedule`.
- `custom_data` never holds a quiz answer, a score or a city.
- Her city goes only as the hashed `ct` match key, cleaned in one place
  (`lib/meta-city.ts`): "Delhi NCR" is `delhi`; "Kerala", "Somewhere else" and
  an empty value send no `ct`.
- Her lead id is removed from the page address before tracking loads.

**Not sent to Meta**: QualifiedLead, QualifiedSchedule, InitiateCheckout,
ViewContent, MicroPurchase, ReportReceived and the webinar events. The
ideal-client rule (`lib/ideal-client.ts`: budget, timing and who decides; no
city) is for the desk only: her badge, the owner's alert and a weekly count on
the Numbers tab.

---

## 1. Event matrix

### 1.1 The live funnel

```
Meta ad → /decode                PageView
  → /decode/quiz                 QuizStart
      gate: name + WhatsApp      Lead (browser + server), QuizComplete (server)
  → pays the ₹199 call fee       nothing
  → /session-booked              she picks a time (Cal.com)
  → /booking-confirmed           Schedule (browser), first booking of a paid fee
      /api/cal-webhook           Schedule (server), the same booking
  → the 60-minute call           CallHeld (server)
  → programme payment            Purchase (server)
```

Call fee: the 60-minute call costs ₹199, paid on Cashfree before she picks a
time. `next.config.ts` redirects the older pages
(`/assessment`, `/schedule`, `/book`, `/book-session`, `/confirm-session`,
`/complete-payment`, `/payment`, `/how-it-works`, `/webinar`). `/payment-success`
stays for older Cashfree links: it checks the order and opens `/session-booked`,
where an order id makes the page push `purchase` (`trackPurchase`,
`Purchase_<orderId>`). No live GTM tag listens for that push.

### 1.2 How Meta counts a pair

Meta pairs events that share `event_name` and `event_id` within 48 hours. The
working rule here:

> exactly one browser leg + exactly one server leg, same id → counted once.
> Any extra leg with the same id → may count again. Different ids → never pair.

It comes from this account's own Test Events: PageView with two legs showed
"Deduplicated", and four Schedule legs with one id were all counted (commit
`3a0b119`). So never add a second browser sender or a second server sender for
an event that has one.

Events Manager adds up every copy it receives: browser, server, and Meta's own
copy of the pixel event. Do not compare its total with the ledger. Ads Manager
counts a pair once.

**Meta's own copy** is the "Conversions API with Meta" setting of the dataset.
Meta's pixel script (`OpenBridge` in its public config) posts every browser
event a second time, with the same event id, to a server Meta runs. No code or
GTM tag here sends it, and an event that has only a server leg has no such copy.

**Two old URL rules** made in Meta's Event Setup Tool are still ACTIVE in the
pixel's public config (read 28-Dec-2026): `https://swapnilumbarkarfitness.in/confirm-your-call/`
makes a Purchase (rule 1401285394709463) and
`https://swapnilumbarkarfitness.in/case-studies/#cta` a Lead (rule
838007072059321). In a local run of Meta's own script they fire on those exact
addresses and not on the `www` ones. The bare domain redirects to `www` before
any page loads, so they send nothing today. The owner deletes them in Events
Manager → Settings → Event setup tool.

### 1.3 Per event

**PageView.** The inline `<head>` script sets `window._pageViewId` before GTM
loads and posts it to `/api/events` (`lib/pageview-beacon.ts`). Tag 75 reads the
same value through GTM variable 167, so the two pair. Tag 75 also loads
`fbevents.js` and starts the pixel, with no advanced matching, so tags 201, 202
and 210 need it. A move inside the site has no browser PageView, so only the
server sends, with an id that is never written to `_pageViewId`. `/api/events`
takes PageView and QuizStart only, from the site itself
(`lib/pageview-relay.ts`): Schedule gets 409 and any other name 400. The
dataLayer `page_view` push is separate, and no live tag listens to it.

**QuizStart** (custom). The `decode_quiz_start` push carries
`quiz_start_event_id`, and the page posts the same id to `/api/events`, which
takes a `qs_` id for QuizStart and a `pv_` id for PageView, never the other way
round. The server copy has the cookies, IP and user agent of her own request and
no custom_data. It is sent only while the desk switch `quiz_start_server` is on.
The switch is off, and a switch that cannot be read counts as off. Turn it on
only in the order of §4-C.

**Lead.** `DecodeQuiz` makes the id, posts it to `/api/quiz-lead` as
`leadEventId`, and passes it to `trackLead`. No id posted, or one that is not in
the browser's `lead_<unix>_<rand4>` form, no server Lead. When
the bot check is on, the browser pushes after the server has answered, and a
submission that was not verified sends neither leg. Tag 96 matches on em, ph, fn
and external_id from `metaUserData`.

**QuizComplete.** The same `/api/quiz-lead` request, only for the `/decode` quiz.
Lead and QuizComplete start as soon as D1 holds her submission, before the sheet
write, and are held by `after()`. When D1 could not store it, they start once
the sheet has her. The page sends the request with `keepalive`, so it finishes
when she closes the page.

**Schedule** (the event the ads optimise for). `/booking-confirmed` takes the
booking from the hand-off `/session-booked` leaves in the tab's sessionStorage
(`lib/booking-handoff.ts`), never from the page address, and pushes only when
that hand-off is there and under 30 minutes old. Where sessionStorage is refused
there is no browser leg, and the server leg still sends the same id. The server
leg is `/api/cal-webhook` on BOOKING_CREATED of the 60-minute event only: a
reschedule, a cancel or a booking of another event sends nothing. external_id is
the visitor id in the booking; a booking without one sends none. There is no direct `fbq` call beside tag 77.

Call fee: which bookings send Schedule. The server decides once per booking and
keeps the answer in D1 (`call_fee_bookings.schedule`), and both legs follow it.
- The first booking on a paid fee sends it. A second booking on the same fee, a
  moved call, a booking without a fee and a waived fee send nothing.
- When the fee cannot be read as the booking arrives, the event is kept and
  decided later, inside Meta's 7 days. It is never guessed.
- The browser asks `GET /api/call-fee/schedule?uid=` before it pushes `schedule`.
  The answer is `send`, `no` or `later`, and only `send` pushes.

**CallHeld** (custom). One sender, `sendCallHeld`, with action_source phone_call
and event_time = the start of the call. Three callers, all passing the booking
uid, so one call is one event:
- the desk's "Joined" tap (`/api/admin/call-outcome`);
- `/api/fathom-webhook`, for a recording in which she spoke;
- `/api/admin/fathom-catchup`, the owner's history pull: a dry run unless the
  body says `live: true`.

Not sent for a no-show, with no booking uid, with no email and no phone, for the
owner's own test without a working test code (§0), or for a call more than 7 days old. No
custom_data. All three also send her stored fbc, fbp and visitor id
(`lib/call-signals.ts` for the two Fathom ones).

**Purchase.** The programme sale, with action_source phone_call and event_time =
when she paid.
- *From Cashfree.* When Cashfree confirms a payment of ₹10,000 or more and
  exactly one woman in the Leads sheet matches (lead id, then phone, then
  email), `/api/cashfree-webhook` sends one Purchase in `after()`, for the
  amount she paid. No match, or more than one: nothing is sent and a card waits
  on the desk.
- *From the desk.* The sale buttons (`/api/admin/mark`) use the same sender.
  "Part payment" sends the amount received. The automatic sale job
  (`lib/jobs/sale-auto.ts`) uses it too, and runs only while `AUTOMATION_JOBS`
  is `on`.
- *Once per woman.* If any row of hers is already stamped "Meta Sent", or the
  ledger holds a Purchase under another row's lead id, nothing is sent
  (`lib/program-sent.ts`). The stamp is written only once Meta has the event,
  on every row of hers, by the live send and by the retry job.
- *Old sales.* A sale older than 7 days is never sent, by either path. It can be
  recorded only.

The browser has no Purchase leg, and none may be added.

**Stored click ids**: the Leads columns "FBC" and "FBP" hold the `_fbc` and
`_fbp` values her browser had at quiz time, written once by `/api/quiz-lead` and
never replaced (`lib/click-ids.ts`). The code finds both columns by header name
and never creates them. `CallHeld` and `Purchase` read them at send time;
`Purchase` uses a stored FBC as it is and builds one from "FBclid" only when
there is none.

**One fbc** (TRK-07): every fbc value is made in `lib/fbc.ts`, under three
rules. A value that already exists (her `_fbc` cookie, the "FBC" cell, the D1
booking hint) is used as it is. One is built only from a click id and the time
that click was first seen, with the click id character for character. Anything
else gives no fbc: a click id that does not fit Meta's cookie format
(`cleanFbc`, 256 characters at most) is dropped whole, never cut, and no
first-seen time means no value. Nothing in that file reads the clock.

- The middleware keeps the `_fbc` cookie when the address carries the click id
  the cookie already holds, and writes a new one only for a new click id.
- The browser (`getFbc` in `app/lib/analytics.ts`) returns the cookie first.
  Without one it builds a value once per click id and caches it whole.
- `/api/quiz-lead` decides one value per request (the cookie on her request,
  then the value her page read, then one built with the time of that request)
  and uses it for the booking hint, `QuizComplete`, `Lead` and the "FBC" cell.
  The "FBclid" cell holds the click id whole (up to 1,000 characters) or not at
  all.
- The programme `Purchase` builds from "FBclid" with the lead's own time. A row
  with a bare click id and no usable lead time carries no fbc. The sale is sent
  either way.

**Hashed identity keys** (TRK-03 part 1 of 2): the conversion pushes, `lead` and
`schedule`, also carry `em_sha256`, `ph_sha256` and `fn_sha256` as top-level
dataLayer keys. Each is the lower-case hex SHA-256 of the email (trimmed,
lower-cased), the phone (digits with the country code) and the first name
(trimmed, lower-cased): the same values the server legs hash
(`lib/identity-hash.ts`, checked against `lib/server-tracking.ts` in the tests).
They sit beside the keys that were already there. Hashing starts in
`persistUserIdentity` and the result is kept in the tab's sessionStorage
(`meta_identity_sha256`: digests and check numbers only). A push that is not
ready goes out without them, with the same event id. No live tag reads them yet.

**Other tags and pushes, not Meta**: tag 68 (GA4 configuration), 200 (GA4
`video_progress`), 211 (GA4 `generate_lead`, on `lead`), 212 (GA4
`schedule_call`, on `schedule`) and 121 (Microsoft Clarity, which gets the
funnel stage and no lead tier). The remaining `decode_*`, `schedule_*`,
`cta_click` and `page_view` pushes are funnel markers that no live tag listens
to.

### 1.4 Where to look when a count seems wrong

- **The server legs**: the D1 table `meta_events`, one row per event id with its
  status and attempts. PageView and QuizStart are not there. A row with a
  `test_code` is one of the owner's own tests.
- **The owner's own test**: paste the code from Events Manager → Test Events on
  the desk first. It works for 2 hours. If his server events do not show on that
  page, the code's time is over, or Meta shows a new code: save it again. The
  row is `meta_test_code` in the D1 table `settings`; without it the server
  sends nothing of his.
- **The browser legs**: Events Manager → Test Events → "Test browser events", or
  GTM Preview. VSLWatch has no server copy, and QuizStart has one only while its
  switch is on.
- **Purchase**: the "Meta Sent" cell on her row holds the time, the event name,
  the amount and the id.

---

## 2. The direct pixel (`NEXT_PUBLIC_DIRECT_PIXEL`, default off)

**It is off, and stays off unless §4-B is done in the same window.** With it
off, the pixel loads through GTM and `MetaPixel.tsx` renders nothing. When on:

- An inline `<head>` script (not `next/script`: in the App Router even
  `beforeInteractive` inline scripts wait for Next's bootstrap chunk) installs the
  standard fbq queue, loads `fbevents.js` async, and inits the pixel. Advanced
  matching (em, ph, fn, ln, external_id) comes from the identity the site already
  stores, normalised exactly as `analytics.ts` normalises it. The script then
  sends PageView with an event id minted in the browser. The HTML is served from
  a static cache, so an id minted at render time would be shared by every visitor.
- It adds the pixel to `window._fbq_gtm_ids`, the list GTM's Facebook Pixel
  template checks before calling `init`. GTM's own Meta tags keep firing. They
  reuse this pixel, and tags that carry advanced matching re-init with it exactly
  as they do today.
- `fbq.disablePushState = true`: client-side route changes send their PageView
  from `trackPageView`, carrying the same id as that route's dataLayer push,
  instead of fbevents' automatic, id-less one.
- The PageView id goes to `trackPageView` (the first `page_view` dataLayer push
  of the document reuses it) and to GTM as dataLayer key `meta_pageview_event_id`,
  pushed before gtm.js loads.
- The site's own PageView server leg stands down, because it uses `pv_` ids and
  the head pixel uses `page_view_` ids. PageView then has no server leg until
  that leg is moved onto `__metaPageViewId`.
- GTM keeps loading exactly as before, for everything else.

Expected effect: the browser PageView leaves as soon as `fbevents.js` and the
signals config arrive. It no longer waits for hydration, then gtm.js, then the
GTM tag.

`NEXT_PUBLIC_*` is **inlined at build time**. On Cloudflare it belongs in the
Workers Builds settings, which every push to `main` builds with. A Worker
variable or secret does not reach client code. On the Vercel rollback copy, set
it as a project env var and redeploy.

---

## 3. Order of operations

The Purchase part (§4-A) is finished. §4-C (QuizStart) has its own order, written
there. §4-B is optional and has no date. If it is ever done: prepare GTM, deploy with
`NEXT_PUBLIC_DIRECT_PIXEL=1`, publish GTM within minutes, verify.

> **Plainly: `NEXT_PUBLIC_DIRECT_PIXEL=1` must only be deployed together with the
> §4-B GTM publish.** Without it, every page sends two browser PageViews: the head
> pixel's and GTM's "Meta Ads PageView".

---

## 4. Console plan

### 4-A. Purchase (finished)

Nothing to do here. Purchase has one server sender and no browser tag: the
container has no live tag on `purchase`, and none may be added. To check a sale,
read "Meta Sent" on her row and the `program_…` row in the ledger, then find the
event in Events Manager the next day with the amount she paid. The browser and
server pair this section once set up belonged to the ₹299 fee (§7).

### 4-B. Direct pixel

**B1. Record before changing anything** (screenshots are fine): web GTM
`Meta Ads PageView` (tag 75): its Event ID field, "Disable Automatic
Configuration", "Disable History/pushState", the empty advanced-matching table,
the trigger.

**B2. Web GTM workspace (prepare, do NOT publish yet):**
- **Pause `Meta Ads PageView`.** Leave every other tag active, the Lead,
  Schedule, QuizStart and VSLWatch tags above all.
- Tag 75 has "Disable Automatic Configuration" ticked in v529, and the head
  pixel leaves automatic configuration on. Decide first whether the head pixel
  should turn it off too. It also powers Meta's automatic advanced matching.

**B3.** Not used any more: it set an id in the server container, and there is
none. The number is kept so that older notes still point to the right step.

**B4. Deploy with the flag.**
- Cloudflare (production): set `NEXT_PUBLIC_DIRECT_PIXEL=1` in the Workers Builds
  build variables and run the build again.
- Vercel (rollback copy): add `NEXT_PUBLIC_DIRECT_PIXEL=1` to the project's env
  and redeploy. Otherwise a rollback to Vercel serves a site with no pixel
  PageView at all, because GTM's is paused.
- Check view-source of `https://www.swapnilumbarkarfitness.in/decode`: the
  `<head>` contains `<script id="meta-pixel-direct">`, and the browser console
  shows no error from it.

**B5. Publish the B2 workspace immediately.** Between B4 and B5 every page sends
two browser PageViews, so keep that gap to minutes. The reverse order would
leave a gap with no browser PageView.

**B6. Verify.**
- Meta Pixel Helper on `/decode`: one pixel, PageView with `eventID page_view_…`,
  no duplicate-pixel warning.
- Test Events: per page load, **one** browser PageView and no server one (§2).
- Walk the funnel: QuizStart arrives, the gate's Lead carries its
  advanced-matching parameters as before, Schedule shows one browser row.
- DevTools → Network on a cold load of `/decode`: the first
  `facebook.com/tr?…ev=PageView` request leaves before GTM's own requests.

**B7. Watch 3 to 7 days:** the daily PageView count against the days before (a
jump means a page still sends two), and unchanged Lead and Schedule counts in
Ads Manager.

**Rollback B.** Publish the previous web GTM version (this reactivates
`Meta Ads PageView`), then build again without the flag (remove it on Vercel too
and redeploy). GTM first, for the same reason as B5.

### 4-C. QuizStart id and server copy (not published yet)

Web GTM container `GTM-P3S5BXQB`. Two changes, in one workspace:

1. **New variable.** Type: Data Layer Variable. Name:
   `DLV - quiz_start_event_id`. Data Layer Variable Name: `quiz_start_event_id`.
   Data Layer Version: Version 2. No default value.
2. **Tag 210** (Custom HTML). Its QuizStart line becomes the line below. Change
   nothing else in the tag and keep its trigger.

   ```js
   fbq('trackCustom','QuizStart',{}, {eventID: {{DLV - quiz_start_event_id}}});
   ```

**Check in Preview, after the deploy and before publishing.** Open `/decode/quiz`
and start the quiz. Tag 210 fires once, on `decode_quiz_start`. In that event the
variable shows a value like `qs_1767250000000_ab12cd34e`, not `undefined`. In Meta's Test Events
the browser QuizStart shows the same value as its event id.

**Order on the day:**
1. Deploy the site. The switch is off, so nothing changes in Meta.
2. Check in Preview, then publish the GTM workspace. Wait 30 minutes: a browser
   can keep the old container for a short time.
3. Desk → Automation → turn on "QuizStart server copy".

Keep this order. If the switch goes on before the GTM change is out, the browser
copy has no id while the server copy has one, and each start is counted twice.

**Check after.** In Events Manager, QuizStart shows Browser and Server, and the
two are deduplicated. The QuizStart count in Ads Manager stays in line with the
days before.

**Undo.** Turn the switch off first. Then publish the previous GTM version, if
the tag has to go back too. GTM first would leave the server copy with no
partner.

---

## 5. Cloudflare Zaraz in place of GTM: decided against (12-Sep-2026)

Zaraz sends its Facebook events from Cloudflare's edge, as server events. Lead
and Schedule already have a server leg in the app, so a Zaraz copy beside each
would make server + server pairs (§1.2). Its documented fields did not list
`event_id`, `fbc` or `fbp`, and it keeps its own `fbp` and `fbc` values rather
than the cookies `middleware.ts` sets. Cost was not a factor: one million events
a month are free.

Look at it again only if Cloudflare documents `event_id` and `_fbp`/`_fbc`
pass-through for the Facebook tool, or for GA4 alone.

---

## 6. Notes for whoever does §4-B

- **GTM template.** `_fbq_gtm_ids` and the re-init with advanced matching come
  from the public Facebook Pixel GTM template source. With a different or custom
  template the per-event tags may call `init` again. B6's Pixel Helper check
  shows it.
- **Build-time flag.** A flag set only as a Cloudflare runtime variable does
  nothing. The Cloudflare and Vercel builds must agree, or a rollback changes
  tracking.
- **Development only:** React StrictMode runs effects twice in `next dev`, so the
  dev server shows a second, id-carrying PageView. Production is unaffected.

---

## 7. History

Dated notes. None of this describes today.

- **Aug to 12-Sep-2026.** The site sold a ₹299 call through Cashfree, and that
  fee was the `Purchase` event (`Purchase_<orderId>`). It had two browser legs,
  a GTM tag and a direct `fbq` call, so the direct call was removed: the same
  fault, and the same fix, as Schedule in commit `3a0b119`.
- **12-Sep-2026.** The programme sale took the name `Purchase`, with the id
  `program_<Lead ID>`. The ₹299 fee was sent as `MicroPurchase` until 28-Nov.
- **20-Sep-2026.** Lead got its server leg in `/api/quiz-lead`.
- **28-Nov-2026.** Stape was cancelled: the server container `GTM-TWZ9N346`
  ("MetaCAPI-Server") and its host `lime.swapnilumbarkarfitness.in` are gone, and
  so is every server tag that lived there. The call, free on `/decode` since
  23-Sep, became free everywhere, and the Cashfree webhook stopped sending events
  for the ₹299 fee. The GTM tags for
  InitiateCheckout and the ₹299 Purchase are gone from the container too.
- **30-Nov-2026.** The container loads from `www.googletagmanager.com`. The ₹299
  pages were retired (`retired/2026-11/`). `/api/events` takes PageView only.
- **2-Dec-2026.** The D1 send claim: one sender at a time per event id.
- **3-Dec-2026.** PageView got a server leg again (§1.3).
- **9-Dec-2026.** One CallHeld sender. Stored click ids, one fbc and the hashed
  keys. `ReportReceived` was removed: her report is still stored, saved to Drive
  and answered on WhatsApp as before, and nothing is sent to Meta for the past.
  `/api/admin/capi-test`, `/api/admin/replay-schedule` and
  `/api/admin/fathom-backfill` were retired (OPS-03, `retired/2026-12/`).
- **12-Dec-2026.** The history pull came back as `/api/admin/fathom-catchup`.
- **25-Dec-2026.** The Cashfree webhook sends the programme Purchase.
  `QualifiedSchedule` (`qsched_<uid>`) is no longer sent.
  `trackInitiateCheckout`, `trackViewContent` and `/api/booking` were removed.
- **29-Dec-2026.** Lead and QuizComplete start before the sheet write. City as
  one hashed match key. CallHeld from Fathom carries her stored click ids.
  Schedule's external_id is the visitor id only. Retries run for days, and the
  programme Purchase is held to one per woman across her rows. The two quiz
  pushes for "not now" became one, `decode_gate_nurture`.
- **29-Dec-2026, call fee.** The call, free since 23-Sep on `/decode`, costs ₹199
  again from the day the call fee goes live, and Schedule then means a paid
  booking. Event names and ids are unchanged. The fee is not an event.
