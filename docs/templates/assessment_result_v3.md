# assessment_result_v3

**DRAFT, NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

It is `assessment_result_v2` (`approved/assessment_result_v2.md`) with the same
body, the same four parameters and the same "View my result" button, plus two
quick replies. The code chooses it in `resultTemplateFor` (`lib/welcome-plan.ts`)
only while the flag `result_buttons_template_approved` is on, and never for a
money-gated woman (result-only): she keeps v2.

| Field | Value |
|---|---|
| Name | `assessment_result_v3` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 4, exactly as v2 |
| `{{1}}` | her first name |
| `{{2}}` | the date she completed the quiz, as she reads it, from `formatQuizDate` (e.g. "7 December 2026") |
| `{{3}}` | her score out of 100 (the number she saw on screen) |
| `{{4}}` | how many of the 7 markers her answers flagged |
| Button 1 (index 0) | URL, text "View my result", dynamic: `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}` (param = her leadId, as v2) |
| Button 2 (index 1) | Quick reply, text "Book my call" |
| Button 3 (index 2) | Quick reply, text "I have a question" |
| Header, footer | none |

**Button order matters.** The send fills the URL button at index 0
(`sendWhatsAppTemplate` in `lib/whatsapp.ts` sends `index: '0'`). Put "View my
result" first. If WhatsApp Manager will only save the quick replies before the
URL button, stop and tell the developer: the send then needs that index changed
before the flag goes on. Quick replies take no parameter at send time; a tap
comes back to the webhook as a `button` message whose text is the button text.

## Body (exact, unchanged from v2)

```text
Hi {{1}}, here is your thyroid assessment result.

📅 Completed on {{2}}
📊 Score: {{3}}/100
🔎 Markers found: {{4}} of 7

👇 Tap the button below to open your full result page.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `7 December 2026`, `{{3}}` = `43`, `{{4}}` = `3`,
URL button `{{1}}` = `dq_1796186964189_abcdef`

> Hi Meera, here is your thyroid assessment result.
>
> 📅 Completed on 7 December 2026
> 📊 Score: 43/100
> 🔎 Markers found: 3 of 7
>
> 👇 Tap the button below to open your full result page.
>
> [View my result] [Book my call] [I have a question]

## What each button does

| Button | What the webhook sends back (free-form, her window is open after the tap) |
|---|---|
| View my result | Nothing. It opens her result page. |
| Book my call | `resultButtonReply("book", link)`: "Here is where you pick your time: {link}" and a line asking her to keep a recent thyroid blood report ready. `link` is her filled-in booking page when her lead id is known, else the free call's Cal.com page. |
| I have a question | `resultButtonReply("question", link)`: "Of course. Type your question here and I will reply to you myself." Her tap shows in the inbox; the owner answers by hand. |

## The risk in this version

v2's rule is "no book, consultation, call, free or offer line", because a
booking line is what makes Meta file a result as MARKETING. "Book my call" is a
booking line, on a button. Meta may approve v3 as MARKETING, or approve it as
UTILITY and re-label it later.

- **Approved as UTILITY:** turn `result_buttons_template_approved` on.
- **Approved as MARKETING, or re-labelled later:** leave the flag off (turn it
  off if it is on). v2 keeps going. A marketing result is caught by Meta's
  per-person marketing limit (`#131049`), the reason v1 and v2 exist.

## Why it is worded like this

The body is v2's, word for word, so the only new thing Meta reviews is the two
buttons. No price, no "free", no em dash. Both quick replies are short enough
for one line on a phone (Meta allows 25 characters).
