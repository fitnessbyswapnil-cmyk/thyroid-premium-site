# Two WhatsApp templates to submit (draft, 7 Dec 2026)

Both are **Utility** (about her booked appointment). No teaching content, no client
stories, no price: those would get them filed as Marketing, and Meta could then move
our other reminders to Marketing too. The client story goes out free-form only after
she replies (the switch `PRECALL_STORY_AUTOSEND`, off until you turn it on).

Submit in WhatsApp Manager → Message templates → Create → Utility. Language: English.

---

## 1. `booking_confirmed_free_v3` (replaces v2 once approved)

Why: today the confirmation asks for her report but gives her nothing to tap. A
"Confirm" tap is her own small commitment (fewer no-shows), and it opens the free
24-hour window so the pre-call story can reach her.

**Body**

```
Hi {{1}}, your free thyroid call with Swapnil is booked for {{2}}.

📄 Before the call, send a photo of your latest thyroid report (TSH, T3, T4) in this chat. No report yet? Come anyway.

Please tap Confirm so I know you will be there.
```

- `{{1}}` sample: `Priya` (first name only)
- `{{2}}` sample: `Tue 9 Dec, 7:00 PM IST`

**Buttons** (Quick reply, not links):
1. `Confirm my call`
2. `I need to reschedule`

Note: our code note says buttons can get a template moved to Marketing. Quick-reply
"Confirm / Reschedule" on an appointment is Meta's own example of Utility, so the
risk is low, but if Meta files it as Marketing, do not use it: tell me and we keep v2.

---

## 2. `call_reminder_1h_v2` (replaces `call_reminder_1h` once approved)

Why: today's 1-hour reminder tells her the call starts soon but has no link, and the
Meet link is only in her email. This puts the link where she is looking.

**Body**

```
Hi {{1}}, your call with Swapnil starts in one hour, at {{2}}.

Join from your phone or laptop here: {{3}}

Keep your thyroid report and a pen ready.
```

- `{{1}}` sample: `Priya`
- `{{2}}` sample: `7:00 PM IST`
- `{{3}}` sample: `https://meet.google.com/abc-defg-hij`

No buttons.

---

After both are approved, tell me and I wire them in (the code change is small: the
names, the new parameters, and the Confirm / Reschedule replies).
