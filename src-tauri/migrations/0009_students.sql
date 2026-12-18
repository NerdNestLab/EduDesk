-- Milestone 7: students, enrolments, groups, attendance and participation.
--
-- Everything about a student hangs off `students` with ON DELETE CASCADE, so erasing a student
-- (deleting the row) removes every record about them in one statement. Students are not moved to
-- the Trash: keeping personal data for another 30 days is the opposite of erasing it. Teachers
-- mark students as having left instead (reversible) and erase them when the retention period ends.

CREATE TABLE students (
  id               TEXT PRIMARY KEY,
  given_name       TEXT NOT NULL CHECK (length(trim(given_name)) > 0),
  family_name      TEXT NOT NULL DEFAULT '',
  preferred_name   TEXT NOT NULL DEFAULT '',
  pronouns         TEXT NOT NULL DEFAULT '',
  student_number   TEXT NOT NULL DEFAULT '',   -- the school's own ID
  email            TEXT NOT NULL DEFAULT '',
  guardian_name    TEXT NOT NULL DEFAULT '',
  guardian_contact TEXT NOT NULL DEFAULT '',
  notes            TEXT NOT NULL DEFAULT '',
  support_notes    TEXT NOT NULL DEFAULT '',   -- accommodations; sensitive, never exported by default
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','left')),
  left_on          TEXT CHECK (left_on IS NULL OR date(left_on) = left_on),
  is_sample        INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX ux_students_number ON students(student_number COLLATE NOCASE) WHERE student_number <> '';
CREATE INDEX ix_students_name ON students(family_name COLLATE NOCASE, given_name COLLATE NOCASE);

CREATE TABLE enrollments (
  student_id  TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  enrolled_on TEXT CHECK (enrolled_on IS NULL OR date(enrolled_on) = enrolled_on),
  left_on     TEXT CHECK (left_on IS NULL OR date(left_on) = left_on),
  PRIMARY KEY (student_id, course_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_enrollments_course ON enrollments(course_id);

-- Groups belong to a course; `set_name` keeps several groupings apart ("Lab pairs", "Project teams").
CREATE TABLE student_groups (
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  set_name   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_student_groups_course ON student_groups(course_id, set_name);

CREATE TABLE group_members (
  group_id   TEXT NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, student_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_group_members_student ON group_members(student_id);

-- One register per course and date (several on a date need different titles).
CREATE TABLE attendance_sessions (
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  date       TEXT NOT NULL CHECK (date(date) = date),
  title      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (course_id, date, title)
) STRICT;

CREATE TABLE attendance_records (
  session_id   TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id   TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status       TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  minutes_late INTEGER CHECK (minutes_late IS NULL OR minutes_late >= 0),
  note         TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (session_id, student_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_attendance_student ON attendance_records(student_id);

CREATE TABLE participation (
  id         TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  date       TEXT NOT NULL CHECK (date(date) = date),
  kind       TEXT NOT NULL CHECK (kind IN ('contribution','question','helped','presented','other')),
  points     INTEGER NOT NULL DEFAULT 1 CHECK (points BETWEEN -5 AND 5),
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_participation_student ON participation(student_id);
CREATE INDEX ix_participation_course ON participation(course_id, date);
