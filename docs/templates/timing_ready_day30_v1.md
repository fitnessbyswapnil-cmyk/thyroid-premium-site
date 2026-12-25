# timing_ready_day30_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `timing_ready_day30_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| Header | none |
| Footer | `Reply STOP to stop these messages` |
| Buttons | Visit website, **dynamic** URL: `Answer 2 questions` → `https://www.swapnilumbarkarfitness.in/decode/quiz?again=1&leadId={{1}}` |

## Body (exact)

```text
Hi {{1}}, Swapnil here. A month ago you took my thyroid quiz, and it was not the right time for you to start.

Are you ready to start now? Tap below and answer two short questions. If you can start this month, you can pick a time for your free call.
```

## Sample (for the submission form)

`{{1}}` = `Meera`; button `{{1}}` = `dq_1796186964189_abcdef`

## When it is sent

Once, between day 30 and day 34 after her latest quiz, by the same rules as
`timing_story_day7_v1.md`. Not sent if she has already answered the two
questions in a way that opens the calls or closes them for money.

The code sends `params: [firstName]` and her lead id as the button's `{{1}}`.

## What the link opens

The money and timing questions only (`app/decode/AgainQuestions.tsx`). If she
can pay and start within 30 days she sees the call times. "Not right now" or a
later start shows the matching "not now" screen. The rule is in
`lib/timing-reopen.ts`; a woman the money question closed cannot open the calls
from this link.

## MARKETING caveats

Same as `timing_story_day7_v1.md`: some will be dropped by Meta's per-person
limit (#131049).
