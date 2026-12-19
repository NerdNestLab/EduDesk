//! Tauri commands for substitute packets. Moving one to the Trash goes through the shared
//! `trash_*` commands (kind `substitute_packet`). Packets are teaching material; only the class
//! lists come from student records, so only `substitute_roster_info` and an export with class
//! lists are refused while the privacy lock is on.

use tauri::AppHandle;

use super::{
    InfoSection, NewPacket, Packet, PacketMeta, PacketPatch, RosterInfo, RosterOptions,
    SubstituteInfo,
};
use crate::commands::{Exported, St, ask_save_path, file_name, write_replacing};
use crate::error::{AppError, AppResult, invalid};
use crate::students::commands::unlocked;

#[tauri::command]
pub async fn substitute_info_get(state: St<'_>) -> AppResult<SubstituteInfo> {
    state.with_conn(|c| super::get_info(c))
}

#[tauri::command]
pub async fn substitute_info_save(
    state: St<'_>,
    sections: Vec<InfoSection>,
    base_updated_at: String,
) -> AppResult<SubstituteInfo> {
    state.with_write(|c| super::save_info(c, sections, &base_updated_at))
}

#[tauri::command]
pub async fn substitute_packets_list(state: St<'_>) -> AppResult<Vec<PacketMeta>> {
    state.with_conn(|c| super::list(c))
}

#[tauri::command]
pub async fn substitute_packet_get(state: St<'_>, id: String) -> AppResult<Packet> {
    state.with_conn(|c| super::get(c, &id))
}

#[tauri::command]
pub async fn substitute_packet_create(state: St<'_>, packet: NewPacket) -> AppResult<Packet> {
    state.with_write(|c| super::create(c, packet))
}

#[tauri::command]
pub async fn substitute_packet_save(
    state: St<'_>,
    id: String,
    base_revision: i64,
    patch: PacketPatch,
) -> AppResult<Packet> {
    state.with_write(|c| super::save(c, &id, base_revision, patch))
}

#[tauri::command]
pub async fn substitute_packet_duplicate(
    state: St<'_>,
    id: String,
    date: String,
) -> AppResult<Packet> {
    state.with_write(|c| super::duplicate(c, &id, &date))
}

#[tauri::command]
pub async fn substitute_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::add_samples)
}

/// Student counts and grouping names per course, for the class-list options. No names.
#[tauri::command]
pub async fn substitute_roster_info(
    state: St<'_>,
    course_ids: Vec<String>,
) -> AppResult<Vec<RosterInfo>> {
    unlocked(&state)?;
    state.with_conn(|c| super::roster_info(c, &course_ids))
}

/// Render the packet as Word or PDF and ask where to save it. Student names in the window's
/// document are hidden first; the class lists in `roster` are then added from the database.
/// `None` when the dialog was cancelled.
#[tauri::command]
pub async fn substitute_export(
    app: AppHandle,
    state: St<'_>,
    document: crate::export::Document,
    roster: RosterOptions,
    format: String,
    default_name: String,
) -> AppResult<Option<Exported>> {
    if !roster.courses.is_empty() {
        unlocked(&state)?;
    }
    let (filter, ext) = match format.as_str() {
        "docx" => ("Word document", "docx"),
        "pdf" => ("PDF", "pdf"),
        _ => return invalid("Unknown export format."),
    };
    let document = state.with_conn(|c| super::prepare_export(c, document, &roster))?;
    let bytes = tauri::async_runtime::spawn_blocking(move || match ext {
        "docx" => crate::export::to_docx(&document),
        _ => crate::export::to_pdf(&document),
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("export failed: {e}")))??;
    let Some(path) = ask_save_path(&app, &default_name, filter, ext).await? else {
        return Ok(None);
    };
    write_replacing(&path, &bytes)?;
    state
        .exported
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .push(path.clone());
    Ok(Some(Exported {
        name: file_name(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}
