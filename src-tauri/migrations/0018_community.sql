-- Milestone 16: the community library (docs/adr/0016-community-library.md).

-- Libraries the teacher added by address. EduDesk ships with none. The library's signing key is
-- pinned when it is added: a later index signed by another key is refused.
CREATE TABLE community_libraries (
  id            TEXT PRIMARY KEY,
  address       TEXT NOT NULL UNIQUE,         -- the index.json address
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  homepage      TEXT,
  public_key    TEXT NOT NULL,                -- base64 ed25519 key, pinned
  index_json    TEXT NOT NULL CHECK (json_valid(index_json)), -- the last checked index, as sent
  index_updated TEXT NOT NULL,                -- the index's own "updated" (older ones are refused)
  fetched_at    TEXT NOT NULL,
  added_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- What was downloaded from a library, so the list can say "you have this version".
CREATE TABLE community_downloads (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id    TEXT NOT NULL REFERENCES community_libraries(id) ON DELETE CASCADE,
  entry_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('package','plugin')),
  version       TEXT NOT NULL DEFAULT '',
  sha256        TEXT NOT NULL,
  downloaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_community_downloads ON community_downloads(library_id, entry_id);
