-- A programme payment recorded as her sale without his tap, and what followed
-- it: her onboarding letter and her ThyroWell invite (lib/jobs/sale-auto.ts,
-- inside the five-minute poll). One row per payment. Accessed only through
-- lib/jobs/sale-auto.ts.
--
-- WHY: recording a sale sends Purchase to Meta, and a letter is an email in
-- her inbox; neither may happen twice. The row is the claim the job takes
-- BEFORE it records the sale (INSERT ... ON CONFLICT DO NOTHING: only the run
-- that inserted it goes on), and a payment that has a row is never recorded by
-- the job again, whatever happened to it. The letter and the invite each move
-- 'pending' -> 'working' by one conditional UPDATE before they are done, so
-- two runs cannot both send.
--
--   order_ref     the Cashfree reference, as in payments.order_ref (0001).
--   lead_id       her lead id, as on the payment.
--   amount        the amount recorded as the sale, in rupees.
--   paid_at       when the payment arrived, as in payments.paid_at.
--   sale_state    'claimed' while it is being recorded, then 'recorded' or
--                 'failed'. A failed sale goes back to being a
--                 "Confirm this sale" card.
--   sale_note     the meta status of a recorded sale, or the reason it failed
--                 (a code, never text about her).
--   letter_state  NULL when the letter is not the job's to send; otherwise
--   invite_state  'pending', 'working', and then one of 'sent' / 'queued',
--                 'skipped', 'failed' or 'unsure' (the email may have gone).
--   letter_note   the reason code for the state.
--   invite_note
--   letter_tries  attempts that ended before anything went.
--   invite_tries
--   claimed_at    when the job took the payment.
--   updated_at    when the row last changed; a 'working' step older than ten
--                 minutes is a run that stopped half way.
--
-- PRIVACY: no name, phone, email or anything about her health (see 0001).
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/jobs/sale-auto.ts also creates this table lazily, so the job works
-- before this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS sale_auto (
  order_ref     TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL,
  amount        REAL NOT NULL,
  paid_at       INTEGER NOT NULL,
  sale_state    TEXT NOT NULL,
  sale_note     TEXT,
  letter_state  TEXT,
  letter_note   TEXT,
  letter_tries  INTEGER NOT NULL DEFAULT 0,
  invite_state  TEXT,
  invite_note   TEXT,
  invite_tries  INTEGER NOT NULL DEFAULT 0,
  claimed_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
