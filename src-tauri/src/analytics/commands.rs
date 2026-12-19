//! Commands for Analytics & Reports.

use std::sync::atomic::Ordering;

use serde::Deserialize;
use tauri::AppHandle;

use super::{CourseStats, SavedReport};
use crate::commands::{Exported, St, ask_save_path, file_name, write_replacing};
use crate::error::{AppError, AppResult, invalid};
use crate::xlsx::{Cell, Sheet};

/// Figures for the courses over a period. Grades, attendance and class sizes are left out
/// (`null`) while EduDesk is locked.
#[tauri::command]
pub async fn analytics_course_stats(
    state: St<'_>,
    course_ids: Vec<String>,
    from: String,
    to: String,
) -> AppResult<Vec<CourseStats>> {
    let student_data = !state.locked.load(Ordering::SeqCst);
    state.with_conn(|c| super::course_stats(c, &course_ids, &from, &to, student_data))
}

#[tauri::command]
pub async fn analytics_reports_list(state: St<'_>) -> AppResult<Vec<SavedReport>> {
    state.with_conn(|c| super::list_reports(c))
}

#[tauri::command]
pub async fn analytics_report_save(state: St<'_>, report: SavedReport) -> AppResult<SavedReport> {
    state.with_write(|c| super::save_report(c, report))
}

#[tauri::command]
pub async fn analytics_report_delete(state: St<'_>, id: String) -> AppResult<SavedReport> {
    state.with_write(|c| super::delete_report(c, &id))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetIn {
    pub name: String,
    /// Cells: text, a number, or null for an empty cell.
    pub rows: Vec<Vec<serde_json::Value>>,
    #[serde(default)]
    pub widths: Vec<f64>,
}

const MAX_CELLS: usize = 500_000;

fn sheets(input: Vec<SheetIn>) -> AppResult<Vec<Sheet>> {
    if input.is_empty() || input.len() > 30 {
        return invalid("A report has between one and thirty sheets.");
    }
    let cells: usize = input.iter().flat_map(|s| &s.rows).map(Vec::len).sum();
    if cells > MAX_CELLS {
        return invalid("The report is too large for one workbook.");
    }
    let mut names = std::collections::HashSet::new();
    input
        .into_iter()
        .map(|s| {
            // Excel's limits: 31 characters, none of []:*?/\, unique.
            let mut name: String = s
                .name
                .chars()
                .filter(|c| !r"[]:*?/\".contains(*c) && !c.is_control())
                .take(31)
                .collect::<String>()
                .trim()
                .to_string();
            if name.is_empty() {
                name = "Sheet".into();
            }
            let base = name.clone();
            let mut n = 2;
            while !names.insert(name.to_lowercase()) {
                let tail = format!(" {n}");
                name = format!(
                    "{}{tail}",
                    base.chars().take(31 - tail.len()).collect::<String>()
                );
                n += 1;
            }
            let rows = s
                .rows
                .into_iter()
                .map(|r| {
                    r.into_iter()
                        .map(|v| match v {
                            serde_json::Value::Null => Ok(Cell::Empty),
                            serde_json::Value::Number(n) => Ok(n
                                .as_f64()
                                .filter(|f| f.is_finite())
                                .map_or(Cell::Empty, Cell::Number)),
                            serde_json::Value::String(s) => Ok(Cell::Text(s)),
                            serde_json::Value::Bool(b) => {
                                Ok(Cell::Text(if b { "yes" } else { "no" }.into()))
                            }
                            _ => Err(AppError::Validation(
                                "A report cell holds an unexpected value.".into(),
                            )),
                        })
                        .collect::<AppResult<Vec<_>>>()
                })
                .collect::<AppResult<Vec<_>>>()?;
            Ok(Sheet {
                name,
                rows,
                freeze_rows: 1,
                freeze_cols: 1,
                widths: s.widths.into_iter().map(|w| w.clamp(4.0, 80.0)).collect(),
            })
        })
        .collect()
}

/// Save report tables as an Excel workbook. `None` when the dialog was cancelled.
#[tauri::command]
pub async fn analytics_export_xlsx(
    app: AppHandle,
    state: St<'_>,
    sheets_in: Vec<SheetIn>,
    default_name: String,
) -> AppResult<Option<Exported>> {
    let sheets = sheets(sheets_in)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || crate::xlsx::write(&sheets))
        .await
        .map_err(|e| AppError::Unavailable(format!("export failed: {e}")))??;
    let Some(path) = ask_save_path(&app, &default_name, "Excel workbook", "xlsx").await? else {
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sheet_names_follow_excels_rules() {
        let s = sheets(vec![
            SheetIn {
                name: "Grades: term 1/2".into(),
                rows: vec![vec![json!("a"), json!(1.5), json!(null)]],
                widths: vec![1.0],
            },
            SheetIn {
                name: "grades  term 12".into(),
                rows: vec![],
                widths: vec![],
            },
            SheetIn {
                name: "".into(),
                rows: vec![],
                widths: vec![],
            },
        ])
        .unwrap();
        assert_eq!(s[0].name, "Grades term 12");
        assert_eq!(s[1].name, "grades  term 12");
        assert_eq!(s[2].name, "Sheet");
        assert_eq!(
            s[0].rows[0],
            vec![Cell::Text("a".into()), Cell::Number(1.5), Cell::Empty]
        );
        assert_eq!(s[0].widths, vec![4.0]);
        let dup = sheets(vec![
            SheetIn {
                name: "A".into(),
                rows: vec![],
                widths: vec![],
            },
            SheetIn {
                name: "a".into(),
                rows: vec![],
                widths: vec![],
            },
        ])
        .unwrap();
        assert_eq!(dup[1].name, "a 2");
        assert!(sheets(vec![]).is_err());
        assert!(
            sheets(vec![SheetIn {
                name: "x".into(),
                rows: vec![vec![json!({"a": 1})]],
                widths: vec![]
            }])
            .is_err()
        );
    }
}
