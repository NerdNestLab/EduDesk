# 03 Database Design

## 3.1 Conventions

| Topic | Decision | Justification |
|---|---|---|
| Primary keys | **TEXT ULID** (26 chars), generated in Rust (`ulid` crate) or in the dev adapter (`ulid` npm) | Merge-safe for course packages and imports, so there are no ID collisions across machines. Can be generated client-side for optimistic UI. Time-sortable. No enumeration. Index cost is negligible at teacher scale (fewer than 10⁶ rows). |
| Tables | `STRICT` | Type safety in SQLite |
| Booleans | `INTEGER CHECK (x IN (0,1))` | — |
| Timestamps | `TEXT` ISO-8601 UTC `YYYY-MM-DDTHH:MM:SS.sssZ`; dates `YYYY-MM-DD`; times `HH:MM` | Human-readable, sortable, JSON-friendly |
| `updated_at` | Set by the Rust repo layer on every write (a test asserts it) | Avoids trigger proliferation |
| Soft delete | `deleted_at` on user-facing aggregates. The Trash view restores; a purge job hard-deletes after 30 days, and FK cascades then apply. | — |
| Archive | `archived_at` (a different meaning from delete: still visible under "Archived") | — |
| Ordering | `position INTEGER`. Reorders go through one command that rewrites siblings in a transaction. | Sibling sets are small |
| Provenance | `origin_id` (no FK) on copied rows | Enables "copied from Master" and later "update from master" |
| JSON | `*_json TEXT CHECK (json_valid(...))` | — |
| Connection pragmas (Rust, per connection) | `journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON; busy_timeout=5000; temp_store=MEMORY` | — |
| Schema version | `PRAGMA user_version`, managed by `rusqlite_migration` | — |

## 3.2 ER diagram (all phases)

```mermaid
erDiagram
  ACADEMIC_YEAR ||--o{ TERM : has
  TERM ||--o{ COURSE : schedules
  COURSE ||--o{ COURSE_MEETING : meets
  COURSE ||--o{ CURRICULUM_NODE : contains
  CURRICULUM_NODE ||--o{ CURRICULUM_NODE : parent_of
  CURRICULUM_NODE ||--o| LESSON : "is (kind=lesson)"
  LESSON ||--o{ LESSON_SECTION : has
  LESSON ||--o{ LESSON_OBJECTIVE : has
  LESSON ||--o{ LESSON_COMPONENT : timeline
  LESSON_SECTION ||--o{ LESSON_COMPONENT : groups
  LESSON_TEMPLATE ||--o{ LESSON : instantiates
  OUTCOME_FRAMEWORK ||--o{ OUTCOME : defines
  COURSE ||--o{ OUTCOME : owns
  OUTCOME ||--o{ OUTCOME : parent_of
  OUTCOME ||--o{ OUTCOME_LINK : maps_to
  COURSE ||--o{ CALENDAR_EVENT : has
  TERM ||--o{ CALENDAR_EVENT : contains
  LESSON ||--o{ CALENDAR_EVENT : scheduled_as
  FILE_BLOB ||--o{ RESOURCE : stores
  RESOURCE ||--o| CITATION : described_by
  RESOURCE }o--o{ COLLECTION : in
  TAG ||--o{ ENTITY_TAG : applied
  RESOURCE ||--o{ RESOURCE_LINK : attached_to
  CITATION ||--o{ CITATION_USE : cited_in
  STUDENT ||--o{ ENROLLMENT : enrolls
  COURSE ||--o{ ENROLLMENT : has
  COURSE ||--o{ STUDENT_GROUP : has
  STUDENT_GROUP ||--o{ GROUP_MEMBER : has
  STUDENT ||--o{ GROUP_MEMBER : in
  COURSE ||--o{ ATTENDANCE_SESSION : records
  ATTENDANCE_SESSION ||--o{ ATTENDANCE_RECORD : has
  STUDENT ||--o{ ATTENDANCE_RECORD : has
  STUDENT ||--o{ PARTICIPATION : earns
  QUESTION_BANK ||--o{ QUESTION : holds
  ASSESSMENT ||--o{ ASSESSMENT_ITEM : has
  QUESTION ||--o{ ASSESSMENT_ITEM : used_in
  COURSE ||--o{ GRADE_CATEGORY : weights
  GRADE_CATEGORY ||--o{ GRADE_ITEM : groups
  ASSESSMENT ||--o| GRADE_ITEM : graded_as
  GRADE_ITEM ||--o{ SCORE : has
  ENROLLMENT ||--o{ SCORE : receives
  RUBRIC ||--o{ RUBRIC_CRITERION : has
  RUBRIC_CRITERION ||--o{ RUBRIC_LEVEL : has
  ASSESSMENT }o--o| RUBRIC : uses
  DOCUMENT ||--o{ DOC_VERSION : versions
  DOCUMENT ||--o{ SLIDE : "has (presentations)"
  LESSON ||--o{ DOCUMENT : derives
  NOTE ||--o{ ENTITY_LINK : links
  TODO ||--o{ ENTITY_LINK : links
  PORTFOLIO_ENTRY ||--o{ ENTITY_LINK : evidences
  CONCEPT_MAP ||--o{ CONCEPT_NODE : has
  CONCEPT_MAP ||--o{ CONCEPT_EDGE : has
  COURSE ||--o{ SUB_PLAN : has
  AI_PROVIDER_PROFILE ||--o{ AI_ROUTE : serves
  AI_PROVIDER_PROFILE ||--o{ AI_RUN : executes
  AI_RUN ||--o{ AI_PROPOSAL : produces
  PACKAGE_IMPORT ||--o{ ID_MAPPING : remaps
  MODULE_STATE ||--o{ PLUGIN_KV : "plugin storage"
  SETTING
  FAVORITE
  RECENT_ITEM
  DRAFT
```

## 3.3 Phase 1 schema: `migrations/0001_foundation.sql`

```sql
-- EduDesk migration 0001 — foundation. Forward-only. Never edit after release.
-- foreign_keys/WAL pragmas are set per-connection in Rust (PRAGMA foreign_keys is a no-op inside a transaction).

CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,          -- 'install_id', 'last_app_version', 'created_with_version'
  value TEXT NOT NULL
) STRICT;

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,     -- 'appearance.theme', 'dashboard.layout', 'backup.interval_hours'
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE module_state (
  module_id           TEXT PRIMARY KEY,                       -- id from catalog/modules.json
  enabled             INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  sidebar_position    INTEGER,                                -- NULL = catalog default
  sidebar_group       TEXT,                                   -- user override
  config_json         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_json)),
  config_version      INTEGER NOT NULL DEFAULT 1,
  data_initialized_at TEXT,                                   -- onFirstEnable done
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- ── Academic structure ───────────────────────────────────────────────
CREATE TABLE academic_years (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,                                  -- '2026–2027'
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL CHECK (end_date >= start_date),
  is_current  INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0,1)),
  archived_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX ux_years_current ON academic_years(is_current) WHERE is_current = 1;

CREATE TABLE terms (
  id               TEXT PRIMARY KEY,
  academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,                             -- 'Fall 2026', 'Semester 1'
  kind             TEXT NOT NULL DEFAULT 'semester'
                   CHECK (kind IN ('semester','trimester','quarter','term','summer','custom')),
  start_date       TEXT NOT NULL,
  end_date         TEXT NOT NULL CHECK (end_date >= start_date),
  position         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_terms_year ON terms(academic_year_id, position);

-- ── Courses (incl. Master courses) ───────────────────────────────────
-- Master course = is_master=1, term_id NULL: a reusable content source shown in the
-- "Master Courses" section. Copies into term courses keep origin_id provenance.
CREATE TABLE courses (
  id               TEXT PRIMARY KEY,
  term_id          TEXT REFERENCES terms(id) ON DELETE SET NULL,
  is_master        INTEGER NOT NULL DEFAULT 0 CHECK (is_master IN (0,1)),
  title            TEXT NOT NULL,
  code             TEXT,                                      -- 'BIO 101'
  section          TEXT,                                      -- '02'
  subject          TEXT,
  level            TEXT NOT NULL DEFAULT 'higher_ed' CHECK (level IN ('k12','higher_ed','other')),
  grade_level      TEXT,                                      -- 'Grade 8', 'Undergraduate'
  description      TEXT,
  color            TEXT NOT NULL DEFAULT 'blue',              -- course palette key
  icon             TEXT,                                      -- lucide icon name
  room             TEXT,
  credits          REAL,
  default_lesson_minutes INTEGER CHECK (default_lesson_minutes IS NULL OR default_lesson_minutes > 0),
  source_course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,  -- duplicated/copied from
  position         INTEGER NOT NULL DEFAULT 0,
  archived_at      TEXT,
  deleted_at       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (is_master = 0 OR term_id IS NULL)
) STRICT;
CREATE INDEX ix_courses_term   ON courses(term_id, position) WHERE deleted_at IS NULL;
CREATE INDEX ix_courses_master ON courses(is_master) WHERE deleted_at IS NULL;

CREATE TABLE course_meetings (                                -- weekly pattern (feeds "Today's classes")
  id         TEXT PRIMARY KEY,
  course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- ISO, 1 = Monday
  start_time TEXT NOT NULL,                                   -- 'HH:MM'
  end_time   TEXT NOT NULL CHECK (end_time > start_time),
  location   TEXT,
  valid_from TEXT, valid_to TEXT,                             -- NULL = whole term
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_meetings_day ON course_meetings(weekday, start_time);

-- ── Curriculum tree: Unit → Chapter → Topic → Lesson (levels may be skipped; rules in Rust) ──
CREATE TABLE curriculum_nodes (
  id               TEXT PRIMARY KEY,
  course_id        TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  parent_id        TEXT REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('unit','chapter','topic','lesson')),
  title            TEXT NOT NULL,
  summary          TEXT,
  position         INTEGER NOT NULL DEFAULT 0,
  origin_id        TEXT,                                      -- source node (e.g. in a master course)
  origin_synced_at TEXT,
  deleted_at       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_nodes_tree   ON curriculum_nodes(course_id, parent_id, position) WHERE deleted_at IS NULL;
CREATE INDEX ix_nodes_origin ON curriculum_nodes(origin_id) WHERE origin_id IS NOT NULL;

-- ── Lesson templates ─────────────────────────────────────────────────
CREATE TABLE lesson_templates (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  description    TEXT,
  audience       TEXT NOT NULL DEFAULT 'any' CHECK (audience IN ('any','k12','higher_ed')),
  structure_json TEXT NOT NULL CHECK (json_valid(structure_json)),  -- sections + default components
  is_builtin     INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0,1)),
  deleted_at     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- ── Lessons (class-table inheritance: lessons.id = curriculum_nodes.id where kind='lesson') ──
CREATE TABLE lessons (
  id              TEXT PRIMARY KEY REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready','taught','skipped')),
  planned_date    TEXT,
  planned_minutes INTEGER CHECK (planned_minutes IS NULL OR planned_minutes > 0),
  delivery_mode   TEXT CHECK (delivery_mode IN ('in_person','online','hybrid')),
  template_id     TEXT REFERENCES lesson_templates(id) ON DELETE SET NULL,
  teacher_notes   TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_lessons_date   ON lessons(planned_date) WHERE planned_date IS NOT NULL;
CREATE INDEX ix_lessons_status ON lessons(status);

CREATE TABLE lesson_objectives (
  id          TEXT PRIMARY KEY,
  lesson_id   TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  bloom_level TEXT CHECK (bloom_level IN ('remember','understand','apply','analyze','evaluate','create')),
  position    INTEGER NOT NULL DEFAULT 0,
  origin      TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human','ai','ai_edited')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_objectives_lesson ON lesson_objectives(lesson_id, position);

CREATE TABLE lesson_sections (
  id           TEXT PRIMARY KEY,
  lesson_id    TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('objectives','preparation','introduction','lecture',
                 'activities','assessment','homework','reflection','custom')),
  title        TEXT NOT NULL,
  content_json TEXT NOT NULL DEFAULT '{"type":"doc","content":[]}' CHECK (json_valid(content_json)), -- ProseMirror/TipTap JSON
  content_text TEXT NOT NULL DEFAULT '',                      -- plain text for search/AI context
  position     INTEGER NOT NULL DEFAULT 0,
  origin       TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human','ai','ai_edited')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_sections_lesson ON lesson_sections(lesson_id, position);

CREATE TABLE lesson_components (                              -- the visual timeline
  id         TEXT PRIMARY KEY,
  lesson_id  TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES lesson_sections(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'activity' CHECK (kind IN ('warm_up','introduction','lecture','activity',
               'discussion','group_work','assessment','break','wrap_up','other')),
  minutes    INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 600),
  grouping   TEXT CHECK (grouping IN ('whole_class','groups','pairs','individual')),
  notes      TEXT,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_components_lesson ON lesson_components(lesson_id, position);
-- over-time = SUM(minutes) > COALESCE(lessons.planned_minutes, courses.default_lesson_minutes) (computed, not stored)

-- ── Outcomes & curriculum mapping ────────────────────────────────────
CREATE TABLE outcome_frameworks (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('course','program','institutional','standard')),
  publisher  TEXT, version TEXT, source_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE outcomes (
  id           TEXT PRIMARY KEY,
  framework_id TEXT REFERENCES outcome_frameworks(id) ON DELETE CASCADE,
  course_id    TEXT REFERENCES courses(id) ON DELETE CASCADE,
  parent_id    TEXT REFERENCES outcomes(id) ON DELETE CASCADE,
  code         TEXT,                                          -- 'CLO-2', 'NGSS MS-LS1-6'
  text         TEXT NOT NULL,
  bloom_level  TEXT CHECK (bloom_level IN ('remember','understand','apply','analyze','evaluate','create')),
  position     INTEGER NOT NULL DEFAULT 0,
  origin_id    TEXT,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (framework_id IS NOT NULL OR course_id IS NOT NULL)
) STRICT;
CREATE INDEX ix_outcomes_course    ON outcomes(course_id, position) WHERE deleted_at IS NULL;
CREATE INDEX ix_outcomes_framework ON outcomes(framework_id, position);

-- Polymorphic link (target types include future ones so the CHECK never needs a table rebuild).
CREATE TABLE outcome_links (
  id          TEXT PRIMARY KEY,
  outcome_id  TEXT NOT NULL REFERENCES outcomes(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('curriculum_node','lesson','lesson_objective',
                'lesson_component','assessment','assessment_item','rubric_criterion','resource','activity')),
  target_id   TEXT NOT NULL,
  coverage    TEXT NOT NULL DEFAULT 'introduced' CHECK (coverage IN ('introduced','developed','mastered','assessed')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (outcome_id, target_type, target_id)
) STRICT;
CREATE INDEX ix_outcome_links_target ON outcome_links(target_type, target_id);

-- Cleanup triggers for polymorphic targets (fire on direct and FK-cascade deletes).
CREATE TRIGGER trg_nodes_del_links AFTER DELETE ON curriculum_nodes BEGIN
  DELETE FROM outcome_links WHERE target_type IN ('curriculum_node','lesson') AND target_id = OLD.id;
END;
CREATE TRIGGER trg_objectives_del_links AFTER DELETE ON lesson_objectives BEGIN
  DELETE FROM outcome_links WHERE target_type = 'lesson_objective' AND target_id = OLD.id;
END;
CREATE TRIGGER trg_components_del_links AFTER DELETE ON lesson_components BEGIN
  DELETE FROM outcome_links WHERE target_type = 'lesson_component' AND target_id = OLD.id;
END;

-- ── Navigation helpers ───────────────────────────────────────────────
CREATE TABLE favorites (
  entity_type TEXT NOT NULL,                                  -- 'course','lesson','module'
  entity_id   TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (entity_type, entity_id)
) STRICT;

CREATE TABLE recent_items (
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  title       TEXT NOT NULL,                                  -- cached for fast sidebar
  module_id   TEXT NOT NULL,
  opened_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (entity_type, entity_id)
) STRICT;
CREATE INDEX ix_recent_opened ON recent_items(opened_at DESC);

-- ── Crash recovery drafts ────────────────────────────────────────────
CREATE TABLE drafts (
  id              TEXT PRIMARY KEY,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  payload_json    TEXT NOT NULL CHECK (json_valid(payload_json)),
  base_updated_at TEXT,                                       -- entity.updated_at when editing began
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (entity_type, entity_id)
) STRICT;

-- ── Global search (maintained by Rust indexer on writes; not triggers) ──
CREATE VIRTUAL TABLE search_index USING fts5(
  title, body,
  entity_type UNINDEXED, entity_id UNINDEXED, course_id UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);
```

Notes:
- Built-in lesson templates and default `module_state` rows are **seeded idempotently by Rust at startup** (`INSERT OR IGNORE`, fixed ULIDs for built-ins), not by migration. Template updates therefore ship with app versions. *(Milestone 1.5: built-ins are app constants for now; see `docs/adr/0001-trash-search-templates.md` §3.)*
- **The backup catalog is deliberately not stored in the DB.** A restore replaces the DB, so the catalog lives in sidecar `.json` files next to each backup.
- Hierarchy rules enforced in Rust: a child kind's rank must be lower than its parent's (unit > chapter > topic > lesson), and lessons are leaves. Moving a subtree to another course updates `course_id` recursively with a recursive CTE in one transaction.
- **Copy from master**: a deep copy with new ULIDs that sets `origin_id` on nodes, lessons (via node), and outcomes. Options: include lesson content, include outcomes and links, keep a link to the master. **Duplicate course**: the same engine plus an optional date shift.

## 3.3a Calendar schema: `migrations/0004_calendar.sql` (Milestone 2)

The calendar as built differs from the ER diagram above in two ways (see `docs/adr/0002-calendar.md`):
- `calendar_events` belong to a course (or none), not to a term; a repeating event's dates come from its own `start_date` and `rrule`. Lessons are not linked by a foreign key: a lesson has a date, and one that starts inside a class of its course is shown on that class.
- Repetition follows RFC 5545: `rrule`, `exdates` (JSON list of skipped dates), and changed occurrences as separate rows with `series_id` → the series and `recurrence_date` (the date they replace). `skip_holidays` makes a series skip days in `holidays`.

| Table | Key columns |
|---|---|
| `calendar_events` | `course_id` (nullable), `title`, `kind` (class, lab, office-hours, meeting, journal-club, exam, other), `start_date`, `end_date`, `start_time` / `end_time` (both null = all day), `rrule`, `exdates`, `skip_holidays`, `location`, `notes`, `series_id`, `recurrence_date`, `ics_uid` (unique, from imports), `is_sample`, `deleted_at` |
| `holidays` | `title`, `start_date`, `end_date` (inclusive), `kind` (holiday, break, no-classes), `ics_uid`, `is_sample`, `deleted_at` |

`schedule_slots` (weekly slots without dates) was converted into weekly events and dropped by this migration.

## 3.3b Resource library schema: `migrations/0005_resources.sql` (Milestone 3)

Files are stored once, by content (see `docs/adr/0003-resources-files-citations.md`): `<data>/files/<first two hex digits>/<sha256>.<ext>`. Citations are CSL-JSON in `resources.csl_json` instead of a separate `citations` table.

| Table | Key columns |
|---|---|
| `file_blobs` | `sha256` (PK), `size_bytes`, `ext`, `mime`, `text_content`, `text_status` (pending, done, none, failed), `created_at` |
| `resources` | `kind` (document, slides, spreadsheet, image, audio, video, article, book, chapter, webpage, link, other), `title`, `course_id` (nullable, `ON DELETE SET NULL`), `blob_sha256` → `file_blobs`, `original_name`, `url`, `doi` (normalised, lower case), `csl_json`, `notes`, `is_sample`, `deleted_at` |
| `tags`, `resource_tags` | tag names unique without regard to case; unused tags are removed |
| `collections`, `collection_items` | `name`, `position`; deleting a collection keeps its resources |
| `lesson_resources` | `lesson_id`, `resource_id`, `position`, `locator` (pages, chapter, timestamp) |

Search indexes a resource's title, notes, file name, DOI, citation authors, container title, publisher, tags and the first 300,000 characters of its file's text.

## 3.3c Templates and workspace schema: `migrations/0006_workspace.sql` (Milestone 4)

Built-in lesson templates stay app constants (no `is_builtin` column); see `docs/adr/0004-templates-export-archive-workspace.md`.

| Table | Key columns |
|---|---|
| `lesson_templates` | `name`, `description`, `parts_json` ([{kind, title, share}], shares add up to 1), `sections_json` (starter text per section), `objectives_json`, `position` |
| `notes` | `title`, `body`, `pinned`, `is_sample`, `deleted_at` (Trash) |
| `todos` | `text`, `due_date` (YYYY-MM-DD), `done_at`, `position`, `is_sample` |
| `entity_links` | (`owner_kind` note/todo, `owner_id`, `target_kind` course/unit/lesson/resource/deadline/event, `target_id`) PK, `position`; index on the target; triggers remove links when an owner or target row is deleted |

Search indexes a note's title (or the start of its text) and body.

## 3.3d AI gateway schema: `migrations/0007_ai.sql` (Milestone 5)

API keys are not in the database (OS keychain, see `docs/adr/0005-ai-gateway.md`); settings (default profile, price table, budget, preview choices) are the `ai.settings` row of `settings`.

| Table | Key columns |
|---|---|
| `ai_profiles` | `name`, `kind` (anthropic / openai / gemini / ollama / openai_compatible / mock), `base_url`, `default_model`, `enabled`, `allowed_classes` (JSON list of data classes), `key_hint` (last four characters), `position` |
| `ai_routes` | `task` PK, `profile_id`, `fallback_profile_id`, `model`, `local_only` |
| `ai_usage` | `task`, `profile_id`, `provider`, `model`, `input_tokens`, `output_tokens`, `est_cost`, `latency_ms`, `status` (ok / error / cancelled / refused), `error_code`, `payload_hash` (SHA-256), `redactions`, `created_at`; no prompt or reply text |
| `ai_proposals` | `run_id`, `task`, `target_type` (lesson_section / lesson_objectives), `target_id` (lesson), `target_part` (section), `content`, `status` (pending / accepted / rejected), `decided_as` (insert / replace) |
| `ai_private_terms` | `term` (unique, case-insensitive) |

`lesson_sections.origin` and `lesson_objectives.origin` (`human` / `ai` / `ai_edited`, since v1) are now written from the lesson editor.

## 3.3e AI modules schema: `migrations/0008_ai_modules.sql` (Milestone 6)

Decisions in `docs/adr/0006-ai-modules.md`.

| Table / column | Key columns |
|---|---|
| `resource_pages` | `blob_sha256` (FK `file_blobs`, ON DELETE CASCADE), `page` (1-based index in the file), `text`; PK (`blob_sha256`, `page`), WITHOUT ROWID. Filled on first analysis, shared by duplicate files |
| `file_blobs.page_kind` | `pages` (PDF pages) / `parts` (other documents in ~3,000-character parts) / `none` (no text layer); NULL until read |
| `resources.page_offset` | printed number of the file's first page minus one, set by the teacher; NULL means "from the citation's page range, else 0" |
| `ai_analyses` | `kind` (paper / textbook / review), `run_id`, `resource_id`, `lesson_id`, `course_id`, `title`, `options_json` (page range, mode, source label), `content_json` (the parsed reply with its checks), `status` (ready / applied / discarded), `created_at`, `updated_at`; indexed by resource, lesson and course |

## 3.3f Students schema: `migrations/0009_students.sql` (Milestone 7)

Decisions in `docs/adr/0007-students-privacy.md`. All tables are STRICT; every foreign key to `students` and `courses` is ON DELETE CASCADE, so erasing a student or deleting a course leaves nothing behind.

| Table | Key columns |
|---|---|
| `students` | `given_name` (required), `family_name`, `preferred_name`, `pronouns`, `student_number` (unique, case-insensitive, when not empty), `email`, `guardian_name`, `guardian_contact`, `notes`, `support_notes` (sensitive), `status` (active / left), `left_on`, `is_sample`, timestamps |
| `enrollments` | PK (`student_id`, `course_id`), `enrolled_on`, `left_on` (set when a student leaves a course; history kept) |
| `student_groups` | `course_id`, `set_name` (a named grouping), `name`, `position` |
| `group_members` | PK (`group_id`, `student_id`); a student is in one group per grouping (checked on save) |
| `attendance_sessions` | `course_id`, `date`, `title`; UNIQUE (`course_id`, `date`, `title`) |
| `attendance_records` | PK (`session_id`, `student_id`), `status` (present / absent / late / excused), `minutes_late` (late only), `note` |
| `participation` | `student_id`, `course_id`, `date`, `kind` (contribution / question / helped / presented / other), `points` (−5 to 5), `note` |

The privacy lock is a JSON value in `app_meta` key `privacy_lock`: Argon2id hashes of the passphrase and of the recovery code, and the idle minutes. The retention period is the setting `students.retentionYears`.

## 3.3g Assessments schema: `migrations/0010_assessments.sql` (Milestone 8)

Decisions in `docs/adr/0008-assessments.md`. Nothing here refers to a student (scores come in Milestone 9). `course_id` NULL on questions and rubrics means the shared bank. Questions, rubrics and assessments have `deleted_at` (Trash) and cascade from their course.

| Table | Key columns |
|---|---|
| `questions` | `course_id`, `kind` (single / multiple / true_false / short / numeric / matching / essay), `stem`, `body_json` (options with `correct` and `fixed`, accepted answers, value ± tolerance and unit, pairs, answer lines, guidance; shape checked in Rust), `explanation`, `points`, `difficulty`, `bloom`, `lesson_id`, `rubric_id`, `source`, `origin` (manual / ai / ai_edited / imported) |
| `question_tags` | PK (`question_id`, `tag` NOCASE) |
| `question_outcomes` | PK (`question_id`, `outcome_id`) |
| `rubrics` | `course_id`, `title`, `description`, `origin` |
| `rubric_levels` | `rubric_id`, `position`, `label`, `points` |
| `rubric_criteria` | `rubric_id`, `position`, `title`, `description`, `weight`, `outcome_id` |
| `rubric_descriptors` | PK (`criterion_id`, `level_id`), `text` |
| `assessments` | `course_id` (required), `title`, `kind` (quiz / test / exam / assignment / project / other), `instructions`, `due_on`, `duration_minutes`, `shuffle_questions`, `shuffle_options`, `rubric_id` |
| `assessment_items` | `assessment_id`, `position`, `kind` (question / pool / section), `question_id` (question items only; cascades), `title`, `body`, `pool_json` (count, tags, kinds, difficulties, include shared), `points` (override) |
| `assessment_versions` | `assessment_id`, `label` (A…Z, unique per assessment), `seed`, `paper_json` (the frozen paper with its key), `source_hash`, `created_at` |

`ai_analyses.kind` is widened to `questions` and `rubric` (the table is rebuilt; rows are kept).

## 3.3h Gradebook schema: `migrations/0011_gradebook.sql` (Milestone 9)

Decisions in `docs/adr/0009-gradebook.md`. Scores are student records: `grade_scores` and `grade_rubric_scores` cascade from `students` (erasure) and from their column, and every table cascades from its course. Scores refer to the student, not to `enrollments`, so a student who leaves a course keeps their grades until erased. Nothing computed is stored except the points a rubric marking adds up to; averages and letters are worked out in Rust (`gradebook/compute.rs`) when the sheet is read or saved. All tables are STRICT.

| Table | Key columns |
|---|---|
| `grade_settings` | PK `course_id`, `scale_json` (letter bands: label and minimum percent), `decimals` (0–2). No row: default A–F scale, one decimal |
| `grade_categories` | `course_id`, `name`, `weight` (0–1000, relative), `drop_lowest` (0–20), `color`, `position` |
| `grade_columns` | `course_id`, `category_id` (SET NULL), `assessment_id` (SET NULL; unique when set: one column per assessment), `rubric_id` (SET NULL), `title`, `short_title`, `max_points` (> 0, ≤ 10,000), `due_on`, `counts`, `extra_credit`, `position` |
| `grade_scores` | PK (`column_id`, `student_id`), `points` (NULL when missing, excused or not entered), `status` ('' / missing / excused), `late`, `comment`, `updated_at`. WITHOUT ROWID; an empty cell has no row |
| `grade_rubric_scores` | PK (`column_id`, `student_id`, `criterion_id`), `level_id`; criterion and level cascade from the rubric. WITHOUT ROWID |

## 3.3i Documents schema: `migrations/0012_documents.sql` (Milestone 10)

Decisions in `docs/adr/0010-documents-presentations.md`. The `PRESENTATION` entity of the diagram above is merged into `documents.kind`: decks and printables share one table. Documents are teaching material, not student records (no privacy lock). All tables are STRICT.

| Table | Key columns |
|---|---|
| `documents` | `course_id` (CASCADE; NULL = shared), `lesson_id` (SET NULL), `kind` (presentation / handout / worksheet / printable), `title`, `theme_id`, `paper`, `body_json` (printables: the export `Block` list), `source` (manual / lesson / import / sample / deck), `source_name`, `source_sha256` (the imported original in `file_blobs`), `source_hash` (the lesson text it was made from), `slide_count`, `revision` (a save must name the current one), `is_sample`, `deleted_at` (Trash) |
| `slides` | `document_id` (CASCADE), `position`, `layout`, `content_json` (named boxes: text paragraphs or a picture), `notes`, `hidden` |
| `document_versions` | `document_id` (CASCADE), `label`, `reason` (manual / before_restore), `snapshot_json` (title, theme, paper, slides, body) |
| `document_media` | PK (`document_id`, `sha256`): pictures used by the document or its versions, so unused-file cleanup keeps them |

## 3.3j Planning schema: `migrations/0013_planning.sql` (Milestone 11)

Decisions in `docs/adr/0011-planning.md`. The planner's schedule is the lessons' own `planned_date`; only its per-course choices are stored. Standards frameworks are the teacher's own lists, shared by all courses. All tables are STRICT.

| Table | Key columns |
|---|---|
| `planner_settings` | `course_id` (PK, CASCADE), `settings_json` (locked lessons, first/last day, class days and time, keep exam days free, plan chosen last; validated, damaged JSON falls back to defaults) |
| `standards_frameworks` | `name`, `description`, `is_sample`, `deleted_at` (Trash), `updated_at` (a save must name the current one) |
| `standards` | `framework_id` (CASCADE), `code`, `text`, `grouping` (strand or domain heading), `position` |
| `outcome_standards` | PK (`outcome_id`, `standard_id`), both CASCADE; WITHOUT ROWID |

## 3.3k Differentiation and concept map schema: `migrations/0014_differentiation_maps.sql` (Milestone 12)

Decisions in `docs/adr/0012-differentiation-concept-maps.md`. An adaptation is a separate version of a lesson; nothing in it writes to the lesson. A map's concepts and links are saved together with the map's revision. All tables are STRICT.

| Table | Key columns |
|---|---|
| `lesson_adaptations` | `lesson_id` (CASCADE), `level` (support / extension / language / custom), `title`, `content_json` (objectives with the lesson objective each adapts, timeline, sections without the reflection, strategies, note; validated), `source` (manual / lesson / ai / sample), `lesson_hash` (fingerprint of the lesson when made), `revision` (a save must name the current one), `is_sample`, `deleted_at` (Trash) |
| `concept_maps` | `course_id` (CASCADE, nullable), `curriculum_node_id` (SET NULL: the unit, chapter or lesson it is about), `title`, `description`, `revision`, `is_sample`, `deleted_at` (Trash) |
| `concept_nodes` | `map_id` (CASCADE), `label`, `description`, `kind` (concept / example / question / note), `color` (`#RRGGBB` or empty), `x`, `y`, `outcome_id` (SET NULL), `resource_ids_json`, `position` |
| `concept_edges` | `map_id`, `from_id`, `to_id` (all CASCADE), `label` (the linking phrase), `directed`, `position`; `from_id <> to_id` |

The migration also rebuilds `ai_analyses` to accept the kind `differentiate` (AI drafts of adaptations), keeping every row and index.

## 3.3l Substitute packet and portfolio schema: `migrations/0015_substitute_portfolio.sql` (Milestone 13)

Decisions in `docs/adr/0013-substitute-portfolio.md`. Packets store no student data: class lists are read from the student tables at export, with the options in `roster_json`. Portfolio evidence points into several tables, so per-table triggers (not foreign keys) remove it when its target is deleted for good. All tables are STRICT.

| Table | Key columns |
|---|---|
| `substitute_info` | one row (`id = 1`): `content_json` (school information sections: arrival, routines, behaviour, emergency, contacts, technology), `updated_at` (a save must name it) |
| `substitute_packets` | `title`, `date`, `content_json` (classes with time, room, course, lesson, instructions and whether included; note, also today, spare time, info sections ticked, full lesson plans; validated), `roster_json` (courses to list, name style, pronouns, grouping, attendance sheet, support notes), `revision`, `is_sample`, `deleted_at` (Trash) |
| `portfolio_profile` | one row (`id = 1`): `content_json` (name on the portfolio, role, institution, statement), `updated_at` |
| `portfolio_entries` | `kind` (teaching / development / service / award / publication / reflection / other), `title`, `start_date`, `end_date` (not before the start), `organisation`, `hours` (0–10000), `description`, `revision`, `is_sample`, `deleted_at` (Trash) |
| `portfolio_evidence` | `entry_id` (CASCADE), `target_kind` (course / lesson / resource / document / concept_map / assessment), `target_id`, `position`; removed by `tr_portfolio_*` triggers when the target row is deleted |

## 3.3m Saved report and package import schema: `migrations/0016_analytics_packages.sql` (Milestone 14)

Decisions in `docs/adr/0014-analytics-packages.md`. Analytics are counted when a report is opened, so no figure is stored; a saved report holds only its settings. A package import is remembered so that importing the same package, or another package of the same course, again is recognised. Both tables are STRICT.

| Table | Key columns |
|---|---|
| `saved_reports` | `title`, `config_json` (period, from, to, course ids, sections; a JSON object of at most 64 KB), `created_at`, `updated_at` |
| `package_imports` | `package_id` (the package's own id), `source_course_id` (the course it was made from, on the other computer), `title`, `file_name`, `course_id` (the course it became; SET NULL when deleted for good), `replaced_course_id` (the earlier import it sent to the Trash), `counts_json`, `imported_at` |

## 3.3n Plugin schema: `migrations/0017_plugins.sql` (Milestone 15)

Decisions in `docs/adr/0015-plugin-host.md`. A plugin's files live in `<data folder>/plugins/<id>/`; the database records what was installed, what the teacher allowed, what the plugin stored and what it asked for. Developer mode and the switch that turns all plugins off are settings (`plugins.developerMode`, `plugins.allOff`). All tables are STRICT.

| Table | Key columns |
|---|---|
| `plugins` | `id` (the manifest's reverse-DNS id), `name`, `version`, `description`, `author`, `homepage`, `entry`, `page_title`, `permissions_json` (asked for), `granted_json` (allowed by the teacher), `files_json` (path, size and SHA-256 of every file, checked each time one is served), `trust` (`verified`/`signed`/`unsigned`), `signer_key` (pinned for updates), `source` (`file`/`folder`), `enabled`, `installed_at`, `updated_at` |
| `plugin_kv` | `plugin_id`, `key`, `value_json`, `updated_at`; no foreign key, so what a plugin stored can outlive its removal if the teacher keeps it (WITHOUT ROWID) |
| `plugin_audit` | `plugin_id`, `at`, `method`, `outcome` (`ok`/`denied`/`limited`/`error`/`blocked`/`changed`), `detail` (ids and counts, never the data); the newest 1,000 entries per plugin are kept |

## 3.3o Community library schema: `migrations/0018_community.sql` (Milestone 16)

Decisions in `docs/adr/0016-community-library.md`. EduDesk ships with no library; a row is added only when the teacher adds one by its address. Downloads wait in `<data folder>/downloads/` until they are imported or installed, and are removed at start-up. Both tables are STRICT.

| Table | Key columns |
|---|---|
| `community_libraries` | `id`, `address` (of its `index.json`; unique), `name`, `description`, `homepage`, `public_key` (pinned when added; a refresh signed by another key is refused), `index_json` (the last checked index, exactly as sent, checked again when read), `index_updated` (the index's own time; an older index is refused), `fetched_at`, `added_at` |
| `community_downloads` | `library_id` (CASCADE), `entry_id`, `kind` (`package`/`plugin`), `version`, `sha256`, `downloaded_at`; says "Downloaded" or "New version" in the list |

## 3.4 Migration strategy

1. Files live in `src-tauri/migrations/NNNN_snake_name.sql`, embedded with `include_str!` into the `MIGRATIONS` list in `src-tauri/src/db.rs`, which applies them in order by `user_version` (EduDesk's own small runner; the planned `rusqlite_migration` was not needed).
2. **Forward-only.** Released migrations are immutable. `src-tauri/migrations/migrations.lock` (SHA-256 per file) is checked by `db::tests::released_migrations_are_unchanged` in CI.
3. Startup sequence: open → read `user_version`.
   - If the DB is newer than the app knows, open **read-only** with the banner "Created by a newer EduDesk".
   - If it is older, **run a pre-migration backup** (`VACUUM INTO backups/…_pre_migration_v{N}.db`), then migrate in one transaction, then `PRAGMA foreign_key_check` and `quick_check`, then reindex search if flagged.
4. Structural changes follow SQLite's 12-step table-rebuild procedure inside the migration, with `foreign_keys` toggled off by the runner around rebuild migrations.

## 3.5 Backup and restore strategy

| Aspect | Design |
|---|---|
| Snapshot method | `VACUUM INTO '<path>'`: consistent, compacted, safe with WAL and live readers. The fallback for progress-reporting large DBs is the rusqlite online backup API (`backup::Backup::run_to_completion` with a page step). |
| Sidecar | `<file>.json`: `{kind, createdAt, appVersion, schemaVersion, sizeBytes, sha256, note, pinned}` |
| Kinds | `auto` (interval), `on_exit`, `manual`, `pre_migration`, `pre_restore`, `pre_delete`, `archive` (database unpacked from a restored archive) |
| Schedule | Startup if the last backup is older than the interval (default 6 h), every interval while running, on clean exit (throttled to 1 per 30 min) |
| Rotation (GFS) | Keep the last 10 auto/on_exit, 7 daily, 4 weekly and 12 monthly backups. `manual`, `pre_*` and pinned backups are kept until deleted. All counts are configurable. |
| Full archive (M4) | `.edudesk-backup` zip: `edudesk.db` snapshot, `files/ab/<sha256>.<ext>`, `manifest.json` with size and SHA-256 per entry. Manual (Settings → Storage & backups); restore checks every entry, adds missing library files, then restores the database through the normal flow below. Weekly archives and a second location (e.g. a synced cloud folder) remain planned. |
| Restore flow | (1) Pick a backup and validate it (open read-only, `integrity_check`, `user_version` ≤ supported, sha256 matches). (2) Preview counts (courses, lessons, last modified). (3) Confirm. (4) Take a `pre_restore` backup of the current DB. (5) Close the pool and checkpoint WAL. (6) Atomically rename the restored copy into place. (7) Reopen and migrate if older. (8) Emit `app:reloaded`; the frontend clears the cache and navigates to the Dashboard. |
| Verification | A weekly job runs `integrity_check` on the newest backup. Failures raise a persistent notification. |
