-- EduDesk migration 0001 — foundation (Milestone 1).
-- Forward-only: once released, never edit this file; add 0002_… instead.
-- Connection pragmas (WAL, foreign_keys, busy_timeout) are set per connection in Rust.
-- Conventions: TEXT ids (ULID-style), ISO-8601 UTC timestamps, STRICT tables,
-- updated_at written by the Rust repo layer on every change, is_sample marks the
-- removable sample workspace loaded on first run.

CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,               -- 'install_id', 'workspace_initialized', 'created_with_version'
  value TEXT NOT NULL
) STRICT;

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,          -- 'appearance.theme', 'dashboard.widgets', 'backup.intervalHours'
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE module_state (
  module_id        TEXT PRIMARY KEY,    -- id from the module registry
  enabled          INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  sidebar_position INTEGER,
  config_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_json)),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- ── Academic structure ───────────────────────────────────────────────
CREATE TABLE academic_years (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL CHECK (end_date >= start_date),
  is_sample   INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  archived_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE terms (
  id               TEXT PRIMARY KEY,
  academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  start_date       TEXT NOT NULL,
  end_date         TEXT NOT NULL CHECK (end_date >= start_date),
  position         INTEGER NOT NULL DEFAULT 0,
  is_sample        INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_terms_year ON terms(academic_year_id, position);

-- ── Courses (incl. master courses: is_master = 1, no term) ───────────
CREATE TABLE courses (
  id               TEXT PRIMARY KEY,
  term_id          TEXT REFERENCES terms(id) ON DELETE SET NULL,
  is_master        INTEGER NOT NULL DEFAULT 0 CHECK (is_master IN (0,1)),
  code             TEXT NOT NULL DEFAULT '',
  name             TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  level            TEXT NOT NULL DEFAULT 'undergraduate'
                   CHECK (level IN ('k12','undergraduate','graduate','professional')),
  credits          REAL,
  class_size       INTEGER CHECK (class_size IS NULL OR class_size >= 0),
  meeting_pattern  TEXT NOT NULL DEFAULT '',
  session_minutes  INTEGER NOT NULL DEFAULT 50 CHECK (session_minutes > 0),
  color            TEXT NOT NULL DEFAULT '#3B82F6',
  textbook         TEXT,
  room             TEXT,
  source_course_id TEXT,                -- provenance when duplicated (no FK: the source may be deleted)
  position         INTEGER NOT NULL DEFAULT 0,
  is_sample        INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  archived_at      TEXT,
  deleted_at       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (is_master = 0 OR term_id IS NULL)
) STRICT;
CREATE INDEX ix_courses_term ON courses(term_id, position) WHERE deleted_at IS NULL;

CREATE TABLE outcomes (
  id         TEXT PRIMARY KEY,
  course_id  TEXT REFERENCES courses(id) ON DELETE CASCADE,  -- NULL reserved for framework outcomes (later)
  code       TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  origin_id  TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_outcomes_course ON outcomes(course_id, position);

-- ── Curriculum tree: unit → chapter → (topic) → lesson ───────────────
-- Hierarchy rules (kinds, same course) are enforced in Rust.
CREATE TABLE curriculum_nodes (
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  parent_id  TEXT REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('unit','chapter','topic','lesson')),
  title      TEXT NOT NULL,
  summary    TEXT,
  position   INTEGER NOT NULL DEFAULT 0,
  origin_id  TEXT,                      -- source node when copied (e.g. from a master course)
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_nodes_tree ON curriculum_nodes(course_id, parent_id, position) WHERE deleted_at IS NULL;
CREATE INDEX ix_nodes_parent ON curriculum_nodes(parent_id);

-- ── Lessons (lessons.id = curriculum_nodes.id where kind = 'lesson') ──
CREATE TABLE lessons (
  id              TEXT PRIMARY KEY REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready','taught','skipped')),
  planned_date    TEXT,
  planned_minutes INTEGER NOT NULL DEFAULT 50 CHECK (planned_minutes > 0),
  teacher_notes   TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_lessons_date ON lessons(planned_date) WHERE planned_date IS NOT NULL;

CREATE TABLE lesson_objectives (
  id          TEXT PRIMARY KEY,
  lesson_id   TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  bloom_level TEXT NOT NULL DEFAULT 'understand'
              CHECK (bloom_level IN ('remember','understand','apply','analyze','evaluate','create')),
  outcome_id  TEXT REFERENCES outcomes(id) ON DELETE SET NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  origin      TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human','ai','ai_edited')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_objectives_lesson ON lesson_objectives(lesson_id, position);

CREATE TABLE lesson_sections (
  id           TEXT PRIMARY KEY,
  lesson_id    TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('preparation','introduction','content','activities',
                 'assessment','homework','reflection','custom')),
  title        TEXT NOT NULL,
  content_json TEXT NOT NULL DEFAULT '{"type":"doc","content":[]}' CHECK (json_valid(content_json)),
  content_text TEXT NOT NULL DEFAULT '', -- plain text (source of truth until the rich-text editor lands)
  position     INTEGER NOT NULL DEFAULT 0,
  origin       TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human','ai','ai_edited')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX ux_sections_kind ON lesson_sections(lesson_id, kind) WHERE kind <> 'custom';

CREATE TABLE lesson_components (         -- the visual timeline
  id         TEXT PRIMARY KEY,
  lesson_id  TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES lesson_sections(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('intro','lecture','activity','assessment','discussion','break',
               'homework','reflection','other')),
  title      TEXT NOT NULL,
  minutes    INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 600),
  notes      TEXT,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_components_lesson ON lesson_components(lesson_id, position);

-- ── Weekly schedule and deadlines ────────────────────────────────────
CREATE TABLE schedule_slots (
  id         TEXT PRIMARY KEY,
  course_id  TEXT REFERENCES courses(id) ON DELETE CASCADE,  -- NULL = not tied to a course (office hours, meetings)
  lesson_id  TEXT REFERENCES lessons(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('class','lab','office-hours','meeting','journal-club','other')),
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- ISO, 1 = Monday
  start_time TEXT NOT NULL,                                     -- 'HH:MM'
  end_time   TEXT NOT NULL CHECK (end_time > start_time),
  room       TEXT,
  is_sample  INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_slots_day ON schedule_slots(weekday, start_time);

CREATE TABLE deadlines (
  id         TEXT PRIMARY KEY,
  course_id  TEXT REFERENCES courses(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('exam','assignment','grading','presentation','other')),
  due_at     TEXT NOT NULL,
  done_at    TEXT,
  is_sample  INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_deadlines_due ON deadlines(due_at);

-- ── Navigation helpers ───────────────────────────────────────────────
CREATE TABLE favorites (
  entity_type TEXT NOT NULL CHECK (entity_type IN ('course','lesson','module')),
  entity_id   TEXT NOT NULL,
  title       TEXT NOT NULL,             -- cached for the sidebar
  color       TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (entity_type, entity_id)
) STRICT;

CREATE TABLE recent_items (
  entity_type TEXT NOT NULL CHECK (entity_type IN ('course','lesson')),
  entity_id   TEXT NOT NULL,
  title       TEXT NOT NULL,
  color       TEXT,
  opened_at   TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id)
) STRICT;
CREATE INDEX ix_recent_opened ON recent_items(opened_at DESC);
