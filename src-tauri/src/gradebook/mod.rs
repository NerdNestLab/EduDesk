//! The gradebook (Milestone 9): weighted categories, columns and scores for each course.
//!
//! Scores are student records (ADR 0007): they are not in the workspace snapshot, the crash
//! journal or the search index, they are read through `load` when the Grades tab opens, every
//! command refuses while the privacy lock is closed, and they cascade from `students` so that
//! erasing a student removes their grades. Nothing here writes a student's name or score to the
//! log. Grades are computed in `compute.rs`; the window shows what Rust returns.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

pub mod commands;
pub mod compute;
pub mod export;

use compute::{Band, CategoryRule, ColumnRule, Mark, StudentResult};

use crate::assessments::{self, Rubric};
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const STATUSES: &[&str] = &["", "missing", "excused"];
const MAX_CATEGORIES: usize = 20;
const MAX_COLUMNS: usize = 300;
const MAX_BANDS: usize = 15;
const MAX_COMMENT: usize = 2000;

fn yes() -> bool {
    true
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default = "compute::default_scale")]
    pub scale: Vec<Band>,
    #[serde(default = "one")]
    pub decimals: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            scale: compute::default_scale(),
            decimals: 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    /// Empty for a new category: an id is assigned on save.
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub weight: f64,
    #[serde(default)]
    pub drop_lowest: u32,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    #[serde(default)]
    pub id: String,
    pub course_id: String,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub assessment_id: Option<String>,
    #[serde(default)]
    pub rubric_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub short_title: String,
    pub max_points: f64,
    #[serde(default)]
    pub due_on: Option<String>,
    #[serde(default = "yes")]
    pub counts: bool,
    #[serde(default)]
    pub extra_credit: bool,
    /// Read only (columns are moved with `move_column`); new columns go last.
    #[serde(default)]
    pub position: i64,
}

/// One cell. `points` with an empty `status` is a score; `missing` counts as zero; `excused` is
/// left out. A cell with nothing in it (no points, no status, not late, no comment) is removed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Score {
    pub column_id: String,
    pub student_id: String,
    #[serde(default)]
    pub points: Option<f64>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub late: bool,
    #[serde(default)]
    pub comment: String,
    /// Rubric columns: criterion id → level id. The points follow from them.
    #[serde(default)]
    pub rubric: BTreeMap<String, String>,
}

impl Score {
    fn is_blank(&self) -> bool {
        self.points.is_none()
            && self.status.is_empty()
            && !self.late
            && self.comment.trim().is_empty()
            && self.rubric.is_empty()
    }

    fn mark(&self) -> Option<Mark> {
        match self.status.as_str() {
            "missing" => Some(Mark::Missing),
            "excused" => Some(Mark::Excused),
            _ => self.points.map(Mark::Points),
        }
    }
}

/// What the grade sheet shows about a student: no contact details, notes or support notes.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RosterEntry {
    pub id: String,
    pub given_name: String,
    pub family_name: String,
    pub preferred_name: String,
    pub student_number: String,
    /// Set when the student left this course; their grades are kept.
    pub left_on: Option<String>,
    pub is_sample: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gradebook {
    pub course_id: String,
    pub settings: Settings,
    pub categories: Vec<Category>,
    pub columns: Vec<Column>,
    pub students: Vec<RosterEntry>,
    pub scores: Vec<Score>,
    pub results: Vec<StudentResult>,
    /// The rubrics used by rubric-marked columns.
    pub rubrics: Vec<Rubric>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// The cells as stored (rubric points worked out, blank cells gone: `points` null and
    /// `status` empty with nothing else).
    pub scores: Vec<Score>,
    /// New results for the students whose cells changed.
    pub results: Vec<StudentResult>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseAverage {
    pub course_id: String,
    pub average: f64,
    pub students: u32,
}

fn tx(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    Ok(conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?)
}

fn is_date(s: &str) -> bool {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn course_exists(conn: &Connection, course_id: &str) -> AppResult<()> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [course_id],
            |r| r.get(0),
        )
        .optional()?;
    if found.is_none() {
        return Err(AppError::NotFound(format!("course {course_id}")));
    }
    Ok(())
}

fn fmt_points(v: f64) -> String {
    let r = (v * 100.0).round() / 100.0;
    if r.fract() == 0.0 {
        format!("{r:.0}")
    } else {
        format!("{r}")
    }
}

// ───────────────────────────── reading ─────────────────────────────

fn settings(conn: &Connection, course_id: &str) -> AppResult<Settings> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT scale_json, decimals FROM grade_settings WHERE course_id = ?1",
            [course_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match row {
        None => Settings::default(),
        Some((scale, decimals)) => {
            let scale: Vec<Band> = serde_json::from_str(&scale).unwrap_or_default();
            Settings {
                scale: if scale.is_empty() {
                    compute::default_scale()
                } else {
                    scale
                },
                decimals: decimals.clamp(0, 2) as u32,
            }
        }
    })
}

pub fn categories(conn: &Connection, course_id: &str) -> AppResult<Vec<Category>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, weight, drop_lowest, color, position FROM grade_categories
         WHERE course_id = ?1 ORDER BY position, created_at, id",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok(Category {
                id: r.get(0)?,
                name: r.get(1)?,
                weight: r.get(2)?,
                drop_lowest: r.get::<_, i64>(3)? as u32,
                color: r.get(4)?,
                position: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(out)
}

const COLUMN_COLS: &str =
    "id, course_id, category_id, assessment_id, rubric_id, title, short_title,
    max_points, due_on, counts, extra_credit, position";

fn column_from_row(r: &rusqlite::Row) -> rusqlite::Result<Column> {
    Ok(Column {
        id: r.get(0)?,
        course_id: r.get(1)?,
        category_id: r.get(2)?,
        assessment_id: r.get(3)?,
        rubric_id: r.get(4)?,
        title: r.get(5)?,
        short_title: r.get(6)?,
        max_points: r.get(7)?,
        due_on: r.get(8)?,
        counts: r.get::<_, i64>(9)? != 0,
        extra_credit: r.get::<_, i64>(10)? != 0,
        position: r.get(11)?,
    })
}

pub fn columns(conn: &Connection, course_id: &str) -> AppResult<Vec<Column>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMN_COLS} FROM grade_columns WHERE course_id = ?1 ORDER BY position, created_at, id"
    ))?;
    let out = stmt
        .query_map([course_id], column_from_row)?
        .collect::<Result<_, _>>()?;
    Ok(out)
}

fn get_column(conn: &Connection, id: &str) -> AppResult<Column> {
    conn.query_row(
        &format!("SELECT {COLUMN_COLS} FROM grade_columns WHERE id = ?1"),
        [id],
        column_from_row,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("grade column {id}")))
}

/// Students enrolled in the course now or before (those who left keep their grades).
pub fn roster(conn: &Connection, course_id: &str) -> AppResult<Vec<RosterEntry>> {
    let mut stmt = conn.prepare(
        "SELECT s.id, s.given_name, s.family_name, s.preferred_name, s.student_number, e.left_on,
                s.is_sample
         FROM enrollments e JOIN students s ON s.id = e.student_id
         WHERE e.course_id = ?1
         ORDER BY s.family_name COLLATE NOCASE, s.given_name COLLATE NOCASE, s.id",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok(RosterEntry {
                id: r.get(0)?,
                given_name: r.get(1)?,
                family_name: r.get(2)?,
                preferred_name: r.get(3)?,
                student_number: r.get(4)?,
                left_on: r.get(5)?,
                is_sample: r.get::<_, i64>(6)? != 0,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(out)
}

fn scores(conn: &Connection, course_id: &str) -> AppResult<Vec<Score>> {
    let mut rubric: HashMap<(String, String), BTreeMap<String, String>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT r.column_id, r.student_id, r.criterion_id, r.level_id FROM grade_rubric_scores r
         JOIN grade_columns c ON c.id = r.column_id WHERE c.course_id = ?1",
    )?;
    for row in stmt.query_map([course_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
        ))
    })? {
        let (col, st, crit, level) = row?;
        rubric.entry((col, st)).or_default().insert(crit, level);
    }
    let mut stmt = conn.prepare(
        "SELECT s.column_id, s.student_id, s.points, s.status, s.late, s.comment
         FROM grade_scores s JOIN grade_columns c ON c.id = s.column_id
         WHERE c.course_id = ?1",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok(Score {
                column_id: r.get(0)?,
                student_id: r.get(1)?,
                points: r.get(2)?,
                status: r.get(3)?,
                late: r.get::<_, i64>(4)? != 0,
                comment: r.get(5)?,
                rubric: BTreeMap::new(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|mut s| {
            if let Some(m) = rubric.remove(&(s.column_id.clone(), s.student_id.clone())) {
                s.rubric = m;
            }
            s
        })
        .collect();
    Ok(out)
}

fn rubrics_for(conn: &Connection, cols: &[Column]) -> AppResult<Vec<Rubric>> {
    let ids: HashSet<&str> = cols.iter().filter_map(|c| c.rubric_id.as_deref()).collect();
    let mut ids: Vec<&str> = ids.into_iter().collect();
    ids.sort_unstable();
    let mut out = Vec::new();
    for id in ids {
        match assessments::get_rubric(conn, id) {
            Ok(r) => out.push(r),
            Err(AppError::NotFound(_)) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

/// Points a rubric selection is worth on a column: the rubric score scaled to the column's
/// maximum. `None` until every criterion has a level (a half-marked piece of work is not graded).
pub fn rubric_points(
    rubric: &Rubric,
    max_points: f64,
    chosen: &BTreeMap<String, String>,
) -> Option<f64> {
    let rubric_max = assessments::rubric_max(&rubric.levels, &rubric.criteria);
    if chosen.is_empty() || rubric_max <= 0.0 {
        return None;
    }
    let mut sum = 0.0;
    for c in &rubric.criteria {
        let level = chosen.get(&c.id)?;
        let l = rubric.levels.iter().find(|l| &l.id == level)?;
        sum += c.weight * l.points;
    }
    Some(sum / rubric_max * max_points)
}

fn rules(cats: &[Category], cols: &[Column]) -> (Vec<CategoryRule>, Vec<ColumnRule>) {
    (
        cats.iter()
            .map(|c| CategoryRule {
                id: c.id.clone(),
                weight: c.weight,
                drop_lowest: c.drop_lowest,
            })
            .collect(),
        cols.iter()
            .map(|c| ColumnRule {
                id: c.id.clone(),
                category_id: c.category_id.clone(),
                max_points: c.max_points,
                counts: c.counts,
                extra_credit: c.extra_credit,
            })
            .collect(),
    )
}

fn results_for(
    student_ids: &[&str],
    settings: &Settings,
    cats: &[Category],
    cols: &[Column],
    scores: &[Score],
) -> Vec<StudentResult> {
    let (crules, colrules) = rules(cats, cols);
    let mut by_student: HashMap<&str, HashMap<&str, Mark>> = HashMap::new();
    for s in scores {
        if let Some(m) = s.mark() {
            by_student
                .entry(s.student_id.as_str())
                .or_default()
                .insert(s.column_id.as_str(), m);
        }
    }
    let empty = HashMap::new();
    student_ids
        .iter()
        .map(|id| {
            compute::student_result(
                id,
                &crules,
                &colrules,
                by_student.get(id).unwrap_or(&empty),
                &settings.scale,
                settings.decimals,
            )
        })
        .collect()
}

/// The whole grade sheet of a course, with results worked out.
pub fn load(conn: &Connection, course_id: &str) -> AppResult<Gradebook> {
    course_exists(conn, course_id)?;
    let settings = settings(conn, course_id)?;
    let categories = categories(conn, course_id)?;
    let columns = columns(conn, course_id)?;
    let students = roster(conn, course_id)?;
    let rubrics = rubrics_for(conn, &columns)?;
    let mut scores = scores(conn, course_id)?;
    // A rubric changed after marking: the points follow the rubric as it is now.
    for s in scores.iter_mut().filter(|s| !s.rubric.is_empty()) {
        if let Some(col) = columns.iter().find(|c| c.id == s.column_id)
            && let Some(r) = col
                .rubric_id
                .as_deref()
                .and_then(|id| rubrics.iter().find(|r| r.id == id))
        {
            s.points = rubric_points(r, col.max_points, &s.rubric);
        }
    }
    let ids: Vec<&str> = students.iter().map(|s| s.id.as_str()).collect();
    let results = results_for(&ids, &settings, &categories, &columns, &scores);
    Ok(Gradebook {
        course_id: course_id.to_string(),
        settings,
        categories,
        columns,
        students,
        scores,
        results,
        rubrics,
    })
}

// ───────────────────────────── setup ─────────────────────────────

fn normalize_scale(scale: &[Band]) -> AppResult<Vec<Band>> {
    if scale.is_empty() || scale.len() > MAX_BANDS {
        return invalid(format!(
            "A grading scale needs between 1 and {MAX_BANDS} bands."
        ));
    }
    let mut out: Vec<Band> = Vec::new();
    for b in scale {
        let label = b.label.trim().to_string();
        if label.is_empty() || label.chars().count() > 8 {
            return invalid("Each band needs a label of up to 8 characters (A, B+, Merit…).");
        }
        if !b.min.is_finite() || !(0.0..=1000.0).contains(&b.min) {
            return invalid(format!(
                "Band {label}: the lowest percentage must be 0 or more."
            ));
        }
        if out.iter().any(|o| o.label.eq_ignore_ascii_case(&label)) {
            return invalid(format!("The scale has two bands called {label}."));
        }
        if out.iter().any(|o| o.min == b.min) {
            return invalid(format!(
                "Two bands start at {}%. Each band needs its own lowest percentage.",
                fmt_points(b.min)
            ));
        }
        out.push(Band { label, min: b.min });
    }
    out.sort_by(|a, b| b.min.total_cmp(&a.min));
    if out.last().is_some_and(|b| b.min != 0.0) {
        return invalid("The lowest band must start at 0%, so every result gets a letter.");
    }
    Ok(out)
}

/// Save the scale, decimals and categories of a course. Categories not in the list are deleted;
/// their columns stay, without a category.
pub fn save_setup(
    conn: &mut Connection,
    course_id: &str,
    settings: &Settings,
    cats: &[Category],
    new_id: &mut dyn FnMut() -> String,
) -> AppResult<Gradebook> {
    course_exists(conn, course_id)?;
    let scale = normalize_scale(&settings.scale)?;
    if settings.decimals > 2 {
        return invalid("Show results with 0, 1 or 2 decimals.");
    }
    if cats.len() > MAX_CATEGORIES {
        return invalid(format!(
            "A course can have up to {MAX_CATEGORIES} categories."
        ));
    }
    let mut seen: Vec<String> = Vec::new();
    for c in cats {
        let name = c.name.trim();
        if name.is_empty() {
            return invalid("Every category needs a name.");
        }
        if name.chars().count() > 60 {
            return invalid(format!(
                "The category name “{name}” is too long (60 characters at most)."
            ));
        }
        if seen.iter().any(|s| s.eq_ignore_ascii_case(name)) {
            return invalid(format!("There are two categories called “{name}”."));
        }
        seen.push(name.to_string());
        if !c.weight.is_finite() || !(0.0..=1000.0).contains(&c.weight) {
            return invalid(format!("{name}: the weight must be between 0 and 1000."));
        }
        if c.drop_lowest > 20 {
            return invalid(format!("{name}: drop at most 20 lowest scores."));
        }
    }
    let ts = now();
    let t = tx(conn)?;
    t.execute(
        "INSERT INTO grade_settings (course_id, scale_json, decimals, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(course_id) DO UPDATE SET scale_json = excluded.scale_json,
           decimals = excluded.decimals, updated_at = excluded.updated_at",
        params![course_id, serde_json::to_string(&scale)?, settings.decimals, ts],
    )?;
    let existing: HashSet<String> = categories(&t, course_id)?
        .into_iter()
        .map(|c| c.id)
        .collect();
    let mut keep: Vec<String> = Vec::new();
    for (i, c) in cats.iter().enumerate() {
        let id = if c.id.trim().is_empty() {
            new_id()
        } else {
            c.id.clone()
        };
        if !existing.contains(&id) {
            let elsewhere: Option<String> = t
                .query_row(
                    "SELECT course_id FROM grade_categories WHERE id = ?1",
                    [&id],
                    |r| r.get(0),
                )
                .optional()?;
            if elsewhere.is_some() {
                return invalid("That category belongs to another course.");
            }
        }
        t.execute(
            "INSERT INTO grade_categories (id, course_id, name, weight, drop_lowest, color, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, weight = excluded.weight,
               drop_lowest = excluded.drop_lowest, color = excluded.color,
               position = excluded.position, updated_at = excluded.updated_at",
            params![
                id,
                course_id,
                c.name.trim(),
                c.weight,
                c.drop_lowest,
                c.color.trim(),
                i as i64,
                ts
            ],
        )?;
        keep.push(id);
    }
    for id in existing.iter().filter(|id| !keep.contains(id)) {
        t.execute("DELETE FROM grade_categories WHERE id = ?1", [id])?;
    }
    t.commit()?;
    load(conn, course_id)
}

// ───────────────────────────── columns ─────────────────────────────

fn check_column(conn: &Connection, c: &mut Column) -> AppResult<()> {
    c.title = c.title.trim().to_string();
    c.short_title = c.short_title.trim().to_string();
    if let Some(a) = c.assessment_id.as_deref().filter(|a| !a.is_empty()) {
        let found: Option<(String, String, Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT course_id, title, due_on, rubric_id FROM assessments WHERE id = ?1",
                [a],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((course, title, due, rubric)) = found else {
            return invalid("That assessment no longer exists.");
        };
        if course != c.course_id {
            return invalid("That assessment belongs to another course.");
        }
        let taken: Option<String> = conn
            .query_row(
                "SELECT title FROM grade_columns WHERE assessment_id = ?1 AND id <> ?2",
                params![a, c.id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(t) = taken {
            return invalid(format!(
                "That assessment already has a column in the grade sheet (“{t}”)."
            ));
        }
        // A linked column starts from the assessment's details; the teacher can change them.
        if c.title.is_empty() {
            c.title = title;
        }
        if c.due_on.is_none() {
            c.due_on = due;
        }
        if c.rubric_id.is_none() {
            c.rubric_id = rubric;
        }
    } else {
        c.assessment_id = None;
    }
    if c.title.is_empty() {
        return invalid("A grade column needs a title.");
    }
    if c.title.chars().count() > 120 {
        return invalid("That title is too long (120 characters at most).");
    }
    if c.short_title.chars().count() > 12 {
        return invalid("A short title has 12 characters at most.");
    }
    if !c.max_points.is_finite() || c.max_points <= 0.0 || c.max_points > 10000.0 {
        return invalid(format!(
            "{}: the maximum must be more than 0 and at most 10,000 points.",
            c.title
        ));
    }
    if let Some(d) = c.due_on.as_deref()
        && !is_date(d)
    {
        return invalid(format!("{}: “{d}” is not a date.", c.title));
    }
    if let Some(cat) = c.category_id.as_deref().filter(|x| !x.is_empty()) {
        let course: Option<String> = conn
            .query_row(
                "SELECT course_id FROM grade_categories WHERE id = ?1",
                [cat],
                |r| r.get(0),
            )
            .optional()?;
        if course.as_deref() != Some(c.course_id.as_str()) {
            return invalid("That category belongs to another course.");
        }
    } else {
        c.category_id = None;
    }
    if let Some(r) = c.rubric_id.as_deref().filter(|x| !x.is_empty()) {
        let course: Option<Option<String>> = conn
            .query_row("SELECT course_id FROM rubrics WHERE id = ?1", [r], |x| {
                x.get(0)
            })
            .optional()?;
        match course {
            None => return invalid("That rubric no longer exists."),
            Some(Some(k)) if k != c.course_id => {
                return invalid("That rubric belongs to another course.");
            }
            _ => {}
        }
    } else {
        c.rubric_id = None;
    }
    Ok(())
}

/// Add or change a column. Returns the course's grade sheet.
pub fn save_column(
    conn: &mut Connection,
    mut c: Column,
    new_id: &mut dyn FnMut() -> String,
) -> AppResult<Gradebook> {
    course_exists(conn, &c.course_id)?;
    check_column(conn, &mut c)?;
    let ts = now();
    let t = tx(conn)?;
    let before: Option<(String, Option<String>, f64)> = if c.id.trim().is_empty() {
        None
    } else {
        t.query_row(
            "SELECT course_id, rubric_id, max_points FROM grade_columns WHERE id = ?1",
            [&c.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
    };
    match &before {
        None => {
            let count: i64 = t.query_row(
                "SELECT count(*) FROM grade_columns WHERE course_id = ?1",
                [&c.course_id],
                |r| r.get(0),
            )?;
            if count as usize >= MAX_COLUMNS {
                return invalid(format!(
                    "A grade sheet can have up to {MAX_COLUMNS} columns."
                ));
            }
            if c.id.trim().is_empty() {
                c.id = new_id();
            }
            let pos: i64 = t.query_row(
                "SELECT coalesce(max(position) + 1, 0) FROM grade_columns WHERE course_id = ?1",
                [&c.course_id],
                |r| r.get(0),
            )?;
            t.execute(
                "INSERT INTO grade_columns (id, course_id, category_id, assessment_id, rubric_id, title,
                   short_title, max_points, due_on, counts, extra_credit, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)",
                params![
                    c.id,
                    c.course_id,
                    c.category_id,
                    c.assessment_id,
                    c.rubric_id,
                    c.title,
                    c.short_title,
                    c.max_points,
                    c.due_on,
                    c.counts,
                    c.extra_credit,
                    pos,
                    ts
                ],
            )?;
        }
        Some((course, rubric, max)) => {
            if course != &c.course_id {
                return invalid("A grade column cannot move to another course.");
            }
            if rubric != &c.rubric_id {
                // Levels chosen on the old rubric mean nothing on the new one; the points stay.
                t.execute(
                    "DELETE FROM grade_rubric_scores WHERE column_id = ?1",
                    [&c.id],
                )?;
            }
            if (max - c.max_points).abs() > f64::EPSILON {
                let over: i64 = t.query_row(
                    "SELECT count(*) FROM grade_scores WHERE column_id = ?1 AND points > ?2 * 2",
                    params![c.id, c.max_points],
                    |r| r.get(0),
                )?;
                if over > 0 {
                    return invalid(format!(
                        "{over} score(s) in {} would be more than twice the new maximum. Check them first.",
                        c.title
                    ));
                }
            }
            t.execute(
                "UPDATE grade_columns SET category_id = ?2, assessment_id = ?3, rubric_id = ?4,
                   title = ?5, short_title = ?6, max_points = ?7, due_on = ?8, counts = ?9,
                   extra_credit = ?10, updated_at = ?11 WHERE id = ?1",
                params![
                    c.id,
                    c.category_id,
                    c.assessment_id,
                    c.rubric_id,
                    c.title,
                    c.short_title,
                    c.max_points,
                    c.due_on,
                    c.counts,
                    c.extra_credit,
                    ts
                ],
            )?;
        }
    }
    t.commit()?;
    load(conn, &c.course_id)
}

/// Delete a column and its scores (the window confirms first, naming how many scores go).
pub fn delete_column(conn: &mut Connection, id: &str) -> AppResult<Gradebook> {
    let col = get_column(conn, id)?;
    conn.execute("DELETE FROM grade_columns WHERE id = ?1", [id])?;
    load(conn, &col.course_id)
}

/// Move a column to `to` (0-based) among its course's columns.
pub fn move_column(conn: &mut Connection, id: &str, to: usize) -> AppResult<Gradebook> {
    let col = get_column(conn, id)?;
    let mut ids: Vec<String> = columns(conn, &col.course_id)?
        .into_iter()
        .map(|c| c.id)
        .collect();
    ids.retain(|x| x != id);
    ids.insert(to.min(ids.len()), id.to_string());
    let t = tx(conn)?;
    for (i, cid) in ids.iter().enumerate() {
        t.execute(
            "UPDATE grade_columns SET position = ?2 WHERE id = ?1",
            params![cid, i as i64],
        )?;
    }
    t.commit()?;
    load(conn, &col.course_id)
}

// ───────────────────────────── scores ─────────────────────────────

/// Save cells (one, or a pasted block) in one transaction: all or nothing.
pub fn save_scores(conn: &mut Connection, course_id: &str, cells: &[Score]) -> AppResult<Saved> {
    course_exists(conn, course_id)?;
    if cells.is_empty() {
        return Ok(Saved {
            scores: Vec::new(),
            results: Vec::new(),
        });
    }
    if cells.len() > 50_000 {
        return invalid("Too many cells at once.");
    }
    let cols = columns(conn, course_id)?;
    let roster: HashSet<String> = roster(conn, course_id)?.into_iter().map(|s| s.id).collect();
    let rubrics = rubrics_for(conn, &cols)?;
    let mut stored = Vec::with_capacity(cells.len());
    for cell in cells {
        let Some(col) = cols.iter().find(|c| c.id == cell.column_id) else {
            return invalid("That grade column is not in this course (it may have been deleted).");
        };
        if !roster.contains(&cell.student_id) {
            return invalid("That student is not in this course.");
        }
        let mut s = cell.clone();
        s.comment = s.comment.trim().to_string();
        if s.comment.chars().count() > MAX_COMMENT {
            return invalid(format!("A comment has {MAX_COMMENT} characters at most."));
        }
        if !STATUSES.contains(&s.status.as_str()) {
            return invalid(format!("Unknown mark: {}.", s.status));
        }
        if !s.status.is_empty() {
            s.points = None;
            s.rubric.clear();
        }
        if !s.rubric.is_empty() {
            let Some(r) = col
                .rubric_id
                .as_deref()
                .and_then(|id| rubrics.iter().find(|r| r.id == id))
            else {
                return invalid(format!("{} is not marked with a rubric.", col.title));
            };
            for (crit, level) in &s.rubric {
                if !r.criteria.iter().any(|c| &c.id == crit)
                    || !r.levels.iter().any(|l| &l.id == level)
                {
                    return invalid(format!(
                        "That level is not part of the rubric “{}” (it may have changed).",
                        r.title
                    ));
                }
            }
            s.points = rubric_points(r, col.max_points, &s.rubric);
        }
        if let Some(p) = s.points {
            if !p.is_finite() || p < 0.0 {
                return invalid(format!("{}: a score cannot be negative.", col.title));
            }
            if p > col.max_points * 2.0 {
                return invalid(format!(
                    "{}: {} is more than twice the maximum of {}. Is it a typo?",
                    col.title,
                    fmt_points(p),
                    fmt_points(col.max_points)
                ));
            }
            // Keep stored scores to 4 decimals, as typed scores and rubric fractions need.
            s.points = Some((p * 10000.0).round() / 10000.0);
        }
        stored.push(s);
    }
    let ts = now();
    let t = tx(conn)?;
    for s in &stored {
        t.execute(
            "DELETE FROM grade_rubric_scores WHERE column_id = ?1 AND student_id = ?2",
            params![s.column_id, s.student_id],
        )?;
        if s.is_blank() {
            t.execute(
                "DELETE FROM grade_scores WHERE column_id = ?1 AND student_id = ?2",
                params![s.column_id, s.student_id],
            )?;
            continue;
        }
        t.execute(
            "INSERT INTO grade_scores (column_id, student_id, points, status, late, comment, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(column_id, student_id) DO UPDATE SET points = excluded.points,
               status = excluded.status, late = excluded.late, comment = excluded.comment,
               updated_at = excluded.updated_at",
            params![
                s.column_id,
                s.student_id,
                s.points,
                s.status,
                s.late,
                s.comment,
                ts
            ],
        )?;
        for (crit, level) in &s.rubric {
            t.execute(
                "INSERT INTO grade_rubric_scores (column_id, student_id, criterion_id, level_id)
                 VALUES (?1, ?2, ?3, ?4)",
                params![s.column_id, s.student_id, crit, level],
            )?;
        }
    }
    t.commit()?;

    log::info!("saved {} grade cell(s)", stored.len());
    let book = load(conn, course_id)?;
    let touched: HashSet<String> = stored.iter().map(|s| s.student_id.clone()).collect();
    Ok(Saved {
        scores: stored,
        results: book
            .results
            .into_iter()
            .filter(|r| touched.contains(&r.student_id))
            .collect(),
    })
}

/// Class averages for the Dashboard: current students only, courses with something graded.
pub fn averages(conn: &Connection) -> AppResult<Vec<CourseAverage>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT c.id FROM courses c JOIN grade_columns g ON g.course_id = c.id
         WHERE c.deleted_at IS NULL AND c.archived_at IS NULL ORDER BY c.code COLLATE NOCASE",
    )?;
    let ids: Vec<String> = stmt
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for id in ids {
        let book = load(conn, &id)?;
        let current: HashSet<&str> = book
            .students
            .iter()
            .filter(|s| s.left_on.is_none())
            .map(|s| s.id.as_str())
            .collect();
        let vals: Vec<f64> = book
            .results
            .iter()
            .filter(|r| current.contains(r.student_id.as_str()))
            .filter_map(|r| r.percent)
            .collect();
        if !vals.is_empty() {
            out.push(CourseAverage {
                course_id: id,
                average: vals.iter().sum::<f64>() / vals.len() as f64,
                students: vals.len() as u32,
            });
        }
    }
    Ok(out)
}

// ───────────────────────────── sample ─────────────────────────────

/// A small invented grade sheet for a course whose students are all sample students: three
/// weighted categories, eleven columns, scores with a few missing, excused and late marks.
pub fn add_sample(
    conn: &mut Connection,
    course_id: &str,
    new_id: &mut dyn FnMut(&str) -> String,
) -> AppResult<Gradebook> {
    course_exists(conn, course_id)?;
    let students = roster(conn, course_id)?;
    if students.is_empty() || students.iter().any(|s| !s.is_sample) {
        return invalid(
            "Sample grades can only be added to a course whose students are all sample students.",
        );
    }
    if !columns(conn, course_id)?.is_empty() {
        return invalid("This course already has a grade sheet.");
    }
    let cats = vec![
        Category {
            id: new_id("gcat"),
            name: "Homework".into(),
            weight: 20.0,
            drop_lowest: 1,
            color: String::new(),
            position: 0,
        },
        Category {
            id: new_id("gcat"),
            name: "Quizzes".into(),
            weight: 30.0,
            drop_lowest: 0,
            color: String::new(),
            position: 1,
        },
        Category {
            id: new_id("gcat"),
            name: "Tests".into(),
            weight: 50.0,
            drop_lowest: 0,
            color: String::new(),
            position: 2,
        },
    ];
    let mut ids = cats
        .iter()
        .map(|c| c.id.clone())
        .collect::<Vec<_>>()
        .into_iter();
    save_setup(conn, course_id, &Settings::default(), &cats, &mut || {
        ids.next().unwrap_or_default()
    })?;
    let plan: [(&str, &str, usize, f64, &str); 11] = [
        ("Homework 1", "HW1", 0, 10.0, "2026-09-11"),
        ("Homework 2", "HW2", 0, 10.0, "2026-09-18"),
        ("Quiz 1", "Q1", 1, 20.0, "2026-09-22"),
        ("Homework 3", "HW3", 0, 10.0, "2026-09-25"),
        ("Homework 4", "HW4", 0, 10.0, "2026-10-02"),
        ("Quiz 2", "Q2", 1, 20.0, "2026-10-06"),
        ("Unit test 1", "Test 1", 2, 100.0, "2026-10-09"),
        ("Homework 5", "HW5", 0, 10.0, "2026-10-16"),
        ("Quiz 3", "Q3", 1, 20.0, "2026-10-20"),
        ("Homework 6", "HW6", 0, 10.0, "2026-10-23"),
        ("Unit test 2", "Test 2", 2, 100.0, "2026-10-30"),
    ];
    let mut cols = Vec::new();
    for (title, short, cat, max, due) in plan {
        let book = save_column(
            conn,
            Column {
                id: String::new(),
                course_id: course_id.into(),
                category_id: Some(cats[cat].id.clone()),
                assessment_id: None,
                rubric_id: None,
                title: title.into(),
                short_title: short.into(),
                max_points: max,
                due_on: Some(due.into()),
                counts: true,
                extra_credit: false,
                position: 0,
            },
            &mut || new_id("gcol"),
        )?;
        cols.push(
            book.columns
                .last()
                .cloned()
                .ok_or_else(|| AppError::Unavailable("the sample column was not saved".into()))?,
        );
    }
    let mut cells = Vec::new();
    for (si, s) in students.iter().enumerate() {
        // A steady "ability" per student plus a little variation per task, all from fixed numbers.
        let base = 0.58 + ((si * 37) % 40) as f64 / 100.0;
        for (ci, c) in cols.iter().enumerate() {
            // The last homework is not marked yet.
            if ci == cols.len() - 2 {
                continue;
            }
            let wobble = (((si * 13 + ci * 7) % 11) as f64 - 5.0) / 100.0;
            let mut cell = Score {
                column_id: c.id.clone(),
                student_id: s.id.clone(),
                points: Some(((base + wobble).clamp(0.2, 1.0) * c.max_points * 2.0).round() / 2.0),
                status: String::new(),
                late: false,
                comment: String::new(),
                rubric: BTreeMap::new(),
            };
            match (si * 5 + ci * 3) % 29 {
                0 => {
                    cell.points = None;
                    cell.status = "missing".into();
                }
                7 => {
                    cell.points = None;
                    cell.status = "excused".into();
                }
                11 | 19 => cell.late = true,
                _ => {}
            }
            cells.push(cell);
        }
    }
    save_scores(conn, course_id, &cells)?;
    load(conn, course_id)
}

#[cfg(test)]
mod tests;
