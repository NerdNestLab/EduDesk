-- EduDesk migration 0002 — crash-recovery drafts.
-- The UI journals each unsaved change here immediately; the change is removed in the same
-- transaction that saves it. Rows still present at start-up are changes a crash interrupted.

CREATE TABLE drafts (
  key          TEXT PRIMARY KEY,         -- '<entity_type>:<entity_id>'
  entity_type  TEXT NOT NULL,            -- 'course', 'unit', 'chapter', 'lesson', 'deadline'
  entity_id    TEXT NOT NULL,
  label        TEXT NOT NULL DEFAULT '', -- human-readable title for the recovery dialog
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),  -- the pending write op
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
