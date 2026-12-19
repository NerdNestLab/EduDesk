//! Milestone 11: the Semester Auto-Planner's stored choices and the Learning Outcome Mapper's
//! standards frameworks and links (`0013_planning.sql`, ADR 0011).
//!
//! The planner itself runs in the window (`src/core/planning/planner.ts`): its result is the
//! lessons' planned dates, written through the workspace like any other lesson edit. Rust keeps
//! what the planner needs between sessions (locked lessons, date range, class days, options).
//! The coverage matrix is also worked out in the window; Rust adds what only it holds: which
//! outcomes the assessment questions test.

pub mod commands;
mod samples;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

const MAX_LOCKED: usize = 5_000;
const MAX_STANDARDS: usize = 3_000;
const STRATEGIES: [&str; 3] = ["sequence", "unit-buffers", "exam-review"];

fn tx(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    Ok(conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?)
}

fn is_day(s: &str) -> bool {
    s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn is_time(s: &str) -> bool {
    s.len() == 5 && chrono::NaiveTime::parse_from_str(s, "%H:%M").is_ok()
}

fn too_long(what: &str, s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max {
        return invalid(format!("{what} is longer than {max} characters"));
    }
    Ok(())
}

// ── Planner settings ────────────────────────────────────────────────────────

fn yes() -> bool {
    true
}

/// What the Auto-Planner remembers per course. Unknown fields are refused, so a typo in the
/// window cannot be stored silently.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlannerSettings {
    /// Lessons whose planned date the planner keeps.
    #[serde(default)]
    pub locked: Vec<String>,
    /// First day the planner may put a lesson on (None: today or the term start, if later).
    #[serde(default)]
    pub from: Option<String>,
    /// Last day (None: the term end).
    #[serde(default)]
    pub to: Option<String>,
    /// Class days (ISO 1 = Monday) for a course with no classes in the calendar.
    #[serde(default)]
    pub weekdays: Vec<u8>,
    /// Start time of those classes.
    #[serde(default)]
    pub time: Option<String>,
    #[serde(default = "yes")]
    pub keep_exam_days_free: bool,
    /// The plan last chosen: sequence, unit-buffers or exam-review.
    #[serde(default)]
    pub strategy: Option<String>,
}

impl Default for PlannerSettings {
    fn default() -> Self {
        Self {
            locked: Vec::new(),
            from: None,
            to: None,
            weekdays: Vec::new(),
            time: None,
            keep_exam_days_free: true,
            strategy: None,
        }
    }
}

impl PlannerSettings {
    fn check(&mut self) -> AppResult<()> {
        if self.locked.len() > MAX_LOCKED {
            return invalid(format!("at most {MAX_LOCKED} locked lessons"));
        }
        if self.locked.iter().any(|id| id.is_empty() || id.len() > 100) {
            return invalid("a locked lesson id is not valid");
        }
        let mut seen = HashSet::new();
        self.locked.retain(|id| seen.insert(id.clone()));
        for (name, d) in [("first day", &self.from), ("last day", &self.to)] {
            if let Some(d) = d
                && !is_day(d)
            {
                return invalid(format!("the {name} is not a date (YYYY-MM-DD)"));
            }
        }
        if let (Some(a), Some(b)) = (&self.from, &self.to)
            && b < a
        {
            return invalid("the last day is before the first day");
        }
        if self.weekdays.iter().any(|d| !(1..=7).contains(d)) {
            return invalid("class days are 1 (Monday) to 7 (Sunday)");
        }
        self.weekdays.sort_unstable();
        self.weekdays.dedup();
        if let Some(t) = &self.time
            && !is_time(t)
        {
            return invalid("the class time is not a time (HH:MM)");
        }
        if let Some(s) = &self.strategy
            && !STRATEGIES.contains(&s.as_str())
        {
            return invalid(format!("unknown plan {s}"));
        }
        Ok(())
    }
}

fn course_exists(conn: &Connection, course_id: &str) -> AppResult<()> {
    let ok: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1)",
        [course_id],
        |r| r.get(0),
    )?;
    if ok {
        Ok(())
    } else {
        Err(AppError::NotFound(format!("course {course_id}")))
    }
}

pub fn planner_get(conn: &Connection, course_id: &str) -> AppResult<PlannerSettings> {
    let json: Option<String> = conn
        .query_row(
            "SELECT settings_json FROM planner_settings WHERE course_id = ?1",
            [course_id],
            |r| r.get(0),
        )
        .optional()?;
    // Settings written by an older or damaged build fall back to the defaults rather than
    // blocking the planner.
    Ok(json
        .and_then(|j| serde_json::from_str::<PlannerSettings>(&j).ok())
        .and_then(|mut s| s.check().ok().map(|_| s))
        .unwrap_or_default())
}

pub fn planner_save(
    conn: &mut Connection,
    course_id: &str,
    mut settings: PlannerSettings,
) -> AppResult<PlannerSettings> {
    settings.check()?;
    course_exists(conn, course_id)?;
    let json = serde_json::to_string(&settings).map_err(|e| AppError::Validation(e.to_string()))?;
    conn.execute(
        "INSERT INTO planner_settings (course_id, settings_json, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(course_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at",
        params![course_id, json, now()],
    )?;
    Ok(settings)
}

// ── Standards frameworks ────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameworkMeta {
    pub id: String,
    pub name: String,
    pub description: String,
    pub is_sample: bool,
    pub standard_count: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Standard {
    /// Empty for a new standard.
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub code: String,
    pub text: String,
    #[serde(default)]
    pub grouping: String,
    /// Course outcomes linked to it (read only).
    #[serde(default, skip_deserializing)]
    pub links: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameworkFull {
    #[serde(flatten)]
    pub meta: FrameworkMeta,
    pub standards: Vec<Standard>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameworkInput {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub standards: Vec<Standard>,
}

fn meta_row(r: &rusqlite::Row) -> rusqlite::Result<FrameworkMeta> {
    Ok(FrameworkMeta {
        id: r.get(0)?,
        name: r.get(1)?,
        description: r.get(2)?,
        is_sample: r.get(3)?,
        standard_count: r.get(4)?,
        updated_at: r.get(5)?,
    })
}

const META_SQL: &str = "SELECT f.id, f.name, f.description, f.is_sample,
        (SELECT count(*) FROM standards s WHERE s.framework_id = f.id), f.updated_at
    FROM standards_frameworks f";

pub fn frameworks_list(conn: &Connection) -> AppResult<Vec<FrameworkMeta>> {
    Ok(conn
        .prepare(&format!(
            "{META_SQL} WHERE f.deleted_at IS NULL ORDER BY f.name COLLATE NOCASE, f.id"
        ))?
        .query_map([], meta_row)?
        .collect::<Result<Vec<_>, _>>()?)
}

pub fn framework_get(conn: &Connection, id: &str) -> AppResult<FrameworkFull> {
    let meta = conn
        .query_row(
            &format!("{META_SQL} WHERE f.id = ?1 AND f.deleted_at IS NULL"),
            [id],
            meta_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("framework {id}")))?;
    let standards = conn
        .prepare(
            "SELECT s.id, s.code, s.text, s.grouping,
                    (SELECT count(*) FROM outcome_standards l WHERE l.standard_id = s.id)
             FROM standards s WHERE s.framework_id = ?1 ORDER BY s.position, s.id",
        )?
        .query_map([id], |r| {
            Ok(Standard {
                id: r.get(0)?,
                code: r.get(1)?,
                text: r.get(2)?,
                grouping: r.get(3)?,
                links: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(FrameworkFull { meta, standards })
}

fn check_input(input: &mut FrameworkInput) -> AppResult<()> {
    input.name = input.name.trim().to_string();
    if input.name.is_empty() {
        return invalid("give the framework a name");
    }
    too_long("The name", &input.name, 200)?;
    too_long("The description", &input.description, 4_000)?;
    if input.standards.len() > MAX_STANDARDS {
        return invalid(format!(
            "a framework holds at most {MAX_STANDARDS} standards"
        ));
    }
    for (i, s) in input.standards.iter_mut().enumerate() {
        s.code = s.code.trim().to_string();
        s.text = s.text.trim().to_string();
        s.grouping = s.grouping.trim().to_string();
        if s.text.is_empty() {
            return invalid(format!("standard {} has no text", i + 1));
        }
        too_long("A code", &s.code, 60)?;
        too_long("A standard", &s.text, 4_000)?;
        too_long("A group name", &s.grouping, 200)?;
    }
    let mut ids = HashSet::new();
    if input
        .standards
        .iter()
        .any(|s| !s.id.is_empty() && !ids.insert(s.id.as_str()))
    {
        return invalid("the same standard is listed twice");
    }
    Ok(())
}

fn write_standards(tx: &Transaction, framework_id: &str, list: &mut [Standard]) -> AppResult<()> {
    let existing: HashSet<String> = tx
        .prepare("SELECT id FROM standards WHERE framework_id = ?1")?
        .query_map([framework_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for s in list.iter() {
        if !s.id.is_empty() && !existing.contains(&s.id) {
            return invalid("a standard belongs to another framework");
        }
    }
    let keep: Vec<&str> = list
        .iter()
        .map(|s| s.id.as_str())
        .filter(|id| !id.is_empty())
        .collect();
    let keep = serde_json::to_string(&keep).expect("strings");
    tx.execute(
        "DELETE FROM standards WHERE framework_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
        params![framework_id, keep],
    )?;
    for (i, s) in list.iter_mut().enumerate() {
        if s.id.is_empty() {
            s.id = crate::ai::new_id("std");
        }
        tx.execute(
            "INSERT INTO standards (id, framework_id, code, text, grouping, position)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET code = excluded.code, text = excluded.text,
                grouping = excluded.grouping, position = excluded.position",
            params![s.id, framework_id, s.code, s.text, s.grouping, i as i64],
        )?;
    }
    Ok(())
}

pub fn framework_create(
    conn: &mut Connection,
    mut input: FrameworkInput,
) -> AppResult<FrameworkFull> {
    check_input(&mut input)?;
    let id = crate::ai::new_id("fw");
    let tx = tx(conn)?;
    tx.execute(
        "INSERT INTO standards_frameworks (id, name, description, updated_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, input.name, input.description, now()],
    )?;
    if input.standards.iter().any(|s| !s.id.is_empty()) {
        return invalid("a new framework's standards are new too");
    }
    write_standards(&tx, &id, &mut input.standards)?;
    tx.commit()?;
    framework_get(conn, &id)
}

/// Replace a framework's name, description and standards. `base_updated_at` is the version the
/// window edited: a framework changed since (another window, a restore) is not overwritten.
/// Standards left out are deleted with their links; the window asks first when they have any.
pub fn framework_save(
    conn: &mut Connection,
    id: &str,
    base_updated_at: &str,
    mut input: FrameworkInput,
) -> AppResult<FrameworkFull> {
    check_input(&mut input)?;
    let tx = tx(conn)?;
    let current: Option<String> = tx
        .query_row(
            "SELECT updated_at FROM standards_frameworks WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    match current {
        None => return Err(AppError::NotFound(format!("framework {id}"))),
        Some(u) if u != base_updated_at => {
            return Err(AppError::Conflict(
                "This framework was changed elsewhere. It has been reloaded; make your change again.".into(),
            ));
        }
        _ => {}
    }
    let mut stamp = now();
    if stamp.as_str() <= base_updated_at {
        // Two saves within the same millisecond must still change the version.
        stamp = format!("{base_updated_at}0");
    }
    tx.execute(
        "UPDATE standards_frameworks SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, input.name, input.description, stamp],
    )?;
    write_standards(&tx, id, &mut input.standards)?;
    tx.commit()?;
    framework_get(conn, id)
}

pub fn framework_add_sample(conn: &mut Connection) -> AppResult<FrameworkFull> {
    let input = samples::sample_framework();
    let full = framework_create(conn, input)?;
    conn.execute(
        "UPDATE standards_frameworks SET is_sample = 1 WHERE id = ?1",
        [&full.meta.id],
    )?;
    framework_get(conn, &full.meta.id)
}

// ── Outcome ↔ standard links ────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutcomeLink {
    pub outcome_id: String,
    pub standard_id: String,
}

/// Links of a course's outcomes to standards of frameworks that are not in the Trash.
pub fn links_for_course(conn: &Connection, course_id: &str) -> AppResult<Vec<OutcomeLink>> {
    Ok(conn
        .prepare(
            "SELECT l.outcome_id, l.standard_id
             FROM outcome_standards l
             JOIN outcomes o ON o.id = l.outcome_id
             JOIN standards s ON s.id = l.standard_id
             JOIN standards_frameworks f ON f.id = s.framework_id
             WHERE o.course_id = ?1 AND f.deleted_at IS NULL
             ORDER BY o.position, s.position, l.standard_id",
        )?
        .query_map([course_id], |r| {
            Ok(OutcomeLink {
                outcome_id: r.get(0)?,
                standard_id: r.get(1)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?)
}

/// Set the standards one outcome is linked to. Links to frameworks in the Trash are kept, so
/// restoring a framework brings its links back.
pub fn links_set(
    conn: &mut Connection,
    outcome_id: &str,
    standard_ids: &[String],
) -> AppResult<()> {
    if standard_ids.len() > MAX_STANDARDS {
        return invalid("too many standards");
    }
    let tx = tx(conn)?;
    let ok: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM outcomes WHERE id = ?1)",
        [outcome_id],
        |r| r.get(0),
    )?;
    if !ok {
        return Err(AppError::NotFound(format!("outcome {outcome_id}")));
    }
    let wanted: HashSet<&str> = standard_ids.iter().map(String::as_str).collect();
    for sid in &wanted {
        let live: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM standards s JOIN standards_frameworks f ON f.id = s.framework_id
                            WHERE s.id = ?1 AND f.deleted_at IS NULL)",
            [sid],
            |r| r.get(0),
        )?;
        if !live {
            return Err(AppError::NotFound(format!("standard {sid}")));
        }
    }
    tx.execute(
        "DELETE FROM outcome_standards WHERE outcome_id = ?1 AND standard_id IN (
            SELECT s.id FROM standards s JOIN standards_frameworks f ON f.id = s.framework_id
            WHERE f.deleted_at IS NULL)",
        [outcome_id],
    )?;
    for sid in wanted {
        tx.execute(
            "INSERT OR IGNORE INTO outcome_standards (outcome_id, standard_id) VALUES (?1, ?2)",
            params![outcome_id, sid],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ── Assessment coverage ─────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssessmentRef {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutcomeAssessed {
    pub outcome_id: String,
    /// Questions in the bank (not in the Trash) that assess the outcome.
    pub questions: i64,
    /// Assessments of the course (not in the Trash) that contain one of those questions.
    pub assessments: Vec<AssessmentRef>,
}

/// For each outcome of the course: how many bank questions assess it and in which assessments
/// they are used. Questions drawn by random pools are not counted (they are only known per version).
pub fn assessed_for_course(conn: &Connection, course_id: &str) -> AppResult<Vec<OutcomeAssessed>> {
    let mut out: Vec<OutcomeAssessed> = conn
        .prepare(
            "SELECT o.id, (SELECT count(*) FROM question_outcomes qo JOIN questions q ON q.id = qo.question_id
                           WHERE qo.outcome_id = o.id AND q.deleted_at IS NULL)
             FROM outcomes o WHERE o.course_id = ?1 ORDER BY o.position, o.id",
        )?
        .query_map([course_id], |r| {
            Ok(OutcomeAssessed {
                outcome_id: r.get(0)?,
                questions: r.get(1)?,
                assessments: Vec::new(),
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut by_outcome: HashMap<String, Vec<AssessmentRef>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT DISTINCT qo.outcome_id, a.id, a.title
         FROM assessments a
         JOIN assessment_items i ON i.assessment_id = a.id AND i.kind = 'question'
         JOIN questions q ON q.id = i.question_id AND q.deleted_at IS NULL
         JOIN question_outcomes qo ON qo.question_id = q.id
         JOIN outcomes o ON o.id = qo.outcome_id AND o.course_id = ?1
         WHERE a.course_id = ?1 AND a.deleted_at IS NULL
         ORDER BY a.title COLLATE NOCASE, a.id",
    )?;
    let rows = stmt.query_map([course_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            AssessmentRef {
                id: r.get(1)?,
                title: r.get(2)?,
            },
        ))
    })?;
    for row in rows {
        let (oid, a) = row?;
        by_outcome.entry(oid).or_default().push(a);
    }
    for o in &mut out {
        o.assessments = by_outcome.remove(&o.outcome_id).unwrap_or_default();
    }
    Ok(out)
}
