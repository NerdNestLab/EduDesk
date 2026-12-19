//! Tauri commands for the question bank, rubrics and assessments. Moving items to the Trash
//! goes through the shared `trash_*` commands (kinds `question`, `rubric`, `assessment`).

use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use super::paper::{self, Version};
use super::{Assessment, Question, Rubric};
use crate::error::AppResult;
use crate::state::AppState;

type St<'a> = State<'a, Arc<AppState>>;

/// Everything the module's screens need, in one read.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bank {
    pub questions: Vec<Question>,
    pub rubrics: Vec<Rubric>,
    pub assessments: Vec<Assessment>,
}

#[tauri::command]
pub async fn assessments_bank(state: St<'_>) -> AppResult<Bank> {
    state.with_conn(|c| {
        Ok(Bank {
            questions: super::list_questions(c)?,
            rubrics: super::list_rubrics(c)?,
            assessments: super::list_assessments(c)?,
        })
    })
}

#[tauri::command]
pub async fn question_save(state: St<'_>, question: Question) -> AppResult<Question> {
    state.with_write(|c| super::save_question(c, question))
}

/// Add many questions at once (a GIFT file, or AI drafts the teacher ticked). Returns the new ids.
#[tauri::command]
pub async fn questions_import(
    state: St<'_>,
    course_id: Option<String>,
    origin: String,
    questions: Vec<Question>,
) -> AppResult<Vec<String>> {
    state.with_write(|c| super::import_questions(c, course_id, &origin, questions))
}

#[tauri::command]
pub async fn rubric_save(state: St<'_>, rubric: Rubric) -> AppResult<Rubric> {
    state.with_write(|c| super::save_rubric(c, rubric))
}

#[tauri::command]
pub async fn assessment_save(state: St<'_>, assessment: Assessment) -> AppResult<Assessment> {
    state.with_write(|c| super::save_assessment(c, assessment))
}

#[tauri::command]
pub async fn assessment_versions_make(
    state: St<'_>,
    assessment_id: String,
    count: u32,
    replace: bool,
) -> AppResult<Assessment> {
    state.with_write(|c| paper::generate(c, &assessment_id, count, replace))
}

#[tauri::command]
pub async fn assessment_version(state: St<'_>, id: String) -> AppResult<Version> {
    state.with_conn(|c| paper::get_version(c, &id))
}

#[tauri::command]
pub async fn assessment_version_delete(state: St<'_>, id: String) -> AppResult<()> {
    state.with_write(|c| paper::delete_version(c, &id))
}

#[tauri::command]
pub async fn assessments_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::add_samples)
}
