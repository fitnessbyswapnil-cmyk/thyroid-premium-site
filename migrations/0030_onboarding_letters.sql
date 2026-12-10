-- Her onboarding letter, emailed from his own Gmail through the Apps Script
-- bridge (scripts/drive-bridge.gs sendLetter) by POST /api/admin/onboarding/send.
-- One row per letter. Accessed only through lib/onboarding-send.ts.
--
-- WHY: a send is not idempotent (every one is another email in her inbox).
-- The row is the claim a press takes before the email goes, so a double
-- click or two devices send it once, and the record of when it went, so the
-- button can say "Sent" and a second send needs an explicit resend.
--
--   letter_id         the letter's id from the dashboard.
--   phone_key         SHA-256 of "p:" + her last 10 digits (lib/journey-store
--                     hashKey), the same key as 0003, 0005, 0013 and 0016.
--   drive_file_id     the PDF in her Drive folder that was attached.
--   sent_at           when the last send went, or NULL before the first.
--   claimed_at        when a send in progress started; NULL when none is. A
--                     claim older than 2 minutes no longer blocks a send.
--   gmail_message_id  Gmail's id for the last email sent.
--   send_count        how many emails have gone for this letter.
--
-- PRIVACY: no raw name, phone or email (see 0001), and nothing about her
-- health. The address and the letter itself live only in his Gmail and Drive.
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/onboarding-send.ts also creates this table lazily, so sending works
-- before this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS onboarding_letters (
  letter_id        TEXT PRIMARY KEY,
  phone_key        TEXT NOT NULL,
  drive_file_id    TEXT,
  sent_at          INTEGER,
  claimed_at       INTEGER,
  gmail_message_id TEXT,
  send_count       INTEGER NOT NULL DEFAULT 0
);
