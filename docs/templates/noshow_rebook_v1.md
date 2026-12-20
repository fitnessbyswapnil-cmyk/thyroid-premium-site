# noshow_rebook_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it: this account has four
similarly named WABAs, and a template was once created on the wrong one.

| Field | Value |
|---|---|
| Name | `noshow_rebook_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name (`firstNameOf` in lib/reminder-plan.ts; "there" when none) |
| Header | none |
| Footer | none |
| Buttons | Visit website, dynamic URL: `Pick a new time` → `https://www.swapnilumbarkarfitness.in/session-booked?leadId={{1}}` |

## Body (exact)

```text
Hi {{1}}, Swapnil here. We could not connect on your consultation call. If you would still like to talk, tap Pick a new time below and choose a slot that suits you. If you did join and I have this wrong, just reply here.
```

## Button (exact)

One "Visit website" button, type **Dynamic**, text `Pick a new time`, URL
`https://www.swapnilumbarkarfitness.in/session-booked?leadId={{1}}`. The code
sends her lead id as the button's `{{1}}` (`buttonParam`), so the booking page
opens with her details filled in. It is the same page "I need a new time"
already uses (`SESSION_BOOKED_BASE` in lib/waiting-nudge.ts).

## Sample (for the submission form)

`{{1}}` = `Meera`; button `{{1}}` = `dq_1796186964189_abcdef`

> Hi Meera, Swapnil here. We could not connect on your consultation call. If
> you would still like to talk, tap Pick a new time below and choose a slot
> that suits you. If you did join and I have this wrong, just reply here.
>
> [Pick a new time]

## When it is sent

Once per booking, by the five-minute poll or by his tap on the desk
(`app/api/admin/send-template`). Both take the same claim first (D1
`booking_claims`, kind `noshow_rebook`), so only one of them can go.

His tap sends it when he presses it. The poll (`lib/show-up.ts`, stage
`noshow_rebook`) sends it 2 to 24 hours after the slot and only between 09:00
and 21:00 IST, when Cal.com still shows that booking live, she has no new call
booked, her Leads row has a lead id, the switch `noshow_rebook` covers her (it
starts at "Only me"), she has not replied STOP, the flag
`show_up_templates_approved` is on, and one of:

1. **He marked the call as not joined** (Today, "No, no-show",
   `app/api/admin/call-outcome`). Marking it as joined before the message goes
   cancels it.
2. **He did not mark it**, nothing in the Calls tab says she attended (no
   Fathom recording in which she spoke, no "joined" from him), **and**
   `lib/fathom-health` says the Fathom pipeline is healthy. While Fathom is
   not healthy nothing goes this way, and the call is listed for his
   "Needs you" (`noShowCasesForOwner` in lib/show-up.ts) so his Joined /
   No-show tap decides.

The code sends `params: [firstName]` and `buttonParam: leadId`.

## Why it is worded like this

- It never says she missed the call: "We could not connect" is true whichever
  side the problem was on, and "If you did join and I have this wrong, just
  reply here" covers the call that happened by phone or was not recorded.
- UTILITY: it is about her booked appointment and how to rebook it. No "free",
  no price, no offer, no client story, no health words.
- Plain ASCII, no emoji, no em dash.

## Risk at submission

Meta's classifier (`docs/webinar-funnel.md` §4) prefers a utility body that
names the booking **and** carries a concrete date. This body names the
booking but, by spec, carries only her first name. If Meta shows "Category
does not match" at submission, the fix is a `v2` that carries the call's date
as `{{2}}` ("...on your consultation call on `{{2}}`"), and the code must send
two parameters in the same commit, or every send fails with 132000.

## After Meta approves the three

This applies to `call_morning_of_v1`, `call_starting_10m_v1` and this one.

1. WhatsApp Manager shows all three Approved, category **UTILITY**. If Meta
   files one as MARKETING, do not go on: tell the developer (it would be
   capped by #131049).
2. Their names are added to `UTILITY_TEMPLATES` in lib/wa-optout.ts (a code
   change), so the STOP rule and the #131049 hold treat them as booking
   messages.
3. Settings: turn on `show_up_templates_approved`. Until then the poll plans
   none of the three.
4. Each switch (`morning_of`, `starting_10m`, `noshow_rebook`) stays on
   "Only me" until he has received that message on his own phone from a test
   booking, then "On".
