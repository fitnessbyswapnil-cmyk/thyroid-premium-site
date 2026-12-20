# late_reply_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it: this account has four
similarly named WABAs, and a template was once created on the wrong one.

| Field | Value |
|---|---|
| Name | `late_reply_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 2 |
| `{{1}}` | her first name ("there" when none) |
| `{{2}}` | the day she wrote, in Indian time, like "16 December 2026" |
| Header, footer, buttons | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. You wrote to me on {{2}} about your consultation call and I have not answered you yet. I am sorry for the wait. Please reply to this message and I will answer you here.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `16 December 2026`

> Hi Meera, Swapnil here. You wrote to me on 16 December 2026 about your
> consultation call and I have not answered you yet. I am sorry for the wait.
> Please reply to this message and I will answer you here.

## Its job

She wrote, nobody answered, and her 24-hour window has closed, so a normal
reply no longer reaches her. This says sorry and asks her to reply. Her reply
opens the window again, and he answers her question himself.

## When it is sent

Only by his tap on the desk, never automatically: no poll, job or webhook sends
it. The desk offers it only when all of these are true:

1. She has a booking. The body says "your consultation call".
2. The last message in her chat is hers, and it is unanswered.
3. Her 24-hour window is shut. While it is open he replies in his own words.
4. WhatsApp shows this template as Approved (the `templates` list of the
   desk's `whatsapp_status`).

It goes through `POST /api/admin/send-template` with
`params: [firstName, dayOfHerMessage]` and no button value.

## Why it is worded like this

- UTILITY: it answers a message she sent about a call she booked. It names the
  booking and carries a concrete date, which is what Meta's classifier looks
  for (`docs/webinar-funnel.md` §4). No "free", no price, no offer, no link, no
  client story, no health words.
- It does not repeat what she wrote, so nothing about her health is in it.
- Plain ASCII, no emoji, no em dash. `{{2}}` must be one line: Meta rejects a
  parameter with a newline or a tab.

## After Meta approves it

1. WhatsApp Manager shows it Approved, category **UTILITY**. If Meta files it
   as MARKETING, tell the developer: it would be capped by #131049.
2. Its name is added to `UTILITY_TEMPLATES` in lib/wa-optout.ts (a code
   change). Until then the website treats it as marketing: it is refused for a
   woman who replied STOP, and held for 24 hours after a #131049 block.
