//! Tauri commands for the Auto-Planner's settings and the Outcome Mapper. Moving a framework to
//! the Trash goes through the shared `trash_*` commands (kind `framework`). None of this is
//! student data, so the privacy lock does not apply.

use super::{
    FrameworkFull, FrameworkInput, FrameworkMeta, OutcomeAssessed, OutcomeLink, PlannerSettings,
};
use crate::commands::St;
use crate::error::AppResult;

#[tauri::command]
pub async fn planner_settings_get(state: St<'_>, course_id: String) -> AppResult<PlannerSettings> {
    state.with_conn(|c| super::planner_get(c, &course_id))
}

#[tauri::command]
pub async fn planner_settings_save(
    state: St<'_>,
    course_id: String,
    settings: PlannerSettings,
) -> AppResult<PlannerSettings> {
    state.with_write(|c| super::planner_save(c, &course_id, settings))
}

#[tauri::command]
pub async fn frameworks_list(state: St<'_>) -> AppResult<Vec<FrameworkMeta>> {
    state.with_conn(|c| super::frameworks_list(c))
}

#[tauri::command]
pub async fn framework_get(state: St<'_>, id: String) -> AppResult<FrameworkFull> {
    state.with_conn(|c| super::framework_get(c, &id))
}

#[tauri::command]
pub async fn framework_create(
    state: St<'_>,
    framework: FrameworkInput,
) -> AppResult<FrameworkFull> {
    state.with_write(|c| super::framework_create(c, framework))
}

#[tauri::command]
pub async fn framework_save(
    state: St<'_>,
    id: String,
    base_updated_at: String,
    framework: FrameworkInput,
) -> AppResult<FrameworkFull> {
    state.with_write(|c| super::framework_save(c, &id, &base_updated_at, framework))
}

#[tauri::command]
pub async fn framework_add_sample(state: St<'_>) -> AppResult<FrameworkFull> {
    state.with_write(super::framework_add_sample)
}

#[tauri::command]
pub async fn outcome_links(state: St<'_>, course_id: String) -> AppResult<Vec<OutcomeLink>> {
    state.with_conn(|c| super::links_for_course(c, &course_id))
}

#[tauri::command]
pub async fn outcome_links_set(
    state: St<'_>,
    outcome_id: String,
    standard_ids: Vec<String>,
) -> AppResult<()> {
    state.with_write(|c| super::links_set(c, &outcome_id, &standard_ids))
}

#[tauri::command]
pub async fn outcomes_assessed(
    state: St<'_>,
    course_id: String,
) -> AppResult<Vec<OutcomeAssessed>> {
    state.with_conn(|c| super::assessed_for_course(c, &course_id))
}
