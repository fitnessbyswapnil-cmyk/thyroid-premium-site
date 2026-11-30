-- What happened to every WhatsApp message the site sent: sent, delivered,
-- read or failed, from Meta's status webhooks. Accessed only through
-- lib/wa-status.ts.
--
-- WHY: the send API's message id only means Meta ACCEPTED the message. A
-- template can be accepted and then dropped (Meta's marketing frequency cap,
-- #131049), and delivered/read used to reach Workers Logs only, which keep
-- about seven days. One row per message answers "did it arrive, did she read
-- it" for as long as the row is kept.
--
-- ONE ROW PER message_id, moving only forward: sent -> delivered -> read.
-- 'failed' overwrites anything and nothing overwrites it.
--
-- PRIVACY: no raw name, phone, email or message text. message_id is Meta's
-- wamid. phone_key is the SHA-256 of "p:" + the last 10 digits
-- (lib/journey-store hashKey), the same key as migrations/0003, 0005 and 0006;
-- '' when the webhook carried no usable number.
--
-- lib/wa-status.ts also creates this table lazily, so statuses land before
-- this file is applied; applying it keeps the schema on record.
--
-- status_at is Meta's time for the latest status, updated_at the worker's
-- clock when the row last changed. Both Unix epoch MILLISECONDS.
--
-- Numbered 0009, not 0008: 0008 is booking_claims (PR #223). Wrangler
-- records each file by name and applies any it has not applied yet, so the
-- two can merge in either order.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS wa_status (
  message_id  TEXT PRIMARY KEY,
  -- sent | delivered | read | failed
  status      TEXT NOT NULL,
  status_at   INTEGER NOT NULL,
  -- Meta's error code on a failed status (131049 = marketing frequency cap)
  error_code  INTEGER,
  phone_key   TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS wa_status_by_time ON wa_status (status_at);
