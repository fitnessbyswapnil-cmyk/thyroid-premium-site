# precall_map_ready_v1

**DRAFT — NOT SUBMITTED.** Nothing in this file has been sent to Meta. It is
submitted only after the owner OKs the text, by him, in WhatsApp Manager on
WABA `976081968452524` ("Heal Thyroid With Swapnil", +91 79784 60386). Check the
WABA id **and** the phone before creating it.

| Field | Value |
|---|---|
| Name | `precall_map_ready_v1` |
| Category | UTILITY |
| Language | English (`en`) |
| Body parameters | 1 |
| `{{1}}` | her first name |
| Button | URL, text "Open my map", dynamic: `https://www.swapnilumbarkarfitness.in/map/{{1}}` (param = her private token, 43 characters) |
| Header, footer | none |

## Body (exact)

```text
Hi {{1}}, Swapnil here. Your Blocker Map for your booked consultation call is ready. It is one page to read before we speak. Tap the button below to open it.
```

## Sample (for the submission form)

`{{1}}` = `Meera`, button `{{1}}` = `AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`

> Hi Meera, Swapnil here. Your Blocker Map for your booked consultation call
> is ready. It is one page to read before we speak. Tap the button below to
> open it.

## Its job

Before her call, she gets one private page made from her quiz answers (and,
once her report is read and checked, its values). This template carries the
link when her 24-hour window is shut. Inside the window the same link goes as
a free-form text (`lib/blocker-copy.ts` `MESSAGES`), which needs no template.

## When it is sent

By the five-minute poll (`lib/jobs/blocker-map.ts`), never by a tap, and only
when all of these hold:

- her booking is live on the Leads sheet and her call is at least an hour away;
- the `blocker_map` switch covers her (starts at "owner": his test identities only);
- she has not replied STOP;
- it is 09:00 to 21:00 IST;
- her window is shut and `precall_map_template_approved` is on.

Until he turns that flag on (after Meta shows this template approved as
**Utility**), a woman whose window is shut simply gets no map message.

The code sends `params: [firstName]` and the button parameter `token`
(`sendWhatsAppTemplate(to, "precall_map_ready_v1", [first], language, token)`).

## Why it is worded like this

UTILITY needs the body to name the booking: "your booked consultation call"
does that. No "free", no offer, no price, nothing about her health, no emoji,
no em dash. The link carries no name or phone: only a random token.

## If Meta approves it as MARKETING

Do not turn `precall_map_template_approved` on. A marketing message is caught
by Meta's per-person marketing limit (#131049) and this map must never go as
MARKETING. Delete it, then resubmit the same body as `precall_map_ready_v2`
with a concrete date added (`{{2}}`, the call's date and time), which is what
usually keeps a message in UTILITY, and change `MAP_TEMPLATE` and the code's
params together.
