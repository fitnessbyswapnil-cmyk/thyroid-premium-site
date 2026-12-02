-- Her own browser's IP, user agent and Meta cookies (fbc, fbp) per lead id, so
-- the server-side Meta Schedule sent by /api/cal-webhook (a Cal.com server
-- request) can carry them. fbc/fbp are a fallback only: the booking metadata
-- and request cookies come first.
-- Accessed only through lib/booking-hints.ts (saveBookingHint, readBookingHint).
--
-- WHY: on 2-Dec-2026 the D1 ledger showed client_user_agent on 0% of real
-- server Schedule events (100% of Lead and QuizComplete). /api/quiz-lead sees
-- her real request and saves the hint; /api/cal-webhook reads it by the lead id
-- Cal.com carries in booking metadata.
--
-- PRIVACY: lead id (a random id), IP, user agent and Meta's fbc/fbp cookie
-- values only. No name, phone or email. Rows older than 7 days are deleted on
-- every save and ignored on read.
--
-- lib/booking-hints.ts also creates this table lazily, so the hint works
-- before this file is applied; applying it keeps the schema on record.
--
-- `at` is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS booking_hints (
  lead_id TEXT PRIMARY KEY,
  ip      TEXT,
  ua      TEXT,
  fbc     TEXT,
  fbp     TEXT,
  at      INTEGER NOT NULL
);
