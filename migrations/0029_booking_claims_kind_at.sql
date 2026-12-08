-- booking_claims (0008) gains one index, for the no-show rebook (WA-09).
--
-- When he marks a call "No, no-show", the call-outcome route writes a row
-- (uid, 'noshow_marked', at = the SLOT START in Unix epoch milliseconds). The
-- 5-minute poll then asks for "rows of kind 'noshow_marked' whose slot was 2 to
-- 24 hours ago and which have no 'noshow_rebook' row yet". The primary key is
-- (uid, kind), which does not help a read by kind and time; this index does.
--
-- No new table and no new column. Nothing about her is stored: the row is the
-- Cal.com booking uid, a fixed word, and a time.
--
-- The worker also creates this index itself the first time a no-show is marked
-- (lib/show-up.ts BOOKING_CLAIMS_KIND_AT_INDEX_SQL; a test holds the two
-- equal), so applying this file is safe at any time, before or after.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE INDEX IF NOT EXISTS idx_booking_claims_kind_at ON booking_claims (kind, at);
