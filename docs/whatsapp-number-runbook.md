# WhatsApp number: re-subscribe the webhook, re-register the number

`/api/admin/wa-migrate` was retired in Nov-2026 (code kept in
`retired/2026-11/app/api/admin/wa-migrate`). It was the only code that could
make the two Graph calls below. Inbound messages (the admin inbox, reports
saved to Drive, the "got it" reply) depend on the first one, so here they are by hand.
Run them only when something is actually broken.

## Values you need

| What | Where it lives |
| --- | --- |
| WABA id | worker secret `WHATSAPP_WABA_ID` (the current id is in the header of `lib/whatsapp.ts`) |
| Phone number id | worker secret `WHATSAPP_PHONE_NUMBER_ID` |
| Token | worker secret `WHATSAPP_TOKEN`: the System User token with `whatsapp_business_management` |
| PIN (register only) | the 6-digit two-step verification PIN. WhatsApp Manager > the number > Settings > Two-step verification |

Keep the token out of shell history and screenshots. Use Graph API Explorer
(developers.facebook.com/tools/explorer) with the System User token, or read it
into a variable without echoing it: `read -rs WA_TOKEN`.

## 1. Inbound stopped: the app is no longer subscribed to the WABA

Check first (read-only; `/api/admin/wa-account`, which also listed
`subscribed_apps`, was retired on 9-Dec-2026, OPS-03):

```sh
curl -s "https://graph.facebook.com/v21.0/$WABA_ID/subscribed_apps" \
  -H "Authorization: Bearer $WA_TOKEN"
```

If the site's own app is missing, subscribe it again:

```sh
curl -s -X POST "https://graph.facebook.com/v21.0/$WABA_ID/subscribed_apps" \
  -H "Authorization: Bearer $WA_TOKEN"
```

Expect `{"success":true}`. Then WhatsApp the business number from your own phone
and check the message shows up in the inbox. The callback URL and verify token
are set in the Meta app (WhatsApp > Configuration), as described at the top of
`app/api/whatsapp-webhook/route.ts`; this call does not change them.

## 2. The number shows as deregistered / cannot send or receive

```sh
curl -s -X POST "https://graph.facebook.com/v21.0/$PHONE_NUMBER_ID/register" \
  -H "Authorization: Bearer $WA_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"messaging_product":"whatsapp","pin":"<6 digits>"}'
```

Expect `{"success":true}`. Check the PIN is exactly 6 digits before you send:
every attempt counts against Meta's rate limit, and too many lock the number out
for hours. Run step 1 afterwards if inbound does not come back.

## Or bring the old route back

On a branch, then a PR (a push to `main` deploys):

```sh
git mv retired/2026-11/app/api/admin/wa-migrate app/api/admin/wa-migrate
git mv retired/2026-11/lib/wa-migrate.ts lib/wa-migrate.ts
git mv retired/2026-11/lib/wa-migrate.test.ts lib/wa-migrate.test.ts
```

It takes `x-admin-key` and an exact confirm string:
`POST {"action":"subscribe","wabaId":"…","confirm":"SUBSCRIBE"}` or
`POST {"action":"register","phoneNumberId":"…","pin":"……","confirm":"REGISTER"}`.
