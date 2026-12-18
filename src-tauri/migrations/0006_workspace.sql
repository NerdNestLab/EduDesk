-- 0006: Teacher-made lesson templates, and the personal workspace: notes and to-dos that can be
-- linked to courses, units, lessons, resources, deadlines and calendar events.

CREATE TABLE lesson_templates (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description   TEXT NOT NULL DEFAULT '',
  parts_json    TEXT NOT NULL CHECK (json_valid(parts_json)),     -- [{kind, title, share}]
  sections_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sections_json)), -- starter text per section
  objectives_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(objectives_json)),
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE notes (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  is_sample  INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_notes_trash ON notes(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE todos (
  id         TEXT PRIMARY KEY,
  text       TEXT NOT NULL CHECK (length(trim(text)) > 0),
  due_date   TEXT CHECK (due_date IS NULL OR date(due_date) = due_date),  -- YYYY-MM-DD
  done_at    TEXT,
  position   INTEGER NOT NULL DEFAULT 0,
  is_sample  INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- A note or to-do points at things it is about. Owners and targets live in different tables, so
-- triggers (not foreign keys) remove links when either side is deleted for good.
CREATE TABLE entity_links (
  owner_kind  TEXT NOT NULL CHECK (owner_kind IN ('note','todo')),
  owner_id    TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('course','unit','lesson','resource','deadline','event')),
  target_id   TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_kind, owner_id, target_kind, target_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_entity_links_target ON entity_links(target_kind, target_id);

CREATE TRIGGER tr_notes_unlink AFTER DELETE ON notes BEGIN
  DELETE FROM entity_links WHERE owner_kind = 'note' AND owner_id = OLD.id;
END;
CREATE TRIGGER tr_todos_unlink AFTER DELETE ON todos BEGIN
  DELETE FROM entity_links WHERE owner_kind = 'todo' AND owner_id = OLD.id;
END;
CREATE TRIGGER tr_courses_unlink AFTER DELETE ON courses BEGIN
  DELETE FROM entity_links WHERE target_kind = 'course' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_nodes_unlink AFTER DELETE ON curriculum_nodes BEGIN
  DELETE FROM entity_links WHERE target_kind IN ('unit','lesson') AND target_id = OLD.id;
END;
CREATE TRIGGER tr_resources_unlink AFTER DELETE ON resources BEGIN
  DELETE FROM entity_links WHERE target_kind = 'resource' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_deadlines_unlink AFTER DELETE ON deadlines BEGIN
  DELETE FROM entity_links WHERE target_kind = 'deadline' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_events_unlink AFTER DELETE ON calendar_events BEGIN
  DELETE FROM entity_links WHERE target_kind = 'event' AND target_id = OLD.id;
END;
