-- Her answer to a consent question, kept as a record: which question, the
-- exact wording version she saw, yes or no, and when. Written by
-- POST /api/consent from the booking card (kind 'call_recording': may the
-- call be recorded). Accessed only through lib/consent.ts (recordConsent).
--
-- ONE ROW PER ANSWER. Rows are only ever inserted, never updated or deleted
-- by the code. A "no" is a row too (granted = 0), so "she did not agree" is a
-- stored fact and not a missing one. If she answers twice, the latest row for
-- her lead_id and kind is her current answer.
--
--   kind             'call_recording' or 'quiz_gate' (lib/consent-wording.ts
--                    CONSENT_KINDS).
--   wording_version  the version of the sentence she was shown, e.g.
--                    'rec-2026-12-a' (CONSENT_WORDING). The words themselves
--                    are in git under that version.
--   granted          1 = she ticked the box, 0 = she left it empty.
--   at               the ISO time in IST with its offset, e.g.
--                    2026-12-10T14:32:05+05:30.
--   source           which form posted it, e.g. 'booking_card'.
--
-- PRIVACY: no raw name, phone or email (see 0001). lead_id is the random id
-- on her Leads row (column "Lead ID"). phone_key is the SHA-256 of "p:" + the
-- last 10 digits (lib/journey-store hashKey), the same key as 0003, 0005,
-- 0006, 0009, 0010 and 0013. page_url is origin + path, never the query
-- string.
--
-- lib/consent.ts also creates this table lazily, so the record works before
-- this file is applied; applying it keeps the schema on record.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS consents (
  id              INTEGER PRIMARY KEY,
  lead_id         TEXT NOT NULL,
  phone_key       TEXT,
  kind            TEXT NOT NULL,
  wording_version TEXT NOT NULL,
  granted         INTEGER NOT NULL CHECK (granted IN (0, 1)),
  at              TEXT NOT NULL,
  page_url        TEXT,
  source          TEXT
);

CREATE INDEX IF NOT EXISTS idx_consents_lead ON consents (lead_id);
