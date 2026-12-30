-- 0039_call_picks.sql
-- The call time she picked before she paid, and what Cal.com needs to book it.
-- Written by POST /api/call-fee/pick, read once by POST /api/call-fee/book.
-- `details` is emptied when the booking is made. Rows are deleted after 2 days.

CREATE TABLE IF NOT EXISTS call_picks (
  lead_id    TEXT PRIMARY KEY,
  slot       TEXT NOT NULL,
  details    TEXT NOT NULL,
  picked_at  INTEGER NOT NULL,
  tried_at   INTEGER,
  uid        TEXT,
  booked_at  INTEGER
);
