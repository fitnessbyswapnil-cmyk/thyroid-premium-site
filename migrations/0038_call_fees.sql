-- The call fee: one row per order she makes, or per fee the owner waived, and
-- one row per booking of the consultation call. Accessed only through
-- lib/call-fee-store.ts; the rules are in lib/call-fee.ts.
--
-- call_fees
--   order_id      fee_<lead id>_<ms> at Cashfree; waive_<lead id>_<ms> for a
--                 fee the owner waived.
--   status        created, paid, waived, used, refunded, extra.
--   amount        in rupees; 0 for a waived fee.
--   session_id    Cashfree's payment page, so an unpaid order can be reopened.
--   checked_at    when Cashfree was last asked about an unpaid order.
--   valid_until   an unused fee opens the calendar until then.
--   booking_uid   the Cal.com booking the fee covers now, and its start.
--   booking_at
--   bookings      bookings made on this fee; moves: times the call was moved.
--   schedule_uid  the one booking whose Schedule event this fee stands for.
--   nudge1_at     when each "pick your time" message was taken for sending.
--   nudge2_at
--   no_time_at    when she said that no open time suits her.
--   refund_why    he_cancelled or he_missed.
--   acked         desk cards he has answered, comma separated.
--
-- call_fee_bookings
--   kind          paid, waived, none (booked with no fee), before (booked
--                 before the fee existed).
--   schedule      send or no: whether this booking's Schedule goes to Meta.
--   status        booked, moved, cancelled.
--
-- PRIVACY: no name, phone or email. phone_key is the SHA-256 of "p:" and the
-- last ten digits (lib/journey-store.ts).
--
-- Every time is Unix epoch MILLISECONDS.
--
-- lib/call-fee-store.ts also creates these tables lazily; a test holds the two
-- equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS call_fees (
  order_id      TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL,
  phone_key     TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL,
  amount        REAL NOT NULL,
  created_at    INTEGER NOT NULL,
  session_id    TEXT,
  checked_at    INTEGER,
  paid_at       INTEGER,
  valid_until   INTEGER,
  booking_uid   TEXT,
  booking_at    INTEGER,
  bookings      INTEGER NOT NULL DEFAULT 0,
  moves         INTEGER NOT NULL DEFAULT 0,
  used_why      TEXT,
  schedule_uid  TEXT,
  nudge1_at     INTEGER,
  nudge2_at     INTEGER,
  no_time_at    INTEGER,
  refund_why    TEXT,
  acked         TEXT NOT NULL DEFAULT '',
  updated_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_call_fees_lead ON call_fees (lead_id);

CREATE INDEX IF NOT EXISTS idx_call_fees_phone ON call_fees (phone_key);

CREATE TABLE IF NOT EXISTS call_fee_bookings (
  uid         TEXT PRIMARY KEY,
  lead_id     TEXT NOT NULL,
  phone_key   TEXT NOT NULL DEFAULT '',
  order_id    TEXT,
  kind        TEXT NOT NULL,
  schedule    TEXT NOT NULL,
  start_ms    INTEGER NOT NULL,
  status      TEXT NOT NULL,
  acked       TEXT NOT NULL DEFAULT '',
  at          INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_call_fee_bookings_lead ON call_fee_bookings (lead_id);
