-- 0008: AI modules (Milestone 6): page-level text of library files, so citations can be checked
-- against the page they name, and stored analyses (paper, textbook, lesson review). Every
-- analysis is a proposal: nothing in it reaches a course or lesson until the teacher applies it.

-- Text of a stored file, page by page (PDF) or in numbered parts (other documents). Filled the
-- first time an AI module opens the file; removed with the file.
CREATE TABLE resource_pages (
  blob_sha256 TEXT NOT NULL REFERENCES file_blobs(sha256) ON DELETE CASCADE,
  page        INTEGER NOT NULL CHECK (page >= 1),            -- physical page or part number
  text        TEXT NOT NULL,
  PRIMARY KEY (blob_sha256, page)
) STRICT, WITHOUT ROWID;

-- How the file was split: 'pages' (PDF pages) or 'parts' (no page numbers); NULL = not yet.
ALTER TABLE file_blobs ADD COLUMN page_kind TEXT CHECK (page_kind IN ('pages','parts','none'));

-- Printed page number of PDF page 1 minus one (printed = physical + offset). NULL = automatic,
-- from the citation's page range when it fits the file.
ALTER TABLE resources ADD COLUMN page_offset INTEGER;

CREATE TABLE ai_analyses (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('paper','textbook','review')),
  run_id       TEXT NOT NULL,
  resource_id  TEXT REFERENCES resources(id) ON DELETE CASCADE,
  lesson_id    TEXT REFERENCES lessons(id) ON DELETE CASCADE,
  course_id    TEXT REFERENCES courses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '{}',                    -- mode, page range
  content_json TEXT NOT NULL,                                 -- result with its citation checks
  status       TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','applied','discarded')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE INDEX ai_analyses_resource ON ai_analyses(resource_id, created_at);
CREATE INDEX ai_analyses_lesson ON ai_analyses(lesson_id, created_at);
