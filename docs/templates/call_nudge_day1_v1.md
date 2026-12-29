# call_nudge_day1_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. The owner
submits it himself, in WhatsApp Manager on WABA `976081968452524` ("Heal Thyroid
With Swapnil", +91 79784 60386). Check the WABA id **and** the number ending
60386 before creating it: this account has four similarly named WABAs, and a
template was once created on the wrong one.

It replaces `free_booking_nudge_v2`: the reminder on the day after the quiz. The
body is the owner's own words, with the price of the call. It is a MARKETING
message, because it invites her to book. Choose Marketing and do not ask Meta to
review the category.

| Field | Value |
|---|---|
| Name | `call_nudge_day1_v1` |
| Category | MARKETING |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| Button | Visit website, dynamic URL: `Pick a time` → `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}` |
| Button `{{1}}` | her lead id, so her own result page opens (the same address as the "View my result" button of `assessment_result_v2`) |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, you finished the thyroid quiz but did not pick a call time. It is 60 minutes, one to one with me, and we go through your latest blood report. The call is ₹199. Book only if you can join on time.
```

## Sample (for the submission form)

- Body `{{1}}` = `Meera`
- Button address: `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId=dq_1796186964189_abcdef` (a made-up lead id)

> Hi Meera, you finished the thyroid quiz but did not pick a call time. It is
> 60 minutes, one to one with me, and we go through your latest blood report.
> The call is ₹199. Book only if you can join on time.
>
> [Pick a time]

## How to submit it

The words on Meta's screen may differ a little from these.

1. Open WhatsApp Manager. At the top, check the account says WABA
   `976081968452524` and the number ends in 60386. If either is different,
   stop and switch the account.
2. Open Message templates and press Create template.
3. Choose **Marketing**, and the plain custom type.
4. Name: `call_nudge_day1_v1`. Language: **English**, not English (US) or English (UK).
5. Header: none. Footer: leave it empty.
6. Body: copy the text from "Body (exact)" above and paste it. Change nothing.
   If it asks for the type of variable, choose Number.
7. Buttons: add one, of the type **Visit website**. Button text: `Pick a time`.
   URL type: **Dynamic**. Address: `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId=`
   The finished address must end in one `{{1}}`. Some screens add it for
   you; if not, type it. Copy the address from here with care, and check it
   letter by letter: a wrong address cannot be corrected without a new
   submission.
8. Fill in the samples from the section above.
9. Add nothing else: no second button, no picture.
10. Read the preview once against the sample above, then submit.

## After Meta answers

One desk switch covers both reminders, this one and `call_nudge_day3_v1`:
Settings, Automation, "Booking reminder templates" (`call_nudge_templates_approved`).
It starts off, and while it is off neither reminder goes.

- **Approved as Marketing:** the expected answer. Once **both** are approved,
  press "Meta approved it" on that row. Women from the last 10 days who have
  not booked then get theirs. If only one is approved, wait for the other.
- **Approved in another category:** also fine. Turn the switch on in the same
  way. The code goes on treating it as a marketing message.
- **Rejected:** leave the switch off. Send the developer the reason Meta gives.
  New words change here and in `FREE_NUDGE_TEXT` (`lib/reminder-plan.ts`) in the
  same commit, then you submit again.
- **The price of the call changes:** an approved body cannot be edited in the
  code. It needs a new template with the new price.

## When it is sent

By the five-minute poll (`app/api/cron/payment-reminder`), only while the switch
is on, between 9 am and 9 pm IST, once, from 20 hours to 3 days after her quiz.

She must have finished the quiz, been offered the call, and not booked. A woman
who paid the call fee never gets it, and neither does one who replied STOP.
Meta's limit on marketing messages (`#131049`) can hold it for a day. When her
24-hour window is open, the same words go as a plain text; a test fails if this
file and that text differ.
