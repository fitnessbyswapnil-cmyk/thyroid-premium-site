-- The day 1, 3 and 7 follow-ups after her roadmap, sent by the five-minute
-- poll (lib/jobs/followups). One row per woman and follow-up day. Accessed
-- only through lib/followups.ts.
--
-- WHY: a send is not idempotent (every one is another message on her phone).
-- The row is the claim a run takes before the message goes, so a retried or
-- overlapping poll sends it once, and the record of when and how it went.
--
--   phone_key   SHA-256 of "p:" + her last 10 digits (lib/journey-store
--               hashKey), the same key as 0003, 0005, 0006 and 0030.
--   day         1, 3 or 7: which follow-up.
--   anchor_at   the moment this round counts from: her roadmap's send time
--               (or her held call's start). A row whose anchor_at is more than
--               8 days before a new round's belongs to an earlier call, and
--               that round may claim it again.
--   claimed_at  when a send started. Set and never cleared while its outcome
--               is unknown; cleared only when WhatsApp refused the send.
--   sent_at     when it went, or NULL.
--   via         session | template.
--   attempts    how many sends were started for this round (at most 3).
--
-- PRIVACY: no raw name, phone or email (see 0001), nothing about her health,
-- and not the words sent.
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/followups.ts also creates this table lazily, so the job works before
-- this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS followup_claims (
  phone_key   TEXT NOT NULL,
  day         INTEGER NOT NULL,
  anchor_at   INTEGER NOT NULL,
  claimed_at  INTEGER,
  sent_at     INTEGER,
  via         TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (phone_key, day)
);
