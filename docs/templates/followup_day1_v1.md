# followup_day1_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `followup_day1_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name |
| `{{2}}` | his Cashfree Payment Link for the price he quoted her (lib/payment-links `payLinkFor`) |
| Header, footer, buttons | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. Thank you again for your time on our call. How are you feeling about the plan we went through?

If any part of it needs more explaining, just reply here. When you are ready to begin the programme, this is your payment link:
{{2}}

Any question at all, I am here.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = his real ₹20,000 link as saved on the dashboard
(a `https://payments.cashfree.com/links/...` address; Meta's reviewers may
open the sample, so use a real one, never a shortened link).

## Its job

Day 1 after her roadmap (the written plan with her price and payment link
that goes after a held call), when she has not paid: a warm check-in. It
asks how she feels, invites questions and leaves the same link. No discount,
no deadline, no medical claim.

## When it is sent

Automatically, by the five-minute poll (`lib/jobs/followups`; the rules are
`lib/followups.ts`), behind the switch `followups_auto`, which starts at
"owner": only his own test identities until he turns it on.

- On the IST day after the day her roadmap went, between 9 am and 9 pm IST,
  and only on that day. Until the roadmap reader is connected, the day of her
  held call where he named a price counts instead, as the desk counts it.
- Never when she paid for the programme, replied STOP, wrote that she is not
  interested, cancelled her booking or has another call booked.
- Never twice: one claim per woman and day in D1 (`followup_claims`), and
  not when his own tap on the desk card already sent it (the
  `followup_1` mark) or he typed a message to her that day.

How it reaches her:

1. Her 24-hour window open (she wrote in the last 24 hours): these exact
   words as a plain session message. This is the main path, because a
   session message is never capped.
2. Window shut: this template, only once Meta approved it and
   `followup_templates_approved` is on, and not while Meta's #131049 hold on
   marketing templates to her is active.
3. Otherwise nothing goes. The desk still offers his tap, which is "Send
   from your phone" until the template is approved.

His tap does the same step by hand: after approval it sends this template
when her window is shut, through `POST /api/admin/send-template` with
`params: [firstName, payLinkFor(her quoted price)]`.

The code holds these words in `FOLLOWUP_BODIES` (`lib/followups.ts`), with
`{{1}}` her first name and `{{2}}` the link, and a test fails if this file
and that string differ. Change both together, and Meta's copy too.

No link saved for her price: nothing is sent automatically (Meta rejects an
empty parameter, and this message without its link has no job). The card
asks him to add the link.

## Why the link is `{{2}}` in the body, not a URL button

- The send path the dashboard uses, `/api/admin/send-template`, sends body
  parameters only. A URL button needs a separate button parameter that route
  does not pass.
- A dynamic URL button can vary only the END of a fixed address approved in
  advance. His four links are separate Cashfree links (and may be `cfre.in`
  short links), so no single fixed prefix fits them all without a redirect
  page of our own, which does not exist yet.
- The wa.me fallback carries the link as text, so the phone draft and the
  template read the same.

If he later wants a button, the clean version is a redirect on our own
domain (`/pay/{{1}}` with the price as the button's parameter), which keeps
every handoff on our domain first, as the WhatsApp session doc asks. That
needs a new route and a change to send-template, and a v2 of this template.

## MARKETING caveats

A message that carries a payment link for something she has not bought is
promotional, so this is MARKETING, not UTILITY. Marketing templates on this
WABA hit Meta's per-recipient frequency cap (#131049), which fails AFTER
Meta returns a message id: the send looks successful and nothing arrives.
That is why the session message inside her window is the main path and this
template only the fallback. Check delivery in her thread, not the API's
answer. Meta may also offer a "Stop promotions" opt-out button at
submission; adding it is his choice.
