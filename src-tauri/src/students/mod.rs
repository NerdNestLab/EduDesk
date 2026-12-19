//! Students, enrolments, groups, attendance and participation (Milestone 7).
//!
//! Student data does not travel with the rest of the workspace: it is not in the snapshot the
//! window loads at start-up, not in the crash journal (`drafts`) and not in the search index.
//! The window asks for it through these functions when a student screen opens, and only while
//! the privacy lock (see `lock.rs`) is open.
//!
//! Erasing a student deletes the row; every record about them goes with it through
//! `ON DELETE CASCADE`. The delete runs with `secure_delete` on and the write-ahead log is
//! truncated afterwards, so the removed rows are not left readable in free pages. Backups can be
//! cleaned the same way (`erase_in_backups`).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params, params_from_iter};
use serde::{Deserialize, Serialize};

pub mod commands;
pub mod lock;

use crate::backup;
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const ATTENDANCE: &[&str] = &["present", "absent", "late", "excused"];
pub const PARTICIPATION: &[&str] = &["contribution", "question", "helped", "presented", "other"];

fn active() -> String {
    "active".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Student {
    pub id: String,
    pub given_name: String,
    #[serde(default)]
    pub family_name: String,
    #[serde(default)]
    pub preferred_name: String,
    #[serde(default)]
    pub pronouns: String,
    #[serde(default)]
    pub student_number: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub guardian_name: String,
    #[serde(default)]
    pub guardian_contact: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub support_notes: String,
    #[serde(default = "active")]
    pub status: String,
    #[serde(default)]
    pub left_on: Option<String>,
    /// Read only: the courses the student is (or was) in. Changed with `enroll` / `unenroll`.
    #[serde(default)]
    pub enrollments: Vec<Enrollment>,
    #[serde(default)]
    pub is_sample: bool,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Enrollment {
    pub course_id: String,
    pub enrolled_on: Option<String>,
    pub left_on: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    #[serde(default)]
    pub course_id: String,
    #[serde(default)]
    pub set_name: String,
    pub name: String,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceRecord {
    pub student_id: String,
    pub status: String,
    #[serde(default)]
    pub minutes_late: Option<i64>,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceSession {
    pub id: String,
    pub course_id: String,
    pub date: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub records: Vec<AttendanceRecord>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub present: i64,
    pub absent: i64,
    pub late: i64,
    pub excused: i64,
}

impl Counts {
    fn add(&mut self, status: &str, n: i64) {
        match status {
            "present" => self.present += n,
            "absent" => self.absent += n,
            "late" => self.late += n,
            "excused" => self.excused += n,
            _ => {}
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub date: String,
    pub title: String,
    pub counts: Counts,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudentAttendance {
    pub student_id: String,
    pub counts: Counts,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Participation {
    pub id: String,
    pub student_id: String,
    pub course_id: String,
    pub date: String,
    pub kind: String,
    #[serde(default = "one")]
    pub points: i64,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub created_at: String,
}

fn one() -> i64 {
    1
}

fn is_date(s: &str) -> bool {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn tx(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    Ok(conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?)
}

// ───────────────────────────── students ─────────────────────────────

const STUDENT_COLS: &str =
    "id, given_name, family_name, preferred_name, pronouns, student_number, email,
    guardian_name, guardian_contact, notes, support_notes, status, left_on, is_sample, updated_at";

fn student_from_row(r: &rusqlite::Row) -> rusqlite::Result<Student> {
    Ok(Student {
        id: r.get(0)?,
        given_name: r.get(1)?,
        family_name: r.get(2)?,
        preferred_name: r.get(3)?,
        pronouns: r.get(4)?,
        student_number: r.get(5)?,
        email: r.get(6)?,
        guardian_name: r.get(7)?,
        guardian_contact: r.get(8)?,
        notes: r.get(9)?,
        support_notes: r.get(10)?,
        status: r.get(11)?,
        left_on: r.get(12)?,
        is_sample: r.get::<_, i64>(13)? != 0,
        updated_at: r.get(14)?,
        enrollments: Vec::new(),
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<Student>> {
    let mut enrolled: HashMap<String, Vec<Enrollment>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT e.student_id, e.course_id, e.enrolled_on, e.left_on FROM enrollments e
         JOIN courses c ON c.id = e.course_id ORDER BY c.code COLLATE NOCASE",
    )?;
    for row in stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            Enrollment {
                course_id: r.get(1)?,
                enrolled_on: r.get(2)?,
                left_on: r.get(3)?,
            },
        ))
    })? {
        let (sid, e) = row?;
        enrolled.entry(sid).or_default().push(e);
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT {STUDENT_COLS} FROM students
         ORDER BY family_name COLLATE NOCASE, given_name COLLATE NOCASE, id"
    ))?;
    let mut out = Vec::new();
    for s in stmt.query_map([], student_from_row)? {
        let mut s = s?;
        s.enrollments = enrolled.remove(&s.id).unwrap_or_default();
        out.push(s);
    }
    Ok(out)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Student> {
    let mut s = conn
        .query_row(
            &format!("SELECT {STUDENT_COLS} FROM students WHERE id = ?1"),
            [id],
            student_from_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("student {id}")))?;
    let mut stmt = conn.prepare(
        "SELECT course_id, enrolled_on, left_on FROM enrollments WHERE student_id = ?1 ORDER BY course_id",
    )?;
    s.enrollments = stmt
        .query_map([id], |r| {
            Ok(Enrollment {
                course_id: r.get(0)?,
                enrolled_on: r.get(1)?,
                left_on: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(s)
}

fn clean(s: &str) -> String {
    s.trim().to_string()
}

fn validate(s: &Student) -> AppResult<()> {
    if s.id.trim().is_empty() {
        return invalid("A student needs an id.");
    }
    if s.given_name.trim().is_empty() {
        return invalid("A student needs a first name.");
    }
    if !["active", "left"].contains(&s.status.as_str()) {
        return invalid("A student is either active or has left.");
    }
    if let Some(d) = &s.left_on
        && !is_date(d)
    {
        return invalid(format!("“{d}” is not a date."));
    }
    let email = s.email.trim();
    if !email.is_empty() && (!email.contains('@') || email.contains(char::is_whitespace)) {
        return invalid(format!("“{email}” is not an e-mail address."));
    }
    Ok(())
}

fn upsert(tx: &Transaction, s: &Student) -> AppResult<()> {
    validate(s)?;
    let number = clean(&s.student_number);
    if !number.is_empty() {
        let other: Option<String> = tx
            .query_row(
                "SELECT given_name || ' ' || family_name FROM students
                 WHERE student_number = ?1 COLLATE NOCASE AND id <> ?2",
                params![number, s.id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(name) = other {
            return invalid(format!(
                "Student number {number} already belongs to {}.",
                name.trim()
            ));
        }
    }
    let left_on = if s.status == "left" {
        s.left_on
            .clone()
            .or_else(|| Some(chrono::Local::now().format("%Y-%m-%d").to_string()))
    } else {
        None
    };
    tx.execute(
        "INSERT INTO students (id, given_name, family_name, preferred_name, pronouns, student_number, email,
           guardian_name, guardian_contact, notes, support_notes, status, left_on, is_sample, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(id) DO UPDATE SET given_name = excluded.given_name, family_name = excluded.family_name,
           preferred_name = excluded.preferred_name, pronouns = excluded.pronouns,
           student_number = excluded.student_number, email = excluded.email,
           guardian_name = excluded.guardian_name, guardian_contact = excluded.guardian_contact,
           notes = excluded.notes, support_notes = excluded.support_notes, status = excluded.status,
           left_on = excluded.left_on, updated_at = excluded.updated_at",
        params![
            s.id,
            clean(&s.given_name),
            clean(&s.family_name),
            clean(&s.preferred_name),
            clean(&s.pronouns),
            number,
            clean(&s.email),
            clean(&s.guardian_name),
            clean(&s.guardian_contact),
            s.notes,
            s.support_notes,
            s.status,
            left_on,
            s.is_sample as i64,
            now(),
        ],
    )?;
    Ok(())
}

/// Save a student's details (not their enrolments).
pub fn save(conn: &mut Connection, s: &Student) -> AppResult<Student> {
    let t = tx(conn)?;
    upsert(&t, s)?;
    t.commit()?;
    get(conn, &s.id)
}

fn course_exists(conn: &Connection, course_id: &str) -> AppResult<()> {
    let found: Option<i64> = conn
        .query_row("SELECT 1 FROM courses WHERE id = ?1", [course_id], |r| {
            r.get(0)
        })
        .optional()?;
    match found {
        Some(_) => Ok(()),
        None => Err(AppError::NotFound(format!("course {course_id}"))),
    }
}

/// Put students in a course (again: a student who had left the course is back in it).
pub fn enroll(
    conn: &mut Connection,
    course_id: &str,
    student_ids: &[String],
    on: Option<&str>,
) -> AppResult<usize> {
    course_exists(conn, course_id)?;
    if let Some(d) = on
        && !is_date(d)
    {
        return invalid(format!("“{d}” is not a date."));
    }
    let t = tx(conn)?;
    let mut n = 0;
    for id in student_ids {
        n += t.execute(
            "INSERT INTO enrollments (student_id, course_id, enrolled_on) VALUES (?1, ?2, ?3)
             ON CONFLICT(student_id, course_id) DO UPDATE SET left_on = NULL WHERE enrollments.left_on IS NOT NULL",
            params![id, course_id, on],
        )?;
    }
    t.commit()?;
    Ok(n)
}

/// Take students out of a course. Their attendance and participation in it are kept (and go
/// when the student is erased); the enrolment is marked with the date they left.
pub fn unenroll(
    conn: &mut Connection,
    course_id: &str,
    student_ids: &[String],
    on: &str,
) -> AppResult<usize> {
    if !is_date(on) {
        return invalid(format!("“{on}” is not a date."));
    }
    let t = tx(conn)?;
    let mut n = 0;
    for id in student_ids {
        n += t.execute(
            "UPDATE enrollments SET left_on = ?3 WHERE student_id = ?1 AND course_id = ?2",
            params![id, course_id, on],
        )?;
        t.execute(
            "DELETE FROM group_members WHERE student_id = ?1
               AND group_id IN (SELECT id FROM student_groups WHERE course_id = ?2)",
            params![id, course_id],
        )?;
    }
    t.commit()?;
    Ok(n)
}

// ───────────────────────────── import ─────────────────────────────

/// One row of a class list, already read from the file by the window.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StudentInput {
    pub given_name: String,
    pub family_name: String,
    pub preferred_name: String,
    pub pronouns: String,
    pub student_number: String,
    pub email: String,
    pub guardian_name: String,
    pub guardian_contact: String,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowOutcome {
    pub index: usize,
    /// `add` (new student), `match` (already in EduDesk), `skip` (see `reason`).
    pub action: &'static str,
    pub student_id: Option<String>,
    pub name: String,
    /// What the existing student was recognised by, or why the row is skipped.
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub rows: Vec<RowOutcome>,
    pub added: usize,
    pub matched: usize,
    pub enrolled: usize,
}

fn norm(s: &str) -> String {
    crate::ai::redact::fold(s.trim()).to_lowercase()
}

/// Add a class list. Rows are matched to students already in EduDesk by student number, then
/// e-mail, then exact first and last name; matched students are not changed, only enrolled.
/// With `dry_run` nothing is written and the report says what would happen.
pub fn import(
    conn: &mut Connection,
    course_id: Option<&str>,
    rows: &[StudentInput],
    dry_run: bool,
    new_id: &mut dyn FnMut() -> String,
) -> AppResult<ImportReport> {
    if let Some(c) = course_id {
        course_exists(conn, c)?;
    }
    if rows.len() > 5000 {
        return invalid("A class list can have at most 5,000 rows; split the file.");
    }
    let existing = list(conn)?;
    let mut by_number: HashMap<String, String> = HashMap::new();
    let mut by_email: HashMap<String, String> = HashMap::new();
    let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
    for s in &existing {
        if !s.student_number.is_empty() {
            by_number.insert(norm(&s.student_number), s.id.clone());
        }
        if !s.email.is_empty() {
            by_email.insert(norm(&s.email), s.id.clone());
        }
        by_name
            .entry(format!("{}|{}", norm(&s.given_name), norm(&s.family_name)))
            .or_default()
            .push(s.id.clone());
    }
    let mut report = ImportReport {
        rows: Vec::new(),
        added: 0,
        matched: 0,
        enrolled: 0,
    };
    let mut new_students: Vec<Student> = Vec::new();
    let mut to_enroll: Vec<String> = Vec::new();
    let mut seen_in_file: HashSet<String> = HashSet::new();
    for (index, r) in rows.iter().enumerate() {
        let name = [r.given_name.trim(), r.family_name.trim()]
            .iter()
            .filter(|p| !p.is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join(" ");
        let skip = |reason: String| RowOutcome {
            index,
            action: "skip",
            student_id: None,
            name: name.clone(),
            reason: Some(reason),
        };
        if r.given_name.trim().is_empty() {
            report.rows.push(skip("No first name.".into()));
            continue;
        }
        let email = r.email.trim();
        if !email.is_empty() && (!email.contains('@') || email.contains(char::is_whitespace)) {
            report
                .rows
                .push(skip(format!("“{email}” is not an e-mail address.")));
            continue;
        }
        let number = norm(&r.student_number);
        let name_key = format!("{}|{}", norm(&r.given_name), norm(&r.family_name));
        let file_key = if number.is_empty() {
            format!("name:{name_key}")
        } else {
            format!("number:{number}")
        };
        if !seen_in_file.insert(file_key) {
            report
                .rows
                .push(skip("Same student as an earlier row in this file.".into()));
            continue;
        }
        let found = if !number.is_empty() {
            by_number
                .get(&number)
                .map(|id| (id.clone(), "student number"))
        } else {
            None
        }
        .or_else(|| {
            (!email.is_empty())
                .then(|| by_email.get(&norm(email)).map(|id| (id.clone(), "e-mail")))
                .flatten()
        })
        .or_else(|| match by_name.get(&name_key) {
            Some(ids) if ids.len() == 1 && number.is_empty() => Some((ids[0].clone(), "name")),
            _ => None,
        });
        match found {
            Some((id, how)) => {
                report.matched += 1;
                to_enroll.push(id.clone());
                report.rows.push(RowOutcome {
                    index,
                    action: "match",
                    student_id: Some(id),
                    name,
                    reason: Some(format!("Already in EduDesk (same {how}).")),
                });
            }
            None => {
                let id = new_id();
                if !number.is_empty() {
                    by_number.insert(number, id.clone());
                }
                new_students.push(Student {
                    id: id.clone(),
                    given_name: r.given_name.clone(),
                    family_name: r.family_name.clone(),
                    preferred_name: r.preferred_name.clone(),
                    pronouns: r.pronouns.clone(),
                    student_number: r.student_number.clone(),
                    email: r.email.clone(),
                    guardian_name: r.guardian_name.clone(),
                    guardian_contact: r.guardian_contact.clone(),
                    notes: r.notes.clone(),
                    support_notes: String::new(),
                    status: "active".into(),
                    left_on: None,
                    enrollments: Vec::new(),
                    is_sample: false,
                    updated_at: String::new(),
                });
                report.added += 1;
                to_enroll.push(id.clone());
                report.rows.push(RowOutcome {
                    index,
                    action: "add",
                    student_id: Some(id),
                    name,
                    reason: None,
                });
            }
        }
    }
    if dry_run {
        if let Some(c) = course_id {
            // Students already in the course are not counted again.
            for id in &to_enroll {
                let already: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM enrollments WHERE student_id = ?1 AND course_id = ?2 AND left_on IS NULL)",
                    params![id, c],
                    |r| r.get(0),
                )?;
                if !already {
                    report.enrolled += 1;
                }
            }
        }
        return Ok(report);
    }
    let t = tx(conn)?;
    for s in &new_students {
        upsert(&t, s)?;
    }
    if let Some(c) = course_id {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        for id in &to_enroll {
            report.enrolled += t.execute(
                "INSERT INTO enrollments (student_id, course_id, enrolled_on) VALUES (?1, ?2, ?3)
                 ON CONFLICT(student_id, course_id) DO UPDATE SET left_on = NULL WHERE enrollments.left_on IS NOT NULL",
                params![id, c, today],
            )?;
        }
    }
    t.commit()?;
    Ok(report)
}

// ───────────────────────────── groups ─────────────────────────────

pub fn groups(conn: &Connection, course_id: &str) -> AppResult<Vec<Group>> {
    let mut members: HashMap<String, Vec<String>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT m.group_id, m.student_id FROM group_members m
         JOIN student_groups g ON g.id = m.group_id
         JOIN students s ON s.id = m.student_id
         WHERE g.course_id = ?1 ORDER BY s.family_name COLLATE NOCASE, s.given_name COLLATE NOCASE",
    )?;
    for row in stmt.query_map([course_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (g, s) = row?;
        members.entry(g).or_default().push(s);
    }
    let mut stmt = conn.prepare(
        "SELECT id, course_id, set_name, name, position FROM student_groups WHERE course_id = ?1
         ORDER BY set_name COLLATE NOCASE, position, name COLLATE NOCASE",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok(Group {
                id: r.get(0)?,
                course_id: r.get(1)?,
                set_name: r.get(2)?,
                name: r.get(3)?,
                position: r.get(4)?,
                members: Vec::new(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(out
        .into_iter()
        .map(|mut g| {
            g.members = members.remove(&g.id).unwrap_or_default();
            g
        })
        .collect())
}

/// Replace one grouping of a course ("Lab pairs") with `groups`. A student is in at most one
/// group of a grouping.
pub fn save_group_set(
    conn: &mut Connection,
    course_id: &str,
    set_name: &str,
    list: &[Group],
) -> AppResult<Vec<Group>> {
    course_exists(conn, course_id)?;
    let set_name = set_name.trim();
    let mut seen = HashSet::new();
    for g in list {
        if g.name.trim().is_empty() {
            return invalid("Every group needs a name.");
        }
        for m in &g.members {
            if !seen.insert(m.clone()) {
                return invalid("A student can be in only one group of a grouping.");
            }
        }
    }
    let t = tx(conn)?;
    let keep: Vec<&str> = list.iter().map(|g| g.id.as_str()).collect();
    let existing: Vec<String> = {
        let mut stmt =
            t.prepare("SELECT id FROM student_groups WHERE course_id = ?1 AND set_name = ?2")?;
        stmt.query_map(params![course_id, set_name], |r| r.get(0))?
            .collect::<Result<_, _>>()?
    };
    for id in existing.iter().filter(|id| !keep.contains(&id.as_str())) {
        t.execute("DELETE FROM student_groups WHERE id = ?1", [id])?;
    }
    for (i, g) in list.iter().enumerate() {
        t.execute(
            "INSERT INTO student_groups (id, course_id, set_name, name, position, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET set_name = excluded.set_name, name = excluded.name,
               position = excluded.position, updated_at = excluded.updated_at",
            params![g.id, course_id, set_name, g.name.trim(), i as i64, now()],
        )?;
        t.execute("DELETE FROM group_members WHERE group_id = ?1", [&g.id])?;
        for m in &g.members {
            t.execute(
                "INSERT INTO group_members (group_id, student_id) VALUES (?1, ?2)",
                params![g.id, m],
            )?;
        }
    }
    t.commit()?;
    groups(conn, course_id)
}

// ───────────────────────────── attendance ─────────────────────────────

pub fn sessions(conn: &Connection, course_id: &str) -> AppResult<Vec<SessionSummary>> {
    let mut counts: HashMap<String, Counts> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT r.session_id, r.status, count(*) FROM attendance_records r
         JOIN attendance_sessions a ON a.id = r.session_id WHERE a.course_id = ?1
         GROUP BY r.session_id, r.status",
    )?;
    for row in stmt.query_map([course_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        let (sid, status, n) = row?;
        counts.entry(sid).or_default().add(&status, n);
    }
    let mut stmt = conn.prepare(
        "SELECT id, date, title FROM attendance_sessions WHERE course_id = ?1 ORDER BY date DESC, title",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .map(|row| {
            row.map(|(id, date, title)| SessionSummary {
                counts: counts.remove(&id).unwrap_or_default(),
                id,
                date,
                title,
            })
        })
        .collect::<Result<_, _>>()?;
    Ok(out)
}

pub fn session(conn: &Connection, id: &str) -> AppResult<AttendanceSession> {
    let (course_id, date, title) = conn
        .query_row(
            "SELECT course_id, date, title FROM attendance_sessions WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("attendance register {id}")))?;
    let mut stmt = conn.prepare(
        "SELECT student_id, status, minutes_late, note FROM attendance_records WHERE session_id = ?1",
    )?;
    let records = stmt
        .query_map([id], |r| {
            Ok(AttendanceRecord {
                student_id: r.get(0)?,
                status: r.get(1)?,
                minutes_late: r.get(2)?,
                note: r.get(3)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(AttendanceSession {
        id: id.into(),
        course_id,
        date,
        title,
        records,
    })
}

/// Save a register: the session and all its marks (marks not in `records` are removed).
pub fn save_session(conn: &mut Connection, s: &AttendanceSession) -> AppResult<AttendanceSession> {
    if !is_date(&s.date) {
        return invalid(format!("“{}” is not a date.", s.date));
    }
    course_exists(conn, &s.course_id)?;
    for r in &s.records {
        if !ATTENDANCE.contains(&r.status.as_str()) {
            return invalid(format!("Unknown attendance mark: {}.", r.status));
        }
    }
    let t = tx(conn)?;
    let clash: Option<String> = t
        .query_row(
            "SELECT id FROM attendance_sessions WHERE course_id = ?1 AND date = ?2 AND title = ?3 AND id <> ?4",
            params![s.course_id, s.date, s.title.trim(), s.id],
            |r| r.get(0),
        )
        .optional()?;
    if clash.is_some() {
        return invalid(
            "There is already a register for this class on that date. Give this one a title (e.g. “Lab”) to keep both.",
        );
    }
    t.execute(
        "INSERT INTO attendance_sessions (id, course_id, date, title, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET date = excluded.date, title = excluded.title, updated_at = excluded.updated_at",
        params![s.id, s.course_id, s.date, s.title.trim(), now()],
    )?;
    t.execute(
        "DELETE FROM attendance_records WHERE session_id = ?1",
        [&s.id],
    )?;
    for r in &s.records {
        t.execute(
            "INSERT INTO attendance_records (session_id, student_id, status, minutes_late, note)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                s.id,
                r.student_id,
                r.status,
                if r.status == "late" {
                    r.minutes_late
                } else {
                    None
                },
                r.note.trim()
            ],
        )?;
    }
    t.commit()?;
    session(conn, &s.id)
}

pub fn delete_session(conn: &mut Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM attendance_sessions WHERE id = ?1", [id])?;
    Ok(())
}

/// Each student's marks in a course.
pub fn attendance_summary(conn: &Connection, course_id: &str) -> AppResult<Vec<StudentAttendance>> {
    let mut by: BTreeMap<String, Counts> = BTreeMap::new();
    let mut stmt = conn.prepare(
        "SELECT r.student_id, r.status, count(*) FROM attendance_records r
         JOIN attendance_sessions a ON a.id = r.session_id WHERE a.course_id = ?1
         GROUP BY r.student_id, r.status",
    )?;
    for row in stmt.query_map([course_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        let (sid, status, n) = row?;
        by.entry(sid).or_default().add(&status, n);
    }
    Ok(by
        .into_iter()
        .map(|(student_id, counts)| StudentAttendance { student_id, counts })
        .collect())
}

// ───────────────────────────── participation ─────────────────────────────

pub fn participation(conn: &Connection, course_id: &str) -> AppResult<Vec<Participation>> {
    let mut stmt = conn.prepare(
        "SELECT id, student_id, course_id, date, kind, points, note, created_at FROM participation
         WHERE course_id = ?1 ORDER BY date DESC, created_at DESC",
    )?;
    let out = stmt
        .query_map([course_id], |r| {
            Ok(Participation {
                id: r.get(0)?,
                student_id: r.get(1)?,
                course_id: r.get(2)?,
                date: r.get(3)?,
                kind: r.get(4)?,
                points: r.get(5)?,
                note: r.get(6)?,
                created_at: r.get(7)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(out)
}

pub fn add_participation(conn: &mut Connection, p: &Participation) -> AppResult<Participation> {
    if !is_date(&p.date) {
        return invalid(format!("“{}” is not a date.", p.date));
    }
    if !PARTICIPATION.contains(&p.kind.as_str()) {
        return invalid(format!("Unknown kind of participation: {}.", p.kind));
    }
    if !(-5..=5).contains(&p.points) {
        return invalid("Points go from -5 to 5.");
    }
    let created = now();
    conn.execute(
        "INSERT INTO participation (id, student_id, course_id, date, kind, points, note, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            p.id,
            p.student_id,
            p.course_id,
            p.date,
            p.kind,
            p.points,
            p.note.trim(),
            created
        ],
    )?;
    Ok(Participation {
        created_at: created,
        note: p.note.trim().into(),
        ..p.clone()
    })
}

pub fn delete_participation(conn: &mut Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM participation WHERE id = ?1", [id])?;
    Ok(())
}

// ───────────────────────────── erasure ─────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EraseReport {
    pub students: usize,
    /// Enrolments, group places, attendance marks, participation entries and grades removed with them.
    pub records: usize,
    pub backups_cleaned: usize,
    /// Backups that could not be opened or changed (file name and reason).
    pub backups_failed: Vec<String>,
}

fn record_count(conn: &Connection, ids: &[String]) -> AppResult<usize> {
    if ids.is_empty() {
        return Ok(0);
    }
    let marks = vec!["?"; ids.len()].join(",");
    let mut n = 0usize;
    for table in [
        "enrollments",
        "group_members",
        "attendance_records",
        "participation",
        "grade_scores",
        "grade_rubric_scores",
    ] {
        // Backups made before the gradebook (schema v11) have no grade tables.
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            continue;
        }
        let c: i64 = conn.query_row(
            &format!("SELECT count(*) FROM {table} WHERE student_id IN ({marks})"),
            params_from_iter(ids),
            |r| r.get(0),
        )?;
        n += c as usize;
    }
    Ok(n)
}

/// Delete the students and everything about them, overwriting the freed space.
fn erase_in(conn: &mut Connection, ids: &[String]) -> AppResult<(usize, usize)> {
    let records = record_count(conn, ids)?;
    conn.execute_batch("PRAGMA secure_delete = ON")?;
    let t = tx(conn)?;
    let mut students = 0;
    for id in ids {
        students += t.execute("DELETE FROM students WHERE id = ?1", [id])?;
    }
    t.commit()?;
    Ok((students, records))
}

/// Erase students for good: every enrolment, group place, attendance mark and participation
/// entry goes with them. No backup is taken first (it would keep what is being erased).
pub fn erase(conn: &mut Connection, ids: &[String]) -> AppResult<EraseReport> {
    if ids.is_empty() {
        return invalid("Choose the students to erase.");
    }
    let (students, records) = erase_in(conn, ids)?;
    // Old page images in the write-ahead log go too.
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
    log::info!("erased {students} student record(s) and {records} related row(s)");
    Ok(EraseReport {
        students,
        records,
        ..Default::default()
    })
}

/// Remove the same students from every backup in `dir`, then rewrite each changed backup's
/// checksum. Backups made before student records existed are left alone.
pub fn erase_in_backups(dir: &Path, ids: &[String], report: &mut EraseReport) -> AppResult<()> {
    for info in backup::list(dir)? {
        let path = dir.join(&info.file);
        let result = (|| -> AppResult<bool> {
            let mut c = Connection::open(&path)?;
            c.execute_batch("PRAGMA foreign_keys = ON")?;
            let has: Option<String> = c
                .query_row(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'students'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if has.is_none() {
                return Ok(false);
            }
            let (n, _) = erase_in(&mut c, ids)?;
            if n == 0 {
                return Ok(false);
            }
            c.execute_batch("VACUUM")?;
            Ok(true)
        })();
        match result {
            Ok(true) => {
                backup::refresh_checksum(dir, &info.file)?;
                report.backups_cleaned += 1;
            }
            Ok(false) => {}
            Err(e) => report.backups_failed.push(format!("{}: {e}", info.file)),
        }
    }
    Ok(())
}

/// A place in the teacher's own text where an erased student's name still appears.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mention {
    /// `lesson`, `note`, `todo` or `ai_suggestion`.
    pub kind: &'static str,
    pub id: String,
    pub title: String,
}

/// Where the student's full name (or preferred and family name) is written in lessons, notes,
/// to-dos and waiting AI suggestions. Erasure does not edit the teacher's own text; this list
/// lets them do it.
pub fn mentions(conn: &Connection, id: &str) -> AppResult<Vec<Mention>> {
    let s = get(conn, id)?;
    let mut names = vec![format!("{} {}", s.given_name.trim(), s.family_name.trim())];
    if !s.preferred_name.trim().is_empty() {
        names.push(format!(
            "{} {}",
            s.preferred_name.trim(),
            s.family_name.trim()
        ));
    }
    let names: Vec<String> = names
        .into_iter()
        .map(|n| n.trim().to_string())
        .filter(|n| n.chars().count() >= 4)
        .collect();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for name in &names {
        let like = format!("%{}%", name.replace(['%', '_'], ""));
        let queries: [(&'static str, &str); 4] = [
            (
                "lesson",
                "SELECT DISTINCT n.id, n.title FROM curriculum_nodes n JOIN lessons l ON l.id = n.id
                 LEFT JOIN lesson_sections s ON s.lesson_id = l.id
                 WHERE s.content_text LIKE ?1 OR l.teacher_notes LIKE ?1 OR n.title LIKE ?1",
            ),
            (
                "note",
                "SELECT id, CASE WHEN title = '' THEN substr(body, 1, 40) ELSE title END FROM notes
                 WHERE title LIKE ?1 OR body LIKE ?1",
            ),
            ("todo", "SELECT id, text FROM todos WHERE text LIKE ?1"),
            (
                "ai_suggestion",
                "SELECT id, substr(content, 1, 40) FROM ai_proposals WHERE status = 'pending' AND content LIKE ?1",
            ),
        ];
        for (kind, sql) in queries {
            let mut stmt = conn.prepare(sql)?;
            for row in stmt.query_map([&like], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })? {
                let (id, title) = row?;
                if seen.insert((kind, id.clone())) {
                    out.push(Mention { kind, id, title });
                }
            }
        }
    }
    Ok(out)
}

/// Names, numbers and e-mails of every student, for the AI redactor and for exports that hide
/// students. Parts are added by the redactor itself.
pub fn private_terms(conn: &Connection) -> AppResult<Vec<String>> {
    let has: Option<String> = conn
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'students'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    if has.is_none() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT given_name, family_name, preferred_name, student_number, guardian_name, email FROM students",
    )?;
    let mut out = Vec::new();
    for row in stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
        ))
    })? {
        let (given, family, preferred, number, guardian, email) = row?;
        let full = format!("{} {}", given.trim(), family.trim());
        out.push(full.trim().to_string());
        if !preferred.trim().is_empty() {
            out.push(
                format!("{} {}", preferred.trim(), family.trim())
                    .trim()
                    .to_string(),
            );
        }
        for extra in [number, guardian, email] {
            if !extra.trim().is_empty() {
                out.push(extra.trim().to_string());
            }
        }
    }
    out.retain(|t| t.chars().count() >= 2);
    out.sort();
    out.dedup();
    Ok(out)
}

/// Hides students' names in exported text. Names are matched as written (capitalised), in their
/// own spelling and without accents, whole or by any part of three letters or more, so a
/// student called Grace is hidden but "grace period" is left alone.
pub struct NameMask {
    re: Option<regex::Regex>,
}

impl NameMask {
    pub fn new(terms: &[String]) -> Self {
        let mut keys: HashSet<String> = HashSet::new();
        for t in terms {
            for variant in [t.trim().to_string(), crate::ai::redact::fold(t.trim())] {
                if variant.chars().count() >= 2 {
                    keys.insert(variant.clone());
                }
                let parts: Vec<&str> = variant.split_whitespace().collect();
                if parts.len() > 1 {
                    for p in parts {
                        let p = p.trim_matches(|c: char| !c.is_alphanumeric());
                        if p.chars().count() >= 3 {
                            keys.insert(p.to_string());
                        }
                    }
                }
            }
        }
        let mut keys: Vec<String> = keys.into_iter().collect();
        keys.sort_by(|a, b| b.len().cmp(&a.len()).then(a.cmp(b)));
        let re = (!keys.is_empty()).then(|| {
            let alternation = keys
                .iter()
                .map(|k| regex::escape(k).replace(' ', r"\s+"))
                .collect::<Vec<_>>()
                .join("|");
            regex::Regex::new(&format!(r"\b(?:{alternation})\b"))
                .expect("escaped names form a valid pattern")
        });
        Self { re }
    }

    pub fn apply(&self, text: &str, with: &str) -> (String, usize) {
        match &self.re {
            None => (text.to_string(), 0),
            Some(re) => {
                let n = re.find_iter(text).count();
                (re.replace_all(text, regex::NoExpand(with)).into_owned(), n)
            }
        }
    }
}

/// Replace every student's name, number and e-mail in `texts` with "[student]" (exports).
pub fn hide_students(conn: &Connection, texts: &mut [&mut String]) -> AppResult<usize> {
    let terms = private_terms(conn)?;
    if terms.is_empty() {
        return Ok(0);
    }
    let mask = NameMask::new(&terms);
    let mut n = 0;
    for t in texts.iter_mut() {
        let (out, count) = mask.apply(t, "[student]");
        n += count;
        **t = out;
    }
    Ok(n)
}

// ───────────────────────────── sample class lists ─────────────────────────────

/// Invented first and last names for the sample courses' class lists.
const SAMPLE_GIVEN: &[&str] = &[
    "Amara", "Ben", "Chiara", "Dmitri", "Elena", "Farid", "Grace", "Hiro", "Isla", "Jonah",
    "Kalani", "Liam", "Maya", "Noor", "Oscar", "Priya", "Quinn", "Rosa", "Samir", "Tess", "Uma",
    "Viktor", "Wen", "Yara",
];
const SAMPLE_FAMILY: &[&str] = &[
    "Abara",
    "Bergstrom",
    "Castellano",
    "Dvorak",
    "Eriksen",
    "Fontaine",
    "Gallo",
    "Haddad",
    "Ivanova",
    "Jansen",
    "Kowalczyk",
    "Lindqvist",
    "Moreau",
    "Nakamura",
    "Okafor",
    "Petrov",
    "Quintero",
    "Rahman",
    "Sato",
    "Thorne",
    "Ueda",
    "Valente",
    "Whitlock",
    "Zeller",
];

/// Give every sample course a class list of invented students with a few weeks of attendance.
/// Returns the number of students added (0 if the sample courses already have them).
pub fn add_samples(
    conn: &mut Connection,
    new_id: &mut dyn FnMut(&str) -> String,
) -> AppResult<usize> {
    let courses: Vec<(String, i64)> = {
        let mut stmt = conn.prepare(
            "SELECT id, coalesce(class_size, 20) FROM courses
             WHERE is_sample = 1 AND deleted_at IS NULL AND is_master = 0 ORDER BY code",
        )?;
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?
    };
    let already: i64 = conn.query_row(
        "SELECT count(*) FROM students WHERE is_sample = 1",
        [],
        |r| r.get(0),
    )?;
    if courses.is_empty() || already > 0 {
        return Ok(0);
    }
    let today = chrono::Local::now().date_naive();
    let t = tx(conn)?;
    let mut added = 0;
    for (ci, (course, size)) in courses.iter().enumerate() {
        let n = (*size).clamp(8, 16) as usize;
        let mut ids = Vec::new();
        for i in 0..n {
            let g = SAMPLE_GIVEN[(i * 7 + ci * 5) % SAMPLE_GIVEN.len()];
            let f = SAMPLE_FAMILY[(i * 11 + ci * 3) % SAMPLE_FAMILY.len()];
            let id = new_id("st");
            upsert(
                &t,
                &Student {
                    id: id.clone(),
                    given_name: g.into(),
                    family_name: f.into(),
                    preferred_name: String::new(),
                    pronouns: String::new(),
                    student_number: format!("S{:02}{:03}", ci + 1, i + 1),
                    email: String::new(),
                    guardian_name: String::new(),
                    guardian_contact: String::new(),
                    notes: String::new(),
                    support_notes: String::new(),
                    status: "active".into(),
                    left_on: None,
                    enrollments: Vec::new(),
                    is_sample: true,
                    updated_at: String::new(),
                },
            )?;
            t.execute(
                "INSERT INTO enrollments (student_id, course_id) VALUES (?1, ?2)",
                params![id, course],
            )?;
            ids.push(id);
            added += 1;
        }
        // Three weeks of registers, mostly present.
        for week in 1..=3i64 {
            let date = (today - chrono::Duration::days(week * 7))
                .format("%Y-%m-%d")
                .to_string();
            let sid = new_id("at");
            t.execute(
                "INSERT INTO attendance_sessions (id, course_id, date) VALUES (?1, ?2, ?3)",
                params![sid, course, date],
            )?;
            for (i, id) in ids.iter().enumerate() {
                let status = match (i as i64 * 3 + week + ci as i64) % 13 {
                    0 => "absent",
                    5 => "late",
                    9 => "excused",
                    _ => "present",
                };
                t.execute(
                    "INSERT INTO attendance_records (session_id, student_id, status, minutes_late)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![sid, id, status, (status == "late").then_some(5i64)],
                )?;
            }
        }
    }
    t.commit()?;
    Ok(added)
}

#[cfg(test)]
mod tests;
