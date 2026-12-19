-- Milestone 5: AI gateway. Provider profiles (keys live in the OS keychain, never here), task
-- routes, a usage log without prompt or reply text, AI proposals waiting for the teacher, and
-- names that must never leave the computer.

CREATE TABLE ai_profiles (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL CHECK (length(trim(name)) > 0),
  kind             TEXT NOT NULL CHECK (kind IN ('anthropic','openai','gemini','ollama','openai_compatible','mock')),
  base_url         TEXT,
  default_model    TEXT NOT NULL DEFAULT '',
  enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  -- Data classes this profile may receive (JSON array). student_identifiable is refused for
  -- remote profiles whatever this says.
  allowed_classes  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allowed_classes)),
  -- Last four characters of the key, to recognise it; the key itself is in the keychain.
  key_hint         TEXT,
  position         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE ai_routes (
  task                TEXT PRIMARY KEY,
  profile_id          TEXT REFERENCES ai_profiles(id) ON DELETE SET NULL,
  fallback_profile_id TEXT REFERENCES ai_profiles(id) ON DELETE SET NULL,
  model               TEXT,             -- overrides the profile's default model for this task
  local_only          INTEGER NOT NULL DEFAULT 0 CHECK (local_only IN (0,1)),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- One row per request. Prompts and replies are not stored; payload_hash is the SHA-256 of what
-- was sent, as shown in "What will be sent".
CREATE TABLE ai_usage (
  id             TEXT PRIMARY KEY,
  task           TEXT NOT NULL,
  profile_id     TEXT,                  -- kept when the profile is deleted (history)
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  est_cost       REAL,                  -- USD, from the price table; NULL when no price is known
  latency_ms     INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL CHECK (status IN ('ok','error','cancelled','refused')),
  error_code     TEXT,
  payload_hash   TEXT NOT NULL,
  redactions     INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX ix_ai_usage_created ON ai_usage(created_at);

CREATE TABLE ai_proposals (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL,
  task         TEXT NOT NULL,
  target_type  TEXT NOT NULL CHECK (target_type IN ('lesson_section','lesson_objectives')),
  target_id    TEXT NOT NULL,           -- the lesson
  target_part  TEXT,                    -- the section kind for lesson_section
  content      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  decided_as   TEXT CHECK (decided_as IN ('insert','replace')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at   TEXT
) STRICT;
CREATE INDEX ix_ai_proposals_target ON ai_proposals(target_id, status);

-- Names and identifiers the redactor replaces before anything is sent (until the Students module
-- brings its own list).
CREATE TABLE ai_private_terms (
  id          TEXT PRIMARY KEY,
  term        TEXT NOT NULL CHECK (length(trim(term)) > 1),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX ux_ai_private_terms ON ai_private_terms(term COLLATE NOCASE);

-- Origin of AI content kept on lessons: 'ai' until the teacher edits it, then 'ai_edited'.
-- (lesson_sections and lesson_objectives already have an origin column.)
