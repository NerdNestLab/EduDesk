-- 0005: Resource library. Files are stored once, by content (sha256), under <data>/files/;
-- resources describe them (or a link, book or article without a file) and carry an optional
-- citation as CSL-JSON. Tags, collections and lesson references organise them.

CREATE TABLE file_blobs (
  sha256       TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes >= 0),
  ext          TEXT NOT NULL DEFAULT '',                      -- lower-case, no dot ('pdf', 'docx')
  mime         TEXT NOT NULL DEFAULT 'application/octet-stream',
  text_content TEXT,                                          -- extracted text for search; NULL = none
  text_status  TEXT NOT NULL DEFAULT 'pending'
               CHECK (text_status IN ('pending','done','none','failed')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE resources (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  kind          TEXT NOT NULL CHECK (kind IN ('document','slides','spreadsheet','image','audio','video',
                  'article','book','chapter','webpage','link','other')),
  course_id     TEXT REFERENCES courses(id) ON DELETE SET NULL,   -- NULL = not tied to a course
  blob_sha256   TEXT REFERENCES file_blobs(sha256),               -- NULL = no stored file
  original_name TEXT,                                             -- file name it was imported with
  url           TEXT,
  doi           TEXT,                                             -- lower-case, without https://doi.org/
  csl_json      TEXT,                                             -- citation (CSL-JSON object); NULL = none
  notes         TEXT NOT NULL DEFAULT '',
  is_sample     INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_resources_course  ON resources(course_id) WHERE deleted_at IS NULL;
CREATE INDEX ix_resources_blob    ON resources(blob_sha256) WHERE blob_sha256 IS NOT NULL;
CREATE INDEX ix_resources_doi     ON resources(doi) WHERE doi IS NOT NULL;
CREATE INDEX ix_resources_deleted ON resources(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE tags (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE resource_tags (
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  tag_id      TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (resource_id, tag_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_resource_tags_tag ON resource_tags(tag_id);

CREATE TABLE collections (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  resource_id   TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, resource_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_collection_items_resource ON collection_items(resource_id);

-- Resources a lesson uses or cites, in order, with an optional locator ("p. 12", "ch. 3").
CREATE TABLE lesson_resources (
  lesson_id   TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  locator     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (lesson_id, resource_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_lesson_resources_resource ON lesson_resources(resource_id);
