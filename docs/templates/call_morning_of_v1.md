# call_morning_of_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it: this account has four
similarly named WABAs, and a template was once created on the wrong one.

| Field | Value |
|---|---|
| Name | `call_morning_of_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| `{{2}}` | her slot time, the clock only, without "IST", from `formatSessionTimeIST` in lib/reminder-plan.ts (e.g. "7:00 pm"). The body adds IST |
| Header | none |
| Footer | none |
| Buttons | Quick reply: `Confirm my call` |

## Body (exact)

```text
Hi {{1}}, Swapnil here. A reminder that your consultation call is today at {{2}} IST. Please tap Confirm my call below so I know you can join. If this time no longer works for you, reply here and I will help you find another slot.
```

## Button (exact)

One quick reply, text `Confirm my call`. It must be exactly these words: the
WhatsApp webhook recognises the tap by this label (`BOOKING_V3_CONFIRM_BUTTON`
in lib/whatsapp.ts) and answers it the way it answers the same button on the
booking confirmation (lib/confirm-reply.ts). No URL button.

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `7:00 pm`

> Hi Meera, Swapnil here. A reminder that your consultation call is today at
> 7:00 pm IST. Please tap Confirm my call below so I know you can join. If this
> time no longer works for you, reply here and I will help you find another
> slot.
>
> [Confirm my call]

## When it is sent

By the five-minute poll (`lib/show-up.ts`, stage `morning_of`), never by a
tap, once per booking (D1 `booking_claims`, kind `morning_of`):

- between 08:30 and 10:00 IST on the day of her call,
- her call is two hours or more away, and she booked it six hours or more ago,
- Cal.com shows the booking live at the time on her Leads row,
- the switch `morning_of` covers her (it starts at "Only me"),
- she has not replied STOP,
- and the flag `show_up_templates_approved` is on.

The code sends `params: [firstName, slotTime]` and no button parameter (a quick
reply needs none).

## Why it is worded like this

- UTILITY needs the body to name the booking and carry a concrete time: "your
  consultation call is today at `{{2}}` IST" does both.
- No "free", no price, no offer, no link, no client story: promotional words
  are what get a utility template reclassified to MARKETING, and marketing
  templates on this WABA hit Meta's per-recipient cap (#131049).
- Plain ASCII, no emoji, no em dash. `{{2}}` is one line.

## After Meta approves it

See `noshow_rebook_v1.md`, "After Meta approves the three": the three show-up
templates share one switch, `show_up_templates_approved`.
