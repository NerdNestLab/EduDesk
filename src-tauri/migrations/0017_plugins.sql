-- Milestone 15: the plugin host (docs/adr/0015-plugin-host.md).

-- Installed plugins. Their files live in <data folder>/plugins/<id>/ and are checked against
-- files_json (path, size, SHA-256) every time one is served.
CREATE TABLE plugins (
  id               TEXT PRIMARY KEY,           -- the manifest id, e.g. org.example.word-count
  name             TEXT NOT NULL,
  version          TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  author           TEXT NOT NULL DEFAULT '',
  homepage         TEXT,
  entry            TEXT NOT NULL,
  page_title       TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(permissions_json)), -- asked for
  granted_json     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(granted_json)),     -- allowed by the teacher
  files_json       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files_json)),
  trust            TEXT NOT NULL CHECK (trust IN ('verified','signed','unsigned')),
  signer_key       TEXT,                       -- base64 ed25519 public key when signed
  source           TEXT NOT NULL DEFAULT 'file' CHECK (source IN ('file','folder')),
  enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  installed_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- What each plugin keeps for itself (its settings, notes). No foreign key: the teacher may remove a
-- plugin but keep what it saved, which comes back if it is installed again.
CREATE TABLE plugin_kv (
  plugin_id  TEXT NOT NULL,
  key        TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (plugin_id, key)
) STRICT, WITHOUT ROWID;

-- Every request a plugin made and every change the teacher made to it: what was asked and what
-- happened, never the data itself. The newest 1,000 entries per plugin are kept.
CREATE TABLE plugin_audit (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  method    TEXT NOT NULL,
  outcome   TEXT NOT NULL CHECK (outcome IN ('ok','denied','limited','error','blocked','changed')),
  detail    TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX ix_plugin_audit ON plugin_audit(plugin_id, id);
