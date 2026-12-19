//! Milestone 13: the Teaching Portfolio (`0015_substitute_portfolio.sql`, ADR 0013).
//!
//! The teacher's own professional record: a profile (the name and role printed on the
//! portfolio, a teaching statement), entries (teaching, professional development with hours,
//! service, awards, publications, reflections), each with evidence pointing at courses, lessons,
//! library files, documents, concept maps and assessments, and a teaching record for a period
//! counted from the workspace. Students never appear by name: the record holds class sizes, and
//! those only while student records are unlocked. The window builds the portfolio document, which
//! is exported with student names hidden.

pub mod commands;
mod samples;
#[cfg(test)]
mod tests;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const KINDS: [&str; 7] = [
    "teaching",
    "development",
    "service",
    "award",
    "publication",
    "reflection",
    "other",
];
pub const EVIDENCE_KINDS: [&str; 6] = [
    "course",
    "lesson",
    "resource",
    "document",
    "concept_map",
    "assessment",
];
const MAX_TEXT: usize = 20_000;
const MAX_EVIDENCE: usize = 50;

// ───────────────────────────── types ─────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Profile {
    /// The name printed on the portfolio (the teacher's own choice; empty leaves it out).
    pub name: String,
    pub role: String,
    pub institution: String,
    /// Teaching statement or philosophy.
    pub statement: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileRecord {
    #[serde(flatten)]
    pub profile: Profile,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvidenceRef {
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub kind: String,
    pub id: String,
    pub title: String,
    /// The course it belongs to, for lessons, documents, maps and assessments.
    pub course: Option<String>,
    /// False while the item is in the Trash (it stays listed and comes back with it).
    pub available: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub organisation: String,
    pub hours: Option<f64>,
    pub description: String,
    pub evidence: Vec<Evidence>,
    pub revision: i64,
    pub is_sample: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct EntryInput {
    pub kind: String,
    pub title: String,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub organisation: String,
    pub hours: Option<f64>,
    pub description: String,
    pub evidence: Vec<EvidenceRef>,
    pub is_sample: bool,
}

/// One course in the teaching record.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseRecord {
    pub course_id: String,
    pub code: String,
    pub name: String,
    pub level: String,
    pub term: Option<String>,
    pub lessons_planned: i64,
    pub lessons_taught: i64,
    pub assessments: i64,
    pub adaptations: i64,
    pub concept_maps: i64,
    pub documents: i64,
    /// Enrolled students; `None` while student records are locked (or there are none recorded).
    pub students: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyCount {
    pub strategy: String,
    pub lessons: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeachingRecord {
    pub from: String,
    pub to: String,
    pub courses: Vec<CourseRecord>,
    /// Differentiation strategies used, most used first.
    pub strategies: Vec<StrategyCount>,
    pub development_hours: f64,
    pub students_counted: bool,
}

// ───────────────────────────── checks ─────────────────────────────

fn too_long(what: &str, s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max {
        return invalid(format!("{what} is too long (at most {max} characters)"));
    }
    Ok(())
}

fn check_day(d: &Option<String>) -> AppResult<Option<String>> {
    match d.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(s) if crate::substitute::is_day(s) => Ok(Some(s.to_string())),
        Some(s) => invalid(format!("{s} is not a date (YYYY-MM-DD)")),
    }
}

fn check_entry(e: &mut EntryInput) -> AppResult<()> {
    if !KINDS.contains(&e.kind.as_str()) {
        return invalid(format!("unknown entry kind {}", e.kind));
    }
    e.title = e.title.trim().to_string();
    if e.title.is_empty() {
        return invalid("an entry needs a title");
    }
    too_long("The title", &e.title, 300)?;
    e.organisation = e.organisation.trim().to_string();
    too_long("The organisation", &e.organisation, 300)?;
    e.description = e.description.trim().to_string();
    too_long("The description", &e.description, MAX_TEXT)?;
    e.start_date = check_day(&e.start_date)?;
    e.end_date = check_day(&e.end_date)?;
    if let (Some(a), Some(b)) = (&e.start_date, &e.end_date)
        && b < a
    {
        return invalid("an entry cannot end before it starts");
    }
    if let Some(h) = e.hours
        && !(h.is_finite() && (0.0..=10_000.0).contains(&h))
    {
        return invalid("hours must be between 0 and 10000");
    }
    if e.evidence.len() > MAX_EVIDENCE {
        return invalid(format!("at most {MAX_EVIDENCE} pieces of evidence"));
    }
    let mut seen = std::collections::HashSet::new();
    e.evidence
        .retain(|r| seen.insert((r.kind.clone(), r.id.clone())));
    for r in &e.evidence {
        if !EVIDENCE_KINDS.contains(&r.kind.as_str()) {
            return invalid(format!("unknown evidence kind {}", r.kind));
        }
    }
    Ok(())
}

/// The title, course and Trash state of an evidence target; `None` when it no longer exists.
fn resolve(conn: &Connection, kind: &str, id: &str) -> AppResult<Option<Evidence>> {
    let sql = match kind {
        "course" => {
            "SELECT trim(code || ' ' || name), NULL, deleted_at IS NULL FROM courses WHERE id = ?1"
        }
        "lesson" => {
            "SELECT n.title, trim(c.code || ' ' || c.name), n.deleted_at IS NULL AND c.deleted_at IS NULL
             FROM curriculum_nodes n JOIN courses c ON c.id = n.course_id WHERE n.id = ?1 AND n.kind = 'lesson'"
        }
        "resource" => "SELECT title, NULL, deleted_at IS NULL FROM resources WHERE id = ?1",
        "document" => {
            "SELECT x.title, trim(c.code || ' ' || c.name), x.deleted_at IS NULL AND (c.id IS NULL OR c.deleted_at IS NULL)
             FROM documents x LEFT JOIN courses c ON c.id = x.course_id WHERE x.id = ?1"
        }
        "concept_map" => {
            "SELECT x.title, trim(c.code || ' ' || c.name), x.deleted_at IS NULL AND (c.id IS NULL OR c.deleted_at IS NULL)
             FROM concept_maps x LEFT JOIN courses c ON c.id = x.course_id WHERE x.id = ?1"
        }
        "assessment" => {
            "SELECT x.title, trim(c.code || ' ' || c.name), x.deleted_at IS NULL AND c.deleted_at IS NULL
             FROM assessments x JOIN courses c ON c.id = x.course_id WHERE x.id = ?1"
        }
        _ => return Ok(None),
    };
    Ok(conn
        .query_row(sql, [id], |r| {
            Ok(Evidence {
                kind: kind.to_string(),
                id: id.to_string(),
                title: r.get(0)?,
                course: r.get(1)?,
                available: r.get(2)?,
            })
        })
        .optional()?)
}

// ───────────────────────────── profile ─────────────────────────────

pub fn get_profile(conn: &Connection) -> AppResult<ProfileRecord> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT content_json, updated_at FROM portfolio_profile WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match row {
        Some((json, updated_at)) => ProfileRecord {
            profile: serde_json::from_str(&json).unwrap_or_default(),
            updated_at,
        },
        None => ProfileRecord {
            profile: Profile::default(),
            updated_at: String::new(),
        },
    })
}

pub fn save_profile(
    conn: &mut Connection,
    mut profile: Profile,
    base_updated_at: &str,
) -> AppResult<ProfileRecord> {
    for (what, s, max) in [
        ("The name", &mut profile.name, 200),
        ("The role", &mut profile.role, 300),
        ("The institution", &mut profile.institution, 300),
        ("The statement", &mut profile.statement, MAX_TEXT),
    ] {
        *s = s.trim().to_string();
        too_long(what, s, max)?;
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current: String = tx
        .query_row(
            "SELECT updated_at FROM portfolio_profile WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default();
    if current != base_updated_at {
        return Err(AppError::Conflict(
            "Your profile was changed elsewhere. It has been reloaded; make your change again."
                .into(),
        ));
    }
    tx.execute(
        "INSERT INTO portfolio_profile (id, content_json, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET content_json = excluded.content_json, updated_at = excluded.updated_at",
        params![serde_json::to_string(&profile)?, now()],
    )?;
    tx.commit()?;
    get_profile(conn)
}

// ───────────────────────────── entries ─────────────────────────────

const COLS: &str = "id, kind, title, start_date, end_date, organisation, hours, description, revision, is_sample, created_at, updated_at";

fn row_to_entry(r: &rusqlite::Row<'_>) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: r.get(0)?,
        kind: r.get(1)?,
        title: r.get(2)?,
        start_date: r.get(3)?,
        end_date: r.get(4)?,
        organisation: r.get(5)?,
        hours: r.get(6)?,
        description: r.get(7)?,
        evidence: Vec::new(),
        revision: r.get(8)?,
        is_sample: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

fn evidence_of(conn: &Connection, entry_id: &str) -> AppResult<Vec<Evidence>> {
    let refs: Vec<(String, String)> = conn
        .prepare(
            "SELECT target_kind, target_id FROM portfolio_evidence WHERE entry_id = ?1 ORDER BY position",
        )?
        .query_map([entry_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::new();
    for (kind, id) in refs {
        if let Some(e) = resolve(conn, &kind, &id)? {
            out.push(e);
        }
    }
    Ok(out)
}

/// Entries not in the Trash, the latest first (undated ones last).
pub fn list(conn: &Connection) -> AppResult<Vec<Entry>> {
    let mut entries = conn
        .prepare(&format!(
            "SELECT {COLS} FROM portfolio_entries WHERE deleted_at IS NULL
             ORDER BY coalesce(end_date, start_date) IS NULL, coalesce(end_date, start_date) DESC, created_at DESC, id"
        ))?
        .query_map([], row_to_entry)?
        .collect::<Result<Vec<_>, _>>()?;
    for e in &mut entries {
        e.evidence = evidence_of(conn, &e.id)?;
    }
    Ok(entries)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Entry> {
    let mut e = conn
        .query_row(
            &format!("SELECT {COLS} FROM portfolio_entries WHERE id = ?1 AND deleted_at IS NULL"),
            [id],
            row_to_entry,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("portfolio entry {id}")))?;
    e.evidence = evidence_of(conn, id)?;
    Ok(e)
}

fn write_evidence(tx: &rusqlite::Transaction<'_>, id: &str, refs: &[EvidenceRef]) -> AppResult<()> {
    tx.execute("DELETE FROM portfolio_evidence WHERE entry_id = ?1", [id])?;
    for (i, r) in refs.iter().enumerate() {
        if resolve(tx, &r.kind, &r.id)?.is_none() {
            return invalid(format!(
                "that {} no longer exists",
                r.kind.replace('_', " ")
            ));
        }
        tx.execute(
            "INSERT INTO portfolio_evidence (entry_id, target_kind, target_id, position) VALUES (?1, ?2, ?3, ?4)",
            params![id, r.kind, r.id, i as i64],
        )?;
    }
    Ok(())
}

pub fn create(conn: &mut Connection, mut input: EntryInput) -> AppResult<Entry> {
    check_entry(&mut input)?;
    let id = crate::ai::new_id("pfe");
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute(
        "INSERT INTO portfolio_entries (id, kind, title, start_date, end_date, organisation, hours, description, is_sample, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            input.kind,
            input.title,
            input.start_date,
            input.end_date,
            input.organisation,
            input.hours,
            input.description,
            input.is_sample,
            now()
        ],
    )?;
    write_evidence(&tx, &id, &input.evidence)?;
    tx.commit()?;
    get(conn, &id)
}

/// Replace an entry's fields and evidence. `base_revision` is the revision the window edited.
pub fn save(
    conn: &mut Connection,
    id: &str,
    base_revision: i64,
    mut input: EntryInput,
) -> AppResult<Entry> {
    check_entry(&mut input)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let revision: Option<i64> = tx
        .query_row(
            "SELECT revision FROM portfolio_entries WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(revision) = revision else {
        return Err(AppError::NotFound(format!("portfolio entry {id}")));
    };
    if revision != base_revision {
        return Err(AppError::Conflict(
            "This entry was changed elsewhere. It has been reloaded; make your change again."
                .into(),
        ));
    }
    tx.execute(
        "UPDATE portfolio_entries SET kind = ?2, title = ?3, start_date = ?4, end_date = ?5, organisation = ?6,
                hours = ?7, description = ?8, revision = revision + 1, updated_at = ?9
         WHERE id = ?1",
        params![
            id,
            input.kind,
            input.title,
            input.start_date,
            input.end_date,
            input.organisation,
            input.hours,
            input.description,
            now()
        ],
    )?;
    write_evidence(&tx, id, &input.evidence)?;
    tx.commit()?;
    get(conn, id)
}

pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    samples::add(conn)
}

// ───────────────────────────── teaching record ─────────────────────────────

/// What the teacher did between `from` and `to` (inclusive, local dates): the courses taught
/// (with a lesson dated in the period, or a term overlapping it), what was planned and made for
/// them, the differentiation strategies used and the development hours recorded. Class sizes
/// only when `count_students` (the privacy lock is open); never a name.
pub fn teaching_record(
    conn: &Connection,
    from: &str,
    to: &str,
    count_students: bool,
) -> AppResult<TeachingRecord> {
    if !crate::substitute::is_day(from) || !crate::substitute::is_day(to) {
        return invalid("the period needs a start and an end date (YYYY-MM-DD)");
    }
    if to < from {
        return invalid("the period cannot end before it starts");
    }
    // Lessons whose local planned day is inside the period.
    let in_period = "date(l.planned_date, 'localtime') BETWEEN ?2 AND ?3";
    let mut courses = conn
        .prepare(
            "SELECT c.id, c.code, c.name, c.level, t.name
             FROM courses c LEFT JOIN terms t ON t.id = c.term_id
             WHERE c.deleted_at IS NULL AND c.is_master = 0 AND (
                   (t.id IS NOT NULL AND t.start_date <= ?2 AND t.end_date >= ?1)
                OR EXISTS (SELECT 1 FROM lessons l JOIN curriculum_nodes n ON n.id = l.id
                           WHERE n.course_id = c.id AND n.deleted_at IS NULL
                             AND date(l.planned_date, 'localtime') BETWEEN ?1 AND ?2))
             ORDER BY c.code COLLATE NOCASE, c.name COLLATE NOCASE",
        )?
        .query_map(params![from, to], |r| {
            Ok(CourseRecord {
                course_id: r.get(0)?,
                code: r.get(1)?,
                name: r.get(2)?,
                level: r.get(3)?,
                term: r.get(4)?,
                lessons_planned: 0,
                lessons_taught: 0,
                assessments: 0,
                adaptations: 0,
                concept_maps: 0,
                documents: 0,
                students: None,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for c in &mut courses {
        let id = c.course_id.as_str();
        (c.lessons_planned, c.lessons_taught) = conn.query_row(
            &format!(
                "SELECT count(*), coalesce(sum(l.status = 'taught'), 0)
                 FROM lessons l JOIN curriculum_nodes n ON n.id = l.id
                 WHERE n.course_id = ?1 AND n.deleted_at IS NULL AND {in_period}"
            ),
            params![id, from, to],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        // Things made for the course during the period (by when they were created).
        let made = |table: &str| -> AppResult<i64> {
            Ok(conn.query_row(
                &format!(
                    "SELECT count(*) FROM {table} WHERE course_id = ?1 AND deleted_at IS NULL
                     AND date(created_at, 'localtime') BETWEEN ?2 AND ?3"
                ),
                params![id, from, to],
                |r| r.get(0),
            )?)
        };
        c.assessments = made("assessments")?;
        c.concept_maps = made("concept_maps")?;
        c.documents = made("documents")?;
        c.adaptations = conn.query_row(
            &format!(
                "SELECT count(*) FROM lesson_adaptations a
                 JOIN lessons l ON l.id = a.lesson_id JOIN curriculum_nodes n ON n.id = l.id
                 WHERE n.course_id = ?1 AND n.deleted_at IS NULL AND a.deleted_at IS NULL AND {in_period}"
            ),
            params![id, from, to],
            |r| r.get(0),
        )?;
        if count_students {
            let n: i64 = conn.query_row(
                "SELECT count(DISTINCT e.student_id) FROM enrollments e JOIN students s ON s.id = e.student_id
                 WHERE e.course_id = ?1 AND (e.left_on IS NULL OR e.left_on >= ?2)
                   AND (e.enrolled_on IS NULL OR e.enrolled_on <= ?3)",
                params![id, from, to],
                |r| r.get(0),
            )?;
            c.students = (n > 0).then_some(n);
        }
    }
    let strategies = conn
        .prepare(
            "SELECT trim(j.value), count(DISTINCT a.lesson_id) AS n
             FROM lesson_adaptations a, json_each(a.content_json, '$.strategies') j
             JOIN lessons l ON l.id = a.lesson_id JOIN curriculum_nodes n ON n.id = l.id
             JOIN courses c ON c.id = n.course_id
             WHERE a.deleted_at IS NULL AND n.deleted_at IS NULL AND c.deleted_at IS NULL
               AND j.type = 'text' AND trim(j.value) <> '' AND date(l.planned_date, 'localtime') BETWEEN ?1 AND ?2
             GROUP BY trim(j.value) ORDER BY n DESC, trim(j.value) COLLATE NOCASE LIMIT 15",
        )?
        .query_map(params![from, to], |r| {
            Ok(StrategyCount {
                strategy: r.get(0)?,
                lessons: r.get(1)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    // Development entries overlapping the period (an undated one counts if created in it).
    let development_hours: f64 = conn.query_row(
        "SELECT coalesce(sum(hours), 0) FROM portfolio_entries
         WHERE deleted_at IS NULL AND kind = 'development' AND hours IS NOT NULL
           AND CASE WHEN start_date IS NULL AND end_date IS NULL
                    THEN date(created_at, 'localtime') BETWEEN ?1 AND ?2
                    ELSE coalesce(start_date, end_date) <= ?2 AND coalesce(end_date, start_date) >= ?1 END",
        params![from, to],
        |r| r.get(0),
    )?;
    Ok(TeachingRecord {
        from: from.into(),
        to: to.into(),
        courses,
        strategies,
        development_hours,
        students_counted: count_students,
    })
}
