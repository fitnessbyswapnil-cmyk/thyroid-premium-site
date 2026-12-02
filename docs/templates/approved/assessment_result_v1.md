# assessment_result_v1

**SUBMITTED 2-Dec-2026** on the owner's OK, through `POST /api/admin/templates`
to WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386).
Template id `1902795197819236`. **APPROVED as UTILITY by Meta at 16:30 IST,
2-Dec-2026.** It is sent by `sendQuizResult` in `lib/whatsapp.ts` from PR #226.

| Field | Value |
|---|---|
| Name | `assessment_result_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 4 |
| `{{1}}` | her first name |
| `{{2}}` | the date she completed the quiz, as she reads it (e.g. "2 December 2026") |
| `{{3}}` | her score out of 100 (the number she saw on screen) |
| `{{4}}` | how many of the 7 markers her answers flagged |
| Button | URL, text "View my result", dynamic: `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}` (same link as `welcome_lead_score_v2`; param = her leadId) |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, here is the result of the thyroid assessment you completed on {{2}}.

Score: {{3}}/100
Markers found: {{4}} of 7

You can open your result page again at the link below.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `2 December 2026`, `{{3}}` = `43`, `{{4}}` = `3`,
button `{{1}}` = `dq_1796186964189_abcdef`

> Hi Meera, here is the result of the thyroid assessment you completed on
> 2 December 2026.
>
> Score: 43/100
> Markers found: 3 of 7
>
> You can open your result page again at the link below.

## Why it exists

The current first message, `welcome_lead_score_v2`, is MARKETING. Between
8-Sep and 2-Nov-2026, **62 of the 89** sent to real leads came back from Meta
as `#131049`. That error is Meta's per-person limit on marketing messages,
counted across every business. So 70% of women never saw it. Between 24-Aug
and 2-Dec-2026, real leads were sent 114 of the UTILITY templates
(`booking_confirmed_free_v2`, `call_reminder_24h`, `call_reminder_1h`), and 0
were blocked by `#131049`. The live
check on 2-Dec-2026 (the owner's brother, a cold number) got the same
`#131049`.

Meta counts the per-person limit over marketing templates only
(`templates/marketing-templates/per-user-limits`). Moving the first message to
utility is the one change that takes it out of that limit.

## Why it is worded like this

- **Requested by her.** The quiz gate asks "Where should I send it?" and she
  types her WhatsApp number to get this result. Meta's utility definition is
  non-promotional content that she requested, or that is specific to her
  (`templates/template-categorization`).
- **No sales line.** There is no "book", "consultation", "call", "free",
  "offer" or "Swapnil" pitch. Meta has approved templates submitted as utility
  as MARKETING if they contain promotion; that check at submission has run
  since 9-Apr-2025. Meta has also re-labelled live ones as marketing. On
  17-Sep-2026 it re-labelled `thyroid_score_result_v2` for exactly that reason:
  its body invited her to a consultation.
- **Names what she did and carries a date.** Learned 18-Sep-2026
  (`docs/webinar-funnel.md`): Meta's classifier keeps a template as utility
  only when the body names the request it belongs to and carries a concrete
  date.
- **Format rules.** Plain ASCII, no emoji, no em dash. Each parameter is one
  line.
- **Promises only what the page shows.** A fresh visit to the result page
  shows her score and the next step, not the per-marker explanations, so the
  body does not promise a "full report".
- **Booking still offered.** Booking stays one tap away: the result page the
  button opens already has the booking button. That page is not part of the
  template.

## If Meta approves it as MARKETING

Then nothing is gained, so leave it unused and keep `welcome_lead_score_v2`.
Do not use the one-click category review to argue for it: a wrong utility
label risks penalties. Meta escalates from a warning, to a utility rate limit,
to every utility template being treated as marketing for 7 to 30 days, and
that would hit the booking confirmation and call reminders.

## Code change after approval (PR #226)

In the welcome loop of `/api/cron/payment-reminder`, send
`assessment_result_v1` when it is approved, and otherwise fall back to
`welcome_lead_score_v2` as today. The 10-minute delay and the "already
booked, skip" rule stay as they are (#225).
