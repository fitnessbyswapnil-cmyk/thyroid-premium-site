# assessment_result_v2

**SUBMITTED 7-Dec-2026** in WhatsApp Manager to WABA `976081968452524`
("Heal Thyroid With Swapnil", +91 79784 60386) as UTILITY, with the rest of the
premium copy (`docs/whatsapp-premium-copy-2026-12-07.md`, Part B). It replaces
`assessment_result_v1` (`assessment_result_v1.md`, approved 2-Dec-2026) with the
same parameters and the same button. It is sent by `sendAssessmentResult` in
`lib/whatsapp.ts` (`ASSESSMENT_RESULT_TEMPLATE`).

| Field | Value |
|---|---|
| Name | `assessment_result_v2` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 4 |
| `{{1}}` | her first name |
| `{{2}}` | the date she completed the quiz, as she reads it (e.g. "7 December 2026") |
| `{{3}}` | her score out of 100 (the number she saw on screen) |
| `{{4}}` | how many of the 7 markers her answers flagged |
| Button | URL, text "View my result", dynamic: `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId={{1}}` (same link as v1; param = her leadId) |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, here is your thyroid assessment result.

📅 Completed on {{2}}
📊 Score: {{3}}/100
🔎 Markers found: {{4}} of 7

👇 Tap the button below to open your full result page.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, `{{2}}` = `7 December 2026`, `{{3}}` = `43`, `{{4}}` = `3`,
button `{{1}}` = `dq_1796186964189_abcdef`

> Hi Meera, here is your thyroid assessment result.
>
> 📅 Completed on 7 December 2026
> 📊 Score: 43/100
> 🔎 Markers found: 3 of 7
>
> 👇 Tap the button below to open your full result page.

## What changed from v1, and what did not

- **Changed:** the look. Short lines, one emoji per line as structure, the same
  premium voice as the other six templates of 7-Dec-2026.
- **Kept:** every rule from `assessment_result_v1.md`. It is her requested result
  and nothing else: no "book", "consultation", "call", "free" or "offer" line, no
  price, no em dash. It names what she did and carries the date. Booking stays
  one tap away on the result page the button opens, not in the template.

## If Meta approves it as MARKETING

Keep `assessment_result_v1` (set `ASSESSMENT_RESULT_TEMPLATE` back to it). A
marketing result message is caught by Meta's per-person marketing limit
(`#131049`), which is the reason v1 exists.
