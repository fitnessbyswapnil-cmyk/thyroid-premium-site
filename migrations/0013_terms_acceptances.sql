-- Proof that she accepted the Terms of Service and the No-Refund Policy when
-- she submitted a form (developer instructions §6, "Record of acceptance").
-- Written by /api/quiz-lead, after the lead row is saved. Accessed only
-- through lib/legal/acceptance.ts (recordAcceptance).
--
-- ONE ROW PER SAVED SUBMISSION. Rows are only ever inserted: a resubmission
-- is a second acceptance, never an edit of the first.
--
-- Her name, phone and email "as submitted" are in her Leads row; lead_id
-- points to it (column "Lead ID"). phone_key finds her without the sheet.
--
-- PRIVACY: no raw name, phone or email (see 0001). phone_key is the SHA-256
-- of "p:" + the last 10 digits (lib/journey-store hashKey), the same key as
-- 0003, 0005, 0006, 0009 and 0010. page_url is origin + path, never the query
-- string. ip_address is cf-connecting-ip only.
--
-- accepted_at is the ISO time in IST with its offset, e.g.
-- 2026-12-10T14:32:05+05:30, as the instructions ask. `at` is the same instant
-- in Unix epoch MILLISECONDS, like every other *_at column in this database.
-- lifestyle_ack is for payment forms only; NULL for every other form.
--
-- lib/legal/acceptance.ts also creates this table lazily, so the record works
-- before this file is applied; applying it keeps the schema on record.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS terms_acceptances (
  id             INTEGER PRIMARY KEY,
  lead_id        TEXT,
  phone_key      TEXT,
  terms_version  TEXT NOT NULL,
  terms_accepted INTEGER NOT NULL CHECK (terms_accepted IN (0, 1)),
  lifestyle_ack  INTEGER CHECK (lifestyle_ack IN (0, 1)),
  accepted_at    TEXT NOT NULL,
  page_url       TEXT,
  ip_address     TEXT,
  source         TEXT,
  at             INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_terms_acceptances_lead ON terms_acceptances (lead_id);
CREATE INDEX IF NOT EXISTS idx_terms_acceptances_phone ON terms_acceptances (phone_key);
