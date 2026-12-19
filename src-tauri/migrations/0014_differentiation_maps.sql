-- Milestone 12: Differentiated Instruction and the Concept Map Builder.
--
-- An adaptation is a separate, editable version of a lesson for one group of students (more
-- support, an extension, language support, or the teacher's own). The lesson itself is never
-- changed by it. `lesson_hash` is the lesson text the adaptation was made from, so the window can
-- say when the lesson changed afterwards. A save must name the current `revision`.
--
-- A concept map belongs to a course (or none) and optionally to one unit, chapter or lesson. Its
-- concepts and links are rows, saved together with the map's revision. Maps go to the Trash.

CREATE TABLE lesson_adaptations (
  id           TEXT PRIMARY KEY,
  lesson_id    TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  level        TEXT NOT NULL CHECK (level IN ('support','extension','language','custom')),
  title        TEXT NOT NULL CHECK (length(trim(title)) > 0),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','lesson','ai','sample')),
  lesson_hash  TEXT NOT NULL DEFAULT '',
  revision     INTEGER NOT NULL DEFAULT 1,
  is_sample    INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_adaptations_lesson ON lesson_adaptations(lesson_id, created_at);

CREATE TABLE concept_maps (
  id                 TEXT PRIMARY KEY,
  course_id          TEXT REFERENCES courses(id) ON DELETE CASCADE,
  curriculum_node_id TEXT REFERENCES curriculum_nodes(id) ON DELETE SET NULL,
  title              TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description        TEXT NOT NULL DEFAULT '',
  revision           INTEGER NOT NULL DEFAULT 1,
  is_sample          INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_concept_maps_course ON concept_maps(course_id, updated_at);

CREATE TABLE concept_nodes (
  id                TEXT PRIMARY KEY,
  map_id            TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  label             TEXT NOT NULL CHECK (length(trim(label)) > 0),
  description       TEXT NOT NULL DEFAULT '',
  kind              TEXT NOT NULL DEFAULT 'concept' CHECK (kind IN ('concept','example','question','note')),
  color             TEXT NOT NULL DEFAULT '',
  x                 REAL NOT NULL DEFAULT 0,
  y                 REAL NOT NULL DEFAULT 0,
  outcome_id        TEXT REFERENCES outcomes(id) ON DELETE SET NULL,
  resource_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(resource_ids_json)),
  position          INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX ix_concept_nodes_map ON concept_nodes(map_id, position);

CREATE TABLE concept_edges (
  id       TEXT PRIMARY KEY,
  map_id   TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  from_id  TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  to_id    TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  label    TEXT NOT NULL DEFAULT '',
  directed INTEGER NOT NULL DEFAULT 1 CHECK (directed IN (0,1)),
  position INTEGER NOT NULL DEFAULT 0,
  CHECK (from_id <> to_id)
) STRICT;
CREATE INDEX ix_concept_edges_map ON concept_edges(map_id, position);

-- AI drafts of adaptations are analyses too: widen the kinds (SQLite needs a rebuild).
CREATE TABLE ai_analyses_new (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('paper','textbook','review','questions','rubric','differentiate')),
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
