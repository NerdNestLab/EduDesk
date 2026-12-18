-- 0003: Trash for deadlines (courses and curriculum nodes already have deleted_at) and full-text search.

ALTER TABLE deadlines ADD COLUMN deleted_at TEXT;

-- Finding trashed rows quickly (Trash view, 30-day purge).
CREATE INDEX ix_courses_deleted   ON courses(deleted_at)          WHERE deleted_at IS NOT NULL;
CREATE INDEX ix_nodes_deleted     ON curriculum_nodes(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX ix_deadlines_deleted ON deadlines(deleted_at)        WHERE deleted_at IS NOT NULL;

-- Global search. Maintained by Rust in the same transaction as each write (src/search.rs);
-- trashed rows stay indexed and are filtered out at query time, so restoring needs no reindex.
CREATE VIRTUAL TABLE search_index USING fts5(
  title, body,
  entity_type UNINDEXED, entity_id UNINDEXED, course_id UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);
