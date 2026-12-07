-- The WhatsApp reports in drive_files (0005) become an index the CRM can
-- read (GET /api/admin/reports, lib/report-save.ts listReports): what the
-- file is, when she sent it, which message it came in, and where it went.
--
-- Columns, all nullable (rows written before this have none of them):
--   file_name    the name the copy has in his Drive, "Report · <IST date> ·
--                <her file's name, or photo>.<ext>". Can carry whatever she
--                named her file.
--   mime         the file's type, e.g. application/pdf.
--   received_at  the WhatsApp message's time, Unix epoch MILLISECONDS.
--   message_id   the WhatsApp message id (wamid.…).
--   folder_id    her Drive folder's id, when the Apps Script says it (the
--                deployed v3 does not yet, so usually NULL).
--
-- The kind column now also holds 'pending:<reason>': a save that was tried
-- and missed, which the retry job (every 15 minutes, /api/cron/meta-retry)
-- tries again. 'skip:<reason>' stays final. Her number is still only
-- phone_key, the hash.
--
-- idx_drive_files_saved: the CRM reads "rows written since", by saved_at.
--
-- lib/report-save.ts adds these columns itself on first use (ensureTable,
-- one ALTER at a time, "duplicate column" ignored), so the reports work
-- before this file is applied. SQLite has no ADD COLUMN IF NOT EXISTS: if the
-- worker has already added them, applying this file fails with "duplicate
-- column name" and changes nothing. Apply it before the deploy, or not at all.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

ALTER TABLE drive_files ADD COLUMN file_name TEXT;
ALTER TABLE drive_files ADD COLUMN mime TEXT;
ALTER TABLE drive_files ADD COLUMN received_at INTEGER;
ALTER TABLE drive_files ADD COLUMN message_id TEXT;
ALTER TABLE drive_files ADD COLUMN folder_id TEXT;

CREATE INDEX IF NOT EXISTS idx_drive_files_saved ON drive_files (saved_at);
