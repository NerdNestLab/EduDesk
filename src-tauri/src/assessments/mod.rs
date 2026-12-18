//! Question bank, assessments and rubrics (Milestone 8).
//!
//! Like student records, these are read through their own commands when the module's screens
//! open, not through the workspace snapshot: a bank can hold thousands of questions. Writes go
//! straight to the database. Nothing here is about a student; scores come with the gradebook.
//!
//! A question's kind-specific parts (options, accepted answers, pairs) are kept as JSON and
//! checked on every save by `normalize_question`. Printable versions of an assessment are made
//! in `paper.rs` and frozen when made.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

pub mod commands;
pub mod paper;
#[cfg(test)]
mod tests;

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const QUESTION_KINDS: &[&str] = &[
    "single",
    "multiple",
    "true_false",
    "short",
    "numeric",
    "matching",
    "essay",
];
pub const DIFFICULTIES: &[&str] = &["easy", "medium", "hard"];
pub const BLOOM: &[&str] = &[
    "",
    "remember",
    "understand",
    "apply",
    "analyze",
    "evaluate",
    "create",
];
pub const ASSESSMENT_KINDS: &[&str] = &["quiz", "test", "exam", "assignment", "project", "other"];
const QUESTION_ORIGINS: &[&str] = &["manual", "ai", "ai_edited", "imported"];
const RUBRIC_ORIGINS: &[&str] = &["manual", "template", "ai", "ai_edited"];

fn one() -> f64 {
    1.0
}
fn medium() -> String {
    "medium".into()
}
fn manual() -> String {
    "manual".into()
}
fn quiz() -> String {
    "quiz".into()
}
fn yes() -> bool {
    true
}

// ───────────────────────────── types ─────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Choice {
    pub id: String,
    pub text: String,
    pub correct: bool,
    /// Stays where it is when options are shuffled ("None of the above").
    pub fixed: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Pair {
    pub left: String,
    pub right: String,
}

/// What depends on the kind. Fields that do not belong to the kind are emptied on save.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct QuestionBody {
    /// single, multiple
    pub options: Vec<Choice>,
    /// true_false
    pub answer: Option<bool>,
    /// short: every accepted answer
    pub answers: Vec<String>,
    pub case_sensitive: bool,
    /// numeric
    pub value: Option<f64>,
    pub tolerance: f64,
    pub unit: String,
    /// matching
    pub pairs: Vec<Pair>,
    /// short, essay: answer lines on the printed paper
    pub lines: u32,
    /// essay: what a good answer includes (for the answer key)
    pub guidance: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    #[serde(default)]
    pub course_id: Option<String>,
    pub kind: String,
    pub stem: String,
    #[serde(default)]
    pub body: QuestionBody,
    #[serde(default)]
    pub explanation: String,
    #[serde(default = "one")]
    pub points: f64,
    #[serde(default = "medium")]
    pub difficulty: String,
    #[serde(default)]
    pub bloom: String,
    #[serde(default)]
    pub lesson_id: Option<String>,
    #[serde(default)]
    pub rubric_id: Option<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default = "manual")]
    pub origin: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub outcome_ids: Vec<String>,
    /// Read only: in how many assessments (not in the Trash) the question is used.
    #[serde(default)]
    pub used_in: i64,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Level {
    pub id: String,
    pub label: String,
    pub points: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Criterion {
    pub id: String,
    pub title: String,
    pub description: String,
    pub weight: f64,
    pub outcome_id: Option<String>,
    /// One per level, in the levels' order.
    pub descriptors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rubric {
    pub id: String,
    #[serde(default)]
    pub course_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "manual")]
    pub origin: String,
    #[serde(default)]
    pub levels: Vec<Level>,
    #[serde(default)]
    pub criteria: Vec<Criterion>,
    /// Read only: the most a piece of work can score.
    #[serde(default)]
    pub max_points: f64,
    /// Read only: questions and assessments that use it.
    #[serde(default)]
    pub used_in: i64,
    #[serde(default)]
    pub updated_at: String,
}

/// Which questions a pool draws from. Empty lists mean "any".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pool {
    #[serde(default = "pool_count")]
    pub count: u32,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub kinds: Vec<String>,
    #[serde(default)]
    pub difficulties: Vec<String>,
    /// Also draw from the shared bank.
    #[serde(default = "yes")]
    pub include_shared: bool,
}

fn pool_count() -> u32 {
    1
}

impl Default for Pool {
    fn default() -> Self {
        Pool {
            count: 1,
            tags: Vec::new(),
            kinds: Vec::new(),
            difficulties: Vec::new(),
            include_shared: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    /// `question`, `pool` or `section`.
    pub kind: String,
    #[serde(default)]
    pub question_id: Option<String>,
    /// Section heading, or a pool's label.
    #[serde(default)]
    pub title: String,
    /// Section instructions.
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub pool: Pool,
    /// Overrides the question's points (for a pool: points per question drawn).
    #[serde(default)]
    pub points: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub questions: u32,
    pub total_points: f64,
    /// The assessment or one of the paper's questions changed after the version was made.
    pub stale: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    pub id: String,
    pub course_id: String,
    pub title: String,
    #[serde(default = "quiz")]
    pub kind: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub due_on: Option<String>,
    #[serde(default)]
    pub duration_minutes: Option<i64>,
    #[serde(default)]
    pub shuffle_questions: bool,
    #[serde(default = "yes")]
    pub shuffle_options: bool,
    #[serde(default)]
    pub rubric_id: Option<String>,
    #[serde(default)]
    pub items: Vec<Item>,
    /// Read only.
    #[serde(default)]
    pub versions: Vec<VersionInfo>,
    #[serde(default)]
    pub updated_at: String,
}

// ───────────────────────────── helpers ─────────────────────────────

fn tx(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    Ok(conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?)
}

fn course_live(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL)",
        [id],
        |r| r.get(0),
    )?)
}

fn rubric_course(conn: &Connection, id: &str) -> AppResult<Option<Option<String>>> {
    Ok(conn
        .query_row(
            "SELECT course_id FROM rubrics WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?)
}

/// Trim, drop blanks, keep the first spelling of each tag (case does not count).
pub fn clean_tags(tags: &[String]) -> AppResult<Vec<String>> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for t in tags {
        let t = t.trim().trim_start_matches('#').trim();
        if t.is_empty() {
            continue;
        }
        if t.chars().count() > 40 {
            return invalid(format!(
                "The tag \"{t}\" is too long (at most 40 characters)."
            ));
        }
        if seen.insert(t.to_lowercase()) {
            out.push(t.to_string());
        }
    }
    if out.len() > 20 {
        return invalid("At most 20 tags per question.");
    }
    Ok(out)
}

fn clamp_lines(lines: u32, default: u32, max: u32) -> u32 {
    if lines == 0 { default } else { lines.min(max) }
}

/// "All of the above" and the like stay last when options are shuffled.
pub fn pinned_text(text: &str) -> bool {
    let t = text.trim().to_lowercase();
    [
        "all of the above",
        "none of the above",
        "both of the above",
        "neither of the above",
    ]
    .iter()
    .any(|p| t.starts_with(p))
}

// ───────────────────────────── questions ─────────────────────────────

fn normalize_body(kind: &str, b: QuestionBody) -> AppResult<QuestionBody> {
    let mut out = QuestionBody::default();
    match kind {
        "single" | "multiple" => {
            let mut seen = HashSet::new();
            let mut ids = HashSet::new();
            for mut c in b.options {
                c.text = c.text.trim().to_string();
                if c.text.is_empty() {
                    continue;
                }
                if !seen.insert(c.text.to_lowercase()) {
                    return invalid(format!("Two options say \"{}\".", c.text));
                }
                c.id = c.id.trim().to_string();
                if c.id.is_empty() || ids.contains(&c.id) {
                    let mut n = out.options.len() + 1;
                    while ids.contains(&format!("o{n}")) {
                        n += 1;
                    }
                    c.id = format!("o{n}");
                }
                ids.insert(c.id.clone());
                c.fixed = c.fixed || pinned_text(&c.text);
                out.options.push(c);
            }
            if out.options.len() < 2 {
                return invalid("Give at least two options.");
            }
            if out.options.len() > 10 {
                return invalid("A question can have at most ten options.");
            }
            let right = out.options.iter().filter(|c| c.correct).count();
            if kind == "single" && right == 0 {
                return invalid("Mark the correct option.");
            }
            if kind == "single" && right > 1 {
                return invalid(
                    "Only one option can be correct. For more, make it a multiple-answer question.",
                );
            }
            if kind == "multiple" && right == 0 {
                return invalid("Mark at least one correct option.");
            }
        }
        "true_false" => {
            out.answer = Some(
                b.answer
                    .ok_or_else(|| AppError::Validation("Choose true or false.".into()))?,
            );
        }
        "short" => {
            let mut seen = HashSet::new();
            for a in b.answers {
                let a = a.trim().to_string();
                let key = if b.case_sensitive {
                    a.clone()
                } else {
                    a.to_lowercase()
                };
                if !a.is_empty() && seen.insert(key) {
                    out.answers.push(a);
                }
            }
            if out.answers.is_empty() {
                return invalid("Give at least one accepted answer.");
            }
            if out.answers.len() > 20 {
                return invalid("At most 20 accepted answers.");
            }
            out.case_sensitive = b.case_sensitive;
            out.lines = clamp_lines(b.lines, 2, 20);
        }
        "numeric" => {
            let v = b
                .value
                .filter(|v| v.is_finite())
                .ok_or_else(|| AppError::Validation("Give the correct number.".into()))?;
            if !(b.tolerance.is_finite() && b.tolerance >= 0.0) {
                return invalid("The margin must be zero or more.");
            }
            out.value = Some(v);
            out.tolerance = b.tolerance;
            out.unit = b.unit.trim().chars().take(30).collect();
        }
        "matching" => {
            let mut lefts = HashSet::new();
            let mut rights = HashSet::new();
            for p in b.pairs {
                let (l, r) = (p.left.trim().to_string(), p.right.trim().to_string());
                if l.is_empty() && r.is_empty() {
                    continue;
                }
                if l.is_empty() || r.is_empty() {
                    return invalid("Each pair needs both sides.");
                }
                if !lefts.insert(l.to_lowercase()) {
                    return invalid(format!("\"{l}\" is in two pairs."));
                }
                if !rights.insert(r.to_lowercase()) {
                    return invalid(format!("\"{r}\" is in two pairs."));
                }
                out.pairs.push(Pair { left: l, right: r });
            }
            if out.pairs.len() < 2 {
                return invalid("Give at least two pairs to match.");
            }
            if out.pairs.len() > 12 {
                return invalid("At most twelve pairs.");
            }
        }
        "essay" => {
            out.lines = clamp_lines(b.lines, 10, 60);
            out.guidance = b.guidance.trim().to_string();
        }
        other => return invalid(format!("Unknown kind of question: {other}")),
    }
    Ok(out)
}

/// Check a question and tidy it (trimmed text, empty option rows dropped, unused parts emptied).
/// Needs no database: the references are checked by `check_question_refs`.
pub fn normalize_question(q: &mut Question) -> AppResult<()> {
    if !QUESTION_KINDS.contains(&q.kind.as_str()) {
        return invalid(format!("Unknown kind of question: {}", q.kind));
    }
    q.stem = q.stem.trim().to_string();
    if q.stem.is_empty() {
        return invalid("Write the question first.");
    }
    if q.stem.chars().count() > 5000 {
        return invalid("The question is too long (at most 5,000 characters).");
    }
    if !(q.points.is_finite() && q.points > 0.0 && q.points <= 1000.0) {
        return invalid("Points must be more than 0 and at most 1,000.");
    }
    if !DIFFICULTIES.contains(&q.difficulty.as_str()) {
        return invalid("Choose easy, medium or hard.");
    }
    if !BLOOM.contains(&q.bloom.as_str()) {
        return invalid("Unknown Bloom's level.");
    }
    if !QUESTION_ORIGINS.contains(&q.origin.as_str()) {
        q.origin = "manual".into();
    }
    q.explanation = q.explanation.trim().to_string();
    q.source = q.source.trim().to_string();
    let body = std::mem::take(&mut q.body);
    q.body = normalize_body(&q.kind, body)?;
    q.tags = clean_tags(&q.tags)?;
    let mut seen = HashSet::new();
    q.outcome_ids.retain(|o| seen.insert(o.clone()));
    if q.kind != "essay" {
        q.rubric_id = None;
    }
    Ok(())
}

fn check_question_refs(conn: &Connection, q: &Question) -> AppResult<()> {
    if let Some(c) = &q.course_id
        && !course_live(conn, c)?
    {
        return invalid("That course no longer exists.");
    }
    if let Some(l) = &q.lesson_id {
        let course: Option<String> = conn
            .query_row(
                "SELECT course_id FROM curriculum_nodes WHERE id = ?1 AND kind = 'lesson'",
                [l],
                |r| r.get(0),
            )
            .optional()?;
        match (course, &q.course_id) {
            (None, _) => return invalid("That lesson no longer exists."),
            (Some(lc), Some(qc)) if &lc != qc => {
                return invalid("The lesson belongs to another course.");
            }
            _ => {}
        }
    }
    if let Some(r) = &q.rubric_id {
        match rubric_course(conn, r)? {
            None => return invalid("That rubric no longer exists."),
            Some(Some(rc)) if q.course_id.as_ref() != Some(&rc) => {
                return invalid("The rubric belongs to another course.");
            }
            _ => {}
        }
    }
    if !q.outcome_ids.is_empty() {
        let Some(course) = &q.course_id else {
            return invalid(
                "Only questions that belong to a course can be linked to its outcomes.",
            );
        };
        for o in &q.outcome_ids {
            let ok: bool = conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM outcomes WHERE id = ?1 AND course_id = ?2)",
                params![o, course],
                |r| r.get(0),
            )?;
            if !ok {
                return invalid("An outcome belongs to another course.");
            }
        }
    }
    // A question can only move to a course whose assessments are the ones using it.
    if let Some(course) = &q.course_id {
        let other: Option<String> = conn
            .query_row(
                "SELECT a.title FROM assessment_items i JOIN assessments a ON a.id = i.assessment_id
                 WHERE i.question_id = ?1 AND a.course_id <> ?2 LIMIT 1",
                params![q.id, course],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(title) = other {
            return invalid(format!(
                "This question is used in \"{title}\" of another course. Keep it in the shared bank, or duplicate it instead."
            ));
        }
    }
    Ok(())
}

fn write_question(tx: &Transaction, q: &Question, ts: &str) -> AppResult<()> {
    tx.execute(
        "INSERT INTO questions (id, course_id, kind, stem, body_json, explanation, points, difficulty, bloom,
                                lesson_id, rubric_id, source, origin, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)
         ON CONFLICT(id) DO UPDATE SET course_id = ?2, kind = ?3, stem = ?4, body_json = ?5, explanation = ?6,
           points = ?7, difficulty = ?8, bloom = ?9, lesson_id = ?10, rubric_id = ?11, source = ?12, origin = ?13,
           updated_at = ?14",
        params![
            q.id,
            q.course_id,
            q.kind,
            q.stem,
            serde_json::to_string(&q.body)?,
            q.explanation,
            q.points,
            q.difficulty,
            q.bloom,
            q.lesson_id,
            q.rubric_id,
            q.source,
            q.origin,
            ts
        ],
    )?;
    tx.execute("DELETE FROM question_tags WHERE question_id = ?1", [&q.id])?;
    for t in &q.tags {
        tx.execute(
            "INSERT OR IGNORE INTO question_tags (question_id, tag) VALUES (?1, ?2)",
            params![q.id, t],
        )?;
    }
    tx.execute(
        "DELETE FROM question_outcomes WHERE question_id = ?1",
        [&q.id],
    )?;
    for o in &q.outcome_ids {
        tx.execute(
            "INSERT INTO question_outcomes (question_id, outcome_id) VALUES (?1, ?2)",
            params![q.id, o],
        )?;
    }
    Ok(())
}

pub fn save_question(conn: &mut Connection, mut q: Question) -> AppResult<Question> {
    if q.id.trim().is_empty() {
        q.id = crate::ai::new_id("q");
    }
    normalize_question(&mut q)?;
    let tx = tx(conn)?;
    let before: Option<(String, String, String, Option<String>)> = tx
        .query_row(
            "SELECT stem, body_json, origin, deleted_at FROM questions WHERE id = ?1",
            [&q.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    if let Some((stem, body, origin, deleted)) = &before {
        if deleted.is_some() {
            return invalid("This question is in the Trash. Restore it first.");
        }
        // The origin stays as stored, except that an AI draft the teacher has changed is
        // labelled as such, like lesson sections.
        let changed = stem != &q.stem || body != &serde_json::to_string(&q.body)?;
        q.origin = if origin == "ai" && changed {
            "ai_edited".into()
        } else {
            origin.clone()
        };
    }
    check_question_refs(&tx, &q)?;
    write_question(&tx, &q, &now())?;
    tx.commit()?;
    get_question(conn, &q.id)
}

/// Add questions from a file (GIFT) or an AI draft in one transaction. Every question is checked
/// first; one bad question stops the import and names its position. Returns the new ids.
pub fn import_questions(
    conn: &mut Connection,
    course_id: Option<String>,
    origin: &str,
    questions: Vec<Question>,
) -> AppResult<Vec<String>> {
    if questions.is_empty() {
        return invalid("There are no questions to add.");
    }
    if questions.len() > 2000 {
        return invalid("At most 2,000 questions at a time.");
    }
    if !["imported", "ai"].contains(&origin) {
        return invalid("Unknown origin.");
    }
    let tx = tx(conn)?;
    if let Some(c) = &course_id
        && !course_live(&tx, c)?
    {
        return invalid("That course no longer exists.");
    }
    let ts = now();
    let mut ids = Vec::new();
    for (i, mut q) in questions.into_iter().enumerate() {
        q.id = crate::ai::new_id("q");
        q.course_id.clone_from(&course_id);
        q.origin = origin.into();
        q.rubric_id = None;
        if course_id.is_none() {
            q.outcome_ids.clear();
            q.lesson_id = None;
        }
        normalize_question(&mut q).map_err(|e| match e {
            AppError::Validation(m) => AppError::Validation(format!("Question {}: {m}", i + 1)),
            other => other,
        })?;
        check_question_refs(&tx, &q).map_err(|e| match e {
            AppError::Validation(m) => AppError::Validation(format!("Question {}: {m}", i + 1)),
            other => other,
        })?;
        write_question(&tx, &q, &ts)?;
        ids.push(q.id);
    }
    tx.commit()?;
    Ok(ids)
}

const QUESTION_COLS: &str = "q.id, q.course_id, q.kind, q.stem, q.body_json, q.explanation, q.points, q.difficulty, q.bloom,
     q.lesson_id, q.rubric_id, q.source, q.origin, q.updated_at";

fn row_to_question(r: &rusqlite::Row) -> rusqlite::Result<Question> {
    let body: String = r.get(4)?;
    Ok(Question {
        id: r.get(0)?,
        course_id: r.get(1)?,
        kind: r.get(2)?,
        stem: r.get(3)?,
        body: serde_json::from_str(&body).unwrap_or_default(),
        explanation: r.get(5)?,
        points: r.get(6)?,
        difficulty: r.get(7)?,
        bloom: r.get(8)?,
        lesson_id: r.get(9)?,
        rubric_id: r.get(10)?,
        source: r.get(11)?,
        origin: r.get(12)?,
        updated_at: r.get(13)?,
        tags: Vec::new(),
        outcome_ids: Vec::new(),
        used_in: 0,
    })
}

fn attach_question_links(conn: &Connection, qs: &mut [Question]) -> AppResult<()> {
    let mut tags: HashMap<String, Vec<String>> = HashMap::new();
    let mut stmt = conn.prepare("SELECT question_id, tag FROM question_tags ORDER BY tag")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (q, t) = row?;
        tags.entry(q).or_default().push(t);
    }
    let mut outcomes: HashMap<String, Vec<String>> = HashMap::new();
    let mut stmt = conn.prepare("SELECT question_id, outcome_id FROM question_outcomes")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (q, o) = row?;
        outcomes.entry(q).or_default().push(o);
    }
    let mut used: HashMap<String, i64> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT i.question_id, count(DISTINCT i.assessment_id) FROM assessment_items i
         JOIN assessments a ON a.id = i.assessment_id
         WHERE a.deleted_at IS NULL AND i.question_id IS NOT NULL GROUP BY i.question_id",
    )?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
        let (q, n) = row?;
        used.insert(q, n);
    }
    for q in qs {
        q.tags = tags.remove(&q.id).unwrap_or_default();
        q.outcome_ids = outcomes.remove(&q.id).unwrap_or_default();
        q.used_in = used.get(&q.id).copied().unwrap_or(0);
    }
    Ok(())
}

/// Every question not in the Trash, of live courses and the shared bank, oldest first.
pub fn list_questions(conn: &Connection) -> AppResult<Vec<Question>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {QUESTION_COLS} FROM questions q LEFT JOIN courses c ON c.id = q.course_id
         WHERE q.deleted_at IS NULL AND (q.course_id IS NULL OR c.deleted_at IS NULL)
         ORDER BY q.created_at, q.id"
    ))?;
    let mut qs = stmt
        .query_map([], row_to_question)?
        .collect::<Result<Vec<_>, _>>()?;
    attach_question_links(conn, &mut qs)?;
    Ok(qs)
}

/// One question, also when it is in the Trash.
pub fn get_question(conn: &Connection, id: &str) -> AppResult<Question> {
    let mut q = conn
        .query_row(
            &format!("SELECT {QUESTION_COLS} FROM questions q WHERE q.id = ?1"),
            [id],
            row_to_question,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("question".into()))?;
    attach_question_links(conn, std::slice::from_mut(&mut q))?;
    Ok(q)
}

// ───────────────────────────── rubrics ─────────────────────────────

pub fn rubric_max(levels: &[Level], criteria: &[Criterion]) -> f64 {
    let top = levels.iter().map(|l| l.points).fold(0.0_f64, f64::max);
    criteria.iter().map(|c| c.weight * top).sum()
}

pub fn normalize_rubric(r: &mut Rubric) -> AppResult<()> {
    r.title = r.title.trim().to_string();
    if r.title.is_empty() {
        return invalid("Give the rubric a title.");
    }
    r.description = r.description.trim().to_string();
    if !RUBRIC_ORIGINS.contains(&r.origin.as_str()) {
        r.origin = "manual".into();
    }
    if r.levels.len() < 2 || r.levels.len() > 8 {
        return invalid("A rubric has between two and eight levels.");
    }
    let mut ids = HashSet::new();
    let mut labels = HashSet::new();
    for (i, l) in r.levels.iter_mut().enumerate() {
        l.label = l.label.trim().to_string();
        if l.label.is_empty() {
            return invalid(format!("Level {} needs a name.", i + 1));
        }
        if !labels.insert(l.label.to_lowercase()) {
            return invalid(format!("Two levels are called \"{}\".", l.label));
        }
        if !(l.points.is_finite() && l.points >= 0.0 && l.points <= 1000.0) {
            return invalid(format!(
                "Points for \"{}\" must be between 0 and 1,000.",
                l.label
            ));
        }
        if l.id.trim().is_empty() || !ids.insert(l.id.clone()) {
            return invalid("Each level needs its own id.");
        }
    }
    if r.criteria.is_empty() {
        return invalid("Add at least one criterion.");
    }
    if r.criteria.len() > 30 {
        return invalid("A rubric can have at most 30 criteria.");
    }
    let n = r.levels.len();
    for (i, c) in r.criteria.iter_mut().enumerate() {
        c.title = c.title.trim().to_string();
        if c.title.is_empty() {
            return invalid(format!("Criterion {} needs a name.", i + 1));
        }
        c.description = c.description.trim().to_string();
        if c.weight == 0.0 {
            c.weight = 1.0;
        }
        if !(c.weight.is_finite() && c.weight > 0.0 && c.weight <= 100.0) {
            return invalid(format!(
                "The weight of \"{}\" must be more than 0 and at most 100.",
                c.title
            ));
        }
        if c.id.trim().is_empty() || !ids.insert(c.id.clone()) {
            return invalid("Each criterion needs its own id.");
        }
        c.descriptors.resize(n, String::new());
        for d in &mut c.descriptors {
            *d = d.trim().to_string();
        }
    }
    r.max_points = rubric_max(&r.levels, &r.criteria);
    Ok(())
}

pub fn save_rubric(conn: &mut Connection, mut r: Rubric) -> AppResult<Rubric> {
    if r.id.trim().is_empty() {
        r.id = crate::ai::new_id("rub");
    }
    normalize_rubric(&mut r)?;
    let tx = tx(conn)?;
    if let Some(c) = &r.course_id
        && !course_live(&tx, c)?
    {
        return invalid("That course no longer exists.");
    }
    for c in &r.criteria {
        if let Some(o) = &c.outcome_id {
            let ok: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM outcomes WHERE id = ?1 AND course_id IS ?2)",
                params![o, r.course_id],
                |x| x.get(0),
            )?;
            if !ok {
                return invalid(format!(
                    "The outcome of \"{}\" belongs to another course.",
                    c.title
                ));
            }
        }
    }
    let before: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT origin, deleted_at FROM rubrics WHERE id = ?1",
            [&r.id],
            |x| Ok((x.get(0)?, x.get(1)?)),
        )
        .optional()?;
    if let Some((origin, deleted)) = &before {
        if deleted.is_some() {
            return invalid("This rubric is in the Trash. Restore it first.");
        }
        if origin == "ai" {
            let old = get_rubric(&tx, &r.id)?;
            if old.levels != r.levels || old.criteria != r.criteria {
                r.origin = "ai_edited".into();
            }
        }
    }
    // Moving to a course: everything that uses it must belong to that course.
    if let Some(course) = &r.course_id {
        let other: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM questions WHERE rubric_id = ?1 AND course_id IS NOT ?2)
                 OR EXISTS (SELECT 1 FROM assessments WHERE rubric_id = ?1 AND course_id <> ?2)",
            params![r.id, course],
            |x| x.get(0),
        )?;
        if other {
            return invalid(
                "This rubric is used outside that course. Keep it shared, or duplicate it.",
            );
        }
    }
    let ts = now();
    tx.execute(
        "INSERT INTO rubrics (id, course_id, title, description, origin, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET course_id = ?2, title = ?3, description = ?4, origin = ?5, updated_at = ?6",
        params![r.id, r.course_id, r.title, r.description, r.origin, ts],
    )?;
    // Keep the ids of levels and criteria that stay (scores will point at them).
    let level_ids: Vec<&str> = r.levels.iter().map(|l| l.id.as_str()).collect();
    let crit_ids: Vec<&str> = r.criteria.iter().map(|c| c.id.as_str()).collect();
    delete_missing(&tx, "rubric_levels", &r.id, &level_ids)?;
    delete_missing(&tx, "rubric_criteria", &r.id, &crit_ids)?;
    // An id that belongs to another rubric matches no row in the upserts below (n == 0).
    let foreign =
        || AppError::Validation("A level or criterion id belongs to another rubric.".into());
    for (i, l) in r.levels.iter().enumerate() {
        let n = tx.execute(
            "INSERT INTO rubric_levels (id, rubric_id, position, label, points) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET position = ?3, label = ?4, points = ?5 WHERE rubric_id = ?2",
            params![l.id, r.id, i as i64, l.label, l.points],
        )?;
        if n == 0 {
            return Err(foreign());
        }
    }
    for (i, c) in r.criteria.iter().enumerate() {
        let n = tx.execute(
            "INSERT INTO rubric_criteria (id, rubric_id, position, title, description, weight, outcome_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET position = ?3, title = ?4, description = ?5, weight = ?6, outcome_id = ?7
             WHERE rubric_id = ?2",
            params![c.id, r.id, i as i64, c.title, c.description, c.weight, c.outcome_id],
        )?;
        if n == 0 {
            return Err(foreign());
        }
        tx.execute(
            "DELETE FROM rubric_descriptors WHERE criterion_id = ?1",
            [&c.id],
        )?;
        for (l, d) in r.levels.iter().zip(&c.descriptors) {
            tx.execute(
                "INSERT INTO rubric_descriptors (criterion_id, level_id, text) VALUES (?1, ?2, ?3)",
                params![c.id, l.id, d],
            )?;
        }
    }
    tx.commit()?;
    get_rubric(conn, &r.id)
}

/// `?n, ?n+1, ...` for an IN list.
fn placeholders(n: usize, first: usize) -> String {
    if n == 0 {
        return "NULL".into();
    }
    (first..first + n)
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ")
}

fn delete_missing(tx: &Transaction, table: &str, rubric_id: &str, keep: &[&str]) -> AppResult<()> {
    let sql = format!(
        "DELETE FROM {table} WHERE rubric_id = ?1 AND id NOT IN ({})",
        placeholders(keep.len(), 2)
    );
    tx.execute(
        &sql,
        rusqlite::params_from_iter(std::iter::once(rubric_id).chain(keep.iter().copied())),
    )?;
    Ok(())
}

fn load_rubric_parts(conn: &Connection, r: &mut Rubric) -> AppResult<()> {
    r.levels = conn
        .prepare(
            "SELECT id, label, points FROM rubric_levels WHERE rubric_id = ?1 ORDER BY position",
        )?
        .query_map([&r.id], |x| {
            Ok(Level {
                id: x.get(0)?,
                label: x.get(1)?,
                points: x.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut crits: Vec<Criterion> = conn
        .prepare(
            "SELECT id, title, description, weight, outcome_id FROM rubric_criteria WHERE rubric_id = ?1 ORDER BY position",
        )?
        .query_map([&r.id], |x| {
            Ok(Criterion {
                id: x.get(0)?,
                title: x.get(1)?,
                description: x.get(2)?,
                weight: x.get(3)?,
                outcome_id: x.get(4)?,
                descriptors: Vec::new(),
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut stmt = conn
        .prepare("SELECT text FROM rubric_descriptors WHERE criterion_id = ?1 AND level_id = ?2")?;
    for c in &mut crits {
        for l in &r.levels {
            let t: Option<String> = stmt
                .query_row(params![c.id, l.id], |x| x.get(0))
                .optional()?;
            c.descriptors.push(t.unwrap_or_default());
        }
    }
    r.criteria = crits;
    r.max_points = rubric_max(&r.levels, &r.criteria);
    r.used_in = conn.query_row(
        "SELECT (SELECT count(*) FROM questions WHERE rubric_id = ?1 AND deleted_at IS NULL)
              + (SELECT count(*) FROM assessments WHERE rubric_id = ?1 AND deleted_at IS NULL)",
        [&r.id],
        |x| x.get(0),
    )?;
    Ok(())
}

fn row_to_rubric(x: &rusqlite::Row) -> rusqlite::Result<Rubric> {
    Ok(Rubric {
        id: x.get(0)?,
        course_id: x.get(1)?,
        title: x.get(2)?,
        description: x.get(3)?,
        origin: x.get(4)?,
        updated_at: x.get(5)?,
        levels: Vec::new(),
        criteria: Vec::new(),
        max_points: 0.0,
        used_in: 0,
    })
}

pub fn get_rubric(conn: &Connection, id: &str) -> AppResult<Rubric> {
    let mut r = conn
        .query_row(
            "SELECT id, course_id, title, description, origin, updated_at FROM rubrics WHERE id = ?1",
            [id],
            row_to_rubric,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("rubric".into()))?;
    load_rubric_parts(conn, &mut r)?;
    Ok(r)
}

pub fn list_rubrics(conn: &Connection) -> AppResult<Vec<Rubric>> {
    let mut list: Vec<Rubric> = conn
        .prepare(
            "SELECT r.id, r.course_id, r.title, r.description, r.origin, r.updated_at
             FROM rubrics r LEFT JOIN courses c ON c.id = r.course_id
             WHERE r.deleted_at IS NULL AND (r.course_id IS NULL OR c.deleted_at IS NULL)
             ORDER BY r.title COLLATE NOCASE",
        )?
        .query_map([], row_to_rubric)?
        .collect::<Result<_, _>>()?;
    for r in &mut list {
        load_rubric_parts(conn, r)?;
    }
    Ok(list)
}

// ───────────────────────────── assessments ─────────────────────────────

fn normalize_pool(p: &mut Pool) -> AppResult<()> {
    if p.count == 0 || p.count > 100 {
        return invalid("A pool draws between 1 and 100 questions.");
    }
    p.tags = clean_tags(&p.tags)?;
    p.kinds.retain(|k| QUESTION_KINDS.contains(&k.as_str()));
    p.kinds.dedup();
    p.difficulties
        .retain(|d| DIFFICULTIES.contains(&d.as_str()));
    p.difficulties.dedup();
    Ok(())
}

pub fn normalize_assessment(a: &mut Assessment) -> AppResult<()> {
    a.title = a.title.trim().to_string();
    if a.title.is_empty() {
        return invalid("Give the assessment a title.");
    }
    if !ASSESSMENT_KINDS.contains(&a.kind.as_str()) {
        return invalid("Unknown kind of assessment.");
    }
    a.instructions = a.instructions.trim().to_string();
    if let Some(d) = &a.due_on
        && chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err()
    {
        return invalid("The date must look like 2027-03-15.");
    }
    if let Some(m) = a.duration_minutes
        && !(1..=600).contains(&m)
    {
        return invalid("The duration must be between 1 and 600 minutes.");
    }
    if a.items.len() > 300 {
        return invalid("An assessment can have at most 300 items.");
    }
    let mut ids = HashSet::new();
    let mut fixed = HashSet::new();
    for it in &mut a.items {
        if it.id.trim().is_empty() || !ids.insert(it.id.clone()) {
            return invalid("Each item needs its own id.");
        }
        it.title = it.title.trim().to_string();
        it.body = it.body.trim().to_string();
        if let Some(p) = it.points
            && !(p.is_finite() && p > 0.0 && p <= 1000.0)
        {
            return invalid("Points must be more than 0 and at most 1,000.");
        }
        match it.kind.as_str() {
            "question" => {
                let Some(q) = &it.question_id else {
                    return invalid("Choose a question.");
                };
                if !fixed.insert(q.clone()) {
                    return invalid("The same question is in the assessment twice.");
                }
                it.pool = Pool::default();
            }
            "pool" => {
                it.question_id = None;
                normalize_pool(&mut it.pool)?;
            }
            "section" => {
                it.question_id = None;
                it.points = None;
                it.pool = Pool::default();
                if it.title.is_empty() && it.body.is_empty() {
                    return invalid("A section needs a heading or instructions.");
                }
            }
            other => return invalid(format!("Unknown kind of item: {other}")),
        }
    }
    Ok(())
}

pub fn save_assessment(conn: &mut Connection, mut a: Assessment) -> AppResult<Assessment> {
    if a.id.trim().is_empty() {
        a.id = crate::ai::new_id("as");
    }
    normalize_assessment(&mut a)?;
    let tx = tx(conn)?;
    if !course_live(&tx, &a.course_id)? {
        return invalid("That course no longer exists.");
    }
    let before: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT course_id, deleted_at FROM assessments WHERE id = ?1",
            [&a.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((course, deleted)) = &before {
        if deleted.is_some() {
            return invalid("This assessment is in the Trash. Restore it first.");
        }
        if course != &a.course_id {
            return invalid(
                "An assessment stays in its course. Duplicate it to use it in another one.",
            );
        }
    }
    if let Some(r) = &a.rubric_id {
        match rubric_course(&tx, r)? {
            None => return invalid("That rubric no longer exists."),
            Some(Some(rc)) if rc != a.course_id => {
                return invalid("The rubric belongs to another course.");
            }
            _ => {}
        }
    }
    for it in &a.items {
        if let Some(q) = &it.question_id {
            let course: Option<Option<String>> = tx
                .query_row("SELECT course_id FROM questions WHERE id = ?1", [q], |r| {
                    r.get(0)
                })
                .optional()?;
            match course {
                None => return invalid("A question in this assessment no longer exists."),
                Some(Some(c)) if c != a.course_id => {
                    return invalid("A question belongs to another course.");
                }
                _ => {}
            }
        }
    }
    let ts = now();
    tx.execute(
        "INSERT INTO assessments (id, course_id, title, kind, instructions, due_on, duration_minutes,
                                  shuffle_questions, shuffle_options, rubric_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
         ON CONFLICT(id) DO UPDATE SET title = ?3, kind = ?4, instructions = ?5, due_on = ?6,
           duration_minutes = ?7, shuffle_questions = ?8, shuffle_options = ?9, rubric_id = ?10, updated_at = ?11",
        params![
            a.id,
            a.course_id,
            a.title,
            a.kind,
            a.instructions,
            a.due_on,
            a.duration_minutes,
            a.shuffle_questions,
            a.shuffle_options,
            a.rubric_id,
            ts
        ],
    )?;
    let keep: Vec<&str> = a.items.iter().map(|i| i.id.as_str()).collect();
    tx.execute(
        &format!(
            "DELETE FROM assessment_items WHERE assessment_id = ?1 AND id NOT IN ({})",
            placeholders(keep.len(), 2)
        ),
        rusqlite::params_from_iter(std::iter::once(a.id.as_str()).chain(keep.iter().copied())),
    )?;
    for (i, it) in a.items.iter().enumerate() {
        let n = tx.execute(
            "INSERT INTO assessment_items (id, assessment_id, position, kind, question_id, title, body, pool_json, points)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET position = ?3, kind = ?4, question_id = ?5, title = ?6, body = ?7,
               pool_json = ?8, points = ?9 WHERE assessment_id = ?2",
            params![
                it.id,
                a.id,
                i as i64,
                it.kind,
                it.question_id,
                it.title,
                it.body,
                serde_json::to_string(&it.pool)?,
                it.points
            ],
        )?;
        if n == 0 {
            return invalid("An item id belongs to another assessment.");
        }
    }
    tx.commit()?;
    get_assessment(conn, &a.id)
}

fn row_to_assessment(r: &rusqlite::Row) -> rusqlite::Result<Assessment> {
    Ok(Assessment {
        id: r.get(0)?,
        course_id: r.get(1)?,
        title: r.get(2)?,
        kind: r.get(3)?,
        instructions: r.get(4)?,
        due_on: r.get(5)?,
        duration_minutes: r.get(6)?,
        shuffle_questions: r.get(7)?,
        shuffle_options: r.get(8)?,
        rubric_id: r.get(9)?,
        updated_at: r.get(10)?,
        items: Vec::new(),
        versions: Vec::new(),
    })
}

const ASSESSMENT_COLS: &str =
    "a.id, a.course_id, a.title, a.kind, a.instructions, a.due_on, a.duration_minutes,
     a.shuffle_questions, a.shuffle_options, a.rubric_id, a.updated_at";

pub fn load_items(conn: &Connection, assessment_id: &str) -> AppResult<Vec<Item>> {
    Ok(conn
        .prepare(
            "SELECT id, kind, question_id, title, body, pool_json, points FROM assessment_items
             WHERE assessment_id = ?1 ORDER BY position",
        )?
        .query_map([assessment_id], |r| {
            let pool: String = r.get(5)?;
            Ok(Item {
                id: r.get(0)?,
                kind: r.get(1)?,
                question_id: r.get(2)?,
                title: r.get(3)?,
                body: r.get(4)?,
                pool: serde_json::from_str(&pool).unwrap_or_default(),
                points: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

fn complete(conn: &Connection, a: &mut Assessment) -> AppResult<()> {
    a.items = load_items(conn, &a.id)?;
    a.versions = paper::version_infos(conn, a)?;
    Ok(())
}

pub fn get_assessment(conn: &Connection, id: &str) -> AppResult<Assessment> {
    let mut a = conn
        .query_row(
            &format!("SELECT {ASSESSMENT_COLS} FROM assessments a WHERE a.id = ?1"),
            [id],
            row_to_assessment,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("assessment".into()))?;
    complete(conn, &mut a)?;
    Ok(a)
}

pub fn list_assessments(conn: &Connection) -> AppResult<Vec<Assessment>> {
    let mut list: Vec<Assessment> = conn
        .prepare(&format!(
            "SELECT {ASSESSMENT_COLS} FROM assessments a JOIN courses c ON c.id = a.course_id
             WHERE a.deleted_at IS NULL AND c.deleted_at IS NULL
             ORDER BY a.due_on IS NULL, a.due_on, a.created_at"
        ))?
        .query_map([], row_to_assessment)?
        .collect::<Result<_, _>>()?;
    for a in &mut list {
        complete(conn, a)?;
    }
    Ok(list)
}

// ───────────────────────────── samples ─────────────────────────────

/// A few questions, a rubric and a quiz for the first sample course, so the module has something
/// to show. They belong to that course and go when the sample data is removed. Returns how many
/// questions were added (0 if the course already has questions or there is no sample course).
pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    let course: Option<String> = conn
        .query_row(
            "SELECT id FROM courses WHERE is_sample = 1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(course) = course else {
        return Ok(0);
    };
    let has: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM questions WHERE course_id = ?1)",
        [&course],
        |r| r.get(0),
    )?;
    if has {
        return Ok(0);
    }
    let rubric_id = crate::ai::new_id("rub");
    let level = |id: &str, label: &str, points: f64| Level {
        id: format!("{rubric_id}_{id}"),
        label: label.into(),
        points,
    };
    let crit = |id: &str, title: &str, d: [&str; 4]| Criterion {
        id: format!("{rubric_id}_{id}"),
        title: title.into(),
        description: String::new(),
        weight: 1.0,
        outcome_id: None,
        descriptors: d.iter().map(|s| s.to_string()).collect(),
    };
    save_rubric(
        conn,
        Rubric {
            id: rubric_id.clone(),
            course_id: Some(course.clone()),
            title: "Short written explanation (sample)".into(),
            description: "For answers of a paragraph or two.".into(),
            origin: "template".into(),
            levels: vec![
                level("l4", "Excellent", 4.0),
                level("l3", "Good", 3.0),
                level("l2", "Developing", 2.0),
                level("l1", "Beginning", 1.0),
            ],
            criteria: vec![
                crit(
                    "c1",
                    "Accuracy",
                    [
                        "Every statement is correct and precise.",
                        "Mostly correct, with a minor slip.",
                        "Some errors that affect the meaning.",
                        "Mostly incorrect.",
                    ],
                ),
                crit(
                    "c2",
                    "Use of evidence",
                    [
                        "Supports each point with a relevant example or data.",
                        "Supports most points.",
                        "Evidence is thin or loosely connected.",
                        "No evidence given.",
                    ],
                ),
                crit(
                    "c3",
                    "Clarity",
                    [
                        "Clear, well ordered and uses the right terms.",
                        "Clear on the whole.",
                        "Hard to follow in places.",
                        "Unclear.",
                    ],
                ),
            ],
            max_points: 0.0,
            used_in: 0,
            updated_at: String::new(),
        },
    )?;
    let opt = |text: &str, correct: bool| Choice {
        id: String::new(),
        text: text.into(),
        correct,
        fixed: false,
    };
    let q = |kind: &str,
             stem: &str,
             body: QuestionBody,
             difficulty: &str,
             bloom: &str,
             tags: &[&str]| Question {
        id: crate::ai::new_id("q"),
        course_id: Some(course.clone()),
        kind: kind.into(),
        stem: stem.into(),
        body,
        explanation: String::new(),
        points: if kind == "essay" { 12.0 } else { 1.0 },
        difficulty: difficulty.into(),
        bloom: bloom.into(),
        lesson_id: None,
        rubric_id: (kind == "essay").then(|| rubric_id.clone()),
        source: String::new(),
        origin: "manual".into(),
        tags: tags.iter().map(|t| t.to_string()).collect(),
        outcome_ids: Vec::new(),
        used_in: 0,
        updated_at: String::new(),
    };
    let samples = vec![
        q("single", "Which organelle carries out cellular respiration?", QuestionBody {
            options: vec![opt("Mitochondrion", true), opt("Ribosome", false), opt("Golgi apparatus", false), opt("Lysosome", false)],
            ..Default::default()
        }, "easy", "remember", &["cells", "respiration"]),
        q("single", "During which stage of cellular respiration is most ATP made?", QuestionBody {
            options: vec![opt("Glycolysis", false), opt("Krebs cycle", false), opt("Oxidative phosphorylation", true), opt("Fermentation", false)],
            ..Default::default()
        }, "medium", "understand", &["respiration"]),
        q("multiple", "Which of these are products of photosynthesis?", QuestionBody {
            options: vec![opt("Glucose", true), opt("Oxygen", true), opt("Carbon dioxide", false), opt("Water", false)],
            ..Default::default()
        }, "medium", "remember", &["photosynthesis"]),
        q("true_false", "Plant cells have both chloroplasts and mitochondria.", QuestionBody {
            answer: Some(true),
            ..Default::default()
        }, "easy", "remember", &["cells", "photosynthesis"]),
        q("short", "What molecule carries energy within cells?", QuestionBody {
            answers: vec!["ATP".into(), "adenosine triphosphate".into()],
            lines: 1,
            ..Default::default()
        }, "easy", "remember", &["respiration"]),
        q("numeric", "How many ATP molecules does glycolysis produce in total (before subtracting those it uses)?", QuestionBody {
            value: Some(4.0),
            tolerance: 0.0,
            ..Default::default()
        }, "hard", "remember", &["respiration"]),
        q("matching", "Match each organelle with its function.", QuestionBody {
            pairs: vec![
                Pair { left: "Nucleus".into(), right: "Stores genetic information".into() },
                Pair { left: "Ribosome".into(), right: "Builds proteins".into() },
                Pair { left: "Chloroplast".into(), right: "Captures light energy".into() },
                Pair { left: "Cell membrane".into(), right: "Controls what enters and leaves".into() },
            ],
            ..Default::default()
        }, "medium", "understand", &["cells"]),
        q("essay", "Compare photosynthesis and cellular respiration. Explain how the two processes depend on each other.", QuestionBody {
            lines: 12,
            guidance: "Inputs and outputs of each; where they happen; the cycle of glucose, oxygen and carbon dioxide between them.".into(),
            ..Default::default()
        }, "hard", "analyze", &["photosynthesis", "respiration"]),
    ];
    let n = samples.len();
    let mut ids = Vec::new();
    for s in samples {
        ids.push(save_question(conn, s)?.id);
    }
    let item = |kind: &str, question: Option<&String>, title: &str, pool: Pool| Item {
        id: crate::ai::new_id("it"),
        kind: kind.into(),
        question_id: question.cloned(),
        title: title.into(),
        body: String::new(),
        pool,
        points: None,
    };
    save_assessment(
        conn,
        Assessment {
            id: crate::ai::new_id("as"),
            course_id: course,
            title: "Cells and energy quiz (sample)".into(),
            kind: "quiz".into(),
            instructions: "Answer every question. Calculators are not needed.".into(),
            due_on: None,
            duration_minutes: Some(30),
            shuffle_questions: true,
            shuffle_options: true,
            rubric_id: None,
            items: vec![
                item("section", None, "Part A: Short questions", Pool::default()),
                item("question", ids.first(), "", Pool::default()),
                item(
                    "pool",
                    None,
                    "Two more on respiration",
                    Pool {
                        count: 2,
                        tags: vec!["respiration".into()],
                        kinds: vec!["single".into(), "short".into(), "true_false".into()],
                        ..Pool::default()
                    },
                ),
                item("section", None, "Part B: Written answer", Pool::default()),
                item("question", ids.last(), "", Pool::default()),
            ],
            versions: Vec::new(),
            updated_at: String::new(),
        },
    )?;
    Ok(n)
}
