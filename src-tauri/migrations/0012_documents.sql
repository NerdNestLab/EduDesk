-- Milestone 10: documents and presentations.
--
-- One `documents` table for slide decks and printables (handouts, worksheets, other printables).
-- A deck's slides are rows of `slides`; a printable's content is a list of export blocks in
-- `body_json` (the same blocks lessons are exported with). Slides use fixed layouts with named
-- slots (src/core/documents/layouts.json); the slot contents are JSON checked in Rust.
-- Documents are not student data. They go to the Trash, cascade from their course, and keep a
-- link to the lesson they were made from (cleared if that lesson is deleted).

CREATE TABLE documents (
  id            TEXT PRIMARY KEY,
  course_id     TEXT REFERENCES courses(id) ON DELETE CASCADE,
  lesson_id     TEXT REFERENCES curriculum_nodes(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('presentation','handout','worksheet','printable')),
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  theme_id      TEXT NOT NULL DEFAULT 'clean',
  paper         TEXT NOT NULL DEFAULT 'a4' CHECK (paper IN ('a4','us-letter')),
  -- Printables: the blocks of the page ([] for decks).
  body_json     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(body_json)),
  source        TEXT NOT NULL DEFAULT 'manual'
                CHECK (source IN ('manual','lesson','import','sample','deck')),
  -- An imported file's name, and the original kept in the file store ("Open original").
  source_name   TEXT NOT NULL DEFAULT '',
  source_sha256 TEXT REFERENCES file_blobs(sha256),
  -- A hash of the lesson text a document was made from, to tell when the lesson changed since.
  source_hash   TEXT NOT NULL DEFAULT '',
  slide_count   INTEGER NOT NULL DEFAULT 0,
  -- Bumped on every save; a save based on an older revision is refused.
  revision      INTEGER NOT NULL DEFAULT 0,
  is_sample     INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_documents_course ON documents(course_id);
CREATE INDEX ix_documents_lesson ON documents(lesson_id);

CREATE TABLE slides (
  id           TEXT PRIMARY KEY,
  document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  layout       TEXT NOT NULL,
  -- The slots: {"title": {"type":"text","list":"none","paras":[…]}, "image": {"type":"image",…}}.
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  notes        TEXT NOT NULL DEFAULT '',
  hidden       INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_slides_document ON slides(document_id, position);

-- Whole-document snapshots: saved by the teacher, or taken before a version is restored.
CREATE TABLE document_versions (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  label         TEXT NOT NULL,
  reason        TEXT NOT NULL CHECK (reason IN ('manual','before_restore')),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_document_versions ON document_versions(document_id, created_at);

-- The stored images a document uses (in its slides or its versions), so the file store keeps them.
CREATE TABLE document_media (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  sha256      TEXT NOT NULL REFERENCES file_blobs(sha256),
  PRIMARY KEY (document_id, sha256)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_document_media_sha ON document_media(sha256);
