-- One Meta Conversions API send at a time per event_id. Accessed only through
-- lib/ledger.ts (claimMetaSend), called by sendWithLedger in
-- lib/server-tracking.ts before every ledgered send.
--
-- WHY: meta_events is read -> send -> record, so two invocations carrying the
-- same event_id at once both send. On 2-Dec-2026 Cal.com delivered one
-- BOOKING_CREATED twice and Meta received the server Schedule twice. The
-- sender now claims (event_id, kind) with one atomic statement first. A claim
-- is a 60-second lease, not a permanent lock: if its holder dies before
-- recording the send, a later delivery takes it over, so an event is never lost.
--
-- kind is 'live' or 'test' (a Meta Test Events send), so a test send can never
-- hold back the real one.
--
-- PRIVACY: event ids only (never one embedding a phone number; lib/ledger.ts
-- keeps those out). No name, phone or email.
--
-- lib/ledger.ts also creates this table lazily, so the claim works before this
-- file is applied; applying it keeps the schema on record.
--
-- `at` is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS meta_send_claims (
  event_id TEXT NOT NULL,
  -- live | test
  kind     TEXT NOT NULL,
  at       INTEGER NOT NULL,
  PRIMARY KEY (event_id, kind)
);
