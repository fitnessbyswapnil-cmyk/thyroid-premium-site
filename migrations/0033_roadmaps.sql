-- Her post-call roadmap: a private page at /r/<token> with the 12-week plan,
-- the price he said and the payment link for that price. One row per call.
-- Written by lib/jobs/roadmap.ts (the five-minute poll), by the Fathom webhook
-- (the price facts read from the transcript) and by his one tap on the desk
-- (the price he confirms). Accessed only through lib/roadmap.ts.
--
--   booking_uid  the Cal.com booking uid of the call (the Calls tab's key).
--   token        43 characters, base64url of 32 random bytes: her page's
--                address. Nothing about her can be read from it.
--   phone_key    SHA-256 of "p:" + her last 10 digits (lib/journey-store
--                hashKey), the same key as 0003, 0005, 0013 and 0016.
--   call_at      when the call started.
--   facts        JSON read from the transcript: the programme totals he said,
--                whether the price was clear, whether a lower figure was
--                offered, and which extras he named. NULL when the call was
--                not read (no recording, or no recording consent).
--   status       new | held | ready | sent. held: waiting for his price tap.
--                ready: the price is set and the message waits for its turn.
--   hold_reason  why it is held, or why a ready one has not gone yet.
--   suggested    the price to offer first on his tap (said on the call, or
--                typed on the desk), or NULL.
--   price        the price on her page, once set.
--   extras       JSON list of the extras shown on her page.
--   claimed_at   when a send in progress started; NULL when none is. A claim
--                older than 2 minutes no longer blocks a send.
--   sent_at      when the message went (or when he marked it sent by hand).
--   sent_via     session | template | phone (he sent the link himself).
--   priced_by    auto (the price read from the call) | owner (his tap).
--   opened_at    when her page was first opened.
--   expires_at   after this her page answers 404. Set with the price.
--
-- PRIVACY: no raw name, phone or email (see 0001), and nothing about her
-- health. The facts are about the price and the programme only.
--
-- Every *_at column is Unix epoch MILLISECONDS.
--
-- lib/roadmap.ts also creates this table lazily, so the job works before this
-- file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS roadmaps (
  booking_uid TEXT PRIMARY KEY,
  token       TEXT NOT NULL UNIQUE,
  phone_key   TEXT NOT NULL,
  call_at     INTEGER,
  facts       TEXT,
  status      TEXT NOT NULL DEFAULT 'new',
  hold_reason TEXT,
  suggested   INTEGER,
  price       INTEGER,
  extras      TEXT,
  claimed_at  INTEGER,
  sent_at     INTEGER,
  sent_via    TEXT,
  priced_by   TEXT,
  opened_at   INTEGER,
  expires_at  INTEGER,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_roadmaps_phone ON roadmaps (phone_key);
