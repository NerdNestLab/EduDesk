//! Analytics & Reports: figures across courses (docs/adr/0014-analytics-packages.md).
//!
//! Preparation, coverage and teaching time are counted in the window from the workspace it already
//! holds. What needs student records or tables the window does not load is counted here: grade and
//! attendance figures per course (counts and averages only; no name, number or single student's
//! result ever leaves this module), and how much was made for each course. Saved reports keep
//! their settings only; their figures are counted again whenever they are opened.

use std::collections::{BTreeMap, HashSet};

use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::ai::new_id;
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub mod commands;
#[cfg(test)]
mod tests;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LetterCount {
    pub label: String,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryAverage {
    pub name: String,
    pub weight: f64,
    pub average: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradeStats {
    /// Current students (those who left the course are not counted).
    pub students: u32,
    /// Students with a result so far.
    pub graded: u32,
    pub average: Option<f64>,
    pub median: Option<f64>,
    /// Students per letter, in the course's scale order.
    pub letters: Vec<LetterCount>,
    /// Students under the lowest passing band.
    pub below_passing: u32,
    pub categories: Vec<CategoryAverage>,
    pub columns: u32,
    /// Columns with at least one mark.
    pub columns_graded: u32,
    /// Missing marks of current students.
    pub missing: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekRate {
    /// Monday of the week.
    pub week: String,
    pub sessions: u32,
    pub rate: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceStats {
    pub sessions: u32,
    pub present: u32,
    pub late: u32,
    pub absent: u32,
    pub excused: u32,
    /// (present + late) / (present + late + absent), as on the Students tab.
    pub rate: Option<f64>,
    pub weeks: Vec<WeekRate>,
    /// Students under 80 % attendance (with at least three marked sessions in the period).
    pub students_below: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseStats {
    pub course_id: String,
    /// Current students; `None` while EduDesk is locked.
    pub enrolled: Option<u32>,
    /// `None` while locked or when the course has no gradebook columns.
    pub grades: Option<GradeStats>,
    /// `None` while locked or with no register taken in the period.
    pub attendance: Option<AttendanceStats>,
    pub assessments: u32,
    pub questions: u32,
    /// Course outcomes at least one of the course's questions tests.
    pub outcomes_assessed: u32,
    pub documents: u32,
    pub concept_maps: u32,
    pub adaptations: u32,
}

fn count(conn: &Connection, sql: &str, course_id: &str) -> AppResult<u32> {
    Ok(conn.query_row(sql, [course_id], |r| r.get::<_, i64>(0))? as u32)
}

pub fn rate(present: u32, late: u32, absent: u32) -> Option<f64> {
    let marked = present + late + absent;
    (marked > 0).then(|| (present + late) as f64 / marked as f64)
}

fn monday(day: &str) -> Option<String> {
    let d = NaiveDate::parse_from_str(day.get(..10)?, "%Y-%m-%d").ok()?;
    Some(
        (d - Duration::days(d.weekday().num_days_from_monday() as i64))
            .format("%Y-%m-%d")
            .to_string(),
    )
}

fn median(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    Some(if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    })
}

fn grade_stats(conn: &Connection, course_id: &str) -> AppResult<Option<GradeStats>> {
    let columns = count(
        conn,
        "SELECT count(*) FROM grade_columns WHERE course_id = ?1",
        course_id,
    )?;
    if columns == 0 {
        return Ok(None);
    }
    let book = crate::gradebook::load(conn, course_id)?;
    let current: HashSet<&str> = book
        .students
        .iter()
        .filter(|s| s.left_on.is_none())
        .map(|s| s.id.as_str())
        .collect();
    let results: Vec<_> = book
        .results
        .iter()
        .filter(|r| current.contains(r.student_id.as_str()))
        .collect();
    let mut percents: Vec<f64> = results.iter().filter_map(|r| r.percent).collect();
    let average =
        (!percents.is_empty()).then(|| percents.iter().sum::<f64>() / percents.len() as f64);
    let mut letters: Vec<LetterCount> = book
        .settings
        .scale
        .iter()
        .map(|b| LetterCount {
            label: b.label.clone(),
            count: 0,
        })
        .collect();
    for r in &results {
        if let Some(l) = &r.letter
            && let Some(c) = letters.iter_mut().find(|c| &c.label == l)
        {
            c.count += 1;
        }
    }
    let passing = book
        .settings
        .scale
        .iter()
        .filter(|b| b.min > 0.0)
        .map(|b| b.min)
        .fold(f64::INFINITY, f64::min);
    let below_passing = if passing.is_finite() {
        percents.iter().filter(|p| **p < passing).count() as u32
    } else {
        0
    };
    let categories = book
        .categories
        .iter()
        .map(|c| {
            let vals: Vec<f64> = results
                .iter()
                .filter_map(|r| {
                    r.categories
                        .iter()
                        .find(|x| x.category_id == c.id)
                        .and_then(|x| x.percent)
                })
                .collect();
            CategoryAverage {
                name: c.name.clone(),
                weight: c.weight,
                average: (!vals.is_empty()).then(|| vals.iter().sum::<f64>() / vals.len() as f64),
            }
        })
        .collect();
    let columns_graded = count(
        conn,
        "SELECT count(DISTINCT g.id) FROM grade_columns g JOIN grade_scores s ON s.column_id = g.id
          WHERE g.course_id = ?1 AND (s.points IS NOT NULL OR s.status <> '')",
        course_id,
    )?;
    Ok(Some(GradeStats {
        students: current.len() as u32,
        graded: percents.len() as u32,
        average,
        median: median(&mut percents),
        letters,
        below_passing,
        categories,
        columns,
        columns_graded,
        missing: results.iter().map(|r| r.missing).sum(),
    }))
}

fn attendance_stats(
    conn: &Connection,
    course_id: &str,
    from: &str,
    to: &str,
) -> AppResult<Option<AttendanceStats>> {
    let mut stmt = conn.prepare(
        "SELECT s.id, s.date, r.student_id, r.status
           FROM attendance_sessions s LEFT JOIN attendance_records r ON r.session_id = s.id
          WHERE s.course_id = ?1 AND s.date >= ?2 AND s.date <= ?3",
    )?;
    let rows: Vec<(String, String, Option<String>, Option<String>)> = stmt
        .query_map(params![course_id, from, to], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<Result<_, _>>()?;
    let sessions: HashSet<&str> = rows.iter().map(|r| r.0.as_str()).collect();
    if sessions.is_empty() {
        return Ok(None);
    }
    let (mut present, mut late, mut absent, mut excused) = (0u32, 0u32, 0u32, 0u32);
    // week → (sessions, present, late, absent); student → (present, late, absent)
    let mut weeks: BTreeMap<String, (HashSet<&str>, u32, u32, u32)> = BTreeMap::new();
    let mut students: BTreeMap<&str, (u32, u32, u32)> = BTreeMap::new();
    for (session, date, student, status) in &rows {
        let Some(week) = monday(date) else { continue };
        let w = weeks.entry(week).or_default();
        w.0.insert(session.as_str());
        let (Some(student), Some(status)) = (student, status) else {
            continue;
        };
        let s = students.entry(student.as_str()).or_default();
        match status.as_str() {
            "present" => {
                present += 1;
                w.1 += 1;
                s.0 += 1;
            }
            "late" => {
                late += 1;
                w.2 += 1;
                s.1 += 1;
            }
            "absent" => {
                absent += 1;
                w.3 += 1;
                s.2 += 1;
            }
            _ => excused += 1,
        }
    }
    Ok(Some(AttendanceStats {
        sessions: sessions.len() as u32,
        present,
        late,
        absent,
        excused,
        rate: rate(present, late, absent),
        weeks: weeks
            .into_iter()
            .map(|(week, (s, p, l, a))| WeekRate {
                week,
                sessions: s.len() as u32,
                rate: rate(p, l, a),
            })
            .collect(),
        students_below: students
            .values()
            .filter(|(p, l, a)| p + l + a >= 3 && rate(*p, *l, *a).is_some_and(|r| r < 0.8))
            .count() as u32,
    }))
}

fn check_day(d: &str) -> AppResult<()> {
    if NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() {
        return invalid(format!("{d} is not a date"));
    }
    Ok(())
}

/// Figures for each course; grades, attendance and class sizes only when `student_data`.
pub fn course_stats(
    conn: &Connection,
    course_ids: &[String],
    from: &str,
    to: &str,
    student_data: bool,
) -> AppResult<Vec<CourseStats>> {
    check_day(from)?;
    check_day(to)?;
    if course_ids.len() > 500 {
        return invalid("too many courses at once");
    }
    let mut out = Vec::new();
    for id in course_ids {
        let exists: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL)",
            [id],
            |r| r.get(0),
        )?;
        if !exists {
            continue;
        }
        let (enrolled, grades, attendance) = if student_data {
            (
                Some(count(
                    conn,
                    "SELECT count(*) FROM enrollments e JOIN students s ON s.id = e.student_id
                      WHERE e.course_id = ?1 AND e.left_on IS NULL AND s.status = 'active'",
                    id,
                )?),
                grade_stats(conn, id)?,
                attendance_stats(conn, id, from, to)?,
            )
        } else {
            (None, None, None)
        };
        out.push(CourseStats {
            course_id: id.clone(),
            enrolled,
            grades,
            attendance,
            assessments: count(conn, "SELECT count(*) FROM assessments WHERE course_id = ?1 AND deleted_at IS NULL", id)?,
            questions: count(conn, "SELECT count(*) FROM questions WHERE course_id = ?1 AND deleted_at IS NULL", id)?,
            outcomes_assessed: count(
                conn,
                "SELECT count(DISTINCT x.outcome_id) FROM question_outcomes x
                   JOIN questions q ON q.id = x.question_id JOIN outcomes o ON o.id = x.outcome_id
                  WHERE q.course_id = ?1 AND q.deleted_at IS NULL AND o.course_id = ?1",
                id,
            )?,
            documents: count(conn, "SELECT count(*) FROM documents WHERE course_id = ?1 AND deleted_at IS NULL", id)?,
            concept_maps: count(conn, "SELECT count(*) FROM concept_maps WHERE course_id = ?1 AND deleted_at IS NULL", id)?,
            adaptations: count(
                conn,
                "SELECT count(*) FROM lesson_adaptations a JOIN curriculum_nodes n ON n.id = a.lesson_id
                  WHERE n.course_id = ?1 AND a.deleted_at IS NULL AND n.deleted_at IS NULL",
                id,
            )?,
        });
    }
    Ok(out)
}

// ───────────────────────────── saved reports ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedReport {
    /// Empty for a new report.
    #[serde(default)]
    pub id: String,
    pub title: String,
    /// The report's settings (period, courses, sections), as the window keeps them.
    pub config: serde_json::Value,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

const MAX_CONFIG: usize = 64 * 1024;

pub fn list_reports(conn: &Connection) -> AppResult<Vec<SavedReport>> {
    let rows = conn
        .prepare("SELECT id, title, config_json, created_at, updated_at FROM saved_reports ORDER BY title COLLATE NOCASE, created_at")?
        .query_map([], |r| {
            let config: String = r.get(2)?;
            Ok(SavedReport {
                id: r.get(0)?,
                title: r.get(1)?,
                config: serde_json::from_str(&config).unwrap_or(serde_json::Value::Object(Default::default())),
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

fn get_report(conn: &Connection, id: &str) -> AppResult<SavedReport> {
    list_reports(conn)?
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| AppError::NotFound(format!("report {id}")))
}

/// Add a report (no id, or an id not used yet, as when a deletion is undone) or update one.
pub fn save_report(conn: &Connection, r: SavedReport) -> AppResult<SavedReport> {
    let title = r.title.trim();
    if title.is_empty() {
        return invalid("give the report a name");
    }
    if title.chars().count() > 200 {
        return invalid("the report's name is too long");
    }
    if !r.config.is_object() {
        return invalid("the report's settings are not valid");
    }
    let config = serde_json::to_string(&r.config)?;
    if config.len() > MAX_CONFIG {
        return invalid("the report's settings are too large");
    }
    let id = if r.id.trim().is_empty() {
        new_id("rep")
    } else {
        r.id.trim().to_string()
    };
    let ts = now();
    let existing: Option<String> = conn
        .query_row("SELECT id FROM saved_reports WHERE id = ?1", [&id], |r| {
            r.get(0)
        })
        .optional()?;
    if existing.is_some() {
        conn.execute(
            "UPDATE saved_reports SET title = ?2, config_json = ?3, updated_at = ?4 WHERE id = ?1",
            params![id, title, config, ts],
        )?;
    } else {
        let created = if r.created_at.is_empty() {
            ts.clone()
        } else {
            r.created_at.clone()
        };
        conn.execute(
            "INSERT INTO saved_reports (id, title, config_json, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, title, config, created, ts],
        )?;
    }
    get_report(conn, &id)
}

/// Delete a report; it is returned so the window can offer Undo (saving it again).
pub fn delete_report(conn: &Connection, id: &str) -> AppResult<SavedReport> {
    let r = get_report(conn, id)?;
    conn.execute("DELETE FROM saved_reports WHERE id = ?1", [id])?;
    Ok(r)
}
