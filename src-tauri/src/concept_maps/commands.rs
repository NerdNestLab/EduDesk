//! Tauri commands for concept maps. Moving one to the Trash goes through the shared `trash_*`
//! commands (kind `concept_map`). Maps are teaching material, not student records.

use tauri::AppHandle;

use super::{MapFull, MapInput, MapMeta};
use crate::commands::{Exported, St, ask_save_path, file_name, write_replacing};
use crate::error::{AppError, AppResult, invalid};
use crate::export::Paper;

#[tauri::command]
pub async fn concept_maps_list(
    state: St<'_>,
    course_id: Option<String>,
) -> AppResult<Vec<MapMeta>> {
    state.with_conn(|c| super::list(c, course_id.as_deref()))
}

#[tauri::command]
pub async fn concept_map_get(state: St<'_>, id: String) -> AppResult<MapFull> {
    state.with_conn(|c| super::get(c, &id))
}

#[tauri::command]
pub async fn concept_map_create(state: St<'_>, map: MapInput) -> AppResult<MapFull> {
    state.with_write(|c| super::create(c, map))
}

#[tauri::command]
pub async fn concept_map_save(
    state: St<'_>,
    id: String,
    base_revision: i64,
    map: MapInput,
) -> AppResult<MapFull> {
    state.with_write(|c| super::save(c, &id, base_revision, map))
}

#[tauri::command]
pub async fn concept_map_duplicate(state: St<'_>, id: String) -> AppResult<MapFull> {
    state.with_write(|c| super::duplicate(c, &id))
}

#[tauri::command]
pub async fn concept_maps_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::add_samples)
}

/// What to export: the window draws the map, so `svg` is the drawing and, for PNG, `png` holds
/// the image it rendered from it.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapExport {
    format: String,
    title: String,
    svg: String,
    #[serde(default)]
    png: Option<Vec<u8>>,
    #[serde(default)]
    paper: Option<Paper>,
    default_name: String,
}

/// Save the map as an SVG or PNG picture or a PDF. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn concept_map_export(
    app: AppHandle,
    state: St<'_>,
    export: MapExport,
) -> AppResult<Option<Exported>> {
    let MapExport {
        format,
        title,
        svg,
        png,
        paper,
        default_name,
    } = export;
    let (filter, ext, bytes) = match format.as_str() {
        "svg" => {
            if !svg.trim_start().starts_with("<svg") {
                return invalid("the drawing is not an SVG picture");
            }
            ("SVG picture", "svg", svg.into_bytes())
        }
        "png" => {
            let Some(png) = png else {
                return invalid("no PNG picture was given");
            };
            if !png.starts_with(b"\x89PNG\r\n\x1a\n") || png.len() > 50_000_000 {
                return invalid("the picture is not a PNG image");
            }
            ("PNG picture", "png", png)
        }
        "pdf" => {
            let paper = paper.unwrap_or_default();
            let bytes =
                tauri::async_runtime::spawn_blocking(move || super::pdf(&title, &svg, paper))
                    .await
                    .map_err(|e| AppError::Unavailable(format!("export failed: {e}")))??;
            ("PDF", "pdf", bytes)
        }
        _ => return invalid("Unknown export format."),
    };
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
