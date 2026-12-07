# Two WhatsApp templates to submit (draft, 7 Dec 2026)

Both are **Utility** (about her booked appointment). No teaching content, no client
stories, no price: those would get them filed as Marketing, and Meta could then move
our other reminders to Marketing too. The client story goes out free-form only after
she replies (the switch `PRECALL_STORY_AUTOSEND`, off until you turn it on).

Submit in WhatsApp Manager → Message templates → Create → Utility. Language: English.

**Submit the two "FINAL FOR SUBMISSION" blocks near the end of this file, not the
drafts just below them.** The drafts are kept for the reasoning.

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

Both are already wired in behind the switch `WA_TEMPLATES_V3` (OFF until you turn
it on, see the end of this file). Submit exactly the two blocks below.

---

## FINAL FOR SUBMISSION: `booking_confirmed_free_v3`

| Field | Value |
|---|---|
| Name | `booking_confirmed_free_v3` |
| Category | UTILITY |
| Language | en (English) |
| Header | none |
| Footer | none |

**Body (exact, copy as is)**

```text
Hi {{1}}, your thyroid call with Swapnil is booked for {{2}}.

📄 Before the call, please send a photo of your latest thyroid report (TSH, T3, T4) in this chat. No report yet? Come anyway.

Please tap Confirm my call so I know you will be there.
```

**Buttons** (type: Quick reply, not links)

1. `Confirm my call`
2. `I need to reschedule`

**Sample values**

- `{{1}}` = `Priya`
- `{{2}}` = `Tuesday, 9 December 2026 at 07:00 pm IST`

Changes from the draft above: "free" is gone from the first line (a plain appointment
message is what Meta files as Utility), and the last line names the button exactly.

---

## FINAL FOR SUBMISSION: `call_reminder_1h_v2`

| Field | Value |
|---|---|
| Name | `call_reminder_1h_v2` |
| Category | UTILITY |
| Language | en (English) |
| Header | none |
| Footer | none |

**Body (exact, copy as is)**

```text
Hi {{1}}, your call with Swapnil starts in one hour, at {{2}}.

Join from your phone or laptop here: {{3}}

Please keep your thyroid report and a pen ready.
```

**Buttons**: none.

**Sample values**

- `{{1}}` = `Priya`
- `{{2}}` = `7:00 pm IST`
- `{{3}}` = `https://meet.google.com/abc-defg-hij`

---

## FINAL FOR SUBMISSION: `booking_rescheduled_v1`

Added 7-Dec-2026 after the owner's test: he rescheduled through Cal.com and WhatsApp
said nothing. Sent once per new booking by `/api/cal-webhook` BOOKING_RESCHEDULED
(lib/booking-state), to the women `WA_TEMPLATES_V3` covers. Same two buttons as v3,
so the webhook already answers them: Confirm my call reaches the pre-call story (once
per booking), I need to reschedule gets the link of her NEW booking.

| Field | Value |
|---|---|
| Name | `booking_rescheduled_v1` |
| Category | UTILITY |
| Language | en (English) |
| Header | none |
| Footer | none |

**Body (exact, copy as is)**

```text
Hi {{1}}, your call with Swapnil is now moved to {{2}}.

Google Meet link: {{3}}

I will send you a reminder before the call. Please tap Confirm my call so I know you will be there.
```

**Buttons** (type: Quick reply, not links)

1. `Confirm my call`
2. `I need to reschedule`

**Sample values**

- `{{1}}` = `Priya`
- `{{2}}` = `Wednesday, 9 December 2026 at 06:00 pm IST`
- `{{3}}` = `https://meet.google.com/abc-defg-hij`

When Cal.com gives no Meet link, `{{3}}` is `in your Cal.com email`. Until Meta approves
the template, the same words go as a free-form text (her 24-hour window is open: she has
just tapped I need to reschedule), ending "If this new time does not suit you, reply here."

---

## FINAL FOR SUBMISSION: `booking_cancelled_v1`

Added 7-Dec-2026: when she cancels her free call on Cal.com, WhatsApp said nothing.
Sent once per cancelled booking by `/api/cal-webhook` BOOKING_CANCELLED
(lib/booking-state), to the women `WA_TEMPLATES_V3` covers. Not sent when the cancel
is part of a reschedule (Cal.com's "Request reschedule"), when the slot has already
started, or when she still has another live booking.

| Field | Value |
|---|---|
| Name | `booking_cancelled_v1` |
| Category | UTILITY |
| Language | en (English) |
| Header | none |
| Footer | none |

**Body (exact, copy as is)**

```text
Hi {{1}}, your call with Swapnil on {{2}} is cancelled.

If you still want to talk, you can pick a new time with the button below.

If you did not cancel this call, just reply to this message.
```

**Buttons** (type: Visit website, static URL, no variable)

1. `Pick a new time` → `https://cal.com/swapnilumbarkarfitness/60min`

**Sample values**

- `{{1}}` = `Priya`
- `{{2}}` = `Wednesday, 9 December 2026 at 06:00 pm IST`

The button URL is static, so nothing is sent for it. Until Meta approves the template,
the same words go as a free-form text with the link in the body ("you can pick a new
time here:" and the link on its own line). That arrives only inside her 24-hour window.

---

## Checks all four blocks pass (held by `lib/wa-templates-v3.test.ts`)

- Utility only: no client story, no image, no video, no price, no offer.
- No em dash, simple English, none of the words unlock, elevate, transform, journey, weigh.
- Placeholders run {{1}}, {{2}}, ... with no gap, and the code sends exactly that many
  values: v3 sends 2 (first name, slot), 1h v2 sends 3 (first name, time, Meet link),
  rescheduled v1 sends 3 (first name, new slot, Meet link), cancelled v1 sends 2 (first
  name, the cancelled slot).
- The button labels are the ones the webhook listens for. The cancelled v1 button is a
  static link, so it is never sent as a parameter.

## Status

- 7-Dec-2026: both submitted in WhatsApp Manager (WABA 976081968452524) as Utility.
- `booking_confirmed_free_v3`: APPROVED as Utility the same day, added to
  `UTILITY_TEMPLATES`.
- `call_reminder_1h_v2`: APPROVED as Utility the same day, added to `UTILITY_TEMPLATES`.
- Owner set `PRECALL_STORY_AUTOSEND=owner` and `WA_TEMPLATES_V3=owner` on 7-Dec-2026
  (test identities only). Set both to `on` after his test booking works.
- `booking_rescheduled_v1`: wired 7-Dec-2026 behind the same `WA_TEMPLATES_V3` switch;
  APPROVED as Utility 7-Dec-2026, added to `UTILITY_TEMPLATES`.
- `booking_cancelled_v1`: wired 7-Dec-2026 behind the same `WA_TEMPLATES_V3` switch;
  APPROVED as Utility 7-Dec-2026, added to `UTILITY_TEMPLATES`.
- `call_reminder_24h_v2`: APPROVED as Utility 7-Dec-2026, added to `UTILITY_TEMPLATES`.

## Turning them on (only after Meta approves BOTH as Utility)

0. Turn on the pre-call story first (`PRECALL_STORY_AUTOSEND`, `owner` then `on`), and
   keep it at least as wide as this switch: the "Confirm my call" tap is answered by the
   story, so with the story off her tap gets no reply. Also add both template names to
   `UTILITY_TEMPLATES` in lib/wa-optout.ts once Meta approves them as Utility.
1. `npx wrangler secret put WA_TEMPLATES_V3` and type `owner`. Only your own test
   numbers get the new templates. Book a test call and check: the confirmation with two
   buttons, a tap of each button, and the 1-hour reminder with the Meet link.
2. Then the same command with `on`: everyone.
3. Off at any time: `npx wrangler secret delete WA_TEMPLATES_V3`. Today's templates
   come back from the next message, no deploy.

If Meta files either one as Marketing, do not turn the switch on; tell me first.
