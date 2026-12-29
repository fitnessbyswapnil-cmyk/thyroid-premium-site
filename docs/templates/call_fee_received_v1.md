# call_fee_received_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. The owner
submits it himself, in WhatsApp Manager on WABA `976081968452524` ("Heal Thyroid
With Swapnil", +91 79784 60386). Check the WABA id **and** the number ending
60386 before creating it: this account has four similarly named WABAs, and a
template was once created on the wrong one.

It goes to a woman who paid the call fee and did not pick a time. It is about her
own payment and the step that is still open, so it is a UTILITY message.

| Field | Value |
|---|---|
| Name | `call_fee_received_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| Button | Visit website, dynamic URL: `Pick my time` → `https://www.swapnilumbarkarfitness.in/session-booked?leadId={{1}}` |
| Button `{{1}}` | her lead id, so our own booking page opens as hers |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, I have received your ₹199 for the 60-minute consultation call. You have not picked a time yet. Tap the button below to choose one.
```

## Sample (for the submission form)

- Body `{{1}}` = `Meera`
- Button address: `https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_1796186964189_abcdef` (a made-up lead id)

> Hi Meera, I have received your ₹199 for the 60-minute consultation call. You
> have not picked a time yet. Tap the button below to choose one.
>
> [Pick my time]

## How to submit it

The words on Meta's screen may differ a little from these.

1. Open WhatsApp Manager. At the top, check the account says WABA
   `976081968452524` and the number ends in 60386. If either is different,
   stop and switch the account.
2. Open Message templates and press Create template.
3. Choose **Utility**, and the plain custom type.
4. Name: `call_fee_received_v1`. Language: **English**, not English (US) or English (UK).
5. Header: none. Footer: leave it empty.
6. Body: copy the text from "Body (exact)" above and paste it. Change nothing.
   If it asks for the type of variable, choose Number.
7. Buttons: add one, of the type **Visit website**. Button text: `Pick my time`.
   URL type: **Dynamic**. Address: `https://www.swapnilumbarkarfitness.in/session-booked?leadId=`
   The finished address must end in one `{{1}}`. Some screens add it for
   you; if not, type it. Copy the address from here with care, and check it
   letter by letter: a wrong address cannot be corrected without a new
   submission.
8. Fill in the samples from the section above.
9. Add nothing else: no second button, no picture.
10. Read the preview once against the sample above, then submit.

## After Meta answers

The desk switch is Settings, Automation, "Call fee received"
(`fee_received_template_approved`). It starts off, and while it is off this
message does not go. The desk still shows a card for a woman who paid and picked
no time.

- **Approved as Utility:** press "Meta approved it" on that row. Tell the
  developer too, so the name joins `UTILITY_TEMPLATES` in `lib/wa-optout.ts`.
- **Approved as Marketing, or moved there later:** it can still go, but Meta's
  limit on marketing messages may stop it for some women. Tell the developer.
- **Rejected:** leave the switch off. Send the developer the reason Meta gives.
  New words change here and in `CALL_FEE_RECEIVED_TEXT` (`lib/jobs/call-fee.ts`)
  in the same commit, then you submit again.
- **The price of the call changes:** an approved body cannot be edited in the
  code. It needs a new template with the new price.

## When it is sent

By the five-minute poll (`lib/jobs/call-fee.ts`), only while the switch is on
(the worker variable `AUTOMATION_JOBS` does not matter for this one):

- 10 minutes after her payment, when she has picked no time;
- once more the next morning at 10, when she still has not.

It stops as soon as she picks a time, or tells us that no open time suits her. A
woman who replied STOP, or is on the do-not-message list, never gets it.
