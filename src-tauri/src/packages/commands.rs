//! Commands for course packages.

use tauri::AppHandle;

use super::{Choices, EXTENSION, ExportSummary, ImportRecord, Imported, Options, Preview};
use crate::commands::{Exported, St, ask_save_path, blocking, file_name};
use crate::error::{AppError, AppResult, invalid};

/// What a package of the course would hold, for the export dialog.
#[tauri::command]
pub async fn packages_summary(
    state: St<'_>,
    course_id: String,
    options: Options,
) -> AppResult<ExportSummary> {
    state.with_conn(|c| super::summary(c, &course_id, &options))
}

/// Save the course as a `.edupkg` file. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn packages_export(
    app: AppHandle,
    state: St<'_>,
    course_id: String,
    options: Options,
    default_name: String,
) -> AppResult<Option<Exported>> {
    let base: String = default_name
        .chars()
        .map(|c| {
            if r#"<>:"/\|?*"#.contains(c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .trim()
        .to_string();
    let base = if base.is_empty() {
        "Course".to_string()
    } else {
        base
    };
    let Some(path) = ask_save_path(
        &app,
        &format!("{base}.{EXTENSION}"),
        "EduDesk course package",
        EXTENSION,
    )
    .await?
    else {
        return Ok(None);
    };
    let dest = path.clone();
    blocking(&state, move |st| {
        let data_dir = st.paths.data_dir.clone();
        st.with_conn(|c| super::export(c, &data_dir, &course_id, &options, &dest))
    })
    .await?;
    Ok(Some(Exported {
        name: file_name(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

/// Ask for a package and check all of it (checksums, and a dry run of the import that changes
/// nothing). `None` when the dialog was cancelled.
#[tauri::command]
pub async fn packages_inspect(app: AppHandle, state: St<'_>) -> AppResult<Option<Preview>> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("EduDesk course package", &[EXTENSION])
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
    let preview = blocking(&state, move |st| {
        st.with_write(|c| super::inspect(c, &checked))
    })
    .await?;
    *state
        .inspected_package
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = Some(path);
    Ok(Some(preview))
}

/// Import the package checked by `packages_inspect`, with the teacher's choices.
#[tauri::command]
pub async fn packages_import(state: St<'_>, choices: Choices) -> AppResult<Imported> {
    let Some(path) = state
        .inspected_package
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    else {
        return invalid("Choose the package to import first.");
    };
    blocking(&state, move |st| {
        let data_dir = st.paths.data_dir.clone();
        st.with_write(|c| super::import(c, &data_dir, &path, &choices))
    })
    .await
}

/// Packages imported on this computer, newest first.
#[tauri::command]
pub async fn packages_history(state: St<'_>) -> AppResult<Vec<ImportRecord>> {
    state.with_conn(|c| super::history(c))
}
