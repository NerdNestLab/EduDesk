//! Tauri commands: the only way the UI reads or changes stored data.

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::archive;
use crate::backup::{self, BackupInfo};
use crate::db::{self, SCHEMA_VERSION};
use crate::error::{AppError, AppResult, invalid};
use crate::export;
use crate::library::{self, ImportOptions, ImportReport as LibraryImport};
use crate::models::*;
use crate::repo::{self, ImportReport};
use crate::search::{self, Hit};
use crate::state::AppState;
use crate::trash::{self, TrashItem};

pub(crate) type St<'a> = State<'a, Arc<AppState>>;

/// Run blocking work (file copies, VACUUM) off the async runtime.
pub(crate) async fn blocking<T: Send + 'static>(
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

// ───────────────────────────── Full backup archive ─────────────────────────────

/// Save the whole workspace (database and library files) as one `.edudesk-backup` file.
/// `None` when the dialog was cancelled.
#[tauri::command]
pub async fn archive_create(app: AppHandle, state: St<'_>) -> AppResult<Option<Exported>> {
    let default_name = format!(
        "EduDesk backup {}.{}",
        chrono::Local::now().format("%Y-%m-%d"),
        archive::EXTENSION
    );
    let Some(path) =
        ask_save_path(&app, &default_name, "EduDesk backup", archive::EXTENSION).await?
    else {
        return Ok(None);
    };
    let dest = path.clone();
    blocking(&state, move |st| {
        archive::create(
            |snap| {
                st.with_conn(|c| {
                    Ok(c.execute("VACUUM INTO ?1", [snap.to_string_lossy()])
                        .map(|_| ())?)
                })
            },
            &st.paths.data_dir,
            &dest,
        )
    })
    .await?;
    Ok(Some(Exported {
        name: file_name(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

/// Ask for a backup archive and check all of it (checksums, database integrity, version).
/// `None` when the dialog was cancelled.
#[tauri::command]
pub async fn archive_inspect(
    app: AppHandle,
    state: St<'_>,
) -> AppResult<Option<archive::ArchiveInfo>> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("EduDesk backup", &[archive::EXTENSION])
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
    let checked = path.clone();
    let info = blocking(&state, move |st| {
        archive::inspect(&checked, &st.paths.data_dir.join(".archive"))
    })
    .await?;
    *state
        .inspected_archive
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = Some(path);
    Ok(Some(info))
}

/// Replace the workspace with the archive checked by `archive_inspect`. Library files are added,
/// and the current database is kept as a backup first. The UI reloads afterwards.
#[tauri::command]
pub async fn archive_restore(state: St<'_>) -> AppResult<BackupInfo> {
    let Some(path) = state
        .inspected_archive
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    else {
        return invalid("Choose the archive to restore first.");
    };
    blocking(&state, move |st| {
        let (db_path, dir) = (st.paths.db_path.clone(), st.paths.backups_dir.clone());
        let (file, _) = archive::unpack(&path, &st.paths.data_dir, &dir)?;
        let info = st.replace_conn(|conn| backup::restore(conn, &db_path, &dir, &file))?;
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
            trash::delete_forever(c, kind, &id)?;
            library::remove_unused_files(c, &st.paths.data_dir)?;
            Ok(())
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
            let n = trash::purge(c, None)?;
            library::remove_unused_files(c, &st.paths.data_dir)?;
            Ok(n)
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
        return invalid("That file is larger than 20 MB, which is too big to read.");
    }
    let bytes = std::fs::read(&path)?;
    let contents = String::from_utf8_lossy(&bytes).into_owned();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Some(PickedFile { name, contents }))
}

/// Ask where to save a file. `None` when the dialog was cancelled.
pub(crate) async fn ask_save_path(
    app: &AppHandle,
    default_name: &str,
    filter_name: &str,
    extension: &str,
) -> AppResult<Option<std::path::PathBuf>> {
    use tauri_plugin_dialog::DialogExt;
    let (app, default_name, filter_name, extension) = (
        app.clone(),
        default_name.to_owned(),
        filter_name.to_owned(),
        extension.to_owned(),
    );
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(&filter_name, &[extension.as_str()])
            .blocking_save_file()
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

/// Write next to the target, then rename, so an existing file is never left half-written.
pub(crate) fn write_replacing(path: &std::path::Path, bytes: &[u8]) -> AppResult<()> {
    let tmp = path.with_extension("edudesk-tmp");
    std::fs::write(&tmp, bytes)?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    log::info!("saved {}", path.display());
    Ok(())
}

pub(crate) fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Ask where to save a text file, then write it. Returns the file name, or `None` when cancelled.
#[tauri::command]
pub async fn file_save_text(
    app: AppHandle,
    state: St<'_>,
    default_name: String,
    filter_name: String,
    extension: String,
    contents: String,
    hide_students: Option<bool>,
) -> AppResult<Option<String>> {
    let mut contents = contents;
    if hide_students.unwrap_or(false) {
        state.with_conn(|c| crate::students::hide_students(c, &mut [&mut contents]))?;
    }
    let Some(path) = ask_save_path(&app, &default_name, &filter_name, &extension).await? else {
        return Ok(None);
    };
    write_replacing(&path, contents.as_bytes())?;
    Ok(Some(file_name(&path)))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    pub name: String,
    /// Pass to `export_open` to open the file.
    pub path: String,
}

/// Render a document as Word (`format` = "docx") or PDF ("pdf"), then ask where to save it.
/// `None` when the dialog was cancelled. Rendering comes first, so a problem shows before any dialog.
#[tauri::command]
pub async fn export_document(
    app: AppHandle,
    state: St<'_>,
    document: export::Document,
    format: String,
    default_name: String,
    hide_students: Option<bool>,
) -> AppResult<Option<Exported>> {
    let mut document = document;
    if hide_students.unwrap_or(false) {
        state.with_conn(|c| crate::students::hide_students(c, &mut document.texts_mut()))?;
    }
    let (filter, ext) = match format.as_str() {
        "docx" => ("Word document", "docx"),
        "pdf" => ("PDF", "pdf"),
        _ => return invalid("Unknown export format."),
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || match ext {
        "docx" => export::to_docx(&document),
        _ => export::to_pdf(&document),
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

/// Open a file this run exported, with the program the system uses for it.
#[tauri::command]
pub async fn export_open(app: AppHandle, state: St<'_>, path: String) -> AppResult<()> {
    let path = std::path::PathBuf::from(path);
    if !state
        .exported
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .contains(&path)
    {
        return invalid("Only files exported in this session can be opened from here.");
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Unavailable(format!("could not open the file: {e}")))
}

// ───────────────────────────── Resource library ─────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryInfo {
    /// Folder of the file store (for previews through the asset protocol).
    files_dir: String,
    path_separator: &'static str,
    importing: bool,
    indexing: bool,
}

#[tauri::command]
pub async fn library_info(state: St<'_>) -> AppResult<LibraryInfo> {
    use std::sync::atomic::Ordering;
    Ok(LibraryInfo {
        files_dir: library::files_dir(&state.paths.data_dir)
            .display()
            .to_string(),
        path_separator: std::path::MAIN_SEPARATOR_STR,
        importing: state.importing.load(Ordering::Relaxed),
        indexing: state.indexing.load(Ordering::Relaxed),
    })
}

/// Extract text from stored files in the background, telling the UI as each one finishes.
pub fn start_text_indexer(app: AppHandle, st: Arc<AppState>) {
    use std::sync::atomic::Ordering;
    if st.indexing.swap(true, Ordering::SeqCst) {
        return; // already running; it picks up new files before it stops
    }
    std::thread::spawn(move || {
        library::index_pending_text(&st, |t| {
            let _ = app.emit("library://text-indexed", t);
        });
        st.indexing.store(false, Ordering::SeqCst);
        let _ = app.emit("library://indexing-done", ());
    });
}

/// Ask for files (`mode` = "files") or a folder ("folder"), then add them to the library.
/// Progress arrives as `library://import-progress` events. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn resources_import(
    app: AppHandle,
    state: St<'_>,
    mode: String,
    options: ImportOptions,
) -> AppResult<Option<LibraryImport>> {
    use std::sync::atomic::Ordering;
    use tauri_plugin_dialog::DialogExt;
    if state.health().read_only_reason.is_some() {
        return state.with_write(|_| Ok(None)); // the read-only error, before any dialog
    }
    if state.importing.swap(true, Ordering::SeqCst) {
        return invalid("Another import is still running.");
    }
    struct Done<'a>(&'a AtomicFlag);
    type AtomicFlag = std::sync::atomic::AtomicBool;
    impl Drop for Done<'_> {
        fn drop(&mut self) {
            self.0.store(false, std::sync::atomic::Ordering::SeqCst);
        }
    }
    let _done = Done(&state.importing);
    state.import_cancel.store(false, Ordering::SeqCst);

    let picker = app.clone();
    let folder = mode == "folder";
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let dialog = picker.dialog().file();
        if folder {
            dialog.blocking_pick_folder().map(|f| vec![f])
        } else {
            dialog.blocking_pick_files()
        }
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("file dialog failed: {e}")))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let paths: Vec<std::path::PathBuf> = picked
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect();

    let emitter = app.clone();
    let report = blocking(&state, move |st| {
        let (files, over_limit) = library::collect_files(&paths);
        let mut report = library::import_files(
            st,
            &files,
            &options,
            |p| {
                let _ = emitter.emit("library://import-progress", p);
            },
            &st.import_cancel,
        )?;
        report.over_limit = over_limit;
        Ok(report)
    })
    .await?;
    log::info!(
        "library import: {} added, {} duplicates, {} failed",
        report.added.len(),
        report.duplicates.len(),
        report.failed.len()
    );
    start_text_indexer(app, state.inner().clone());
    Ok(Some(report))
}

#[tauri::command]
pub async fn resources_import_cancel(state: St<'_>) -> AppResult<()> {
    state
        .import_cancel
        .store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// Open a resource's file in the default app (a read-only copy; the store is never changed).
#[tauri::command]
pub async fn resource_open(app: AppHandle, state: St<'_>, id: String) -> AppResult<()> {
    let copy = blocking(&state, move |st| {
        let (path, name) = st.with_conn(|c| library::resource_file(c, &st.paths.data_dir, &id))?;
        Ok(library::open_copy(&st.paths.data_dir, &path, &name)?)
    })
    .await?;
    app.opener()
        .open_path(copy.display().to_string(), None::<&str>)
        .map_err(|e| AppError::Unavailable(format!("no app could open this file: {e}")))
}

/// The start of the text EduDesk read from a resource's file (preview).
#[tauri::command]
pub async fn resource_text(state: St<'_>, id: String) -> AppResult<Option<String>> {
    state.with_conn(|c| library::text_preview(c, &id, 20_000))
}

/// Look up citation details for a DOI or web address the teacher typed (network, on request).
#[tauri::command]
pub async fn citation_lookup(input: String) -> AppResult<crate::citation::Lookup> {
    tauri::async_runtime::spawn_blocking(move || crate::citation::lookup(&input))
        .await
        .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))?
}

/// Open a resource's web address in the default browser. Only http and https are opened.
#[tauri::command]
pub async fn open_url(app: AppHandle, url: String) -> AppResult<()> {
    let u = url.trim();
    if !(u.starts_with("https://") || u.starts_with("http://"))
        || u.chars().any(char::is_whitespace)
    {
        return invalid("Only web addresses (http or https) can be opened.");
    }
    app.opener()
        .open_url(u, None::<&str>)
        .map_err(|e| AppError::Unavailable(format!("could not open the browser: {e}")))
}
