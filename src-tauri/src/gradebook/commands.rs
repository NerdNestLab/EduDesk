//! Tauri commands for the gradebook. Grades are student records: every command is refused while
//! the privacy lock is closed (ADR 0007 §2).

use std::sync::Arc;

use tauri::{AppHandle, State};

use super::{Category, Column, CourseAverage, Gradebook, Saved, Score, Settings, export};
use crate::ai::new_id;
use crate::error::{AppError, AppResult, invalid};
use crate::state::AppState;
use crate::students::commands::unlocked;

type St<'a> = State<'a, Arc<AppState>>;

#[tauri::command]
pub async fn gradebook_get(state: St<'_>, course_id: String) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_conn(|c| super::load(c, &course_id))
}

#[tauri::command]
pub async fn gradebook_save_setup(
    state: St<'_>,
    course_id: String,
    settings: Settings,
    categories: Vec<Category>,
) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_write(|c| {
        super::save_setup(c, &course_id, &settings, &categories, &mut || {
            new_id("gcat")
        })
    })
}

#[tauri::command]
pub async fn gradebook_save_column(state: St<'_>, column: Column) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_write(|c| super::save_column(c, column, &mut || new_id("gcol")))
}

#[tauri::command]
pub async fn gradebook_delete_column(state: St<'_>, id: String) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_write(|c| super::delete_column(c, &id))
}

#[tauri::command]
pub async fn gradebook_move_column(state: St<'_>, id: String, to: usize) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_write(|c| super::move_column(c, &id, to))
}

/// Save one cell or a pasted block, all or nothing. Returns the cells as stored and the new
/// results of the students concerned.
#[tauri::command]
pub async fn gradebook_save_scores(
    state: St<'_>,
    course_id: String,
    scores: Vec<Score>,
) -> AppResult<Saved> {
    unlocked(&state)?;
    state.with_write(|c| super::save_scores(c, &course_id, &scores))
}

#[tauri::command]
pub async fn gradebook_add_sample(state: St<'_>, course_id: String) -> AppResult<Gradebook> {
    unlocked(&state)?;
    state.with_write(|c| super::add_sample(c, &course_id, &mut new_id))
}

/// Class averages for the Dashboard; empty while EduDesk is locked.
#[tauri::command]
pub async fn gradebook_averages(state: St<'_>) -> AppResult<Vec<CourseAverage>> {
    if unlocked(&state).is_err() {
        return Ok(Vec::new());
    }
    state.with_conn(|c| super::averages(c))
}

/// Export a course's grades as CSV (`format` = "csv") or Excel ("xlsx"). Returns the file name,
/// or `None` when the save dialog was cancelled.
#[tauri::command]
pub async fn gradebook_export(
    app: AppHandle,
    state: St<'_>,
    course_id: String,
    format: String,
    options: export::Options,
) -> AppResult<Option<String>> {
    unlocked(&state)?;
    let (book, label) = state.with_conn(|c| {
        let book = export::prepare(c, &course_id, &options)?;
        let label: String = c.query_row(
            "SELECT trim(code || ' ' || name) FROM courses WHERE id = ?1",
            [&course_id],
            |r| r.get(0),
        )?;
        Ok((book, label))
    })?;
    let (bytes, filter, ext) = match format.as_str() {
        "csv" => (
            export::to_csv(&book, &options)?.into_bytes(),
            "CSV spreadsheet",
            "csv",
        ),
        "xlsx" => (
            export::to_xlsx(&book, &label, &options)?,
            "Excel workbook",
            "xlsx",
        ),
        _ => return invalid("Unknown export format."),
    };
    let default_name = format!("{label} grades.{ext}")
        .chars()
        .map(|c| if r#"\/:*?"<>|"#.contains(c) { '-' } else { c })
        .collect::<String>();
    let Some(path) = crate::commands::ask_save_path(&app, &default_name, filter, ext).await? else {
        return Ok(None);
    };
    crate::commands::write_replacing(&path, &bytes)?;
    Ok(Some(
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .ok_or_else(|| AppError::Unavailable("no file name".into()))?,
    ))
}
