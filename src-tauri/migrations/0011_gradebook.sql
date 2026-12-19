-- Milestone 9: the gradebook. Per-course grade sheets with weighted categories.
--
-- Scores are student records: they cascade from `students` (erasing a student removes them) and
-- from `courses`. Columns are the gradebook's own items; a column may be linked to a Milestone 8
-- assessment (which only fills in its title, points, date and rubric) and stays when that
-- assessment is deleted. Grade computation is done in Rust (src-tauri/src/gradebook/compute.rs);
-- nothing computed is stored except the points a rubric selection adds up to.

-- One row per course that has a grade sheet: how results are shown.
CREATE TABLE grade_settings (
  course_id  TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  -- Letter bands, best first: [{"label":"A","min":90}, …]; the last band starts at 0.
  scale_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(scale_json)),
  decimals   INTEGER NOT NULL DEFAULT 1 CHECK (decimals BETWEEN 0 AND 2),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- Weights are relative: categories with nothing graded yet are left out and the others share
-- their weight. `drop_lowest` drops that many of a student's lowest scores (by percentage).
CREATE TABLE grade_categories (
  id          TEXT PRIMARY KEY,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  weight      REAL NOT NULL CHECK (weight >= 0 AND weight <= 1000),
  drop_lowest INTEGER NOT NULL DEFAULT 0 CHECK (drop_lowest BETWEEN 0 AND 20),
  color       TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_grade_categories_course ON grade_categories(course_id, position);

CREATE TABLE grade_columns (
  id            TEXT PRIMARY KEY,
  course_id     TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  category_id   TEXT REFERENCES grade_categories(id) ON DELETE SET NULL,
  assessment_id TEXT REFERENCES assessments(id) ON DELETE SET NULL,
  rubric_id     TEXT REFERENCES rubrics(id) ON DELETE SET NULL,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  short_title   TEXT NOT NULL DEFAULT '',
  max_points    REAL NOT NULL CHECK (max_points > 0 AND max_points <= 10000),
  due_on        TEXT CHECK (due_on IS NULL OR date(due_on) = due_on),
  -- 0: shown but not counted (practice); extra credit adds points without adding to the total.
  counts        INTEGER NOT NULL DEFAULT 1 CHECK (counts IN (0,1)),
  extra_credit  INTEGER NOT NULL DEFAULT 0 CHECK (extra_credit IN (0,1)),
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_grade_columns_course ON grade_columns(course_id, position);
-- One column per assessment.
CREATE UNIQUE INDEX ux_grade_columns_assessment ON grade_columns(assessment_id) WHERE assessment_id IS NOT NULL;

-- A cell. No row means not graded yet. `status`: '' (scored, or empty with only a comment or a
-- late mark), 'missing' (counts as zero) or 'excused' (left out of every average).
CREATE TABLE grade_scores (
  column_id  TEXT NOT NULL REFERENCES grade_columns(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  points     REAL CHECK (points IS NULL OR (points >= 0 AND points <= 100000)),
  status     TEXT NOT NULL DEFAULT '' CHECK (status IN ('','missing','excused')),
  late       INTEGER NOT NULL DEFAULT 0 CHECK (late IN (0,1)),
  comment    TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (column_id, student_id),
  CHECK (status = '' OR points IS NULL)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_grade_scores_student ON grade_scores(student_id);

-- The level reached on each criterion of a rubric-marked column. The cell's points are the
-- rubric score scaled to the column's maximum (stored in grade_scores.points).
CREATE TABLE grade_rubric_scores (
  column_id    TEXT NOT NULL REFERENCES grade_columns(id) ON DELETE CASCADE,
  student_id   TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  criterion_id TEXT NOT NULL REFERENCES rubric_criteria(id) ON DELETE CASCADE,
  level_id     TEXT NOT NULL REFERENCES rubric_levels(id) ON DELETE CASCADE,
  PRIMARY KEY (column_id, student_id, criterion_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_grade_rubric_scores_student ON grade_rubric_scores(student_id);
