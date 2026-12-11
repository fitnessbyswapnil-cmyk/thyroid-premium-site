# followup_day3_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `followup_day3_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name |
| `{{2}}` | his Cashfree Payment Link for the price he quoted her (lib/payment-links `payLinkFor`) |
| Header, footer, buttons | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. Many women like to talk it over with family before they decide, and that is completely fine.

If it helps, I am happy to join a short call with them and answer their questions myself. Just reply here with a time that suits you.

Your payment link, for whenever you are ready:
{{2}}

Take all the time you need.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = his real ₹20,000 link as saved on the dashboard
(a `https://payments.cashfree.com/links/...` address, never a shortened link).

## Its job

Day 3 after her roadmap: answer the commonest hesitation without pressure.
The repo records it in `lib/decision-maker.ts` and `lib/decode-commitment.ts`: a good call
most often stalls because she does not decide alone, and the person she
decides with only hears it second-hand. So the message makes talking it over
normal and offers that person a short call of their own. No discount, no
deadline, no medical claim.

## When it is sent

Automatically, by the same rules as `followup_day1_v1.md` (switch
`followups_auto`), on the IST day
3 days after the day her roadmap went (until the roadmap reader is
connected: after her held, priced call), between 9 am and 9 pm IST and only
on that day. Her window open: these exact words as a session message (the
main path). Shut: this template, once approved and
`followup_templates_approved` is on, and not while #131049 holds marketing
templates to her. Never when she paid, replied STOP, wrote that she is not
interested, cancelled or booked another call, and never when his tap already
sent it (the `followup_2` mark).

His tap on the desk card does the same step by hand, through
`POST /api/admin/send-template` with
`params: [firstName, payLinkFor(her quoted price)]` when her window is shut.
The code holds these words in `FOLLOWUP_BODIES` (`lib/followups.ts`); a test
fails if they differ. No link for her price: nothing is sent automatically
(Meta rejects an empty parameter).

## The link is `{{2}}`, not a URL button

Same reason as `followup_day1_v1.md`: send-template passes body parameters
only, a dynamic button can only vary the end of one fixed address, and the
wa.me draft carries the link as text, so both read the same.

## MARKETING caveats

A payment link for something she has not bought makes this MARKETING. The
per-recipient cap (#131049) fails after a message id is returned, which is
why the session message inside her window is the main path. Check her thread
to see whether it arrived.
