-- The desk connection (/api/desk-mcp): who it may never contact, and the sends
-- it has made in the last hour. Accessed only through lib/desk-mcp/guard.ts.
--
-- desk_no_message
--   phone     the last 10 digits of a number no tool may contact
--   added_at  when it was put on the list
--   The list counts only once the settings row desk_no_message_set exists;
--   until then every tool that contacts someone is refused.
--
-- desk_sends
--   token     one per send, so a send that surely did not go can be freed
--   what      SHA-256 of the 10 digits and the words: the same message to the
--             same number within 15 minutes is a double press
--   at        when it was claimed. Rows older than an hour are deleted.
--
-- PRIVACY: desk_no_message holds numbers and nothing else: no name, no reason.
-- desk_sends holds no number and no text.
--
-- The connection's key is a row of settings (desk_mcp_token_hash, its SHA-256
-- only; lib/desk-mcp/key.ts).
--
-- Every *_at column and `at` are Unix epoch MILLISECONDS.
--
-- lib/desk-mcp/guard.ts also creates both tables lazily, so the connection
-- works before this file is applied; a test holds the two equal.
--
-- Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote

CREATE TABLE IF NOT EXISTS desk_no_message (
  phone     TEXT PRIMARY KEY,
  added_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS desk_sends (
  token  TEXT PRIMARY KEY,
  what   TEXT NOT NULL,
  at     INTEGER NOT NULL
);
