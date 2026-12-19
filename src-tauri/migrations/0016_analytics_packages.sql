-- Milestone 14: Analytics & Reports and Course Packages (docs/adr/0014-analytics-packages.md).

-- A report the teacher saved: its settings only (period, courses, sections); the figures are
-- counted again whenever it is opened, so a saved report never holds student data.
CREATE TABLE saved_reports (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_json)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- Every course package imported, so importing the same course again is recognised and offered as
-- a choice (a new copy, or the earlier import replaced after confirmation), never applied silently.
CREATE TABLE package_imports (
  id               TEXT PRIMARY KEY,
  package_id       TEXT NOT NULL,             -- the package file's own id (one per export)
  source_course_id TEXT NOT NULL,             -- the course's id on the computer it came from
  title            TEXT NOT NULL,
  file_name        TEXT NOT NULL DEFAULT '',
  course_id        TEXT REFERENCES courses(id) ON DELETE SET NULL,
  replaced_course_id TEXT,                    -- the earlier import moved to the Trash, if any
  counts_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(counts_json)),
  imported_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_package_imports_source ON package_imports(source_course_id, imported_at);
