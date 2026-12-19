-- Milestone 13: Substitute Teacher Mode and the Teaching Portfolio.
--
-- A substitute packet is a day's plan for whoever covers the teacher's classes: the classes of a
-- date (taken from the calendar and the lessons dated that day), the teacher's instructions, and
-- the standing school information (`substitute_info`, written once). Class lists are not stored
-- here: they are read from the student tables only when the packet is exported, and only with
-- the fields the teacher ticked. A save must name the current `revision`.
--
-- The portfolio is the teacher's own record: a profile, and entries (professional development
-- with hours, teaching, service, awards, publications, reflections) with evidence pointing at
-- courses, lessons, library files, documents, concept maps and assessments. Students never
-- appear in it; the teaching record counts them, and only while the privacy lock is open.

CREATE TABLE substitute_info (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE substitute_packets (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL CHECK (length(trim(title)) > 0),
  date         TEXT NOT NULL CHECK (date(date) = date),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  roster_json  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(roster_json)),
  revision     INTEGER NOT NULL DEFAULT 1,
  is_sample    INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_substitute_packets_date ON substitute_packets(date);

CREATE TABLE portfolio_profile (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE portfolio_entries (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('teaching','development','service','award','publication','reflection','other')),
  title        TEXT NOT NULL CHECK (length(trim(title)) > 0),
  start_date   TEXT CHECK (start_date IS NULL OR date(start_date) = start_date),
  end_date     TEXT CHECK (end_date IS NULL OR date(end_date) = end_date),
  organisation TEXT NOT NULL DEFAULT '',
  hours        REAL CHECK (hours IS NULL OR (hours >= 0 AND hours <= 10000)),
  description  TEXT NOT NULL DEFAULT '',
  revision     INTEGER NOT NULL DEFAULT 1,
  is_sample    INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
) STRICT;
CREATE INDEX ix_portfolio_entries_date ON portfolio_entries(start_date);

-- Evidence points into several tables, so triggers (not foreign keys) remove it when the item is
-- deleted for good. An item in the Trash keeps its evidence, so restoring it brings it back.
CREATE TABLE portfolio_evidence (
  entry_id    TEXT NOT NULL REFERENCES portfolio_entries(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('course','lesson','resource','document','concept_map','assessment')),
  target_id   TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (entry_id, target_kind, target_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_portfolio_evidence_target ON portfolio_evidence(target_kind, target_id);

CREATE TRIGGER tr_portfolio_courses AFTER DELETE ON courses BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'course' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_portfolio_nodes AFTER DELETE ON curriculum_nodes BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'lesson' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_portfolio_resources AFTER DELETE ON resources BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'resource' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_portfolio_documents AFTER DELETE ON documents BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'document' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_portfolio_maps AFTER DELETE ON concept_maps BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'concept_map' AND target_id = OLD.id;
END;
CREATE TRIGGER tr_portfolio_assessments AFTER DELETE ON assessments BEGIN
  DELETE FROM portfolio_evidence WHERE target_kind = 'assessment' AND target_id = OLD.id;
END;
