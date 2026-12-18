//! Tauri commands for documents and presentations. Moving a document to the Trash goes through
//! the shared `trash_*` commands (kind `document`). Documents are not student records, so they
//! do not need the privacy lock; exports can still hide student names (on by default).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use super::pdf::{PdfMode, PdfOptions};
use super::pptx_read::{self, ReportItem};
use super::{Changes, DocumentFull, DocumentMeta, NewDocument, Saved, StoredImage, VersionInfo};
use crate::commands::{Exported, St, ask_save_path, blocking, file_name, write_replacing};
use crate::error::{AppError, AppResult, invalid};
use crate::export::Paper;
use crate::state::AppState;

#[tauri::command]
pub async fn documents_list(state: St<'_>) -> AppResult<Vec<DocumentMeta>> {
    state.with_conn(|c| super::list(c))
}

#[tauri::command]
pub async fn document_get(state: St<'_>, id: String) -> AppResult<DocumentFull> {
    state.with_conn(|c| super::get(c, &id))
}

#[tauri::command]
pub async fn document_create(state: St<'_>, document: NewDocument) -> AppResult<DocumentFull> {
    state.with_write(|c| super::create(c, document))
}

#[tauri::command]
pub async fn document_save(
    state: St<'_>,
    id: String,
    base_revision: i64,
    changes: Changes,
) -> AppResult<Saved> {
    state.with_write(|c| super::save(c, &id, base_revision, changes))
}

#[tauri::command]
pub async fn document_duplicate(state: St<'_>, id: String) -> AppResult<DocumentFull> {
    state.with_write(|c| super::duplicate(c, &id))
}

#[tauri::command]
pub async fn document_versions(state: St<'_>, id: String) -> AppResult<Vec<VersionInfo>> {
    state.with_conn(|c| super::versions(c, &id))
}

#[tauri::command]
pub async fn document_version_save(
    state: St<'_>,
    id: String,
    label: String,
) -> AppResult<VersionInfo> {
    state.with_write(|c| super::save_version(c, &id, &label))
}

#[tauri::command]
pub async fn document_version_restore(
    state: St<'_>,
    id: String,
    version_id: String,
) -> AppResult<DocumentFull> {
    state.with_write(|c| super::restore_version(c, &id, &version_id))
}

#[tauri::command]
pub async fn document_version_delete(
    state: St<'_>,
    id: String,
    version_id: String,
) -> AppResult<()> {
    state.with_write(|c| super::delete_version(c, &id, &version_id))
}

#[tauri::command]
pub async fn documents_add_samples(state: St<'_>) -> AppResult<usize> {
    state.with_write(super::samples::add_samples)
}

// ───────────────────────────── pictures ─────────────────────────────

async fn pick_file(
    app: &AppHandle,
    filter_name: &str,
    extensions: &[&str],
) -> AppResult<Option<PathBuf>> {
    use tauri_plugin_dialog::DialogExt;
    let (app, filter_name) = (app.clone(), filter_name.to_owned());
    let exts: Vec<String> = extensions.iter().map(|e| (*e).to_owned()).collect();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
        app.dialog()
            .file()
            .add_filter(&filter_name, &refs)
            .blocking_pick_file()
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("file dialog failed: {e}")))?;
    match picked {
        None => Ok(None),
        Some(p) => p
            .into_path()
            .map(Some)
            .map_err(|e| AppError::Unavailable(format!("unsupported file location: {e}"))),
    }
}

fn read_capped(path: &std::path::Path, limit: usize, too_big: &str) -> AppResult<Vec<u8>> {
    if std::fs::metadata(path)?.len() > limit as u64 {
        return invalid(too_big);
    }
    Ok(std::fs::read(path)?)
}

/// Ask for a picture file and store it. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn document_image_pick(app: AppHandle, state: St<'_>) -> AppResult<Option<StoredImage>> {
    let Some(path) = pick_file(&app, "Pictures", &["png", "jpg", "jpeg", "gif"]).await? else {
        return Ok(None);
    };
    blocking(&state, move |st| {
        let bytes = read_capped(
            &path,
            super::MAX_IMAGE_BYTES,
            "Pictures can be at most 20 MB.",
        )?;
        st.with_write(|c| super::add_image(c, &st.paths.data_dir, &bytes))
            .map(Some)
    })
    .await
}

/// Store a pasted or dropped picture.
#[tauri::command]
pub async fn document_image_add(state: St<'_>, bytes: Vec<u8>) -> AppResult<StoredImage> {
    blocking(&state, move |st| {
        st.with_write(|c| super::add_image(c, &st.paths.data_dir, &bytes))
    })
    .await
}

/// Use a picture already in the resource library.
#[tauri::command]
pub async fn document_image_from_resource(
    state: St<'_>,
    resource_id: String,
) -> AppResult<StoredImage> {
    blocking(&state, move |st| {
        let (path, _) =
            st.with_conn(|c| crate::library::resource_file(c, &st.paths.data_dir, &resource_id))?;
        let bytes = read_capped(
            &path,
            super::MAX_IMAGE_BYTES,
            "Pictures can be at most 20 MB.",
        )?;
        st.with_write(|c| super::add_image(c, &st.paths.data_dir, &bytes))
    })
    .await
}

// ───────────────────────────── import ─────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub document: DocumentFull,
    pub report: Vec<ReportItem>,
}

/// Ask for a .pptx file and import it as a new presentation. The original is kept in the file
/// store, so it can still be opened. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn document_import_pptx(
    app: AppHandle,
    state: St<'_>,
    course_id: Option<String>,
) -> AppResult<Option<ImportResult>> {
    let Some(path) = pick_file(&app, "PowerPoint presentation", &["pptx"]).await? else {
        return Ok(None);
    };
    blocking(&state, move |st| {
        import_file(st, &path, course_id).map(Some)
    })
    .await
}

pub(crate) fn import_file(
    st: &AppState,
    path: &std::path::Path,
    course_id: Option<String>,
) -> AppResult<ImportResult> {
    let bytes = read_capped(
        path,
        pptx_read::MAX_FILE_BYTES,
        "This file is larger than 200 MB.",
    )?;
    let name = file_name(path);
    let original = bytes.clone();
    let imported = pptx_read::read(bytes)?;
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Imported presentation".into());
    let title = if imported.title.trim().is_empty() {
        stem
    } else {
        imported.title.clone()
    };
    let id = crate::ai::new_id("doc");
    st.with_write(|c| {
        for im in &imported.images {
            let mime = match im.ext.as_str() {
                "png" => "image/png",
                "gif" => "image/gif",
                _ => "image/jpeg",
            };
            super::store_bytes(c, &st.paths.data_dir, &im.bytes, &im.ext, mime)?;
        }
        let (sha, _) = super::store_bytes(
            c,
            &st.paths.data_dir,
            &original,
            "pptx",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        )?;
        super::create_with_id(
            c,
            &id,
            NewDocument {
                kind: "presentation".into(),
                title,
                course_id,
                lesson_id: None,
                theme_id: None,
                paper: Paper::A4,
                source: Some("import".into()),
                source_hash: String::new(),
                is_sample: false,
                slides: imported.slides,
                body: Vec::new(),
            },
            Some(&sha),
            &name,
        )?;
        Ok(ImportResult {
            document: super::get(c, &id)?,
            report: imported.report,
        })
    })
}

/// Open the imported original in the default app (a copy; the store is never changed).
#[tauri::command]
pub async fn document_open_original(app: AppHandle, state: St<'_>, id: String) -> AppResult<()> {
    let copy = blocking(&state, move |st| {
        let (path, name) = st.with_conn(|c| super::original_file(c, &st.paths.data_dir, &id))?;
        Ok(crate::library::open_copy(&st.paths.data_dir, &path, &name)?)
    })
    .await?;
    app.opener()
        .open_path(copy.display().to_string(), None::<&str>)
        .map_err(|e| AppError::Unavailable(format!("no app could open this file: {e}")))
}

// ───────────────────────────── export ─────────────────────────────

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    /// "pptx" or "pdf".
    pub format: String,
    /// For PDF: slides, handout or notes.
    #[serde(default)]
    pub pdf_mode: Option<PdfMode>,
    #[serde(default)]
    pub include_hidden: bool,
    /// Speaker notes in the PowerPoint file (notes pages always show them).
    #[serde(default)]
    pub include_notes: bool,
    /// Replace student names with "[student]" (default on).
    #[serde(default = "yes")]
    pub hide_students: bool,
    pub default_name: String,
}

fn yes() -> bool {
    true
}

/// Render a deck from the database, as saved.
pub(crate) fn render(st: &AppState, id: &str, req: &ExportRequest) -> AppResult<Vec<u8>> {
    let (mut deck, paper, media) = st.with_conn(|c| {
        let d = super::get(c, id)?;
        if d.meta.kind != "presentation" {
            return invalid("Only presentations export as slides.");
        }
        let mut deck = d.deck();
        if !req.include_notes && req.format == "pptx" {
            for s in &mut deck.slides {
                s.notes.clear();
            }
        }
        if req.hide_students {
            crate::students::hide_students(c, &mut deck.texts_mut())?;
        }
        let media = super::read_images(c, &st.paths.data_dir, &deck.image_shas())?;
        Ok((deck, d.meta.paper, media))
    })?;
    match req.format.as_str() {
        "pptx" => {
            if !req.include_hidden {
                deck.slides.retain(|s| !s.hidden);
            }
            let now = crate::db::now();
            super::pptx_write::write(&deck, &media, &format!("{}Z", &now[..19]))
        }
        "pdf" => super::pdf::to_pdf(
            &deck,
            &media,
            PdfOptions {
                mode: req.pdf_mode.unwrap_or(PdfMode::Slides),
                include_hidden: req.include_hidden,
                paper,
            },
        ),
        _ => invalid("Unknown export format."),
    }
}

#[tauri::command]
pub async fn document_export(
    app: AppHandle,
    state: St<'_>,
    id: String,
    request: ExportRequest,
) -> AppResult<Option<Exported>> {
    let (filter, ext) = match request.format.as_str() {
        "pptx" => ("PowerPoint presentation", "pptx"),
        "pdf" => ("PDF", "pdf"),
        _ => return invalid("Unknown export format."),
    };
    let req = request.clone();
    let bytes = blocking(&state, move |st| render(st, &id, &req)).await?;
    let Some(path) = ask_save_path(&app, &request.default_name, filter, ext).await? else {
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
