//! Printable versions of an assessment (A, B, C…): questions drawn from pools and shuffled with a
//! seed, then frozen together with their answer key. A version never changes after it is made;
//! if the assessment or one of its questions changes, the version is marked out of date and the
//! teacher makes it again.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{Assessment, Choice, Item, Question, VersionInfo, get_assessment, list_questions};
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

/// SplitMix64: small, and the same on every computer, so a seed always gives the same paper.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A number in `0..n` (`n` > 0).
    pub fn below(&mut self, n: usize) -> usize {
        ((u128::from(self.next_u64()) * n as u128) >> 64) as usize
    }

    /// Fisher–Yates.
    pub fn shuffle<T>(&mut self, v: &mut [T]) {
        for i in (1..v.len()).rev() {
            let j = self.below(i + 1);
            v.swap(i, j);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperQuestion {
    pub number: u32,
    pub question_id: String,
    /// The question as it was when the version was made (to tell when it has changed since).
    pub question_updated_at: String,
    pub kind: String,
    pub stem: String,
    pub points: f64,
    /// single, multiple: in the order printed (A, B, C…).
    #[serde(default)]
    pub options: Vec<String>,
    /// matching: the numbered column, and the lettered column in the order printed.
    #[serde(default)]
    pub left: Vec<String>,
    #[serde(default)]
    pub right: Vec<String>,
    /// short, essay: answer lines.
    #[serde(default)]
    pub lines: u32,
    #[serde(default)]
    pub unit: String,
    /// The answer as the key shows it: "B", "A, C", "True", "1 C, 2 A", "4 ± 0.5 mol".
    pub key: String,
    #[serde(default)]
    pub guidance: String,
    #[serde(default)]
    pub explanation: String,
    #[serde(default)]
    pub rubric_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperSection {
    pub title: String,
    pub body: String,
    pub questions: Vec<PaperQuestion>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Paper {
    pub label: String,
    pub title: String,
    pub kind: String,
    pub instructions: String,
    pub duration_minutes: Option<i64>,
    pub sections: Vec<PaperSection>,
    pub question_count: u32,
    pub total_points: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub assessment_id: String,
    pub label: String,
    pub created_at: String,
    pub stale: bool,
    pub paper: Paper,
}

/// A, B, … Z, then AA, AB…
pub fn letter(i: usize) -> String {
    let mut n = i;
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (n % 26) as u8) as char);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    s
}

/// Options marked to stay put keep their place; the others are shuffled among themselves.
fn shuffle_unpinned(opts: &mut [Choice], rng: &mut Rng) {
    let free: Vec<usize> = (0..opts.len()).filter(|&i| !opts[i].fixed).collect();
    let mut moved: Vec<Choice> = free.iter().map(|&i| opts[i].clone()).collect();
    rng.shuffle(&mut moved);
    for (k, &i) in free.iter().enumerate() {
        opts[i] = moved[k].clone();
    }
}

fn number_text(v: f64) -> String {
    format!("{v}")
}

fn paper_question(
    q: &Question,
    points: Option<f64>,
    shuffle: bool,
    rng: &mut Rng,
) -> PaperQuestion {
    let b = &q.body;
    let mut pq = PaperQuestion {
        number: 0,
        question_id: q.id.clone(),
        question_updated_at: q.updated_at.clone(),
        kind: q.kind.clone(),
        stem: q.stem.clone(),
        points: points.unwrap_or(q.points),
        options: Vec::new(),
        left: Vec::new(),
        right: Vec::new(),
        lines: b.lines,
        unit: b.unit.clone(),
        key: String::new(),
        guidance: b.guidance.clone(),
        explanation: q.explanation.clone(),
        rubric_id: q.rubric_id.clone(),
    };
    match q.kind.as_str() {
        "single" | "multiple" => {
            let mut opts = b.options.clone();
            if shuffle {
                shuffle_unpinned(&mut opts, rng);
            }
            pq.key = opts
                .iter()
                .enumerate()
                .filter(|(_, o)| o.correct)
                .map(|(i, _)| letter(i))
                .collect::<Vec<_>>()
                .join(", ");
            pq.options = opts.into_iter().map(|o| o.text).collect();
        }
        "true_false" => {
            pq.key = if b.answer == Some(true) {
                "True"
            } else {
                "False"
            }
            .into();
        }
        "short" => pq.key = b.answers.join(" / "),
        "numeric" => {
            let v = b.value.unwrap_or_default();
            let mut k = number_text(v);
            if b.tolerance > 0.0 {
                k.push_str(&format!(" ± {}", number_text(b.tolerance)));
            }
            if !b.unit.is_empty() {
                k.push(' ');
                k.push_str(&b.unit);
            }
            pq.key = k;
        }
        "matching" => {
            let n = b.pairs.len();
            // The lettered column is always mixed, or the answers would line up.
            let mut order: Vec<usize> = (0..n).collect();
            rng.shuffle(&mut order);
            if n > 1 && order.iter().enumerate().all(|(i, &o)| i == o) {
                order.rotate_left(1);
            }
            pq.left = b.pairs.iter().map(|p| p.left.clone()).collect();
            pq.right = order.iter().map(|&i| b.pairs[i].right.clone()).collect();
            pq.key = (0..n)
                .map(|i| {
                    let at = order.iter().position(|&o| o == i).unwrap_or(0);
                    format!("{} {}", i + 1, letter(at))
                })
                .collect::<Vec<_>>()
                .join(", ");
        }
        _ => {}
    }
    pq
}

fn matches_pool(q: &Question, course: &str, item: &Item) -> bool {
    let p = &item.pool;
    let course_ok = match &q.course_id {
        Some(c) => c == course,
        None => p.include_shared,
    };
    course_ok
        && (p.kinds.is_empty() || p.kinds.contains(&q.kind))
        && (p.difficulties.is_empty() || p.difficulties.contains(&q.difficulty))
        && (p.tags.is_empty()
            || p.tags
                .iter()
                .any(|t| q.tags.iter().any(|x| x.eq_ignore_ascii_case(t))))
}

fn pool_label(item: &Item, n: usize) -> String {
    if item.title.is_empty() {
        format!("pool {n}")
    } else {
        format!("\"{}\"", item.title)
    }
}

/// Draw, shuffle and number the questions of `a` with `seed`.
pub fn build(conn: &Connection, a: &Assessment, label: &str, seed: u64) -> AppResult<Paper> {
    let mut rng = Rng::new(seed);
    let bank = list_questions(conn)?;
    let mut used: HashSet<String> = a
        .items
        .iter()
        .filter_map(|i| i.question_id.clone())
        .collect();
    let mut sections = vec![PaperSection::default()];
    let mut pools = 0;
    for it in &a.items {
        match it.kind.as_str() {
            "section" => sections.push(PaperSection {
                title: it.title.clone(),
                body: it.body.clone(),
                questions: Vec::new(),
            }),
            "question" => {
                let id = it.question_id.as_deref().unwrap_or_default();
                let Some(q) = bank.iter().find(|q| q.id == id) else {
                    return invalid(
                        "A question of this assessment is in the Trash. Restore it or take it out first.",
                    );
                };
                let pq = paper_question(q, it.points, a.shuffle_options, &mut rng);
                sections.last_mut().expect("a section").questions.push(pq);
            }
            "pool" => {
                pools += 1;
                let mut candidates: Vec<&Question> = bank
                    .iter()
                    .filter(|q| !used.contains(&q.id) && matches_pool(q, &a.course_id, it))
                    .collect();
                candidates.sort_by(|x, y| x.id.cmp(&y.id));
                let want = it.pool.count as usize;
                if candidates.len() < want {
                    return Err(AppError::Validation(format!(
                        "The {} needs {want} {} but only {} in the bank {} (questions already in this assessment do not count).",
                        pool_label(it, pools),
                        if want == 1 { "question" } else { "questions" },
                        candidates.len(),
                        if candidates.len() == 1 {
                            "matches"
                        } else {
                            "match"
                        },
                    )));
                }
                for i in 0..want {
                    let j = i + rng.below(candidates.len() - i);
                    candidates.swap(i, j);
                }
                for q in candidates.into_iter().take(want) {
                    used.insert(q.id.clone());
                    let pq = paper_question(q, it.points, a.shuffle_options, &mut rng);
                    sections.last_mut().expect("a section").questions.push(pq);
                }
            }
            _ => {}
        }
    }
    if a.shuffle_questions {
        for s in &mut sections {
            rng.shuffle(&mut s.questions);
        }
    }
    sections.retain(|s| !(s.questions.is_empty() && s.title.is_empty() && s.body.is_empty()));
    let mut n = 0;
    let mut total = 0.0;
    for s in &mut sections {
        for q in &mut s.questions {
            n += 1;
            q.number = n;
            total += q.points;
        }
    }
    if n == 0 {
        return invalid("Add at least one question or pool first.");
    }
    Ok(Paper {
        label: label.into(),
        title: a.title.clone(),
        kind: a.kind.clone(),
        instructions: a.instructions.clone(),
        duration_minutes: a.duration_minutes,
        sections,
        question_count: n,
        total_points: total,
    })
}

/// What a version depends on, apart from its questions' own content (the due date does not
/// count: it is not part of the paper).
pub fn source_hash(a: &Assessment) -> String {
    #[derive(Serialize)]
    struct Source<'a> {
        title: &'a str,
        kind: &'a str,
        instructions: &'a str,
        duration: Option<i64>,
        shuffle_questions: bool,
        shuffle_options: bool,
        items: &'a [Item],
    }
    let json = serde_json::to_vec(&Source {
        title: &a.title,
        kind: &a.kind,
        instructions: &a.instructions,
        duration: a.duration_minutes,
        shuffle_questions: a.shuffle_questions,
        shuffle_options: a.shuffle_options,
        items: &a.items,
    })
    .unwrap_or_default();
    Sha256::digest(json)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Whether a paper's questions are still as they were (none edited, none in the Trash).
fn questions_unchanged(conn: &Connection, paper: &Paper) -> AppResult<bool> {
    let mut stmt =
        conn.prepare("SELECT updated_at FROM questions WHERE id = ?1 AND deleted_at IS NULL")?;
    for q in paper.sections.iter().flat_map(|s| &s.questions) {
        let now: Option<String> = stmt.query_row([&q.question_id], |r| r.get(0)).optional()?;
        if now.as_deref() != Some(q.question_updated_at.as_str()) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// A stored version as read from the table.
struct Row {
    id: String,
    assessment_id: String,
    label: String,
    created_at: String,
    paper: Paper,
    hash: String,
}

const ROW_COLS: &str = "id, assessment_id, label, created_at, paper_json, source_hash";

fn to_row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    let json: String = r.get(4)?;
    let paper = serde_json::from_str(&json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(Row {
        id: r.get(0)?,
        assessment_id: r.get(1)?,
        label: r.get(2)?,
        created_at: r.get(3)?,
        paper,
        hash: r.get(5)?,
    })
}

pub fn version_infos(conn: &Connection, a: &Assessment) -> AppResult<Vec<VersionInfo>> {
    let hash = source_hash(a);
    let rows: Vec<Row> = conn
        .prepare(&format!(
            "SELECT {ROW_COLS} FROM assessment_versions WHERE assessment_id = ?1 ORDER BY length(label), label"
        ))?
        .query_map([&a.id], to_row)?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for row in rows {
        let stale = row.hash != hash || !questions_unchanged(conn, &row.paper)?;
        out.push(VersionInfo {
            id: row.id,
            label: row.label,
            created_at: row.created_at,
            questions: row.paper.question_count,
            total_points: row.paper.total_points,
            stale,
        });
    }
    Ok(out)
}

pub fn get_version(conn: &Connection, id: &str) -> AppResult<Version> {
    let row = conn
        .query_row(
            &format!("SELECT {ROW_COLS} FROM assessment_versions WHERE id = ?1"),
            [id],
            to_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("version".into()))?;
    let a = get_assessment(conn, &row.assessment_id)?;
    let stale = row.hash != source_hash(&a) || !questions_unchanged(conn, &row.paper)?;
    Ok(Version {
        id: row.id,
        assessment_id: row.assessment_id,
        label: row.label,
        created_at: row.created_at,
        stale,
        paper: row.paper,
    })
}

fn random_seed() -> u64 {
    let mut buf = [0u8; 8];
    if getrandom::fill(&mut buf).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        return nanos as u64;
    }
    u64::from_le_bytes(buf)
}

/// Make `count` new versions (after removing the existing ones when `replace`). Each gets the
/// next free letter and its own seed. Nothing is saved if any version cannot be made.
pub fn generate(
    conn: &mut Connection,
    assessment_id: &str,
    count: u32,
    replace: bool,
) -> AppResult<Assessment> {
    if count == 0 || count > 26 {
        return invalid("Make between 1 and 26 versions at a time.");
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let a = get_assessment(&tx, assessment_id)?;
    let deleted: bool = tx.query_row(
        "SELECT deleted_at IS NOT NULL FROM assessments WHERE id = ?1",
        [assessment_id],
        |r| r.get(0),
    )?;
    if deleted {
        return invalid("This assessment is in the Trash.");
    }
    if replace {
        tx.execute(
            "DELETE FROM assessment_versions WHERE assessment_id = ?1",
            [assessment_id],
        )?;
    }
    let taken: HashSet<String> = tx
        .prepare("SELECT label FROM assessment_versions WHERE assessment_id = ?1")?
        .query_map([assessment_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    if taken.len() + count as usize > 26 {
        return invalid("An assessment can have at most 26 versions. Remove some first.");
    }
    let hash = source_hash(&a);
    let ts = now();
    let mut made = 0;
    let mut i = 0;
    while made < count {
        let label = letter(i);
        i += 1;
        if taken.contains(&label) {
            continue;
        }
        let seed = random_seed();
        let paper = build(&tx, &a, &label, seed)?;
        tx.execute(
            "INSERT INTO assessment_versions (id, assessment_id, label, seed, paper_json, source_hash, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                crate::ai::new_id("ver"),
                assessment_id,
                label,
                seed as i64,
                serde_json::to_string(&paper)?,
                hash,
                ts
            ],
        )?;
        made += 1;
    }
    tx.commit()?;
    get_assessment(conn, assessment_id)
}

pub fn delete_version(conn: &Connection, id: &str) -> AppResult<()> {
    let n = conn.execute("DELETE FROM assessment_versions WHERE id = ?1", [id])?;
    if n == 0 {
        return Err(AppError::NotFound("version".into()));
    }
    Ok(())
}
