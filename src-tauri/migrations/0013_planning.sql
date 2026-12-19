-- Milestone 11: Semester Auto-Planner and Learning Outcome Mapper.
--
-- The planner's schedule itself is the lessons' planned dates (written through the workspace);
-- only its per-course choices are stored here: lessons whose date is locked, the date range,
-- class days for courses without classes in the calendar, and the options last used.
-- Standards frameworks are the teacher's own lists of standards (shared by all courses). Course
-- outcomes link to standards; the links cascade from both sides. Frameworks go to the Trash.

CREATE TABLE planner_settings (
  course_id     TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE standards_frameworks (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  is_sample   INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE standards (
  id           TEXT PRIMARY KEY,
  framework_id TEXT NOT NULL REFERENCES standards_frameworks(id) ON DELETE CASCADE,
  code         TEXT NOT NULL DEFAULT '',
  text         TEXT NOT NULL CHECK (length(trim(text)) > 0),
  grouping     TEXT NOT NULL DEFAULT '',     -- strand or domain heading, shown as a group
  position     INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX ix_standards_framework ON standards(framework_id, position);

CREATE TABLE outcome_standards (
  outcome_id  TEXT NOT NULL REFERENCES outcomes(id) ON DELETE CASCADE,
  standard_id TEXT NOT NULL REFERENCES standards(id) ON DELETE CASCADE,
  PRIMARY KEY (outcome_id, standard_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_outcome_standards_standard ON outcome_standards(standard_id);
