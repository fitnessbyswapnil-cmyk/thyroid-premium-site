-- 0039_call_picks.sql
-- The call time she picked before she paid, and what became of it at Cal.com
-- (lib/call-pick.ts). order_id '' is the pick she has not taken to a payment
-- yet; every other row belongs to one call-fee order and may be booked on that
-- fee only. state: new, asked, booked, taken, refused, not_made.
-- `details` is emptied when the answer is known. Rows are deleted after 2 days,
-- a booked or unanswered one once its time has begun.

CREATE TABLE IF NOT EXISTS call_picks (
  lead_id    TEXT NOT NULL,
  order_id   TEXT NOT NULL DEFAULT '',
  slot       TEXT NOT NULL,
  details    TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'new',
  picked_at  INTEGER NOT NULL,
  asked_at   INTEGER,
  looked_at  INTEGER,
  uid        TEXT,
  booked_at  INTEGER,
  PRIMARY KEY (lead_id, order_id)
);
