-- One WhatsApp booking confirmation per Cal.com booking. Accessed only through
-- lib/booking-state.ts (claimBooking).
--
-- WHY: /api/cal-webhook sends booking_confirmed_free_v2 (or the partner
-- template) from after(). Cal.com can deliver the same BOOKING_CREATED more
-- than once, and the route's in-memory uid set only covers one isolate. The
-- sender claims (uid, 'confirm') first and sends only when its INSERT added
-- the row, so a second delivery on any isolate skips the send.
--
-- PRIVACY: the Cal.com booking uid only. No name, phone or email.
--
-- lib/booking-state.ts also creates this table lazily, so the claim works
-- before this file is applied; applying it keeps the schema on record.
--
-- `at` is Unix epoch MILLISECONDS.
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS booking_claims (
  uid   TEXT NOT NULL,
  -- confirm
  kind  TEXT NOT NULL,
  at    INTEGER NOT NULL,
  PRIMARY KEY (uid, kind)
);
