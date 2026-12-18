//! Tauri commands: the only way the UI reads or changes stored data.

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::backup::{self, BackupInfo};
use crate::db::{self, SCHEMA_VERSION};
use crate::error::{AppError, AppResult, invalid};
use crate::models::*;
use crate::repo::{self, ImportReport};
use crate::search::{self, Hit};
use crate::state::AppState;
use crate::trash::{self, TrashItem};

type St<'a> = State<'a, Arc<AppState>>;

/// Run blocking work (file copies, VACUUM) off the async runtime.
async fn blocking<T: Send + 'static>(
    st: &St<'_>,
    f: impl FnOnce(&AppState) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let st = st.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(&st))
        .await
        .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))?
}

#[tauri::command]
pub async fn workspace_load(state: St<'_>) -> AppResult<Snapshot> {
    let health = state.health();
    state.with_conn(|c| repo::load_snapshot(c, health))
}

#[tauri::command]
pub async fn workspace_apply(state: St<'_>, ops: Vec<Op>) -> AppResult<()> {
    state.with_write(|c| repo::apply_ops(c, &ops))
}

/// Import content (first-run setup, sample courses). Rows whose id already exists are skipped.
#[tauri::command]
pub async fn workspace_import(
    state: St<'_>,
    data: WorkspaceData,
    sample: bool,
) -> AppResult<ImportReport> {
    state.with_write(|c| repo::import(c, &data, sample))
}

/// End of first-run setup: from now on EduDesk opens straight into the workspace.
#[tauri::command]
pub async fn workspace_mark_initialized(state: St<'_>) -> AppResult<()> {
    state.with_write(|c| repo::set_meta(c, "workspace_initialized", &db::now()))
}

/// Remove the sample workspace. A `pre_delete` backup is taken first.
#[tauri::command]
pub async fn sample_remove(state: St<'_>) -> AppResult<usize> {
    blocking(&state, |st| {
        st.with_write(|c| {
            backup::create(
                c,
                &st.paths.backups_dir,
                "pre_delete",
                Some("Before removing the sample data".into()),
            )?;
            repo::remove_sample(c)
        })
    })
    .await
}

/// Journal unsaved changes for crash recovery (see migrations/0002_drafts.sql).
#[tauri::command]
pub async fn drafts_save(state: St<'_>, drafts: Vec<Draft>) -> AppResult<()> {
    state.with_write(|c| repo::save_drafts(c, &drafts))
}

/// Discard recovered changes the user chose not to keep.
#[tauri::command]
pub async fn drafts_clear(state: St<'_>) -> AppResult<usize> {
    state.with_write(|c| repo::clear_drafts(c))
}

#[tauri::command]
pub async fn settings_set(state: St<'_>, key: String, value: serde_json::Value) -> AppResult<()> {
    state.with_write(|c| repo::set_setting(c, &key, &value))
}

#[tauri::command]
pub async fn modules_save(state: St<'_>, modules: Vec<ModuleState>) -> AppResult<()> {
    state.with_write(|c| repo::save_modules(c, &modules))
}

#[tauri::command]
pub async fn nav_save(
    state: St<'_>,
    favorites: Vec<Favorite>,
    recent: Vec<RecentItem>,
) -> AppResult<()> {
    state.with_write(|c| repo::save_nav(c, &favorites, &recent))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataInfo {
    app_version: &'static str,
    schema_version: i64,
    data_dir: String,
    db_path: String,
    backups_dir: String,
    db_size_bytes: u64,
    courses: i64,
    lessons: i64,
    logs_dir: String,
    os: &'static str,
    arch: &'static str,
    sqlite_version: &'static str,
    created_with_version: Option<String>,
    trash_items: usize,
    read_only_reason: Option<String>,
}

fn size_with_wal(db: &Path) -> u64 {
    let len = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    len(db) + len(&db.with_extension("db-wal"))
}

#[tauri::command]
pub async fn data_info(state: St<'_>) -> AppResult<DataInfo> {
    let (courses, lessons) = state.with_conn(|c| repo::counts(c))?;
    let created_with_version = state.with_conn(|c| repo::get_meta(c, "created_with_version"))?;
    let trash_items = state.with_conn(|c| trash::list(c))?.len();
    let p = &state.paths;
    Ok(DataInfo {
        app_version: env!("CARGO_PKG_VERSION"),
        schema_version: SCHEMA_VERSION,
        data_dir: p.data_dir.display().to_string(),
        db_path: p.db_path.display().to_string(),
        backups_dir: p.backups_dir.display().to_string(),
        db_size_bytes: size_with_wal(&p.db_path),
        courses,
        lessons,
        logs_dir: p.logs_dir.display().to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        sqlite_version: rusqlite::version(),
        created_with_version,
        trash_items,
        read_only_reason: state.health().read_only_reason,
    })
}

#[tauri::command]
pub async fn backup_list(state: St<'_>) -> AppResult<Vec<BackupInfo>> {
    backup::list(&state.paths.backups_dir)
}

#[tauri::command]
pub async fn backup_create(state: St<'_>, note: Option<String>) -> AppResult<BackupInfo> {
    blocking(&state, move |st| {
        let info = st.with_conn(|c| backup::create(c, &st.paths.backups_dir, "manual", note))?;
        backup::rotate(&st.paths.backups_dir)?;
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn backup_set_pinned(state: St<'_>, file: String, pinned: bool) -> AppResult<BackupInfo> {
    backup::set_pinned(&state.paths.backups_dir, &file, pinned)
}

#[tauri::command]
pub async fn backup_delete(state: St<'_>, file: String) -> AppResult<()> {
    backup::delete(&state.paths.backups_dir, &file)
}

/// Replace the workspace with a backup. The UI reloads afterwards.
#[tauri::command]
pub async fn backup_restore(state: St<'_>, file: String) -> AppResult<BackupInfo> {
    blocking(&state, move |st| {
        let (db_path, dir) = (st.paths.db_path.clone(), st.paths.backups_dir.clone());
        let info = st.replace_conn(|conn| backup::restore(conn, &db_path, &dir, &file))?;
        // The restored file may be older than the index format; rebuild it from its own content.
        if let Err(e) = st.with_write(|c| search::rebuild(c)) {
            log::warn!("search index not rebuilt after restore: {e}");
        }
        Ok(info)
    })
    .await
}

// ───────────────────────────── Trash ─────────────────────────────

#[tauri::command]
pub async fn trash_move(state: St<'_>, kind: String, id: String) -> AppResult<()> {
    let kind = trash::Kind::parse(&kind)?;
    state.with_write(|c| trash::move_to_trash(c, kind, &id))
}

#[tauri::command]
pub async fn trash_list(state: St<'_>) -> AppResult<Vec<TrashItem>> {
    state.with_conn(|c| trash::list(c))
}

#[tauri::command]
pub async fn trash_restore(state: St<'_>, kind: String, id: String) -> AppResult<()> {
    let kind = trash::Kind::parse(&kind)?;
    state.with_write(|c| trash::restore(c, kind, &id))
}

/// Permanently delete one item from the Trash. A `pre_delete` backup is taken first.
#[tauri::command]
pub async fn trash_delete(state: St<'_>, kind: String, id: String) -> AppResult<()> {
    let kind = trash::Kind::parse(&kind)?;
    blocking(&state, move |st| {
        st.with_write(|c| {
            backup::create(
                c,
                &st.paths.backups_dir,
                "pre_delete",
                Some("Before deleting an item from the Trash".into()),
            )?;
            trash::delete_forever(c, kind, &id)
        })
    })
    .await
}

/// Empty the Trash. A `pre_delete` backup is taken first.
#[tauri::command]
pub async fn trash_empty(state: St<'_>) -> AppResult<usize> {
    blocking(&state, |st| {
        st.with_write(|c| {
            backup::create(
                c,
                &st.paths.backups_dir,
                "pre_delete",
                Some("Before emptying the Trash".into()),
            )?;
            trash::purge(c, None)
        })
    })
    .await
}

// ───────────────────────────── Search ─────────────────────────────

#[tauri::command]
pub async fn search_content(
    state: St<'_>,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<Hit>> {
    state.with_conn(|c| search::search(c, &query, limit.unwrap_or(20).min(50)))
}

#[tauri::command]
pub async fn open_folder(app: AppHandle, state: St<'_>, which: String) -> AppResult<()> {
    let path = match which.as_str() {
        "data" => &state.paths.data_dir,
        "backups" => &state.paths.backups_dir,
        "logs" => &state.paths.logs_dir,
        _ => return invalid("unknown folder"),
    };
    std::fs::create_dir_all(path)?;
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(|e| AppError::Unavailable(format!("could not open the folder: {e}")))
}

/// A text file the user picked (calendar import).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFile {
    pub name: String,
    pub contents: String,
}

const MAX_TEXT_FILE: u64 = 20 * 1024 * 1024;

/// Ask the user for a file to read (filter: one extension, e.g. "ics"). `None` when cancelled.
#[tauri::command]
pub async fn file_open_text(
    app: AppHandle,
    filter_name: String,
    extension: String,
) -> AppResult<Option<PickedFile>> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(&filter_name, &[extension.as_str()])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("file dialog failed: {e}")))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Unavailable(format!("unsupported file location: {e}")))?;
    if std::fs::metadata(&path)?.len() > MAX_TEXT_FILE {
        return invalid("That file is larger than 20 MB, which is too big for a calendar file.");
    }
    let bytes = std::fs::read(&path)?;
    let contents = String::from_utf8_lossy(&bytes).into_owned();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Some(PickedFile { name, contents }))
}

/// Ask where to save a text file, then write it. Returns the file name, or `None` when cancelled.
#[tauri::command]
pub async fn file_save_text(
    app: AppHandle,
    default_name: String,
    filter_name: String,
    extension: String,
    contents: String,
) -> AppResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(&filter_name, &[extension.as_str()])
            .blocking_save_file()
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("file dialog failed: {e}")))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Unavailable(format!("unsupported file location: {e}")))?;
    // Write next to the target, then rename, so an existing file is never left half-written.
    let tmp = path.with_extension("edudesk-tmp");
    std::fs::write(&tmp, contents.as_bytes())?;
    std::fs::rename(&tmp, &path)?;
    log::info!("saved {}", path.display());
    Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
}
