# timing_story_day7_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `timing_story_day7_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| Header | none |
| Footer | `Reply STOP to stop these messages` |
| Buttons | Visit website, **static** URL: `Watch her story` → `https://media.swapnilumbarkarfitness.in/videos/kshama-handa-2-weeks.mp4` |

## Body (exact)

```text
Hi {{1}}, Swapnil here. No rush from my side, just one story for you.

Kshama is in her fifties. Half of her thyroid was removed, and years of trying different methods did not work for her. In this short video she tells you, in her own words, what changed.
```

## Sample (for the submission form)

`{{1}}` = `Meera`

## When it is sent

Once, between day 7 and day 10 after her latest quiz, 9 am to 9 pm IST, by the
five-minute poll (`lib/timing-followup.ts`, switch `timing_followup`, which
starts at "Only me"). Only to a woman who answered "In a month or two" or "Just
exploring for now" to the timing question. Never after a booking, a payment or
a STOP reply, and never to a number on the do-not-message list.

The code sends `params: [firstName]` and no button value.

## Why it is worded like this

Every fact about Kshama is already on /decode, beside the same video. No
result is promised, no price, no request to book.

## MARKETING caveats

A client story is marketing. Meta's per-person limit (#131049) drops some
marketing messages after accepting them, so some women will not receive it.
