# booking_cancelled_v3

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. The owner
submits it himself, in WhatsApp Manager on WABA `976081968452524` ("Heal Thyroid
With Swapnil", +91 79784 60386). Check the WABA id **and** the number ending
60386 before creating it: this account has four similarly named WABAs, and a
template was once created on the wrong one.

It replaces `booking_cancelled_v2`, with the same two parameters. Its button "Pick
a new time" opens our own booking page with her lead id, not Cal.com. The middle
line is worded differently from v2 because Meta rejects a second template with
the same body.

| Field | Value |
|---|---|
| Name | `booking_cancelled_v3` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| `{{2}}` | the cancelled slot with IST, as `booking_cancelled_v2` sends it |
| Button | Visit website, dynamic URL: `Pick a new time` → `https://www.swapnilumbarkarfitness.in/session-booked?leadId={{1}}` |
| Button `{{1}}` | her lead id, so our own booking page opens as hers |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, our call on {{2}} is cancelled.

📅 Still want to talk? Choose a new day and time with the button below.

If you did not cancel this call, just reply here and I will fix it.
```

## Sample (for the submission form)

- Body `{{1}}` = `Meera`
- Body `{{2}}` = `Wednesday, 9 December 2026 at 06:00 pm IST`
- Button address: `https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_1796186964189_abcdef` (a made-up lead id)

> Hi Meera, our call on Wednesday, 9 December 2026 at 06:00 pm IST is
> cancelled.
>
> 📅 Still want to talk? Choose a new day and time with the button below.
>
> If you did not cancel this call, just reply here and I will fix it.
>
> [Pick a new time]

## How to submit it

The words on Meta's screen may differ a little from these.

1. Open WhatsApp Manager. At the top, check the account says WABA
   `976081968452524` and the number ends in 60386. If either is different,
   stop and switch the account.
2. Open Message templates and press Create template.
3. Choose **Utility**, and the plain custom type.
4. Name: `booking_cancelled_v3`. Language: **English**, not English (US) or English (UK).
5. Header: none. Footer: leave it empty.
6. Body: copy the text from "Body (exact)" above and paste it. Change nothing.
   If it asks for the type of variable, choose Number.
7. Buttons: add one, of the type **Visit website**. Button text: `Pick a new time`.
   URL type: **Dynamic**. Address: `https://www.swapnilumbarkarfitness.in/session-booked?leadId=`
   The finished address must end in one `{{1}}`. Some screens add it for
   you; if not, type it. Copy the address from here with care, and check it
   letter by letter: a wrong address cannot be corrected without a new
   submission.
8. Fill in the samples from the section above.
9. Add nothing else: no second button, no picture.
10. Read the preview once against the sample above, then submit.

## After Meta answers

The desk switch is Settings, Automation, "Cancel message with our own page"
(`cancel_page_template_approved`). It starts off, and while it is off
`booking_cancelled_v2` goes exactly as today.

- **Approved as Utility:** press "Meta approved it" on that row. Tell the
  developer too, so the name joins `UTILITY_TEMPLATES` in `lib/wa-optout.ts`.
- **Approved as Marketing, or moved there later:** keep `booking_cancelled_v2`.
  Leave the switch off, or turn it off if it is on.
- **The form says the category does not match:** stop there and do not change it
  to Marketing. Leave the switch off and tell the developer.
- **Rejected as a duplicate:** first check the body you pasted is the one above,
  not v2's. If it is, leave the switch off and tell the developer. Do not delete
  `booking_cancelled_v2` to get around it: it is the message going out now.
- **Rejected for another reason:** leave the switch off and send the developer
  the reason Meta gives.

## When it is sent

Once per cancelled booking, when Cal.com reports the cancel
(`lib/booking-state.ts`), under the same rules as `booking_cancelled_v2`: not for
a cancel that is part of a reschedule, not after the slot has started, and not
when she has another live booking.

This version goes only while the switch is on and her lead id is known, because
the button needs it. A woman with no lead id gets `booking_cancelled_v2`. If
Meta refuses this one at send time, she gets v2.
