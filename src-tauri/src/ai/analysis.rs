//! AI modules (Milestone 6): Research-to-Lesson, Textbook-to-Curriculum and the Lesson Reviewer.
//!
//! An analysis is an ordinary gateway run (same policy gate, redactor, payload preview, router
//! and usage log) whose reply is JSON. EduDesk then checks it against the source: every quotation
//! must be on the page it names, every page range must be inside the pages that were sent, and
//! every key concept must occur on its pages. The checked result is stored as an analysis; nothing
//! in it reaches a course or a lesson until the teacher applies it.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::drafts;
use super::redact::rehydrate;
use super::sources::{self, Check};
use super::{AiError, DataClass, Fragment, new_id};
use crate::db::now;
use crate::error::{AppError, AppResult};

/// At most this much source text goes into one request (about 50,000 tokens).
pub const MAX_SOURCE_CHARS: usize = 200_000;

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisSpec {
    /// `paper`, `textbook` or `review`.
    pub kind: String,
    #[serde(default)]
    pub resource_id: Option<String>,
    #[serde(default)]
    pub lesson_id: Option<String>,
    /// The course the result is meant for (its level guides the wording).
    #[serde(default)]
    pub course_id: Option<String>,
    /// Physical pages (or parts) to send, inclusive. Default: all.
    #[serde(default)]
    pub from_page: Option<u32>,
    #[serde(default)]
    pub to_page: Option<u32>,
    /// Paper: `lesson`, `journal_club` or `case_study`. Differentiate: the level
    /// (`support`, `extension`, `language` or `custom`).
    #[serde(default)]
    pub mode: Option<String>,
    /// Rubric: the assessment it is for.
    #[serde(default)]
    pub assessment_id: Option<String>,
}

pub fn task_for(kind: &str) -> Option<&'static str> {
    match kind {
        "paper" => Some("research.summarize"),
        "textbook" => Some("textbook.extract"),
        "review" => Some("lesson.review"),
        "questions" => Some("questions.generate"),
        "rubric" => Some("rubric.generate"),
        "differentiate" => Some("differentiate"),
        _ => None,
    }
}

/// The source as it was sent: which pages, and how they are named.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceUsed {
    pub title: String,
    pub page_kind: String,
    pub offset: i64,
    pub from: u32,
    pub to: u32,
    /// "pp. 817–829", "parts 1–4".
    pub label: String,
}

fn range_label(kind: &str, from: u32, to: u32, offset: i64) -> String {
    let a = sources::label(kind, from, offset);
    let b = sources::label(kind, to, offset);
    match (kind, from == to) {
        ("parts", true) => a,
        ("parts", false) => format!("parts {from}–{to}"),
        (_, true) => format!("p. {a}"),
        _ => format!("pp. {a}–{b}"),
    }
}

/// Which pages of the resource to use, checked against what the file holds.
fn source_used(
    conn: &Connection,
    spec: &AnalysisSpec,
) -> AppResult<Result<(SourceUsed, String), AiError>> {
    let Some(rid) = spec.resource_id.as_deref() else {
        return Ok(Err(AiError::BadRequest(
            "Choose a library item to work from.".into(),
        )));
    };
    let blob = match sources::blob_of(conn, rid) {
        Ok(b) => b,
        Err(AppError::Validation(m)) => return Ok(Err(AiError::BadRequest(m))),
        Err(e) => return Err(e),
    };
    if !blob.split {
        return Ok(Err(AiError::BadRequest(
            "EduDesk has not read this file's pages yet. Open it in the module again.".into(),
        )));
    }
    let info = sources::info(conn, rid)?;
    if info.page_kind == "none" || info.page_count == 0 {
        return Ok(Err(AiError::BadRequest(
            "EduDesk found no text in this file. A scanned PDF needs text recognition (OCR) first."
                .into(),
        )));
    }
    let from = spec.from_page.unwrap_or(1).max(1);
    let to = spec.to_page.unwrap_or(info.page_count).min(info.page_count);
    if from > to {
        return Ok(Err(AiError::BadRequest(format!(
            "Pick pages between 1 and {} (the file's own numbering).",
            info.page_count
        ))));
    }
    Ok(Ok((
        SourceUsed {
            title: info.title.clone(),
            page_kind: info.page_kind.clone(),
            offset: info.offset,
            from,
            to,
            label: range_label(&info.page_kind, from, to, info.offset),
        },
        blob.sha256,
    )))
}

/// The resource's citation, as a short line, when it has one.
fn citation_line(conn: &Connection, resource_id: &str) -> AppResult<Option<String>> {
    let csl: Option<String> = conn
        .query_row(
            "SELECT csl_json FROM resources WHERE id = ?1",
            [resource_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let Some(v) = csl.and_then(|c| serde_json::from_str::<serde_json::Value>(&c).ok()) else {
        return Ok(None);
    };
    let s = |k: &str| {
        v.get(k)
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let authors: Vec<String> = v
        .get("author")
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    p.get("family")
                        .or_else(|| p.get("literal"))
                        .and_then(|x| x.as_str())
                        .map(String::from)
                })
                .take(6)
                .collect()
        })
        .unwrap_or_default();
    let year = v
        .pointer("/issued/date-parts/0/0")
        .map(|y| y.to_string())
        .unwrap_or_default();
    let mut line = authors.join(", ");
    if !year.is_empty() {
        line.push_str(&format!(" ({year})"));
    }
    for k in ["title", "container-title"] {
        let t = s(k);
        if !t.is_empty() {
            line.push_str(&format!(". {t}"));
        }
    }
    let doi = s("DOI");
    if !doi.is_empty() {
        line.push_str(&format!(". https://doi.org/{doi}"));
    }
    let line = line.trim_start_matches(". ").trim().to_string();
    Ok((!line.is_empty()).then_some(line))
}

/// Fragments for an analysis request: the pages (with their labels), and the citation.
pub fn fragments(
    conn: &Connection,
    spec: &AnalysisSpec,
    task: &str,
) -> AppResult<Result<Vec<Fragment>, AiError>> {
    if task_for(&spec.kind) != Some(task) {
        return Ok(Err(AiError::BadRequest(
            "This analysis does not belong to that task.".into(),
        )));
    }
    if spec.kind == "differentiate" {
        return Ok(if spec.lesson_id.is_none() {
            Err(AiError::BadRequest("Choose a lesson to adapt.".into()))
        } else if !super::differentiate::valid_level(spec.mode.as_deref()) {
            Err(AiError::BadRequest(
                "Choose who the adaptation is for.".into(),
            ))
        } else {
            Ok(Vec::new())
        });
    }
    if spec.kind == "review" {
        return Ok(if spec.lesson_id.is_some() {
            Ok(Vec::new())
        } else {
            Err(AiError::BadRequest("Choose a lesson to review.".into()))
        });
    }
    if spec.kind == "rubric" {
        return Ok(Ok(drafts::assessment_fragment(conn, spec)?
            .into_iter()
            .collect()));
    }
    // Questions from a lesson: the lesson context is added by the request itself.
    if spec.kind == "questions" && spec.resource_id.is_none() {
        return Ok(if spec.lesson_id.is_some() {
            Ok(Vec::new())
        } else {
            Err(AiError::BadRequest(
                "Choose a lesson or a library item to write questions from.".into(),
            ))
        });
    }
    let (used, sha) = match source_used(conn, spec)? {
        Ok(x) => x,
        Err(e) => return Ok(Err(e)),
    };
    let pages = sources::pages(conn, &sha, used.from, used.to)?;
    let marker = if used.page_kind == "parts" {
        "Part"
    } else {
        "Page"
    };
    let mut text = String::new();
    for (p, t) in &pages {
        let label = if used.page_kind == "parts" {
            p.to_string()
        } else {
            sources::label(&used.page_kind, *p, used.offset)
        };
        text.push_str(&format!("[{marker} {label}]\n{}\n", t.trim()));
    }
    let chars = text.chars().count();
    if chars > MAX_SOURCE_CHARS {
        let per_page = chars / pages.len().max(1);
        let fit = (MAX_SOURCE_CHARS / per_page.max(1)).max(1);
        return Ok(Err(AiError::BadRequest(format!(
            "These pages hold about {} characters, more than one request can take. Pick about {fit} pages or fewer.",
            group(chars)
        ))));
    }
    let mut out = vec![Fragment {
        class: DataClass::ResourceText,
        label: format!("{}, {}", used.title, used.label),
        source: format!("resource:{}", spec.resource_id.as_deref().unwrap_or("")),
        text,
    }];
    if let Some(line) = citation_line(conn, spec.resource_id.as_deref().unwrap_or(""))? {
        out.push(Fragment {
            class: DataClass::Citations,
            label: "Citation".into(),
            source: "citation".into(),
            text: line,
        });
    }
    Ok(Ok(out))
}

fn group(n: usize) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

const JSON_RULES: &str = "\nReply with one JSON object only: no Markdown fences, no text before or after it. Use plain text inside strings (no Markdown).";

/// Instructions added to the system prompt for an analysis.
pub fn instructions(spec: &AnalysisSpec) -> String {
    match spec.kind.as_str() {
        "paper" => {
            let mode = match spec.mode.as_deref() {
                Some("journal_club") => {
                    "a journal-club session: the sections guide a discussion of the paper (introduction = how to open it, content = what to cover, activities = discussion tasks, assessment = how to check understanding)"
                }
                Some("case_study") => {
                    "a case study built on the paper: content tells the case, activities are the case questions, assessment checks the reasoning"
                }
                _ => "a lesson based on the paper",
            };
            format!(
                "\nOutput format: EduDesk analysis (paper).\n\
                 You are turning a research paper into {mode}. The paper's text is given between [Page N] markers; N is the page number to cite.\n\
                 Keep two things apart: what the authors report (findings, each backed by a quotation) and your own explanation for students (labelled as yours).\n\
                 For each finding, copy a short quotation (8 to 40 words) exactly as it appears in the text, and give the page number from the nearest [Page N] marker before it. Never paraphrase inside a quotation, never join sentences from different places, never invent a page. If you cannot find a quotation for something, leave it out.\n\
                 Do not add references the paper does not contain.{JSON_RULES}\n\
                 Schema:\n\
                 {{\"title\": \"short lesson title\",\n \"summary\": \"two or three sentences on what the paper is about\",\n \"findings\": [{{\"kind\": \"question|methods|results|conclusion|limitation\", \"text\": \"the point in one sentence\", \"quote\": \"exact words from the paper\", \"page\": \"817\"}}],\n \"explanation\": \"your plain-language explanation for the course level\",\n \"objectives\": [\"measurable learning objective\"],\n \"sections\": {{\"introduction\": \"...\", \"content\": \"...\", \"activities\": \"...\", \"assessment\": \"...\", \"homework\": \"...\"}},\n \"discussionQuestions\": [\"...\"]}}\n\
                 Give 4 to 10 findings (at least one each for question, methods, results and conclusion when the paper has them), 3 to 5 objectives and 3 to 6 discussion questions."
            )
        }
        "textbook" => format!(
            "\nOutput format: EduDesk analysis (textbook).\n\
             You are proposing how to teach these textbook pages as units and class sessions. The text is given between [Page N] (or [Part N]) markers; N is the page to cite.\n\
             Follow the book's own chapters and headings where it has them. Every page range must use the numbers from the markers and stay within the pages given. Key concepts must be terms that actually appear on those pages, written as in the book.{JSON_RULES}\n\
             Schema:\n\
             {{\"units\": [{{\"title\": \"...\", \"pages\": \"112-140\", \"summary\": \"one sentence\", \"concepts\": [\"term from the book\"], \"lessons\": [{{\"title\": \"...\", \"pages\": \"112-118\", \"objectives\": [\"measurable objective\"]}}]}}]}}\n\
             Give 2 to 6 key concepts per unit, lessons of one class session each, and 2 or 3 objectives per lesson."
        ),
        "review" => format!(
            "\nOutput format: EduDesk analysis (review).\n\
             You are reviewing a lesson plan for the teacher. Be constructive and specific; recommend, never rewrite the whole lesson. Judge: objective measurability and Bloom's levels, alignment of objectives, activities and assessment, timing against the lesson length, engagement and variety, and differentiation.{JSON_RULES}\n\
             Schema:\n\
             {{\"summary\": \"two sentences\",\n \"strengths\": [\"...\"],\n \"checks\": [{{\"area\": \"objectives|alignment|timing|engagement|assessment|differentiation\", \"rating\": \"good|improve|missing\", \"comment\": \"what you see\", \"suggestion\": \"one concrete change, or empty\"}}],\n \"objectives\": [{{\"text\": \"the objective exactly as the lesson has it\", \"measurable\": true, \"bloom\": \"remember|understand|apply|analyze|evaluate|create\", \"rewrite\": \"a better wording, or empty when it is fine\"}}]}}\n\
             Give one check per area and one entry per objective of the lesson."
        ),
        "questions" | "rubric" => drafts::instructions(spec, JSON_RULES),
        "differentiate" => {
            super::differentiate::instructions(spec.mode.as_deref().unwrap_or(""), JSON_RULES)
        }
        _ => String::new(),
    }
}

// ── Results ──────────────────────────────────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Finding {
    pub kind: String,
    pub text: String,
    pub quote: String,
    pub page: String,
    /// EduDesk's check of the quotation (not from the model).
    pub check: Option<Check>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PaperResult {
    pub title: String,
    pub summary: String,
    pub findings: Vec<Finding>,
    pub explanation: String,
    pub objectives: Vec<String>,
    pub sections: BTreeMap<String, String>,
    pub discussion_questions: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConceptCheck {
    pub term: String,
    /// The term occurs on the unit's pages.
    pub found: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProposedLesson {
    pub title: String,
    pub pages: String,
    pub objectives: Vec<String>,
    /// `ok`, `outside` (not within the pages sent) or `missing`.
    pub page_status: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProposedUnit {
    pub title: String,
    pub pages: String,
    pub summary: String,
    pub concepts: Vec<String>,
    pub concept_checks: Vec<ConceptCheck>,
    pub lessons: Vec<ProposedLesson>,
    pub page_status: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TextbookResult {
    pub units: Vec<ProposedUnit>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewCheck {
    pub area: String,
    pub rating: String,
    pub comment: String,
    pub suggestion: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ObjectiveReview {
    pub text: String,
    pub measurable: bool,
    pub bloom: String,
    pub rewrite: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewResult {
    pub summary: String,
    pub strengths: Vec<String>,
    pub checks: Vec<ReviewCheck>,
    pub objectives: Vec<ObjectiveReview>,
}

/// The JSON object in a reply, tolerating Markdown fences and a sentence around it.
pub fn parse_reply(text: &str) -> Option<serde_json::Value> {
    let t = text.trim();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(t) {
        return v.is_object().then_some(v);
    }
    let start = t.find('{')?;
    let end = t.rfind('}')?;
    (end > start)
        .then(|| serde_json::from_str::<serde_json::Value>(&t[start..=end]).ok())
        .flatten()
        .filter(|v| v.is_object())
}

/// Put the real names back into every string of the reply.
fn rehydrate_all(v: &mut serde_json::Value, map: &BTreeMap<String, String>) {
    match v {
        serde_json::Value::String(s) => *s = rehydrate(s, map),
        serde_json::Value::Array(a) => a.iter_mut().for_each(|x| rehydrate_all(x, map)),
        serde_json::Value::Object(o) => o.values_mut().for_each(|x| rehydrate_all(x, map)),
        _ => {}
    }
}

fn clean_list(v: Vec<String>, max: usize) -> Vec<String> {
    v.into_iter()
        .map(|s| {
            s.trim()
                .trim_start_matches(['-', '•', '*'])
                .trim()
                .to_string()
        })
        .filter(|s| !s.is_empty())
        .take(max)
        .collect()
}

const FINDING_KINDS: [&str; 5] = ["question", "methods", "results", "conclusion", "limitation"];
const SECTION_KEYS: [&str; 5] = [
    "introduction",
    "content",
    "activities",
    "assessment",
    "homework",
];
const AREAS: [&str; 6] = [
    "objectives",
    "alignment",
    "timing",
    "engagement",
    "assessment",
    "differentiation",
];
const BLOOM: [&str; 6] = [
    "remember",
    "understand",
    "apply",
    "analyze",
    "evaluate",
    "create",
];

pub fn check_paper(mut r: PaperResult, pages: &[(u32, String)], used: &SourceUsed) -> PaperResult {
    r.findings.truncate(20);
    for f in &mut r.findings {
        f.kind = f.kind.trim().to_lowercase();
        if !FINDING_KINDS.contains(&f.kind.as_str()) {
            f.kind = "results".into();
        }
        f.check = Some(sources::check_quote(
            pages,
            &used.page_kind,
            used.offset,
            &f.quote,
            &f.page,
        ));
    }
    r.findings
        .retain(|f| !f.text.trim().is_empty() || !f.quote.trim().is_empty());
    r.objectives = clean_list(r.objectives, 12);
    r.discussion_questions = clean_list(r.discussion_questions, 12);
    r.sections
        .retain(|k, v| SECTION_KEYS.contains(&k.as_str()) && !v.trim().is_empty());
    r
}

fn page_status(range: &str, used: &SourceUsed) -> (String, Option<(u32, u32)>) {
    if range.trim().is_empty() {
        return ("missing".into(), None);
    }
    match sources::range_of(&used.page_kind, range, used.offset) {
        Some((a, b)) if a >= used.from && b <= used.to => ("ok".into(), Some((a, b))),
        _ => ("outside".into(), None),
    }
}

pub fn check_textbook(
    mut r: TextbookResult,
    pages: &[(u32, String)],
    used: &SourceUsed,
) -> TextbookResult {
    r.units.truncate(30);
    r.units.retain(|u| !u.title.trim().is_empty());
    for u in &mut r.units {
        let (status, range) = page_status(&u.pages, used);
        u.page_status = status;
        let (a, b) = range.unwrap_or((used.from, used.to));
        u.concepts = clean_list(std::mem::take(&mut u.concepts), 12);
        u.concept_checks = u
            .concepts
            .iter()
            .map(|t| ConceptCheck {
                term: t.clone(),
                found: sources::term_in(pages, a, b, t),
            })
            .collect();
        u.lessons.truncate(30);
        u.lessons.retain(|l| !l.title.trim().is_empty());
        for l in &mut u.lessons {
            l.page_status = page_status(&l.pages, used).0;
            l.objectives = clean_list(std::mem::take(&mut l.objectives), 8);
        }
    }
    r
}

pub fn check_review(mut r: ReviewResult) -> ReviewResult {
    r.strengths = clean_list(r.strengths, 8);
    r.checks
        .retain(|c| AREAS.contains(&c.area.trim().to_lowercase().as_str()));
    for c in &mut r.checks {
        c.area = c.area.trim().to_lowercase();
        c.rating = match c.rating.trim().to_lowercase().as_str() {
            "good" => "good".into(),
            "missing" => "missing".into(),
            _ => "improve".into(),
        };
    }
    for o in &mut r.objectives {
        o.bloom = o.bloom.trim().to_lowercase();
        if !BLOOM.contains(&o.bloom.as_str()) {
            o.bloom = String::new();
        }
        o.rewrite = o.rewrite.trim().to_string();
        if o.rewrite.eq_ignore_ascii_case(o.text.trim()) {
            o.rewrite.clear();
        }
    }
    r.objectives.truncate(20);
    r
}

/// Parse, check and store a finished reply. Returns the analysis id.
pub fn finish(
    conn: &Connection,
    run_id: &str,
    spec: &AnalysisSpec,
    reply: &str,
    placeholders: &BTreeMap<String, String>,
) -> AppResult<Result<String, AiError>> {
    let Some(mut value) = parse_reply(reply) else {
        return Ok(Err(AiError::Provider(
            "The reply was not in the form EduDesk asked for, so nothing was saved. Try again, or choose a more capable model."
                .into(),
        )));
    };
    rehydrate_all(&mut value, placeholders);
    let bad = || {
        AiError::Provider(
            "The reply was missing parts EduDesk needs, so nothing was saved. Try again, or choose a more capable model."
                .into(),
        )
    };
    let (content, title, used) = match spec.kind.as_str() {
        "paper" | "textbook" => {
            let (used, sha) = match source_used(conn, spec)? {
                Ok(x) => x,
                Err(e) => return Ok(Err(e)),
            };
            let pages = sources::pages(conn, &sha, used.from, used.to)?;
            if spec.kind == "paper" {
                let r = match serde_json::from_value::<PaperResult>(value) {
                    Ok(r) => check_paper(r, &pages, &used),
                    Err(_) => return Ok(Err(bad())),
                };
                if r.findings.is_empty() && r.objectives.is_empty() {
                    return Ok(Err(bad()));
                }
                let title = if r.title.trim().is_empty() {
                    used.title.clone()
                } else {
                    r.title.trim().to_string()
                };
                (serde_json::to_value(r)?, title, Some(used))
            } else {
                let r = match serde_json::from_value::<TextbookResult>(value) {
                    Ok(r) => check_textbook(r, &pages, &used),
                    Err(_) => return Ok(Err(bad())),
                };
                if r.units.is_empty() {
                    return Ok(Err(bad()));
                }
                (serde_json::to_value(r)?, used.title.clone(), Some(used))
            }
        }
        "review" => {
            let r = match serde_json::from_value::<ReviewResult>(value) {
                Ok(r) => check_review(r),
                Err(_) => return Ok(Err(bad())),
            };
            if r.checks.is_empty() && r.summary.trim().is_empty() {
                return Ok(Err(bad()));
            }
            let title: String = conn
                .query_row(
                    "SELECT title FROM curriculum_nodes WHERE id = ?1",
                    [spec.lesson_id.as_deref().unwrap_or("")],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or_default();
            (serde_json::to_value(r)?, title, None)
        }
        "questions" => {
            let parsed = match serde_json::from_value::<drafts::QuestionsResult>(value) {
                Ok(r) => r,
                Err(_) => return Ok(Err(bad())),
            };
            let (r, title, used) = if spec.resource_id.is_some() {
                let (used, sha) = match source_used(conn, spec)? {
                    Ok(x) => x,
                    Err(e) => return Ok(Err(e)),
                };
                let pages = sources::pages(conn, &sha, used.from, used.to)?;
                let r = drafts::check_questions(parsed, Some((&pages, &used)));
                let title = format!("{}, {}", used.title, used.label);
                (r, title, Some(used))
            } else {
                let title: String = conn
                    .query_row(
                        "SELECT title FROM curriculum_nodes WHERE id = ?1",
                        [spec.lesson_id.as_deref().unwrap_or("")],
                        |r| r.get(0),
                    )
                    .optional()?
                    .unwrap_or_default();
                (drafts::check_questions(parsed, None), title, None)
            };
            if r.questions.is_empty() {
                return Ok(Err(bad()));
            }
            (serde_json::to_value(r)?, title, used)
        }
        "rubric" => {
            let r = match serde_json::from_value::<drafts::RubricResult>(value) {
                Ok(r) => drafts::check_rubric(r),
                Err(_) => return Ok(Err(bad())),
            };
            if r.criteria.is_empty() || r.levels.is_empty() {
                return Ok(Err(bad()));
            }
            let title = if r.title.is_empty() {
                "Rubric".to_string()
            } else {
                r.title.clone()
            };
            (serde_json::to_value(r)?, title, None)
        }
        "differentiate" => {
            let lesson_id = spec.lesson_id.as_deref().unwrap_or("");
            let r = match serde_json::from_value::<super::differentiate::DifferentiateResult>(value)
            {
                Ok(r) => super::differentiate::check(conn, lesson_id, r)?,
                Err(_) => return Ok(Err(bad())),
            };
            if r.objectives.is_empty() && r.timeline.is_empty() && r.sections.is_empty() {
                return Ok(Err(bad()));
            }
            let lesson: String = conn
                .query_row(
                    "SELECT title FROM curriculum_nodes WHERE id = ?1",
                    [lesson_id],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or_default();
            let title = if r.title.is_empty() {
                lesson
            } else {
                format!("{} ({lesson})", r.title)
            };
            (serde_json::to_value(r)?, title, None)
        }
        _ => {
            return Ok(Err(AiError::BadRequest("Unknown kind of analysis.".into())));
        }
    };
    let options = serde_json::json!({ "mode": spec.mode, "source": used, "assessmentId": spec.assessment_id });
    let id = new_id("ana");
    let ts = now();
    conn.execute(
        "INSERT INTO ai_analyses (id, kind, run_id, resource_id, lesson_id, course_id, title, options_json, content_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            spec.kind,
            run_id,
            spec.resource_id,
            spec.lesson_id,
            spec.course_id,
            title,
            options.to_string(),
            content.to_string(),
            ts
        ],
    )?;
    Ok(Ok(id))
}

// ── Stored analyses ──────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub id: String,
    pub kind: String,
    pub resource_id: Option<String>,
    pub lesson_id: Option<String>,
    pub course_id: Option<String>,
    pub title: String,
    pub mode: Option<String>,
    pub source: Option<SourceUsed>,
    pub content: serde_json::Value,
    pub status: String,
    pub created_at: String,
    /// Quotations or concepts that EduDesk could not confirm in the source.
    pub unverified: u32,
}

fn unverified(kind: &str, content: &serde_json::Value) -> u32 {
    match kind {
        "paper" => serde_json::from_value::<PaperResult>(content.clone())
            .map(|r| {
                r.findings
                    .iter()
                    .filter(|f| f.check.as_ref().is_none_or(|c| !c.verified()))
                    .count() as u32
            })
            .unwrap_or(0),
        "textbook" => serde_json::from_value::<TextbookResult>(content.clone())
            .map(|r| {
                r.units
                    .iter()
                    .map(|u| {
                        u.concept_checks.iter().filter(|c| !c.found).count()
                            + usize::from(u.page_status != "ok")
                            + u.lessons.iter().filter(|l| l.page_status != "ok").count()
                    })
                    .sum::<usize>() as u32
            })
            .unwrap_or(0),
        "questions" => serde_json::from_value::<drafts::QuestionsResult>(content.clone())
            .map(|r| drafts::questions_unverified(&r))
            .unwrap_or(0),
        "rubric" => serde_json::from_value::<drafts::RubricResult>(content.clone())
            .map(|r| r.problems.len() as u32)
            .unwrap_or(0),
        "differentiate" => {
            serde_json::from_value::<super::differentiate::DifferentiateResult>(content.clone())
                .map(|r| r.problems.len() as u32)
                .unwrap_or(0)
        }
        _ => 0,
    }
}

fn row_to_analysis(r: &rusqlite::Row<'_>) -> rusqlite::Result<Analysis> {
    let kind: String = r.get(1)?;
    let options: String = r.get(6)?;
    let content: String = r.get(7)?;
    let options: serde_json::Value = serde_json::from_str(&options).unwrap_or_default();
    let content: serde_json::Value = serde_json::from_str(&content).unwrap_or_default();
    Ok(Analysis {
        unverified: unverified(&kind, &content),
        id: r.get(0)?,
        kind,
        resource_id: r.get(2)?,
        lesson_id: r.get(3)?,
        course_id: r.get(4)?,
        title: r.get(5)?,
        mode: options
            .get("mode")
            .and_then(|m| m.as_str())
            .map(String::from),
        source: options
            .get("source")
            .and_then(|s| serde_json::from_value(s.clone()).ok()),
        content,
        status: r.get(8)?,
        created_at: r.get(9)?,
    })
}

const COLS: &str = "id, kind, resource_id, lesson_id, course_id, title, options_json, content_json, status, created_at";

/// Analyses of one resource or lesson (or all of one kind), newest first, without discarded ones.
pub fn list(
    conn: &Connection,
    kind: &str,
    resource_id: Option<&str>,
    lesson_id: Option<&str>,
) -> AppResult<Vec<Analysis>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLS} FROM ai_analyses WHERE kind = ?1 AND status <> 'discarded'
           AND (?2 IS NULL OR resource_id = ?2) AND (?3 IS NULL OR lesson_id = ?3)
         ORDER BY created_at DESC LIMIT 50"
    ))?;
    let rows = stmt.query_map(params![kind, resource_id, lesson_id], row_to_analysis)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Analysis> {
    conn.query_row(
        &format!("SELECT {COLS} FROM ai_analyses WHERE id = ?1"),
        [id],
        row_to_analysis,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound("analysis".into()))
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    if !["ready", "applied", "discarded"].contains(&status) {
        return Err(AppError::Validation("Unknown status.".into()));
    }
    let n = conn.execute(
        "UPDATE ai_analyses SET status = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, status, now()],
    )?;
    if n == 0 {
        return Err(AppError::NotFound("analysis".into()));
    }
    Ok(())
}
