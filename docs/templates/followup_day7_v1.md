# followup_day7_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `followup_day7_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name |
| `{{2}}` | his Cashfree Payment Link for the price he quoted her (lib/payment-links `payLinkFor`) |
| Header, footer, buttons | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. This is my last message about the programme, so I do not crowd your chat.

If now is not the right time, I understand. If you decide to go ahead later, this is your payment link:
{{2}}

You can reply here any time with a question. Wishing you good health.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = his real ₹20,000 link as saved on the dashboard
(a `https://payments.cashfree.com/links/...` address, never a shortened link).

## Its job

Day 7 after her roadmap: a respectful last note. It says plainly that this is the last one,
accepts a "not now", and leaves the door open with the link and an
invitation to reply. No discount, no deadline, no medical claim.

## When it is sent

Automatically, by the same rules as `followup_day1_v1.md` (switch
`followups_auto`), on the IST day
7 days after the day her roadmap went (until the roadmap reader is
connected: after her held, priced call), between 9 am and 9 pm IST and only
on that day. Her window open: these exact words as a session message (the
main path). Shut: this template, once approved and
`followup_templates_approved` is on, and not while #131049 holds marketing
templates to her. Never when she paid, replied STOP, wrote that she is not
interested, cancelled or booked another call, and never when his tap already
sent it (the `followup_3` mark).

His tap on the desk card does the same step by hand, through
`POST /api/admin/send-template` with
`params: [firstName, payLinkFor(her quoted price)]` when her window is shut.
The code holds these words in `FOLLOWUP_BODIES` (`lib/followups.ts`); a test
fails if they differ. No link for her price: nothing is sent automatically
(Meta rejects an empty parameter).

## The link is `{{2}}`, not a URL button

Same reason as `followup_day1_v1.md`.

## MARKETING caveats

A payment link for something she has not bought makes this MARKETING. The
per-recipient cap (#131049) fails after a message id is returned, which is
why the session message inside her window is the main path. Check her thread
to see whether it arrived.
