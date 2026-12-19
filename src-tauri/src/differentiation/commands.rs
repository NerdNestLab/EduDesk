//! Tauri commands for lesson adaptations. Moving one to the Trash goes through the shared
//! `trash_*` commands (kind `adaptation`). Adaptations are teaching material, not student
//! records, so the privacy lock does not apply.

use super::{Adaptation, AdaptationMeta, AdaptationPatch, NewAdaptation};
use crate::commands::St;
use crate::error::AppResult;

#[tauri::command]
pub async fn adaptations_list(
    state: St<'_>,
    course_id: Option<String>,
    lesson_id: Option<String>,
) -> AppResult<Vec<AdaptationMeta>> {
    state.with_conn(|c| super::list(c, course_id.as_deref(), lesson_id.as_deref()))
}

#[tauri::command]
pub async fn adaptation_get(state: St<'_>, id: String) -> AppResult<Adaptation> {
    state.with_conn(|c| super::get(c, &id))
}

#[tauri::command]
pub async fn adaptation_create(state: St<'_>, adaptation: NewAdaptation) -> AppResult<Adaptation> {
    state.with_write(|c| super::create(c, adaptation))
}

#[tauri::command]
pub async fn adaptation_save(
    state: St<'_>,
    id: String,
    base_revision: i64,
    patch: AdaptationPatch,
) -> AppResult<Adaptation> {
    state.with_write(|c| super::save(c, &id, base_revision, patch))
}

#[tauri::command]
pub async fn adaptations_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::add_samples)
}
