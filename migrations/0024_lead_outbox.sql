-- A quiz submission is stored here before the Leads sheet is tried, so a sheet
-- that cannot be written at that moment does not cost the lead (SEC-06).
-- Accessed only through lib/lead-outbox.ts and lib/lead-outbox-run.ts.
--
-- One row per submission, id "<lead id>:<received_at>".
--   pending  stored when she submits, before the sheet write.
--   done     the sheet has her; payload_json is set to NULL in the same statement.
--   dead     seven days of tries did not write her; payload_json is kept for
--            recovery by hand and set to NULL thirty days after received_at.
--
-- PRIVACY: payload_json is what her sheet row is built from (name, number,
-- quiz answers, and the two click-id strings her "FBC" and "FBP" cells are
-- written from). It is the only column in this database with a lead's own
-- details. It is NULL on every row the sheet has, and on every row older than
-- thirty days. last_error holds a status code or an error name, never text
-- from her row. No public route reads this table.
--
-- To check a row from the D1 console, select status and whether the payload
-- is gone, never the payload itself:
--   SELECT status, payload_json IS NULL AS erased, attempts, last_error
--   FROM lead_outbox ORDER BY received_at DESC LIMIT 5;
--
-- lib/lead-outbox.ts also creates this table lazily, so it works before this
-- file is applied; applying it keeps the schema on record.
--
-- Every time column is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS lead_outbox (
  id           TEXT PRIMARY KEY,
  lead_id      TEXT NOT NULL,
  payload_json TEXT,
  status       TEXT NOT NULL CHECK (status IN ('pending','done','dead')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  received_at  INTEGER NOT NULL,
  done_at      INTEGER,
  -- While a timed run is writing this row, the time its hold ends.
  locked_until INTEGER
);

CREATE INDEX IF NOT EXISTS idx_lead_outbox_status ON lead_outbox (status, received_at);
