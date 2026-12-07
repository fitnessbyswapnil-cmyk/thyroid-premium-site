-- WhatsApp flow state, two tables. Accessed only through lib/wa-flow-state.ts.
--
-- wa_flow_state: one row per lead phone, keyed by the SHA-256 of "p:<10 digits>"
-- (the same key drive_files.phone_key uses). Her answer to "do you have a
-- recent thyroid report?", when a report file first arrived, when she was last
-- thanked for one, the one free reminder, and when the pre-call story went.
--
-- wa_message_map: the WhatsApp message id (wamid) of each booking message we
-- sent, with the Cal.com booking uid and slot it spoke about, so a "Confirm my
-- call" tap (its context.id is that wamid) resolves to the right booking.
--
-- PRIVACY: hashed phone, booking uid and message ids only. No name, phone or email.
--
-- lib/wa-flow-state.ts also creates these tables lazily, so they work before
-- this file is applied; applying it keeps the schema on record.
--
-- Every time column is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS wa_flow_state (
  phone_key            TEXT PRIMARY KEY,
  -- yes | no | old
  report_answer        TEXT,
  report_asked_at      INTEGER,
  report_answered_at   INTEGER,
  report_received_at   INTEGER,
  report_acked_at      INTEGER,
  report_nudged_at     INTEGER,
  story_at             INTEGER,
  updated_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_message_map (
  message_id  TEXT PRIMARY KEY,
  uid         TEXT NOT NULL,
  -- confirm | rescheduled | reminder
  kind        TEXT NOT NULL,
  start_ms    INTEGER,
  at          INTEGER NOT NULL
);
