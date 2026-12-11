-- The numbers read from her blood report, and the queue of reports waiting to
-- be read. Accessed only through lib/report-markers.ts.
--
-- report_markers: one row per report file saved to her Drive folder.
--   lib/report-save queues it right after the save; the five-minute job
--   (lib/jobs/report-read) reads it through the Anthropic API, then fixed
--   rules (lib/report-read checkReading) set the status.
--
--   file_id      the Drive file id of the saved report.
--   phone_key    SHA-256 of "p:" + her last 10 digits (lib/journey-store
--                hashKey), the same key as 0005, 0014 and 0016.
--   media_id     the WhatsApp media id the file's bytes are fetched by.
--   mime         the file's type as WhatsApp gave it.
--   received_at  when her message with the file arrived.
--   queued_at    when it was queued.
--   status       'queued', 'verified' (every rule passed) or 'needs_check'.
--   reason       for 'needs_check': not_a_lab_report, name_mismatch, no_date,
--                too_old, unparsed_value, no_range, no_consent or unreadable.
--   attempts     runs that took it; after 3 that could not fetch or read the
--                file it is 'needs_check' / unreadable.
--   claimed_at   when a run took it; NULL when none holds it. A claim older
--                than 10 minutes no longer blocks.
--   read_at      when the status was set.
--   model        the model that read it; NULL when the file was never sent.
--   report_date  the date printed on the report, yyyy-mm-dd ('verified' only).
--   markers      JSON list of {name, value, unit, low, high} as printed
--                ('verified' only). Red or green is worked out from these
--                wherever they are shown, never stored.
--
-- report_read_notices: one row per phone. When the report-ask message that
--   carries the report-reading sentence (lib/consent-wording, kind
--   'report_reading') went to her, and that sentence's version. A report
--   received at or after sent_at counts as her consent, which the job stores
--   in consents (0016) before the file is sent anywhere.
--
-- PRIVACY: no raw name, phone or email (see 0001). The name printed on her
-- report is compared in memory and never stored.
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/report-markers.ts also creates these tables lazily, so queueing works
-- before this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS report_markers (
  file_id      TEXT PRIMARY KEY,
  phone_key    TEXT NOT NULL,
  media_id     TEXT NOT NULL,
  mime         TEXT,
  received_at  INTEGER,
  queued_at    INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued',
  reason       TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  claimed_at   INTEGER,
  read_at      INTEGER,
  model        TEXT,
  report_date  TEXT,
  markers      TEXT
);

CREATE INDEX IF NOT EXISTS idx_report_markers_phone ON report_markers (phone_key);

CREATE INDEX IF NOT EXISTS idx_report_markers_status ON report_markers (status, queued_at);

CREATE TABLE IF NOT EXISTS report_read_notices (
  phone_key        TEXT PRIMARY KEY,
  wording_version  TEXT NOT NULL,
  sent_at          INTEGER NOT NULL
);
