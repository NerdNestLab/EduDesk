//! Milestone 13: Substitute Teacher Mode (`0015_substitute_portfolio.sql`, ADR 0013).
//!
//! A packet is the plan for one day the teacher is away: the classes of that date (collected by
//! the window from the calendar and the lessons dated that day), the teacher's message and
//! per-class instructions, and the standing school information written once (`substitute_info`).
//! The window builds the packet document; this module stores packets and, at export, hides
//! student names in that document and then appends the class lists the teacher asked for, read
//! straight from the student tables. Student names therefore never pass through the window for a
//! packet, and the rest of the packet can never carry one by accident.

pub mod commands;
mod samples;
#[cfg(test)]
mod tests;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};
use crate::export::{Block, Document, Run};

const MAX_TEXT: usize = 20_000;
const MAX_LINE: usize = 500;
const MAX_CLASSES: usize = 30;
const MAX_SECTIONS: usize = 20;

/// The standing information every packet can include, in this order.
pub const INFO_SECTIONS: [(&str, &str); 6] = [
    ("arrival", "Arrival, keys and where things are"),
    ("routines", "Daily routines"),
    ("behaviour", "Behaviour expectations"),
    ("emergency", "Emergency procedures"),
    ("contacts", "Who to ask for help"),
    ("technology", "Technology (no passwords)"),
];

pub const NAME_STYLES: [&str; 3] = ["preferred_family", "preferred_initial", "full"];

// ───────────────────────────── types ─────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct InfoSection {
    pub key: String,
    pub title: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubstituteInfo {
    pub sections: Vec<InfoSection>,
    /// Name it when saving; a newer one is not overwritten.
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PacketClass {
    /// The calendar occurrence or lesson it came from (`event:…`, `lesson:…`), or a new id.
    pub key: String,
    pub course_id: Option<String>,
    pub lesson_id: Option<String>,
    /// `HH:MM`, or none for a class without a time.
    pub start: Option<String>,
    pub end: Option<String>,
    pub title: String,
    pub location: String,
    /// What the substitute should do in this class.
    pub instructions: String,
    pub include: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PacketContent {
    /// A note to the substitute at the top of the packet.
    pub message: String,
    pub classes: Vec<PacketClass>,
    /// Other things on that day (duties, meetings), one per line.
    pub also_today: String,
    /// What to do with time left over.
    pub spare_time: String,
    /// Keys of the standing information sections to include.
    pub info_keys: Vec<String>,
    /// Include the lesson plans in full (objectives, timeline, sections) or only their titles.
    pub full_lessons: bool,
}

/// What the class lists at the end of the packet hold. Nothing is included unless a course is listed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct RosterOptions {
    pub courses: Vec<String>,
    /// `preferred_family` (Sam Lee), `preferred_initial` (Sam L.) or `full` (Samuel Lee, "Sam").
    pub names: String,
    pub pronouns: bool,
    /// A grouping of the course ("Lab pairs") to show next to each name.
    pub group_set: Option<String>,
    /// A blank attendance sheet for each course.
    pub register: bool,
    /// Support notes (accommodations). Sensitive: only when ticked, with a warning in the window.
    pub support: bool,
}

impl Default for RosterOptions {
    fn default() -> Self {
        Self {
            courses: Vec::new(),
            names: "preferred_family".into(),
            pronouns: false,
            group_set: None,
            register: true,
            support: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketMeta {
    pub id: String,
    pub title: String,
    pub date: String,
    pub classes: usize,
    pub revision: i64,
    pub is_sample: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Packet {
    #[serde(flatten)]
    pub meta: PacketMeta,
    pub content: PacketContent,
    pub roster: RosterOptions,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewPacket {
    pub title: String,
    pub date: String,
    #[serde(default)]
    pub content: PacketContent,
    #[serde(default)]
    pub roster: RosterOptions,
    #[serde(default)]
    pub is_sample: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PacketPatch {
    pub title: Option<String>,
    pub date: Option<String>,
    pub content: Option<PacketContent>,
    pub roster: Option<RosterOptions>,
}

/// What the window may know about a course's class list before export: counts and grouping
/// names, never a student's name.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RosterInfo {
    pub course_id: String,
    pub students: i64,
    pub with_support_notes: i64,
    pub with_pronouns: i64,
    pub group_sets: Vec<String>,
}

// ───────────────────────────── checks ─────────────────────────────

fn too_long(what: &str, s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max {
        return invalid(format!("{what} is too long (at most {max} characters)"));
    }
    Ok(())
}

pub(crate) fn is_day(s: &str) -> bool {
    s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn is_time(s: &str) -> bool {
    s.len() == 5 && chrono::NaiveTime::parse_from_str(s, "%H:%M").is_ok()
}

fn check_title(title: &str) -> AppResult<String> {
    let t = title.trim();
    if t.is_empty() {
        return invalid("a packet needs a title");
    }
    too_long("The title", t, 200)?;
    Ok(t.to_string())
}

fn check_date(date: &str) -> AppResult<()> {
    if !is_day(date) {
        return invalid(format!("{date} is not a date (YYYY-MM-DD)"));
    }
    Ok(())
}

/// Validate and tidy a packet's content: trimmed text, times checked, unknown info keys dropped.
pub fn check_content(c: &mut PacketContent) -> AppResult<()> {
    c.message = c.message.trim().to_string();
    too_long("The message", &c.message, MAX_TEXT)?;
    c.also_today = c.also_today.trim().to_string();
    too_long("Also today", &c.also_today, MAX_TEXT)?;
    c.spare_time = c.spare_time.trim().to_string();
    too_long("Spare time", &c.spare_time, MAX_TEXT)?;
    if c.classes.len() > MAX_CLASSES {
        return invalid(format!("at most {MAX_CLASSES} classes in a packet"));
    }
    for x in &mut c.classes {
        x.title = x.title.trim().to_string();
        x.location = x.location.trim().to_string();
        x.instructions = x.instructions.trim().to_string();
        too_long("A class title", &x.title, MAX_LINE)?;
        too_long("A room", &x.location, MAX_LINE)?;
        too_long("Instructions", &x.instructions, MAX_TEXT)?;
        too_long("A class key", &x.key, 200)?;
        for t in [&mut x.start, &mut x.end] {
            if t.as_deref().is_some_and(|s| s.trim().is_empty()) {
                *t = None;
            }
            if let Some(s) = t
                && !is_time(s)
            {
                return invalid(format!("{s} is not a time (HH:MM)"));
            }
        }
        if let (Some(a), Some(b)) = (&x.start, &x.end)
            && b < a
        {
            return invalid("a class cannot end before it starts");
        }
        for id in [&mut x.course_id, &mut x.lesson_id] {
            if id.as_deref().is_some_and(|s| s.trim().is_empty()) {
                *id = None;
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    c.info_keys
        .retain(|k| INFO_SECTIONS.iter().any(|(key, _)| key == k) && seen.insert(k.clone()));
    Ok(())
}

pub fn check_roster(r: &mut RosterOptions) -> AppResult<()> {
    if !NAME_STYLES.contains(&r.names.as_str()) {
        return invalid(format!("unknown name style {}", r.names));
    }
    let mut seen = std::collections::HashSet::new();
    r.courses
        .retain(|c| !c.trim().is_empty() && seen.insert(c.clone()));
    if r.courses.len() > MAX_CLASSES {
        return invalid(format!("at most {MAX_CLASSES} class lists"));
    }
    if r.group_set.as_deref().is_some_and(|s| s.trim().is_empty()) {
        r.group_set = None;
    }
    if let Some(g) = &r.group_set {
        too_long("A grouping", g, 200)?;
    }
    Ok(())
}

// ───────────────────────────── standing information ─────────────────────────────

pub fn get_info(conn: &Connection) -> AppResult<SubstituteInfo> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT content_json, updated_at FROM substitute_info WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (stored, updated_at) = match row {
        Some((json, at)) => (
            serde_json::from_str::<Vec<InfoSection>>(&json).unwrap_or_default(),
            at,
        ),
        None => (Vec::new(), String::new()),
    };
    // Always every section, in the fixed order, with the text saved for it.
    let sections = INFO_SECTIONS
        .iter()
        .map(|(key, title)| InfoSection {
            key: (*key).into(),
            title: (*title).into(),
            text: stored
                .iter()
                .find(|s| s.key == *key)
                .map(|s| s.text.clone())
                .unwrap_or_default(),
        })
        .collect();
    Ok(SubstituteInfo {
        sections,
        updated_at,
    })
}

/// Save the standing information. `base_updated_at` is what the window loaded ("" before the
/// first save); a newer save is not overwritten.
pub fn save_info(
    conn: &mut Connection,
    sections: Vec<InfoSection>,
    base_updated_at: &str,
) -> AppResult<SubstituteInfo> {
    if sections.len() > MAX_SECTIONS {
        return invalid("too many sections");
    }
    let mut keep = Vec::new();
    for s in sections {
        if !INFO_SECTIONS.iter().any(|(k, _)| *k == s.key) {
            return invalid(format!("unknown section {}", s.key));
        }
        let text = s.text.trim().to_string();
        too_long("A section", &text, MAX_TEXT)?;
        keep.push(InfoSection {
            key: s.key,
            title: String::new(),
            text,
        });
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current: String = tx
        .query_row(
            "SELECT updated_at FROM substitute_info WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default();
    if current != base_updated_at {
        return Err(AppError::Conflict(
            "The school information was changed elsewhere. It has been reloaded; make your change again."
                .into(),
        ));
    }
    tx.execute(
        "INSERT INTO substitute_info (id, content_json, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET content_json = excluded.content_json, updated_at = excluded.updated_at",
        params![serde_json::to_string(&keep)?, now()],
    )?;
    tx.commit()?;
    get_info(conn)
}

// ───────────────────────────── packets ─────────────────────────────

const COLS: &str =
    "id, title, date, content_json, roster_json, revision, is_sample, created_at, updated_at";

fn row_to_packet(r: &rusqlite::Row<'_>) -> rusqlite::Result<Packet> {
    // Content written by this module always reads back; anything else shows as empty, not an error.
    let content: PacketContent = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default();
    let roster: RosterOptions = serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default();
    Ok(Packet {
        meta: PacketMeta {
            id: r.get(0)?,
            title: r.get(1)?,
            date: r.get(2)?,
            classes: content.classes.iter().filter(|c| c.include).count(),
            revision: r.get(5)?,
            is_sample: r.get(6)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
        },
        content,
        roster,
    })
}

/// Packets not in the Trash, the latest date first.
pub fn list(conn: &Connection) -> AppResult<Vec<PacketMeta>> {
    Ok(conn
        .prepare(&format!(
            "SELECT {COLS} FROM substitute_packets WHERE deleted_at IS NULL
             ORDER BY date DESC, created_at DESC, id"
        ))?
        .query_map([], row_to_packet)?
        .map(|p| p.map(|p| p.meta))
        .collect::<Result<Vec<_>, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Packet> {
    conn.query_row(
        &format!("SELECT {COLS} FROM substitute_packets WHERE id = ?1 AND deleted_at IS NULL"),
        [id],
        row_to_packet,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("substitute packet {id}")))
}

pub fn create(conn: &mut Connection, mut input: NewPacket) -> AppResult<Packet> {
    let title = check_title(&input.title)?;
    check_date(&input.date)?;
    check_content(&mut input.content)?;
    check_roster(&mut input.roster)?;
    let id = crate::ai::new_id("sub");
    let ts = now();
    conn.execute(
        "INSERT INTO substitute_packets (id, title, date, content_json, roster_json, is_sample, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![
            id,
            title,
            input.date,
            serde_json::to_string(&input.content)?,
            serde_json::to_string(&input.roster)?,
            input.is_sample,
            ts
        ],
    )?;
    get(conn, &id)
}

/// Change a packet. `base_revision` is the revision the window edited; a newer one is not
/// overwritten (`Conflict`), and the window reloads it.
pub fn save(
    conn: &mut Connection,
    id: &str,
    base_revision: i64,
    patch: PacketPatch,
) -> AppResult<Packet> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let revision: Option<i64> = tx
        .query_row(
            "SELECT revision FROM substitute_packets WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(revision) = revision else {
        return Err(AppError::NotFound(format!("substitute packet {id}")));
    };
    if revision != base_revision {
        return Err(AppError::Conflict(
            "This packet was changed elsewhere. It has been reloaded; make your change again."
                .into(),
        ));
    }
    if let Some(title) = &patch.title {
        let title = check_title(title)?;
        tx.execute(
            "UPDATE substitute_packets SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
    }
    if let Some(date) = &patch.date {
        check_date(date)?;
        tx.execute(
            "UPDATE substitute_packets SET date = ?2 WHERE id = ?1",
            params![id, date],
        )?;
    }
    if let Some(mut content) = patch.content {
        check_content(&mut content)?;
        tx.execute(
            "UPDATE substitute_packets SET content_json = ?2 WHERE id = ?1",
            params![id, serde_json::to_string(&content)?],
        )?;
    }
    if let Some(mut roster) = patch.roster {
        check_roster(&mut roster)?;
        tx.execute(
            "UPDATE substitute_packets SET roster_json = ?2 WHERE id = ?1",
            params![id, serde_json::to_string(&roster)?],
        )?;
    }
    tx.execute(
        "UPDATE substitute_packets SET revision = revision + 1, updated_at = ?2 WHERE id = ?1",
        params![id, now()],
    )?;
    tx.commit()?;
    get(conn, id)
}

/// A copy of a packet for another day: same instructions, message and class-list choices.
pub fn duplicate(conn: &mut Connection, id: &str, date: &str) -> AppResult<Packet> {
    check_date(date)?;
    let p = get(conn, id)?;
    let title = if p.meta.title.contains(&p.meta.date) {
        p.meta.title.replace(&p.meta.date, date)
    } else {
        format!("{} (copy)", p.meta.title)
    };
    create(
        conn,
        NewPacket {
            title: title.chars().take(200).collect(),
            date: date.into(),
            content: p.content,
            roster: p.roster,
            is_sample: false,
        },
    )
}

pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    samples::add(conn)
}

// ───────────────────────────── class lists ─────────────────────────────

struct Pupil {
    given: String,
    family: String,
    preferred: String,
    pronouns: String,
    support: String,
    student_id: String,
}

/// Active students of a course (enrolled, not left), in class-list order.
fn pupils(conn: &Connection, course_id: &str) -> AppResult<Vec<Pupil>> {
    Ok(conn
        .prepare(
            "SELECT s.given_name, s.family_name, s.preferred_name, s.pronouns, s.support_notes, s.id
             FROM enrollments e JOIN students s ON s.id = e.student_id
             WHERE e.course_id = ?1 AND e.left_on IS NULL AND s.status = 'active'
             ORDER BY s.family_name COLLATE NOCASE, s.given_name COLLATE NOCASE, s.id",
        )?
        .query_map([course_id], |r| {
            Ok(Pupil {
                given: r.get(0)?,
                family: r.get(1)?,
                preferred: r.get(2)?,
                pronouns: r.get(3)?,
                support: r.get(4)?,
                student_id: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?)
}

fn display_name(p: &Pupil, style: &str) -> String {
    let first = if p.preferred.trim().is_empty() {
        p.given.trim()
    } else {
        p.preferred.trim()
    };
    let family = p.family.trim();
    match style {
        "preferred_initial" => match family.chars().next() {
            Some(c) => format!("{first} {c}."),
            None => first.to_string(),
        },
        "full" => {
            let full = format!("{} {family}", p.given.trim()).trim().to_string();
            if !p.preferred.trim().is_empty() && p.preferred.trim() != p.given.trim() {
                format!("{full} (\u{201c}{}\u{201d})", p.preferred.trim())
            } else {
                full
            }
        }
        _ => format!("{first} {family}").trim().to_string(),
    }
}

/// Counts and grouping names for the window's class-list options. No names.
pub fn roster_info(conn: &Connection, course_ids: &[String]) -> AppResult<Vec<RosterInfo>> {
    let mut out = Vec::new();
    for id in course_ids {
        let ps = pupils(conn, id)?;
        let group_sets: Vec<String> = conn
            .prepare(
                "SELECT DISTINCT set_name FROM student_groups WHERE course_id = ?1
                 ORDER BY set_name COLLATE NOCASE",
            )?
            .query_map([id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(RosterInfo {
            course_id: id.clone(),
            students: ps.len() as i64,
            with_support_notes: ps.iter().filter(|p| !p.support.trim().is_empty()).count() as i64,
            with_pronouns: ps.iter().filter(|p| !p.pronouns.trim().is_empty()).count() as i64,
            group_sets,
        });
    }
    Ok(out)
}

fn course_label(conn: &Connection, id: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT trim(code || ' ' || name) FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?)
}

fn para(text: impl Into<String>, italic: bool) -> Block {
    Block::Paragraph {
        runs: vec![Run {
            text: text.into(),
            bold: false,
            italic,
        }],
    }
}

/// The class lists the options ask for, as blocks for the end of the packet.
pub fn class_list_blocks(conn: &Connection, roster: &RosterOptions) -> AppResult<Vec<Block>> {
    let mut blocks = Vec::new();
    for course_id in &roster.courses {
        let Some(label) = course_label(conn, course_id)? else {
            continue;
        };
        let ps = pupils(conn, course_id)?;
        let group_of: std::collections::HashMap<String, String> = match &roster.group_set {
            Some(set) => conn
                .prepare(
                    "SELECT m.student_id, g.name FROM group_members m JOIN student_groups g ON g.id = m.group_id
                     WHERE g.course_id = ?1 AND g.set_name = ?2",
                )?
                .query_map(params![course_id, set], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?,
            None => Default::default(),
        };
        if blocks.is_empty() {
            blocks.push(Block::PageBreak);
            blocks.push(Block::Heading {
                level: 1,
                text: "Class lists".into(),
            });
            blocks.push(para(
                "For the substitute teacher only. Please hand these pages back or shred them at the end of the day.",
                true,
            ));
        }
        let n = ps.len();
        blocks.push(Block::Heading {
            level: 2,
            text: format!(
                "{label} \u{00b7} {n} student{}",
                if n == 1 { "" } else { "s" }
            ),
        });
        if ps.is_empty() {
            blocks.push(para("No students are enrolled in this course.", true));
            continue;
        }
        let mut header = vec!["#".to_string(), "Name".to_string()];
        let mut widths = vec![0.4, 3.0];
        if roster.pronouns {
            header.push("Pronouns".into());
            widths.push(1.2);
        }
        if let Some(set) = &roster.group_set {
            header.push(set.clone());
            widths.push(1.4);
        }
        let rows = ps
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let mut row = vec![(i + 1).to_string(), display_name(p, &roster.names)];
                if roster.pronouns {
                    row.push(p.pronouns.trim().to_string());
                }
                if roster.group_set.is_some() {
                    row.push(group_of.get(&p.student_id).cloned().unwrap_or_default());
                }
                row
            })
            .collect();
        blocks.push(Block::Table {
            header,
            rows,
            widths,
        });
        if roster.support {
            let notes: Vec<Vec<String>> = ps
                .iter()
                .filter(|p| !p.support.trim().is_empty())
                .map(|p| vec![display_name(p, &roster.names), p.support.trim().to_string()])
                .collect();
            if !notes.is_empty() {
                blocks.push(para("Support notes (confidential):", false));
                blocks.push(Block::Table {
                    header: vec!["Name".into(), "Note".into()],
                    rows: notes,
                    widths: vec![1.6, 4.0],
                });
            }
        }
        if roster.register {
            blocks.push(para(
                format!("Attendance, {label}: tick one box per student."),
                false,
            ));
            blocks.push(Block::Table {
                header: vec![
                    "Name".into(),
                    "Present".into(),
                    "Absent".into(),
                    "Late".into(),
                    "Note".into(),
                ],
                rows: ps
                    .iter()
                    .map(|p| {
                        vec![
                            display_name(p, &roster.names),
                            String::new(),
                            String::new(),
                            String::new(),
                            String::new(),
                        ]
                    })
                    .collect(),
                widths: vec![2.6, 0.9, 0.9, 0.9, 2.2],
            });
        }
    }
    Ok(blocks)
}

/// The document as it is written to the file: every student name, number and e-mail in the
/// window's document hidden, then the class lists appended from the database.
pub fn prepare_export(
    conn: &Connection,
    mut document: Document,
    roster: &RosterOptions,
) -> AppResult<Document> {
    crate::students::hide_students(conn, &mut document.texts_mut())?;
    let mut roster = roster.clone();
    check_roster(&mut roster)?;
    document.blocks.extend(class_list_blocks(conn, &roster)?);
    Ok(document)
}
