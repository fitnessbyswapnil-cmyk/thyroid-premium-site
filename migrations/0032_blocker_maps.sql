-- Her Blocker Map: the private one-page link sent before her call by the
-- five-minute poll (lib/jobs/blocker-map.ts) and opened at /map/<token>
-- (app/map/[token]/page.tsx). Accessed only through lib/blocker-map.ts.
--
-- One row per booking and version. A booking is her phone key and her slot:
-- the Leads sheet carries no Cal.com booking uid, so a reschedule (a new slot)
-- is a new booking with its own map.
--
--   phone_key   SHA-256 of "p:" + her last 10 digits (lib/journey-store
--               hashKey), the same key as 0003, 0005, 0013, 0016 and 0030.
--   slot_at     her call's start.
--   version     'quiz' (from her answers) or 'report' (her verified report
--               values too). The 'quiz' row is written the first time the
--               poll sees the booking, with no token, and its created_at is
--               that moment: the "3 hours after booking" clock.
--   token_hash  SHA-256 of "map:" + the link's token. The token itself is
--               never stored. NULL until a send claims the row.
--   created_at  first seen (quiz) or first claimed (report).
--   expires_at  the call's end + 30 days. The link answers 404 after it.
--   claimed_at  when a send took the row. Only an unclaimed, unsent row can
--               be claimed, so two polls cannot both send.
--   sent_at     when WhatsApp accepted the message.
--   channel     'text' (her 24-hour window was open) or 'template'
--               (precall_map_ready_v1).
--   opened_at   her first view of the page, for the desk's "Map opened" chip.
--
-- PRIVACY: no raw name, phone or email (see 0001) and no health value. Her
-- answers and report values are read at view time from the Leads sheet and
-- lib/report-markers, never copied here.
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/blocker-map.ts also creates this table lazily, so the job and the page
-- work before this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS blocker_maps (
  phone_key  TEXT NOT NULL,
  slot_at    INTEGER NOT NULL,
  version    TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  sent_at    INTEGER,
  channel    TEXT,
  opened_at  INTEGER,
  PRIMARY KEY (phone_key, slot_at, version)
);
