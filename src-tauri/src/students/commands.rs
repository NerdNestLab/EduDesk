//! Tauri commands for students, groups, attendance, participation and the privacy lock.
//! Every command that reads or changes student records is refused while the lock is closed.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State};

use super::lock;
use super::{
    AttendanceSession, EraseReport, Group, ImportReport, Mention, Participation, SessionSummary,
    Student, StudentAttendance, StudentInput,
};
use crate::ai::new_id;
use crate::error::{AppError, AppResult, invalid};
use crate::state::AppState;

type St<'a> = State<'a, Arc<AppState>>;

pub(crate) fn unlocked(state: &AppState) -> AppResult<()> {
    if state.locked.load(Ordering::SeqCst) {
        return Err(AppError::Validation(
            "Student records are locked. Unlock EduDesk with your passphrase first.".into(),
        ));
    }
    Ok(())
}

// ───────────────────────────── lock ─────────────────────────────

#[tauri::command]
pub async fn lock_status(state: St<'_>) -> AppResult<lock::Status> {
    let locked = state.locked.load(Ordering::SeqCst);
    state.with_conn(|c| lock::status(c, locked))
}

/// Turn the lock on, or change the passphrase (only while unlocked). Returns the recovery code.
#[tauri::command]
pub async fn lock_enable(
    state: St<'_>,
    passphrase: String,
    idle_minutes: u32,
) -> AppResult<String> {
    unlocked(&state)?;
    state.with_write(|c| lock::enable(c, &passphrase, idle_minutes))
}

#[tauri::command]
pub async fn lock_disable(state: St<'_>) -> AppResult<()> {
    unlocked(&state)?;
    state.with_write(|c| lock::disable(c))
}

#[tauri::command]
pub async fn lock_set_idle(state: St<'_>, idle_minutes: u32) -> AppResult<()> {
    unlocked(&state)?;
    state.with_write(|c| lock::set_idle(c, idle_minutes))
}

/// Lock now (by hand, or after the idle time). Does nothing if no passphrase is set.
#[tauri::command]
pub async fn lock_now(state: St<'_>) -> AppResult<lock::Status> {
    let enabled = state.with_conn(|c| lock::enabled(c))?;
    if enabled {
        state.locked.store(true, Ordering::SeqCst);
    }
    state.with_conn(|c| lock::status(c, enabled))
}

/// Try a passphrase or recovery code. Each wrong try in a row waits a little longer.
#[tauri::command]
pub async fn lock_unlock(state: St<'_>, secret: String) -> AppResult<bool> {
    let failures = state.unlock_failures.load(Ordering::SeqCst);
    if failures > 0 {
        tokio::time::sleep(Duration::from_millis(500 * u64::from(failures.min(10)))).await;
    }
    let st = state.inner().clone();
    let ok =
        tauri::async_runtime::spawn_blocking(move || st.with_conn(|c| lock::check(c, &secret)))
            .await
            .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))??;
    if ok {
        state.unlock_failures.store(0, Ordering::SeqCst);
        state.locked.store(false, Ordering::SeqCst);
    } else {
        state.unlock_failures.fetch_add(1, Ordering::SeqCst);
    }
    Ok(ok)
}

// ───────────────────────────── students ─────────────────────────────

#[tauri::command]
pub async fn students_list(state: St<'_>) -> AppResult<Vec<Student>> {
    unlocked(&state)?;
    state.with_conn(|c| super::list(c))
}

#[tauri::command]
pub async fn student_save(state: St<'_>, student: Student) -> AppResult<Student> {
    unlocked(&state)?;
    state.with_write(|c| super::save(c, &student))
}

#[tauri::command]
pub async fn students_enroll(
    state: St<'_>,
    course_id: String,
    student_ids: Vec<String>,
    on: Option<String>,
) -> AppResult<usize> {
    unlocked(&state)?;
    state.with_write(|c| super::enroll(c, &course_id, &student_ids, on.as_deref()))
}

#[tauri::command]
pub async fn students_unenroll(
    state: St<'_>,
    course_id: String,
    student_ids: Vec<String>,
    on: String,
) -> AppResult<usize> {
    unlocked(&state)?;
    state.with_write(|c| super::unenroll(c, &course_id, &student_ids, &on))
}

#[tauri::command]
pub async fn students_import(
    state: St<'_>,
    course_id: Option<String>,
    rows: Vec<StudentInput>,
    dry_run: bool,
) -> AppResult<ImportReport> {
    unlocked(&state)?;
    state.with_write(|c| {
        super::import(c, course_id.as_deref(), &rows, dry_run, &mut || {
            new_id("st")
        })
    })
}

/// Erase students for good, optionally from every backup too.
#[tauri::command]
pub async fn students_erase(
    state: St<'_>,
    ids: Vec<String>,
    also_backups: bool,
) -> AppResult<EraseReport> {
    unlocked(&state)?;
    let st = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = st.with_write(|c| super::erase(c, &ids))?;
        if also_backups {
            super::erase_in_backups(&st.paths.backups_dir, &ids, &mut report)?;
        }
        Ok(report)
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))?
}

#[tauri::command]
pub async fn student_mentions(state: St<'_>, id: String) -> AppResult<Vec<Mention>> {
    unlocked(&state)?;
    state.with_conn(|c| super::mentions(c, &id))
}

#[tauri::command]
pub async fn students_add_samples(state: St<'_>) -> AppResult<usize> {
    unlocked(&state)?;
    state.with_write(|c| super::add_samples(c, &mut new_id))
}

// ───────────────────────────── groups ─────────────────────────────

#[tauri::command]
pub async fn groups_list(state: St<'_>, course_id: String) -> AppResult<Vec<Group>> {
    unlocked(&state)?;
    state.with_conn(|c| super::groups(c, &course_id))
}

#[tauri::command]
pub async fn groups_save_set(
    state: St<'_>,
    course_id: String,
    set_name: String,
    groups: Vec<Group>,
) -> AppResult<Vec<Group>> {
    unlocked(&state)?;
    state.with_write(|c| super::save_group_set(c, &course_id, &set_name, &groups))
}

// ───────────────────────────── attendance ─────────────────────────────

#[tauri::command]
pub async fn attendance_sessions(
    state: St<'_>,
    course_id: String,
) -> AppResult<Vec<SessionSummary>> {
    unlocked(&state)?;
    state.with_conn(|c| super::sessions(c, &course_id))
}

#[tauri::command]
pub async fn attendance_get(state: St<'_>, id: String) -> AppResult<AttendanceSession> {
    unlocked(&state)?;
    state.with_conn(|c| super::session(c, &id))
}

#[tauri::command]
pub async fn attendance_save(
    state: St<'_>,
    session: AttendanceSession,
) -> AppResult<AttendanceSession> {
    unlocked(&state)?;
    state.with_write(|c| super::save_session(c, &session))
}

#[tauri::command]
pub async fn attendance_delete(state: St<'_>, id: String) -> AppResult<()> {
    unlocked(&state)?;
    state.with_write(|c| super::delete_session(c, &id))
}

#[tauri::command]
pub async fn attendance_summary(
    state: St<'_>,
    course_id: String,
) -> AppResult<Vec<StudentAttendance>> {
    unlocked(&state)?;
    state.with_conn(|c| super::attendance_summary(c, &course_id))
}

// ───────────────────────────── participation ─────────────────────────────

#[tauri::command]
pub async fn participation_list(state: St<'_>, course_id: String) -> AppResult<Vec<Participation>> {
    unlocked(&state)?;
    state.with_conn(|c| super::participation(c, &course_id))
}

#[tauri::command]
pub async fn participation_add(state: St<'_>, entry: Participation) -> AppResult<Participation> {
    unlocked(&state)?;
    state.with_write(|c| super::add_participation(c, &entry))
}

#[tauri::command]
pub async fn participation_delete(state: St<'_>, id: String) -> AppResult<()> {
    unlocked(&state)?;
    state.with_write(|c| super::delete_participation(c, &id))
}

// ───────────────────────────── class list files ─────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spreadsheet {
    pub name: String,
    /// The text of a CSV file (read by the window's CSV reader).
    pub text: Option<String>,
    /// The sheets of an Excel or OpenDocument file.
    pub sheets: Vec<Sheet>,
}

const MAX_SHEET_FILE: u64 = 20 * 1024 * 1024;
const MAX_SHEET_ROWS: usize = 5001;

pub fn read_sheets(path: &std::path::Path) -> AppResult<Vec<Sheet>> {
    use calamine::{Data, Reader, open_workbook_auto};
    let mut book = open_workbook_auto(path)
        .map_err(|e| AppError::Validation(format!("That spreadsheet could not be read: {e}")))?;
    let mut out = Vec::new();
    for name in book.sheet_names() {
        let Ok(range) = book.worksheet_range(&name) else {
            continue;
        };
        let rows: Vec<Vec<String>> = range
            .rows()
            .take(MAX_SHEET_ROWS)
            .map(|r| {
                r.iter()
                    .map(|cell| match cell {
                        Data::Empty => String::new(),
                        Data::String(s) => s.trim().to_string(),
                        other => other.to_string(),
                    })
                    .collect()
            })
            .filter(|r: &Vec<String>| r.iter().any(|c| !c.is_empty()))
            .collect();
        if !rows.is_empty() {
            out.push(Sheet { name, rows });
        }
    }
    Ok(out)
}

/// Ask for a class list (CSV, Excel or OpenDocument) and read it. `None` when cancelled.
#[tauri::command]
pub async fn spreadsheet_open(app: AppHandle, state: St<'_>) -> AppResult<Option<Spreadsheet>> {
    use tauri_plugin_dialog::DialogExt;
    unlocked(&state)?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Class lists", &["csv", "txt", "xlsx", "xlsm", "xls", "ods"])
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
    if std::fs::metadata(&path)?.len() > MAX_SHEET_FILE {
        return invalid("That file is larger than 20 MB, which is too big for a class list.");
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "csv" || ext == "txt" {
        let bytes = std::fs::read(&path)?;
        return Ok(Some(Spreadsheet {
            name,
            text: Some(String::from_utf8_lossy(&bytes).into_owned()),
            sheets: Vec::new(),
        }));
    }
    let sheets = tauri::async_runtime::spawn_blocking(move || read_sheets(&path))
        .await
        .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))??;
    if sheets.is_empty() {
        return invalid("That spreadsheet has no filled-in sheets.");
    }
    Ok(Some(Spreadsheet {
        name,
        text: None,
        sheets,
    }))
}
