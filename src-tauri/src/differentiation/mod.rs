//! Milestone 12: Differentiated Instruction (`0014_differentiation_maps.sql`, ADR 0012).
//!
//! An adaptation is a separate, editable version of one lesson for a group of students: more
//! support, an extension, language support, or the teacher's own. It is never written back into
//! the lesson. Its content mirrors a lesson's (objectives, timeline, sections) plus the
//! strategies chosen and a note on who it is for. A save must name the revision it was based on,
//! so a change made elsewhere is never overwritten. AI drafts are analyses (`ai::differentiate`):
//! the teacher accepts a checked draft into a new adaptation.

pub mod commands;
mod samples;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const LEVELS: [&str; 4] = ["support", "extension", "language", "custom"];
const SOURCES: [&str; 4] = ["manual", "lesson", "ai", "sample"];
pub const BLOOM: [&str; 6] = [
    "remember",
    "understand",
    "apply",
    "analyze",
    "evaluate",
    "create",
];
pub const COMPONENT_KINDS: [&str; 9] = [
    "intro",
    "lecture",
    "activity",
    "assessment",
    "discussion",
    "break",
    "homework",
    "reflection",
    "other",
];
pub const SECTION_KEYS: [&str; 7] = [
    "preparation",
    "introduction",
    "content",
    "activities",
    "assessment",
    "homework",
    "reflection",
];
const MAX_TEXT: usize = 20_000;
const MAX_LINE: usize = 1_000;
const MAX_ITEMS: usize = 60;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct AdaptedObjective {
    pub text: String,
    pub bloom: String,
    /// The lesson objective this one adapts (its id), or `None` for a new one.
    pub based_on: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct AdaptedComponent {
    pub kind: String,
    pub title: String,
    pub minutes: u32,
    pub notes: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct AdaptationContent {
    pub objectives: Vec<AdaptedObjective>,
    pub components: Vec<AdaptedComponent>,
    /// Section key (`introduction`, `content`…) → text. Empty sections are left out.
    pub sections: BTreeMap<String, String>,
    /// Strategies used (from the library in the window, or typed).
    pub strategies: Vec<String>,
    /// Who this version is for, in the teacher's words (no student names are needed).
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdaptationMeta {
    pub id: String,
    pub lesson_id: String,
    pub lesson_title: String,
    pub course_id: String,
    pub level: String,
    pub title: String,
    pub source: String,
    pub lesson_hash: String,
    pub revision: i64,
    pub is_sample: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adaptation {
    #[serde(flatten)]
    pub meta: AdaptationMeta,
    pub content: AdaptationContent,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewAdaptation {
    pub lesson_id: String,
    pub level: String,
    pub title: String,
    #[serde(default)]
    pub content: AdaptationContent,
    #[serde(default = "manual")]
    pub source: String,
    #[serde(default)]
    pub lesson_hash: String,
}

fn manual() -> String {
    "manual".into()
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct AdaptationPatch {
    pub level: Option<String>,
    pub title: Option<String>,
    pub content: Option<AdaptationContent>,
    /// Set when the teacher marks the adaptation as up to date with the lesson.
    pub lesson_hash: Option<String>,
}

fn too_long(what: &str, s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max {
        return invalid(format!("{what} is too long (at most {max} characters)"));
    }
    Ok(())
}

fn check_level(level: &str) -> AppResult<()> {
    if !LEVELS.contains(&level) {
        return invalid(format!("unknown adaptation level {level}"));
    }
    Ok(())
}

fn check_title(title: &str) -> AppResult<String> {
    let t = title.trim();
    if t.is_empty() {
        return invalid("an adaptation needs a title");
    }
    too_long("The title", t, 200)?;
    Ok(t.to_string())
}

/// Validate and tidy content: trimmed text, empty rows and sections dropped.
pub fn check_content(c: &mut AdaptationContent) -> AppResult<()> {
    c.objectives.retain(|o| !o.text.trim().is_empty());
    if c.objectives.len() > MAX_ITEMS {
        return invalid(format!("at most {MAX_ITEMS} objectives"));
    }
    for o in &mut c.objectives {
        o.text = o.text.trim().to_string();
        too_long("An objective", &o.text, MAX_LINE)?;
        if o.bloom.is_empty() {
            o.bloom = "understand".into();
        }
        if !BLOOM.contains(&o.bloom.as_str()) {
            return invalid(format!("unknown Bloom level {}", o.bloom));
        }
        if o.based_on.as_deref().is_some_and(|b| b.trim().is_empty()) {
            o.based_on = None;
        }
    }
    c.components.retain(|x| !x.title.trim().is_empty());
    if c.components.len() > MAX_ITEMS {
        return invalid(format!("at most {MAX_ITEMS} timeline steps"));
    }
    for x in &mut c.components {
        x.title = x.title.trim().to_string();
        x.notes = x.notes.trim().to_string();
        too_long("A timeline step", &x.title, MAX_LINE)?;
        too_long("A timeline note", &x.notes, MAX_LINE * 4)?;
        if !COMPONENT_KINDS.contains(&x.kind.as_str()) {
            return invalid(format!("unknown timeline kind {}", x.kind));
        }
        if !(1..=600).contains(&x.minutes) {
            return invalid("a timeline step lasts 1 to 600 minutes");
        }
    }
    let mut sections = BTreeMap::new();
    for (k, v) in std::mem::take(&mut c.sections) {
        if !SECTION_KEYS.contains(&k.as_str()) {
            return invalid(format!("unknown lesson section {k}"));
        }
        let v = v.trim().to_string();
        too_long("A section", &v, MAX_TEXT)?;
        if !v.is_empty() {
            sections.insert(k, v);
        }
    }
    c.sections = sections;
    let mut seen = std::collections::HashSet::new();
    c.strategies = std::mem::take(&mut c.strategies)
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .collect();
    if c.strategies.len() > MAX_ITEMS {
        return invalid(format!("at most {MAX_ITEMS} strategies"));
    }
    for s in &c.strategies {
        too_long("A strategy", s, MAX_LINE)?;
    }
    c.notes = c.notes.trim().to_string();
    too_long("The note", &c.notes, MAX_TEXT)?;
    Ok(())
}

const META: &str =
    "a.id, a.lesson_id, n.title, n.course_id, a.level, a.title, a.source, a.lesson_hash,
                    a.revision, a.is_sample, a.created_at, a.updated_at";
const FROM: &str = "lesson_adaptations a JOIN curriculum_nodes n ON n.id = a.lesson_id
                    JOIN courses c ON c.id = n.course_id";

fn row_to_meta(r: &rusqlite::Row<'_>) -> rusqlite::Result<AdaptationMeta> {
    Ok(AdaptationMeta {
        id: r.get(0)?,
        lesson_id: r.get(1)?,
        lesson_title: r.get(2)?,
        course_id: r.get(3)?,
        level: r.get(4)?,
        title: r.get(5)?,
        source: r.get(6)?,
        lesson_hash: r.get(7)?,
        revision: r.get(8)?,
        is_sample: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

/// Adaptations of live lessons, for one course, one lesson, or all.
pub fn list(
    conn: &Connection,
    course_id: Option<&str>,
    lesson_id: Option<&str>,
) -> AppResult<Vec<AdaptationMeta>> {
    Ok(conn
        .prepare(&format!(
            "SELECT {META} FROM {FROM}
             WHERE a.deleted_at IS NULL AND n.deleted_at IS NULL AND c.deleted_at IS NULL
               AND (?1 IS NULL OR n.course_id = ?1) AND (?2 IS NULL OR a.lesson_id = ?2)
             ORDER BY n.course_id, n.title, a.created_at, a.id"
        ))?
        .query_map(params![course_id, lesson_id], row_to_meta)?
        .collect::<Result<Vec<_>, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Adaptation> {
    let row = conn
        .query_row(
            &format!(
                "SELECT {META}, a.content_json FROM {FROM} WHERE a.id = ?1 AND a.deleted_at IS NULL"
            ),
            [id],
            |r| Ok((row_to_meta(r)?, r.get::<_, String>(12)?)),
        )
        .optional()?;
    let Some((meta, json)) = row else {
        return Err(AppError::NotFound(format!("adaptation {id}")));
    };
    // Content written by this module always reads back; anything else shows as empty, not an error.
    let content = serde_json::from_str(&json).unwrap_or_default();
    Ok(Adaptation { meta, content })
}

fn lesson_exists(conn: &Connection, lesson_id: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM lessons l JOIN curriculum_nodes n ON n.id = l.id
                        WHERE l.id = ?1 AND n.deleted_at IS NULL)",
        [lesson_id],
        |r| r.get(0),
    )?)
}

/// The lesson's objective ids, to check `based_on`.
fn objective_ids(conn: &Connection, lesson_id: &str) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare("SELECT id FROM lesson_objectives WHERE lesson_id = ?1")?
        .query_map([lesson_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?)
}

/// An objective that names a lesson objective no longer there (deleted since) is kept as a new one.
fn drop_stale_links(
    conn: &Connection,
    lesson_id: &str,
    c: &mut AdaptationContent,
) -> AppResult<()> {
    let ids = objective_ids(conn, lesson_id)?;
    for o in &mut c.objectives {
        if o.based_on.as_ref().is_some_and(|b| !ids.contains(b)) {
            o.based_on = None;
        }
    }
    Ok(())
}

pub fn create(conn: &mut Connection, mut input: NewAdaptation) -> AppResult<Adaptation> {
    check_level(&input.level)?;
    let title = check_title(&input.title)?;
    if !SOURCES.contains(&input.source.as_str()) {
        return invalid(format!("unknown adaptation source {}", input.source));
    }
    too_long("The lesson hash", &input.lesson_hash, 128)?;
    check_content(&mut input.content)?;
    if !lesson_exists(conn, &input.lesson_id)? {
        return Err(AppError::NotFound(format!("lesson {}", input.lesson_id)));
    }
    drop_stale_links(conn, &input.lesson_id, &mut input.content)?;
    let id = crate::ai::new_id("adp");
    let ts = now();
    conn.execute(
        "INSERT INTO lesson_adaptations (id, lesson_id, level, title, content_json, source, lesson_hash, is_sample, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            id,
            input.lesson_id,
            input.level,
            title,
            serde_json::to_string(&input.content)?,
            input.source,
            input.lesson_hash,
            input.source == "sample",
            ts
        ],
    )?;
    get(conn, &id)
}

/// Change an adaptation. `base_revision` is the revision the window edited; a newer one is not
/// overwritten (`Conflict`), and the window reloads it.
pub fn save(
    conn: &mut Connection,
    id: &str,
    base_revision: i64,
    patch: AdaptationPatch,
) -> AppResult<Adaptation> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let row: Option<(i64, String)> = tx
        .query_row(
            "SELECT revision, lesson_id FROM lesson_adaptations WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((revision, lesson_id)) = row else {
        return Err(AppError::NotFound(format!("adaptation {id}")));
    };
    if revision != base_revision {
        return Err(AppError::Conflict(
            "This adaptation was changed elsewhere. It has been reloaded; make your change again."
                .into(),
        ));
    }
    if let Some(level) = &patch.level {
        check_level(level)?;
        tx.execute(
            "UPDATE lesson_adaptations SET level = ?2 WHERE id = ?1",
            params![id, level],
        )?;
    }
    if let Some(title) = &patch.title {
        let title = check_title(title)?;
        tx.execute(
            "UPDATE lesson_adaptations SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
    }
    if let Some(mut content) = patch.content {
        check_content(&mut content)?;
        drop_stale_links(&tx, &lesson_id, &mut content)?;
        tx.execute(
            "UPDATE lesson_adaptations SET content_json = ?2 WHERE id = ?1",
            params![id, serde_json::to_string(&content)?],
        )?;
    }
    if let Some(hash) = &patch.lesson_hash {
        too_long("The lesson hash", hash, 128)?;
        tx.execute(
            "UPDATE lesson_adaptations SET lesson_hash = ?2 WHERE id = ?1",
            params![id, hash],
        )?;
    }
    tx.execute(
        "UPDATE lesson_adaptations SET revision = revision + 1, updated_at = ?2 WHERE id = ?1",
        params![id, now()],
    )?;
    tx.commit()?;
    get(conn, id)
}

/// Sample adaptations for the first sample lesson that has objectives; none when there is no
/// sample course or it already has adaptations.
pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    samples::add(conn)
}
