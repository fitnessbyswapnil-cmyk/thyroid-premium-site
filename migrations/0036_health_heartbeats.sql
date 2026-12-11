-- The desk's health dot: each check's current state and when it began, so the
-- desk can say how long a check has been red. Written by runHealthJobs
-- (lib/jobs/health.ts) inside the five-minute poll, read by
-- GET /api/admin/numbers. Accessed only through lib/health-alerts.ts.
--
--   check_key  ads | whatsapp | fathom | meta (lib/health-alerts STORED_CHECKS)
--   state      ok | alert | unknown
--   since      when this state began
--
-- One row per check, four rows at most. A row is written only when its state
-- changes. Nothing is ever sent from here: no message, no Meta event.
--
-- PRIVACY: no name, phone, email, id, count or health data. A state and a time.
--
-- Every *_at column and `since` are Unix epoch MILLISECONDS.
--
-- lib/health-alerts.ts also creates this table lazily, so the job works before
-- this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS health_heartbeats (
  check_key  TEXT PRIMARY KEY,
  state      TEXT NOT NULL CHECK (state IN ('ok', 'alert', 'unknown')),
  since      INTEGER NOT NULL
);
