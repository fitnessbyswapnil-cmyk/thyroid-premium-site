# roadmap_ready_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `roadmap_ready_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name (`firstName` in lib/draft-message.ts; "there" when there is none) |
| `{{2}}` | the date of her call as she reads it, from `callDateLabel` in lib/roadmap-copy.ts (e.g. "12 December") |
| Header, footer | none |
| Button | one "Visit website" button, text `Open my plan`, dynamic URL `https://www.swapnilumbarkarfitness.in/r/{{1}}`; the button's `{{1}}` is her page's token (43 characters) |

## Body (exact)

```text
Hi {{1}}, Swapnil here. Thank you for your consultation call on {{2}}. The twelve-week plan we discussed on the call is ready for you. Tap the button below to open it.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `12 December`, button `{{1}}` =
`AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`

> Hi Meera, Swapnil here. Thank you for your consultation call on 12
> December. The twelve-week plan we discussed on the call is ready for you. Tap
> the button below to open it.

## Its job

After a consultation call she attended and has not paid for, it brings her to
her private roadmap page (`/r/<token>`): the 12 weeks, how progress is
tracked, what she gets, the price he said on the call and the payment link for
that price. The thank-you line that used to be a separate message is in it,
so she gets one message, not two.

## When it is sent

Automatically, by `lib/jobs/roadmap.ts` in the five-minute poll, only when her
24-hour window is shut and `roadmap_template_approved` is on. Inside her
window the same link goes as a free-form message instead
(`roadmapMessage` in lib/roadmap-copy.ts). Mode `roadmap` decides who may get
it (default: only his own test number). Never before 9 am or after 9 pm IST,
never after a STOP, never twice for one call (a D1 claim is taken first).

## Why it is worded like this

UTILITY needs the body to name the transaction and carry a concrete fact: "your
consultation call on `{{2}}`" and "the plan we discussed on the call" do both.
No price, no "offer", no "free", no discount, no urgency: promotional words are
what get a utility template reclassified to MARKETING, and a MARKETING
template is capped (#131049). The price is on her page, never in the template.
Plain ASCII, no digits of its own ("twelve-week", not "12-week"), no emoji,
no em dash, and it opens "Hi {{1}}, Swapnil here." like the other drafts.
`{{2}}` is one short line: Meta rejects a parameter with a newline or a tab.

The code holds this file to its body: lib/roadmap-copy.test.ts checks that the
body above equals `ROADMAP_TEMPLATE_BODY`, that the category is UTILITY, and
that the button URL is the one the job fills.
