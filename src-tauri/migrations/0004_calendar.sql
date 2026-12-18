-- 0004: Academic calendar. Dated (optionally repeating) events replace the fixed weekly
-- schedule_slots, and holidays / breaks / no-class days are stored per workspace.

CREATE TABLE calendar_events (
  id             TEXT PRIMARY KEY,
  course_id      TEXT REFERENCES courses(id) ON DELETE CASCADE,  -- NULL = not tied to a course
  title          TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('class','lab','office-hours','meeting','journal-club','exam','other')),
  start_date     TEXT NOT NULL,                                  -- 'YYYY-MM-DD', first occurrence
  end_date       TEXT NOT NULL CHECK (end_date >= start_date),   -- same as start_date unless it spans days
  start_time     TEXT,                                           -- 'HH:MM' local time; NULL = all day
  end_time       TEXT,
  rrule          TEXT,                                           -- RFC 5545 RRULE subset; NULL = happens once
  exdates        TEXT NOT NULL DEFAULT '[]',                     -- JSON array of skipped occurrence dates
  skip_holidays  INTEGER NOT NULL DEFAULT 1 CHECK (skip_holidays IN (0,1)),
  location       TEXT NOT NULL DEFAULT '',
  notes          TEXT NOT NULL DEFAULT '',
  -- A single occurrence of a repeating event that was moved or changed:
  series_id      TEXT REFERENCES calendar_events(id) ON DELETE CASCADE,
  recurrence_date TEXT,                                          -- the series date it replaces
  ics_uid        TEXT UNIQUE,                                    -- UID it was imported with (no duplicates)
  is_sample      INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (start_time IS NULL OR end_date > start_date OR end_time > start_time)
) STRICT;
CREATE INDEX ix_events_start   ON calendar_events(start_date) WHERE deleted_at IS NULL;
CREATE INDEX ix_events_course  ON calendar_events(course_id);
CREATE INDEX ix_events_series  ON calendar_events(series_id) WHERE series_id IS NOT NULL;
CREATE INDEX ix_events_deleted ON calendar_events(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE holidays (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL CHECK (end_date >= start_date),
  kind       TEXT NOT NULL CHECK (kind IN ('holiday','break','no-classes')),
  ics_uid    TEXT UNIQUE,
  is_sample  INTEGER NOT NULL DEFAULT 0 CHECK (is_sample IN (0,1)),
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_holidays_start   ON holidays(start_date) WHERE deleted_at IS NULL;
CREATE INDEX ix_holidays_deleted ON holidays(deleted_at) WHERE deleted_at IS NOT NULL;

-- Each weekly slot becomes a weekly event that runs through its course's term. Without a
-- term it runs through the academic years on file; with none, it starts this week, open-ended.
WITH slot AS (
  SELECT s.*,
         COALESCE(t.start_date, (SELECT min(start_date) FROM academic_years), date('now', 'weekday 1', '-7 days')) AS anchor,
         COALESCE(t.end_date, (SELECT max(end_date) FROM academic_years)) AS until
  FROM schedule_slots s
  LEFT JOIN courses c ON c.id = s.course_id
  LEFT JOIN terms t ON t.id = c.term_id
), dated AS (
  SELECT slot.*,
         date(anchor, '+' || ((weekday % 7 - CAST(strftime('%w', anchor) AS INTEGER) + 7) % 7) || ' days') AS first_day
  FROM slot
)
INSERT INTO calendar_events (id, course_id, title, kind, start_date, end_date, start_time, end_time, rrule,
                             location, is_sample, created_at, updated_at)
SELECT id, course_id, title, kind, first_day, first_day, start_time, end_time,
       'FREQ=WEEKLY' || CASE WHEN until IS NOT NULL AND until >= first_day THEN ';UNTIL=' || replace(until, '-', '') ELSE '' END,
       COALESCE(room, ''), is_sample, created_at, updated_at
FROM dated;

DROP TABLE schedule_slots;
