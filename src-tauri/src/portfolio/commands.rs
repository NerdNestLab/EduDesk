//! Tauri commands for the Teaching Portfolio. Entries go to the Trash through the shared `trash_*`
//! commands (kind `portfolio_entry`). The portfolio document is exported with the general
//! `export_document` command, with student names hidden.

use std::sync::atomic::Ordering;

use super::{Entry, EntryInput, Profile, ProfileRecord, TeachingRecord};
use crate::commands::St;
use crate::error::AppResult;

#[tauri::command]
pub async fn portfolio_profile_get(state: St<'_>) -> AppResult<ProfileRecord> {
    state.with_conn(|c| super::get_profile(c))
}

#[tauri::command]
pub async fn portfolio_profile_save(
    state: St<'_>,
    profile: Profile,
    base_updated_at: String,
) -> AppResult<ProfileRecord> {
    state.with_write(|c| super::save_profile(c, profile, &base_updated_at))
}

#[tauri::command]
pub async fn portfolio_entries_list(state: St<'_>) -> AppResult<Vec<Entry>> {
    state.with_conn(|c| super::list(c))
}

#[tauri::command]
pub async fn portfolio_entry_create(state: St<'_>, entry: EntryInput) -> AppResult<Entry> {
    state.with_write(|c| super::create(c, entry))
}

#[tauri::command]
pub async fn portfolio_entry_save(
    state: St<'_>,
    id: String,
    base_revision: i64,
    entry: EntryInput,
) -> AppResult<Entry> {
    state.with_write(|c| super::save(c, &id, base_revision, entry))
}

#[tauri::command]
pub async fn portfolio_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::add_samples)
}

/// The teaching record for a period. Class sizes are counted only while student records are
/// unlocked; the record never holds a name.
#[tauri::command]
pub async fn portfolio_teaching_record(
    state: St<'_>,
    from: String,
    to: String,
) -> AppResult<TeachingRecord> {
    let unlocked = !state.locked.load(Ordering::SeqCst);
    state.with_conn(|c| super::teaching_record(c, &from, &to, unlocked))
}
