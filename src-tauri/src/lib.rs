mod ai;
mod analytics;
mod archive;
mod assessments;
mod backup;
mod citation;
mod commands;
mod community;
mod concept_maps;
mod db;
mod differentiation;
mod documents;
mod error;
mod export;
mod extract;
mod gradebook;
mod library;
mod models;
mod packages;
mod planning;
mod plugins;
mod portfolio;
mod repo;
mod search;
mod state;
mod students;
mod substitute;
mod trash;
mod workspace;
mod xlsx;

/// Packing and signing plugins, for the `edplugin` example (plugin authors). Not part of the app.
#[doc(hidden)]
pub mod plugin_tool {
    pub use crate::plugins::tool::*;
}

/// Building and signing a community library, for the `edlibrary` example. Not part of the app.
#[doc(hidden)]
pub mod library_tool {
    pub use crate::community::tool::*;
}

use std::sync::Arc;
use std::time::Duration;

use tauri::{Manager, RunEvent};

use models::Health;
use state::{AppState, Paths};

/// Default hours between automatic backups (setting `backup.intervalHours`; 0 turns them off).
const DEFAULT_BACKUP_HOURS: f64 = 6.0;
/// Skip the on-exit backup when any backup is younger than this.
const EXIT_BACKUP_THROTTLE_MIN: i64 = 30;

/// Marker in `app_meta` while EduDesk runs; still present at start-up = the last session crashed.
const SESSION_KEY: &str = "session_open";

fn open_state(app: &tauri::AppHandle) -> Result<AppState, Box<dyn std::error::Error>> {
    // EDUDESK_DATA_DIR keeps the workspace in another folder (portable installs, testing).
    let data_dir = match std::env::var_os("EDUDESK_DATA_DIR") {
        Some(dir) if !dir.is_empty() => std::path::PathBuf::from(dir),
        _ => app.path().app_data_dir()?,
    };
    let logs_dir = app.path().app_log_dir()?;
    let backups_dir = data_dir.join("backups");
    std::fs::create_dir_all(&backups_dir)?;
    let db_path = data_dir.join("edudesk.db");
    let mut health = Health::default();
    let opened = db::open(&db_path, |conn, from| {
        backup::create(conn, &backups_dir, "pre_migration", Some(format!("Before upgrading from schema v{from}"))).map(|_| ())
    })
    .map(|(mut conn, report)| {
        log::info!("database ready at {} (created: {}, migrated from: {:?})", db_path.display(), report.created, report.migrated_from);
        health.unclean_shutdown = repo::get_meta(&conn, SESSION_KEY).ok().flatten().is_some();
        if health.unclean_shutdown {
            log::warn!("the previous session did not shut down normally");
        }
        // Integrity check on every start: fast at this size, and a damaged file must never be written to.
        if let Some(problem) = backup::integrity_problem(&conn) {
            log::error!("integrity check failed: {problem}");
            health.read_only_reason = Some(format!(
                "the database failed its integrity check ({problem}). Restore a backup in Settings → Storage & backups."
            ));
        } else {
            let _ = repo::set_meta(&conn, SESSION_KEY, &db::now());
            if repo::get_meta(&conn, "created_with_version").ok().flatten().is_none() {
                let _ = repo::set_meta(&conn, "created_with_version", env!("CARGO_PKG_VERSION"));
            }
            empty_expired_trash(&mut conn, &backups_dir);
            match library::remove_unused_files(&conn, &data_dir) {
                Ok(0) => {}
                Ok(n) => log::info!("removed {n} stored file(s) no resource uses"),
                Err(e) => log::warn!("could not tidy the file store: {e}"),
            }
            match search::rebuild(&conn) {
                Ok(n) => log::info!("search index rebuilt ({n} entries)"),
                Err(e) => log::warn!("search index could not be rebuilt: {e}"),
            }
        }
        conn
    });
    if let Err(e) = &opened {
        log::error!("could not open the database at {}: {e}", db_path.display());
    }
    Ok(AppState::new(
        Paths {
            data_dir,
            db_path,
            backups_dir,
            logs_dir,
        },
        opened,
        health,
    ))
}

/// Items stay in the Trash for 30 days; older ones are deleted at start-up, after a safety backup.
fn empty_expired_trash(conn: &mut rusqlite::Connection, backups_dir: &std::path::Path) {
    let cutoff = trash::expiry_cutoff();
    match trash::count_older_than(conn, &cutoff) {
        Ok(0) => {}
        Ok(n) => {
            let note = format!(
                "Before emptying {n} item(s) older than {} days from the Trash",
                trash::RETENTION_DAYS
            );
            if let Err(e) = backup::create(conn, backups_dir, "pre_delete", Some(note)) {
                log::warn!("expired Trash items kept: the safety backup failed ({e})");
                return;
            }
            match trash::purge(conn, Some(&cutoff)) {
                Ok(n) => log::info!("deleted {n} expired item(s) from the Trash"),
                Err(e) => log::warn!("could not empty expired Trash items: {e}"),
            }
        }
        Err(e) => log::warn!("could not check the Trash: {e}"),
    }
}

/// Log panics (with location) to the log file before the default handler runs.
fn install_panic_logger() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        default(info);
    }));
}

fn backup_interval_hours(st: &AppState) -> f64 {
    st.with_conn(|c| repo::get_setting(c, "backup.intervalHours"))
        .ok()
        .flatten()
        .and_then(|v| v.as_f64())
        .unwrap_or(DEFAULT_BACKUP_HOURS)
}

/// Background thread: an automatic backup at start-up when the last one is older than the
/// interval, then again every interval while EduDesk runs.
fn start_backup_scheduler(st: Arc<AppState>) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(15));
        loop {
            let hours = backup_interval_hours(&st);
            // Never back up (and rotate away good copies) while the database is damaged.
            if hours > 0.0 && st.health().read_only_reason.is_none() {
                let due = match backup::last_backup_at(&st.paths.backups_dir) {
                    None => true,
                    Some(at) => (chrono::Utc::now() - at).num_minutes() as f64 >= hours * 60.0,
                };
                if due {
                    let result =
                        st.with_conn(|c| backup::create(c, &st.paths.backups_dir, "auto", None));
                    match result {
                        Ok(_) => {
                            if let Err(e) = backup::rotate(&st.paths.backups_dir) {
                                log::warn!("backup rotation failed: {e}");
                            }
                        }
                        Err(e) => log::error!("automatic backup failed: {e}"),
                    }
                }
            }
            std::thread::sleep(Duration::from_secs(60));
        }
    });
}

fn on_exit(st: &AppState) {
    if st.health().read_only_reason.is_some() {
        return;
    }
    // A normal shutdown: clear the crash marker.
    let _ = st.with_conn(|c| repo::delete_meta(c, SESSION_KEY));
    if backup_interval_hours(st) <= 0.0 {
        return;
    }
    if let Some(at) = backup::last_backup_at(&st.paths.backups_dir)
        && (chrono::Utc::now() - at).num_minutes() < EXIT_BACKUP_THROTTLE_MIN
    {
        return;
    }
    match st.with_conn(|c| backup::create(c, &st.paths.backups_dir, "on_exit", None)) {
        Ok(_) => {
            let _ = backup::rotate(&st.paths.backups_dir);
        }
        Err(e) => log::error!("backup on exit failed: {e}"),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_panic_logger();
    let app = plugins::serve::register(tauri::Builder::default())
        // Must be first: a second launch focuses the running window instead of opening the database twice.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Info
                } else {
                    log::LevelFilter::Warn
                })
                .build(),
        )
        .setup(|app| {
            let st = Arc::new(open_state(app.handle())?);
            // With a privacy lock set, student records stay closed until the passphrase is given.
            if st
                .with_conn(|c| students::lock::enabled(c))
                .unwrap_or(false)
            {
                st.locked.store(true, std::sync::atomic::Ordering::SeqCst);
            }
            // The web view may show stored library files (images, PDFs, media), and nothing else.
            let files = library::files_dir(&st.paths.data_dir);
            std::fs::create_dir_all(&files)?;
            app.asset_protocol_scope().allow_directory(&files, true)?;
            start_backup_scheduler(st.clone());
            commands::start_text_indexer(app.handle().clone(), st.clone());
            export::warm_up();
            plugins::tidy_dir(&st.paths.data_dir);
            community::tidy_downloads(&st.paths.data_dir, &[]);
            app.manage(st);
            app.manage(ai::commands::Runs::default());
            app.manage(plugins::broker::Limiter::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::workspace_load,
            commands::workspace_apply,
            commands::workspace_import,
            commands::workspace_mark_initialized,
            commands::sample_remove,
            commands::trash_move,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_delete,
            commands::trash_empty,
            commands::search_content,
            commands::drafts_save,
            commands::drafts_clear,
            commands::settings_set,
            commands::modules_save,
            commands::nav_save,
            commands::data_info,
            commands::backup_list,
            commands::backup_create,
            commands::backup_set_pinned,
            commands::backup_delete,
            commands::backup_restore,
            commands::archive_create,
            commands::archive_inspect,
            commands::archive_restore,
            ai::commands::ai_state,
            ai::commands::ai_profile_save,
            ai::commands::ai_profile_delete,
            ai::commands::ai_key_set,
            ai::commands::ai_key_clear,
            ai::commands::ai_test,
            ai::commands::ai_routes_save,
            ai::commands::ai_settings_save,
            ai::commands::ai_private_terms_save,
            ai::commands::ai_preview,
            ai::commands::ai_run,
            ai::commands::ai_cancel,
            ai::commands::ai_usage,
            ai::commands::ai_usage_clear,
            ai::commands::ai_proposals,
            ai::commands::ai_proposal_decide,
            ai::commands::ai_source_prepare,
            ai::commands::ai_source_set_offset,
            ai::commands::ai_source_pages,
            ai::commands::ai_analyses,
            ai::commands::ai_analysis,
            ai::commands::ai_analysis_status,
            commands::open_folder,
            commands::file_open_text,
            commands::file_save_text,
            commands::library_info,
            commands::resources_import,
            commands::resources_import_cancel,
            commands::resource_open,
            commands::resource_text,
            commands::citation_lookup,
            commands::open_url,
            commands::export_document,
            commands::export_open,
            students::commands::lock_status,
            students::commands::lock_enable,
            students::commands::lock_disable,
            students::commands::lock_set_idle,
            students::commands::lock_now,
            students::commands::lock_unlock,
            students::commands::students_list,
            students::commands::student_save,
            students::commands::students_enroll,
            students::commands::students_unenroll,
            students::commands::students_import,
            students::commands::students_erase,
            students::commands::student_mentions,
            students::commands::students_add_samples,
            students::commands::groups_list,
            students::commands::groups_save_set,
            students::commands::attendance_sessions,
            students::commands::attendance_get,
            students::commands::attendance_save,
            students::commands::attendance_delete,
            students::commands::attendance_summary,
            students::commands::participation_list,
            students::commands::participation_add,
            students::commands::participation_delete,
            students::commands::spreadsheet_open,
            assessments::commands::assessments_bank,
            assessments::commands::question_save,
            assessments::commands::questions_import,
            assessments::commands::rubric_save,
            assessments::commands::assessment_save,
            assessments::commands::assessment_versions_make,
            assessments::commands::assessment_version,
            assessments::commands::assessment_version_delete,
            assessments::commands::assessments_add_samples,
            gradebook::commands::gradebook_get,
            gradebook::commands::gradebook_save_setup,
            gradebook::commands::gradebook_save_column,
            gradebook::commands::gradebook_delete_column,
            gradebook::commands::gradebook_move_column,
            gradebook::commands::gradebook_save_scores,
            gradebook::commands::gradebook_add_sample,
            gradebook::commands::gradebook_averages,
            gradebook::commands::gradebook_export,
            planning::commands::planner_settings_get,
            planning::commands::planner_settings_save,
            planning::commands::frameworks_list,
            planning::commands::framework_get,
            planning::commands::framework_create,
            planning::commands::framework_save,
            planning::commands::framework_add_sample,
            planning::commands::outcome_links,
            planning::commands::outcome_links_set,
            planning::commands::outcomes_assessed,
            differentiation::commands::adaptations_list,
            differentiation::commands::adaptation_get,
            differentiation::commands::adaptation_create,
            differentiation::commands::adaptation_save,
            differentiation::commands::adaptations_add_samples,
            concept_maps::commands::concept_maps_list,
            concept_maps::commands::concept_map_get,
            concept_maps::commands::concept_map_create,
            concept_maps::commands::concept_map_save,
            concept_maps::commands::concept_map_duplicate,
            concept_maps::commands::concept_maps_add_samples,
            concept_maps::commands::concept_map_export,
            substitute::commands::substitute_info_get,
            substitute::commands::substitute_info_save,
            substitute::commands::substitute_packets_list,
            substitute::commands::substitute_packet_get,
            substitute::commands::substitute_packet_create,
            substitute::commands::substitute_packet_save,
            substitute::commands::substitute_packet_duplicate,
            substitute::commands::substitute_add_samples,
            substitute::commands::substitute_roster_info,
            substitute::commands::substitute_export,
            portfolio::commands::portfolio_profile_get,
            portfolio::commands::portfolio_profile_save,
            portfolio::commands::portfolio_entries_list,
            portfolio::commands::portfolio_entry_create,
            portfolio::commands::portfolio_entry_save,
            portfolio::commands::portfolio_add_samples,
            portfolio::commands::portfolio_teaching_record,
            analytics::commands::analytics_course_stats,
            analytics::commands::analytics_reports_list,
            analytics::commands::analytics_report_save,
            analytics::commands::analytics_report_delete,
            analytics::commands::analytics_export_xlsx,
            packages::commands::packages_summary,
            packages::commands::packages_export,
            packages::commands::packages_inspect,
            packages::commands::packages_import,
            packages::commands::packages_history,
            plugins::commands::plugins_list,
            plugins::commands::plugins_inspect,
            plugins::commands::plugins_install,
            plugins::commands::plugins_set_enabled,
            plugins::commands::plugins_set_granted,
            plugins::commands::plugins_remove,
            plugins::commands::plugins_settings_save,
            plugins::commands::plugins_audit,
            plugins::commands::plugins_call,
            plugins::commands::plugins_frame_stopped,
            community::commands::community_check,
            community::commands::community_add,
            community::commands::community_list,
            community::commands::community_refresh,
            community::commands::community_remove,
            community::commands::community_get,
            documents::commands::documents_list,
            documents::commands::document_get,
            documents::commands::document_create,
            documents::commands::document_save,
            documents::commands::document_duplicate,
            documents::commands::document_versions,
            documents::commands::document_version_save,
            documents::commands::document_version_restore,
            documents::commands::document_version_delete,
            documents::commands::documents_add_samples,
            documents::commands::document_image_pick,
            documents::commands::document_image_add,
            documents::commands::document_image_from_resource,
            documents::commands::document_import_pptx,
            documents::commands::document_open_original,
            documents::commands::document_export,
        ])
        .build(tauri::generate_context!())
        .expect("error while building EduDesk");

    app.run(|handle, event| {
        if let RunEvent::Exit = event
            && let Some(st) = handle.try_state::<Arc<AppState>>()
        {
            on_exit(&st);
        }
    });
}
