# call_starting_10m_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it: this account has four
similarly named WABAs, and a template was once created on the wrong one.

| Field | Value |
|---|---|
| Name | `call_starting_10m_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| `{{2}}` | the Google Meet link of this booking, from Cal.com (only a `https://meet.google.com/...` link: no link, no message) |
| Header | none |
| Footer | none |
| Buttons | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. Our consultation call starts in a few minutes. Join with this Google Meet link:
{{2}}
I will be there waiting for you.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `https://meet.google.com/abc-defg-hij`

> Hi Meera, Swapnil here. Our consultation call starts in a few minutes. Join
> with this Google Meet link:
> https://meet.google.com/abc-defg-hij
> I will be there waiting for you.

## When it is sent

By the five-minute poll (`lib/show-up.ts`, stage `starting_10m`), never by a
tap, once per booking (D1 `booking_claims`, kind `starting_10m`):

- more than 4 and at most 15 minutes before her call (so "a few minutes", not
  a number of minutes the poll cannot promise),
- Cal.com shows the booking live and it has a Google Meet link,
- the switch `starting_10m` covers her (it starts at "Only me"),
- she has not replied STOP,
- and the flag `show_up_templates_approved` is on.

The code sends `params: [firstName, meetLink]`. When this message will carry
the link, the 1-hour reminder of a call with under 20 minutes left is not
sent; while the flag is off, the 1-hour reminder always goes.

## Why it is worded like this

- UTILITY: it names the booking ("our consultation call") and carries the
  link she needs to join it.
- The link sits on its own line so WhatsApp makes it tappable. The body does
  not end on it: Meta refuses a body that ends on a parameter.
- No price, no offer, no client story. Plain ASCII, no emoji, no em dash.

## After Meta approves it

See `noshow_rebook_v1.md`, "After Meta approves the three".
