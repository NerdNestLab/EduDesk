-- Milestone 8: question bank, assessments with randomised versions, rubrics.
--
-- Nothing here is about a student: scores and the gradebook come with Milestone 9. Questions,
-- assessments and rubrics belong to a course (deleted with it) or, with course_id NULL, to the
-- shared bank that every course can draw from. They go to the Trash like lessons do.

CREATE TABLE rubrics (
  id          TEXT PRIMARY KEY,
  course_id   TEXT REFERENCES courses(id) ON DELETE CASCADE,   -- NULL = shared
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  origin      TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','template','ai','ai_edited')),
  deleted_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_rubrics_course ON rubrics(course_id);

-- The columns of an analytic rubric (Excellent 4, Good 3, ...).
CREATE TABLE rubric_levels (
  id        TEXT PRIMARY KEY,
  rubric_id TEXT NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL DEFAULT 0,
  label     TEXT NOT NULL CHECK (length(trim(label)) > 0),
  points    REAL NOT NULL CHECK (points >= 0 AND points <= 1000)
) STRICT;
CREATE INDEX ix_rubric_levels ON rubric_levels(rubric_id, position);

-- The rows. A criterion is worth weight × the points of the level reached.
CREATE TABLE rubric_criteria (
  id          TEXT PRIMARY KEY,
  rubric_id   TEXT NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  weight      REAL NOT NULL DEFAULT 1 CHECK (weight > 0 AND weight <= 100),
  outcome_id  TEXT REFERENCES outcomes(id) ON DELETE SET NULL
) STRICT;
CREATE INDEX ix_rubric_criteria ON rubric_criteria(rubric_id, position);

CREATE TABLE rubric_descriptors (
  criterion_id TEXT NOT NULL REFERENCES rubric_criteria(id) ON DELETE CASCADE,
  level_id     TEXT NOT NULL REFERENCES rubric_levels(id) ON DELETE CASCADE,
  text         TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (criterion_id, level_id)
) STRICT, WITHOUT ROWID;

-- body_json holds what depends on the kind (options, accepted answers, pairs, tolerance); Rust
-- checks its shape on every save (assessments::normalize_question).
CREATE TABLE questions (
  id          TEXT PRIMARY KEY,
  course_id   TEXT REFERENCES courses(id) ON DELETE CASCADE,   -- NULL = shared
  kind        TEXT NOT NULL CHECK (kind IN ('single','multiple','true_false','short','numeric','matching','essay')),
  stem        TEXT NOT NULL CHECK (length(trim(stem)) > 0),
  body_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  explanation TEXT NOT NULL DEFAULT '',
  points      REAL NOT NULL DEFAULT 1 CHECK (points > 0 AND points <= 1000),
  difficulty  TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy','medium','hard')),
  bloom       TEXT NOT NULL DEFAULT '' CHECK (bloom IN ('','remember','understand','apply','analyze','evaluate','create')),
  lesson_id   TEXT REFERENCES curriculum_nodes(id) ON DELETE SET NULL,
  rubric_id   TEXT REFERENCES rubrics(id) ON DELETE SET NULL,
  source      TEXT NOT NULL DEFAULT '',                         -- "Campbell Biology, p. 112"
  origin      TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','ai','ai_edited','imported')),
  deleted_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_questions_course ON questions(course_id);

CREATE TABLE question_tags (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  tag         TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(tag)) > 0),
  PRIMARY KEY (question_id, tag)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_question_tags_tag ON question_tags(tag);

CREATE TABLE question_outcomes (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  outcome_id  TEXT NOT NULL REFERENCES outcomes(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, outcome_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE assessments (
  id                TEXT PRIMARY KEY,
  course_id         TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title             TEXT NOT NULL CHECK (length(trim(title)) > 0),
  kind              TEXT NOT NULL DEFAULT 'quiz' CHECK (kind IN ('quiz','test','exam','assignment','project','other')),
  instructions      TEXT NOT NULL DEFAULT '',
  due_on            TEXT CHECK (due_on IS NULL OR date(due_on) = due_on),
  duration_minutes  INTEGER CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 600),
  shuffle_questions INTEGER NOT NULL DEFAULT 0 CHECK (shuffle_questions IN (0,1)),
  shuffle_options   INTEGER NOT NULL DEFAULT 1 CHECK (shuffle_options IN (0,1)),
  rubric_id         TEXT REFERENCES rubrics(id) ON DELETE SET NULL,  -- for work marked as a whole
  deleted_at        TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_assessments_course ON assessments(course_id);

-- In order: a fixed question, a pool ("3 easy questions tagged photosynthesis") or a section
-- heading. Shuffling never crosses a section heading.
CREATE TABLE assessment_items (
  id            TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL DEFAULT 0,
  kind          TEXT NOT NULL CHECK (kind IN ('question','pool','section')),
  question_id   TEXT REFERENCES questions(id) ON DELETE CASCADE,
  title         TEXT NOT NULL DEFAULT '',
  body          TEXT NOT NULL DEFAULT '',
  pool_json     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(pool_json)),
  points        REAL CHECK (points IS NULL OR (points > 0 AND points <= 1000)),  -- overrides the question's
  CHECK ((kind = 'question') = (question_id IS NOT NULL))
) STRICT;
CREATE INDEX ix_assessment_items ON assessment_items(assessment_id, position);
CREATE INDEX ix_assessment_items_question ON assessment_items(question_id);

-- A version is frozen when it is made: the questions as they were, in their order, with the
-- order of their options, so a printed paper and its answer key always match. source_hash tells
-- when the assessment or its questions have changed since.
CREATE TABLE assessment_versions (
  id            TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  label         TEXT NOT NULL,
  seed          INTEGER NOT NULL,
  paper_json    TEXT NOT NULL CHECK (json_valid(paper_json)),
  source_hash   TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (assessment_id, label)
) STRICT;

-- AI drafts of questions and rubrics are analyses too: widen the kinds (SQLite needs a rebuild).
CREATE TABLE ai_analyses_new (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('paper','textbook','review','questions','rubric')),
  run_id       TEXT NOT NULL,
  resource_id  TEXT REFERENCES resources(id) ON DELETE CASCADE,
  lesson_id    TEXT REFERENCES lessons(id) ON DELETE CASCADE,
  course_id    TEXT REFERENCES courses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '{}',
  content_json TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','applied','discarded')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
INSERT INTO ai_analyses_new SELECT * FROM ai_analyses;
DROP TABLE ai_analyses;
ALTER TABLE ai_analyses_new RENAME TO ai_analyses;
CREATE INDEX ai_analyses_resource ON ai_analyses(resource_id, created_at);
CREATE INDEX ai_analyses_lesson ON ai_analyses(lesson_id, created_at);
