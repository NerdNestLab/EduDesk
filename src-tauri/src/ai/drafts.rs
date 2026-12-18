//! AI drafts for the Assessments module (Milestone 8): questions written from a lesson or from
//! library pages, and rubrics for an assessment. Both are analyses (see `analysis.rs`): the reply
//! is checked and stored, and nothing enters the question bank or a rubric until the teacher
//! ticks it and adds it.
//!
//! Each drafted question goes through the same checks as a question saved by hand
//! (`assessments::normalize_question`), so a multiple-choice question with two correct options or
//! a matching question with one pair is flagged instead of added. Questions written from library
//! pages carry a quotation that EduDesk looks for on the page named, as in Research → Lesson.

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Deserializer, Serialize};

use super::analysis::{AnalysisSpec, SourceUsed};
use super::sources::{self, Check};
use super::{DataClass, Fragment};
use crate::assessments::{self, Choice, Pair, Question, QuestionBody};
use crate::error::{AppError, AppResult};

// ── lenient numbers and booleans (models write "4", "true", 1) ──

fn lenient_opt_f64<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    })
}

fn lenient_f64<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    Ok(lenient_opt_f64(d)?.filter(|v| v.is_finite()).unwrap_or(0.0))
}

fn lenient_opt_bool<'de, D: Deserializer<'de>>(d: D) -> Result<Option<bool>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::Bool(b) => Some(b),
        serde_json::Value::Number(n) => n.as_f64().map(|v| v != 0.0),
        serde_json::Value::String(s) => match s.trim().to_lowercase().as_str() {
            "true" | "yes" | "t" | "1" => Some(true),
            "false" | "no" | "f" | "0" => Some(false),
            _ => None,
        },
        _ => None,
    })
}

fn lenient_bool<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(lenient_opt_bool(d)?.unwrap_or(false))
}

// ── questions ──

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftOption {
    pub text: String,
    #[serde(default, deserialize_with = "lenient_bool")]
    pub correct: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftQuestion {
    pub kind: String,
    pub stem: String,
    pub options: Vec<DraftOption>,
    #[serde(default, deserialize_with = "lenient_opt_bool")]
    pub answer: Option<bool>,
    pub answers: Vec<String>,
    #[serde(default, deserialize_with = "lenient_opt_f64")]
    pub value: Option<f64>,
    #[serde(default, deserialize_with = "lenient_f64")]
    pub tolerance: f64,
    pub unit: String,
    pub pairs: Vec<Pair>,
    pub guidance: String,
    pub explanation: String,
    pub difficulty: String,
    pub bloom: String,
    pub quote: String,
    pub page: String,
    /// EduDesk's check of the quotation (questions from library pages only).
    pub check: Option<Check>,
    /// What EduDesk found wrong with the question; empty when it can be added as it is.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct QuestionsResult {
    pub questions: Vec<DraftQuestion>,
}

fn kind_of(raw: &str) -> String {
    let k = raw.trim().to_lowercase().replace([' ', '-', '/'], "_");
    match k.as_str() {
        "single" | "multiple_choice" | "mcq" | "choice" | "single_choice" => "single",
        "multiple" | "multiple_answer" | "multiple_answers" | "multi" | "multiple_select"
        | "select_all" => "multiple",
        "true_false" | "truefalse" | "tf" | "boolean" => "true_false",
        "short" | "short_answer" | "fill_in" | "fill_in_the_blank" | "cloze" => "short",
        "numeric" | "number" | "numerical" | "calculation" => "numeric",
        "matching" | "match" => "matching",
        "essay" | "long" | "long_answer" | "open" | "extended_response" => "essay",
        _ => return k,
    }
    .into()
}

impl DraftQuestion {
    /// The question it would become, before EduDesk's checks.
    pub fn to_question(&self) -> Question {
        Question {
            id: String::new(),
            course_id: None,
            kind: self.kind.clone(),
            stem: self.stem.clone(),
            body: QuestionBody {
                options: self
                    .options
                    .iter()
                    .map(|o| Choice {
                        id: String::new(),
                        text: o.text.clone(),
                        correct: o.correct,
                        fixed: false,
                    })
                    .collect(),
                answer: self.answer,
                answers: self.answers.clone(),
                case_sensitive: false,
                value: self.value,
                tolerance: self.tolerance,
                unit: self.unit.clone(),
                pairs: self.pairs.clone(),
                lines: 0,
                guidance: self.guidance.clone(),
            },
            explanation: self.explanation.clone(),
            points: if self.kind == "essay" { 10.0 } else { 1.0 },
            difficulty: self.difficulty.clone(),
            bloom: self.bloom.clone(),
            lesson_id: None,
            rubric_id: None,
            source: String::new(),
            origin: "ai".into(),
            tags: Vec::new(),
            outcome_ids: Vec::new(),
            used_in: 0,
            updated_at: String::new(),
        }
    }
}

pub fn check_questions(
    mut r: QuestionsResult,
    source: Option<(&[(u32, String)], &SourceUsed)>,
) -> QuestionsResult {
    r.questions.retain(|q| !q.stem.trim().is_empty());
    r.questions.truncate(50);
    for q in &mut r.questions {
        q.kind = kind_of(&q.kind);
        q.difficulty = q.difficulty.trim().to_lowercase();
        if !assessments::DIFFICULTIES.contains(&q.difficulty.as_str()) {
            q.difficulty = "medium".into();
        }
        q.bloom = q.bloom.trim().to_lowercase();
        if !assessments::BLOOM.contains(&q.bloom.as_str()) {
            q.bloom = String::new();
        }
        q.problems.clear();
        let mut as_question = q.to_question();
        match assessments::normalize_question(&mut as_question) {
            Ok(()) => {}
            Err(AppError::Validation(m)) => q.problems.push(m),
            Err(e) => q.problems.push(e.to_string()),
        }
        q.check = None;
        if let Some((pages, used)) = source {
            if q.quote.trim().is_empty() {
                q.problems
                    .push("No quotation from the pages backs this question.".into());
            } else {
                q.check = Some(sources::check_quote(
                    pages,
                    &used.page_kind,
                    used.offset,
                    &q.quote,
                    &q.page,
                ));
            }
        }
    }
    r
}

/// Questions that should not be added as they are (a problem, or a quotation not confirmed).
pub fn questions_unverified(r: &QuestionsResult) -> u32 {
    r.questions
        .iter()
        .filter(|q| !q.problems.is_empty() || q.check.as_ref().is_some_and(|c| !c.verified()))
        .count() as u32
}

// ── rubrics ──

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftLevel {
    pub label: String,
    #[serde(default, deserialize_with = "lenient_f64")]
    pub points: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftCriterion {
    pub title: String,
    pub description: String,
    /// The outcome it assesses, as the model wrote it (matched to the course's outcomes in the window).
    pub outcome: String,
    pub descriptors: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RubricResult {
    pub title: String,
    pub description: String,
    pub levels: Vec<DraftLevel>,
    pub criteria: Vec<DraftCriterion>,
    pub problems: Vec<String>,
}

/// Levels from best to weakest, a descriptor for every level of every criterion.
pub fn check_rubric(mut r: RubricResult) -> RubricResult {
    r.problems.clear();
    r.title = r.title.trim().to_string();
    let mut levels: Vec<(usize, DraftLevel)> = r
        .levels
        .into_iter()
        .enumerate()
        .map(|(i, mut l)| {
            l.label = l.label.trim().to_string();
            (i, l)
        })
        .filter(|(_, l)| !l.label.is_empty())
        .take(8)
        .collect();
    levels.sort_by(|a, b| b.1.points.total_cmp(&a.1.points).then(a.0.cmp(&b.0)));
    if levels.len() < 2 {
        r.problems
            .push("The draft has fewer than two levels.".into());
    }
    let mut seen = std::collections::HashSet::new();
    if levels
        .iter()
        .any(|(_, l)| !seen.insert(l.label.to_lowercase()))
    {
        r.problems.push("Two levels have the same name.".into());
    }
    r.criteria.retain(|c| !c.title.trim().is_empty());
    r.criteria.truncate(20);
    let mut missing = false;
    for c in &mut r.criteria {
        c.title = c.title.trim().to_string();
        c.description = c.description.trim().to_string();
        c.outcome = c.outcome.trim().to_string();
        let old = std::mem::take(&mut c.descriptors);
        c.descriptors = levels
            .iter()
            .map(|(i, _)| {
                old.get(*i)
                    .map(|d| d.trim().to_string())
                    .unwrap_or_default()
            })
            .collect();
        missing |= old.len() != levels.len() || c.descriptors.iter().any(String::is_empty);
    }
    if missing {
        r.problems
            .push("Some cells have no description; fill them in before saving.".into());
    }
    if r.criteria.is_empty() {
        r.problems.push("The draft has no criteria.".into());
    }
    r.levels = levels.into_iter().map(|(_, l)| l).collect();
    r
}

// ── context and instructions ──

/// The assessment a rubric is for: its title, kind, instructions and its written questions.
pub fn assessment_fragment(conn: &Connection, spec: &AnalysisSpec) -> AppResult<Option<Fragment>> {
    let Some(id) = spec.assessment_id.as_deref() else {
        return Ok(None);
    };
    let row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT title, kind, instructions FROM assessments WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((title, kind, instructions)) = row else {
        return Ok(None);
    };
    let mut text = format!("Assessment: {title}\nKind: {kind}");
    if !instructions.trim().is_empty() {
        text.push_str(&format!(
            "\nInstructions to students: {}",
            instructions.trim()
        ));
    }
    let written: Vec<String> = conn
        .prepare(
            "SELECT q.stem FROM assessment_items i JOIN questions q ON q.id = i.question_id
             WHERE i.assessment_id = ?1 AND q.kind = 'essay' AND q.deleted_at IS NULL ORDER BY i.position LIMIT 10",
        )?
        .query_map([id], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .collect();
    if !written.is_empty() {
        text.push_str("\nWritten questions:\n");
        text.push_str(
            &written
                .iter()
                .map(|s| format!("- {s}"))
                .collect::<Vec<_>>()
                .join("\n"),
        );
    }
    Ok(Some(Fragment {
        class: DataClass::AssessmentMeta,
        label: format!("Assessment: {title}"),
        source: format!("assessment:{id}"),
        text,
    }))
}

pub fn instructions(spec: &AnalysisSpec, json_rules: &str) -> String {
    match spec.kind.as_str() {
        "questions" => {
            let source = if spec.resource_id.is_some() {
                "The source text is given between [Page N] markers. Every question must test something stated on those pages. For each question, copy a short quotation (8 to 40 words) exactly as it appears in the text that contains the answer, and give the page number from the nearest [Page N] marker before it. Never invent a quotation or a page."
            } else {
                "Write the questions from the lesson given as context: its objectives and its content. Do not test anything the lesson does not cover. Leave quote and page empty."
            };
            format!(
                "\nOutput format: EduDesk analysis (questions).\n\
                 You are writing assessment questions for the teacher's question bank. The teacher will review every question before using it. {source}\n\
                 Kinds: single (one correct option), multiple (one or more correct options), true_false, short (a word or phrase; list every acceptable answer), numeric (a number with an optional margin and unit), matching (pairs), essay (a written answer; give guidance on what a good answer includes).\n\
                 Write clear stems for the course level. Wrong options must be plausible and clearly wrong; avoid \"all of the above\", negatives and trick wording. Give each question a short explanation of the answer.{json_rules}\n\
                 Schema:\n\
                 {{\"questions\": [{{\"kind\": \"single|multiple|true_false|short|numeric|matching|essay\", \"stem\": \"...\", \"options\": [{{\"text\": \"...\", \"correct\": true}}], \"answer\": true, \"answers\": [\"...\"], \"value\": 4.2, \"tolerance\": 0.1, \"unit\": \"\", \"pairs\": [{{\"left\": \"...\", \"right\": \"...\"}}], \"guidance\": \"\", \"explanation\": \"...\", \"difficulty\": \"easy|medium|hard\", \"bloom\": \"remember|understand|apply|analyze|evaluate|create\", \"quote\": \"\", \"page\": \"\"}}]}}\n\
                 Fill only the fields the kind uses. Follow the teacher's message for how many questions of each kind; without one, write 8 questions of mixed kinds and difficulty."
            )
        }
        "rubric" => format!(
            "\nOutput format: EduDesk analysis (rubric).\n\
             You are drafting an analytic rubric the teacher will review and edit. Criteria are what is judged (one idea each, no overlaps); levels are the columns from best to weakest with points. Each cell describes observable qualities of work at that level, in parallel wording across the row, without vague words like \"good\" or \"poor\" alone. Where the course has learning outcomes, name the one a criterion assesses (its code, or its text).{json_rules}\n\
             Schema:\n\
             {{\"title\": \"...\", \"description\": \"one sentence on what the rubric is for\", \"levels\": [{{\"label\": \"Excellent\", \"points\": 4}}], \"criteria\": [{{\"title\": \"...\", \"description\": \"...\", \"outcome\": \"\", \"descriptors\": [\"one per level, in the order of levels\"]}}]}}\n\
             Use 4 levels and 3 to 6 criteria unless the teacher asks otherwise."
        ),
        _ => String::new(),
    }
}
