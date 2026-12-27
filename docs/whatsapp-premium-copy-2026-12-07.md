# WhatsApp premium copy (7 Dec 2026)

Owner's ask (7-Dec): every message should read as if Swapnil himself is typing,
with clean spacing, a few symbols and at most one professional smiley. "Swapnil
will go through it" read like a bot talking about someone else, so the voice is
first person everywhere ("me", "our call", "I will go through it").

Rules held by the tests: no em or en dash, no price, no story or offer in a
Utility template, none of unlock / elevate / transform / journey / "dive into" /
weigh, at most one smiley face per message, the same placeholders and buttons as
the version it replaces.

Symbols used: ✅ confirmed · 📅 date · ⏰ time · 🔗 link · 📄 report · 👇 button
below · 📊 score · 🔎 markers · 🔄 moved. Smileys: 🙂 or 😊, one per message at most.

## Part A. Free-form replies (sent by the code, live after deploy)

**First Confirm tap** (with the 3 report buttons)

```text
Thank you, Priya 😊

✅ *Your call is confirmed*
📅 Friday, 11 December 2026
⏰ 7:00 pm IST
🔗 Google Meet: https://meet.google.com/abc-defg-hij

One quick question before we talk:
📄 Do you have a recent thyroid blood report (TSH, T3, T4)?

I may use a private AI tool to read the numbers.
```

The last line was added on 9 Dec 2026 (WA-06). It is the only wording change
since 7 Dec.

**Later tap** (`moved`: the second line is "Your call was moved. Here is the new time:")

```text
You are all set, Priya ✅

📅 Friday, 11 December 2026
⏰ 7:00 pm IST
🔗 Google Meet: https://meet.google.com/abc-defg-hij

See you on the call 🙂
```

**No booking on this number**

```text
I cannot see a booked call on this number right now.

📅 You can pick a time that suits you here:
{her own booking page when her lead id is known, else https://www.swapnilumbarkarfitness.in/decode}
```

**Call starts within 30 min**

```text
⏰ Our call starts at 7:00 pm IST.

🔗 Join here when it is time:
https://meet.google.com/abc-defg-hij
```

(no link: "🔗 Your Google Meet link is in your Cal.com email.")

**Cal.com could not be read**

```text
Thank you, Priya 😊

✅ Your call is confirmed.
🔗 Your Google Meet link is in your Cal.com email.
```

**Report answers**

- yes: `Perfect 👍` / blank line / `📄 Send a clear photo or the PDF right here, any time before our call.`
- no: `No problem at all 🙂` / blank line / `Come to the call anyway. If you get tested before then (TSH, T3, T4), just send the report here.`
- old: `Send the old one anyway 📄` / blank line / `It still shows me where you started.`

**Report received** (the line the owner flagged)

```text
Got it, thank you Priya 😊

📄 I have your report now. I will go through it properly before our call, so we can spend our time on what matters for you.
```

**Report nudge** (6 h after "yes" or "old")

```text
Hi 🙂 Just a gentle reminder to send your thyroid report here when you get a minute.

📄 No report? That is fine, come to the call anyway.
```

**"I need to reschedule" tap**

```text
No problem 🙂

📅 You can pick a new time for our call here:
https://cal.com/reschedule/<uid>

Swapnil
```

(no link: "No problem 🙂 / blank / Please reply here with a day and time that suits you better, and I will move our call. / blank / Swapnil")

**STOP**: `Done ✅ You will not get any more messages from us.`

**Rescheduled / cancelled text fallbacks** (only until Meta approves those
templates): the same words as the templates in Part B, with the link in the body.

## Part B. New template versions (submitted to Meta, switched on after approval)

Same category (Utility), same placeholders, same buttons as the version each
replaces. The code switches to them only once Meta approves each one as Utility
(then they are added to `UTILITY_TEMPLATES`). Until then the current ones keep
going, nothing breaks.

### `booking_confirmed_free_v4` (replaces v3; {{1}} name, {{2}} slot)

```text
Hi {{1}}, this is Swapnil 🙂

✅ Your thyroid call with me is booked.
📅 {{2}}

📄 *Before the call*
Please send a photo or PDF of your latest thyroid report (TSH, T3, T4) here in this chat. No report yet? Come anyway.

👇 Tap *Confirm my call* so I know you will be there.
```

Buttons (quick reply): `Confirm my call`, `I need to reschedule`.
Sample: Priya / Friday, 11 December 2026 at 07:00 pm IST.

### `booking_rescheduled_v2` (replaces v1; {{1}} name, {{2}} new slot, {{3}} Meet link)

```text
Hi {{1}}, our call has moved 🔄

📅 New time: {{2}}
🔗 Google Meet: {{3}}

I will send you a reminder before the call.
👇 Tap *Confirm my call* so I know you will be there.
```

Buttons (quick reply): `Confirm my call`, `I need to reschedule`.

### `booking_cancelled_v2` (replaces v1; {{1}} name, {{2}} slot)

```text
Hi {{1}}, our call on {{2}} is cancelled.

📅 Still want to talk? Pick a new time with the button below.

If you did not cancel this call, just reply here and I will fix it.
```

Button (visit website, static): `Pick a new time` → https://cal.com/swapnilumbarkarfitness/60min

### `call_reminder_24h_v3` (replaces 24h v2; {{1}} name, {{2}} time without IST)

```text
Hi {{1}}, a quick reminder 🙂

📅 Our thyroid call is tomorrow at {{2}} IST.

📄 If you have a recent thyroid report (TSH, T3, T4), please send it here before the call. No report? Come anyway.

👇 Tap *Confirm my call* so I know you will be there.
```

Buttons (quick reply): `Confirm my call`, `I need to reschedule`.

### `call_reminder_1h_v3` (replaces 1h v2; {{1}} name, {{2}} time with IST, {{3}} Meet link)

```text
Hi {{1}}, our call starts in 1 hour ⏰

📅 Today at {{2}}
🔗 Join here: {{3}}

📄 Please keep your thyroid report and a pen ready. See you soon 🙂
```

No buttons.

### `assessment_result_v2` (replaces v1; {{1}} name, {{2}} date, {{3}} score, {{4}} markers)

```text
Hi {{1}}, here is your thyroid assessment result.

📅 Completed on {{2}}
📊 Score: {{3}}/100
🔎 Markers found: {{4}} of 7

👇 Tap the button below to open your full result page.
```

Button (visit website, dynamic, same as v1): `View my result` →
`https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}`

## Status

- 7-Dec-2026: Part A shipped in code. All six Part B templates submitted in
  WhatsApp Manager (WABA 976081968452524) as Utility, status In review. Switch
  each one on in code only after Meta approves it as Utility. If Meta files one
  as Marketing, keep the old one.
- Same day: `booking_cancelled_v1` and `call_reminder_24h_v2` came back
  approved as Utility and are on `UTILITY_TEMPLATES`.
- Same day, ~14:10 UTC: all six Part B templates APPROVED as Utility; the code
  sends them from PR #263.
