-- Women who replied STOP (or "unsubscribe", "band karo", Meta's "Stop
-- promotions" button...) on WhatsApp. Accessed only through lib/wa-optout.ts.
--
-- WHY: the quiz and the privacy page promise "reply stop any time". The
-- webhook records the request here, and every automated sender (the free
-- nudges, the call reminders, the welcome, the booking confirmation,
-- broadcasts) checks this table before it sends. His own replies from the
-- inbox are not automated and are not blocked.
--
-- ONE ROW PER NUMBER: the first time she asked. Nothing clears it yet; how a
-- woman opts back in (START, a fresh quiz) is the owner's decision.
--
-- PRIVACY: no raw name, phone, email or message text. phone_key is the
-- SHA-256 of "p:" + the last 10 digits (lib/journey-store hashKey), the same
-- key as migrations/0003, 0005, 0006 and 0009.
--
-- lib/wa-optout.ts also creates this table lazily, so a STOP is recorded
-- before this file is applied; applying it keeps the schema on record.
--
-- `at` is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS wa_optout (
  phone_key  TEXT PRIMARY KEY,
  at         INTEGER NOT NULL
);
