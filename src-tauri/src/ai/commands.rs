//! Tauri commands of the AI gateway.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use super::keys::{self, Storage};
use super::run::{self, AiEvent, AiRequest, Payload, RunMeta};
use super::store::{self, AiSettings, Profile, Proposal, Route, UsageRow};
use super::{AiError, DataClass, Locality, ModelInfo, TASKS, providers};
use super::{analysis, sources};
use crate::error::{AppError, AppResult, invalid};
use crate::state::AppState;

/// Requests in flight, so Stop can end them.
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, RunEntry>>);

struct RunEntry {
    meta: Arc<Mutex<RunMeta>>,
    channel: Channel<AiEvent>,
    handle: Option<tauri::async_runtime::JoinHandle<()>>,
}

impl Runs {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, RunEntry>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView {
    #[serde(flatten)]
    pub profile: Profile,
    pub locality: Locality,
    pub has_key: bool,
    /// `keychain` or `session`; none without a key.
    pub key_storage: Option<Storage>,
    pub endpoint: Option<String>,
}

fn view(p: Profile) -> ProfileView {
    let storage = keys::session_storage(&p.id).or(p.key_hint.as_ref().map(|_| Storage::Keychain));
    ProfileView {
        locality: p.locality(),
        has_key: storage.is_some(),
        key_storage: storage,
        endpoint: p.endpoint(),
        profile: p,
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub id: &'static str,
    pub classes: &'static [DataClass],
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiState {
    pub profiles: Vec<ProfileView>,
    pub routes: Vec<Route>,
    pub settings: AiSettings,
    pub private_terms: Vec<String>,
    pub month_spend: f64,
    pub tasks: Vec<TaskInfo>,
    pub default_classes: Vec<DataClass>,
    /// Development builds offer the test provider.
    pub dev_build: bool,
}

#[tauri::command]
pub fn ai_state(state: State<'_, Arc<AppState>>) -> AppResult<AiState> {
    state.with_conn(|c| {
        Ok(AiState {
            profiles: store::profiles(c)?.into_iter().map(view).collect(),
            routes: store::routes(c)?,
            settings: store::settings(c)?,
            private_terms: store::private_terms(c)?,
            month_spend: store::month_spend(c)?,
            tasks: TASKS
                .iter()
                .map(|(id, classes)| TaskInfo { id, classes })
                .collect(),
            default_classes: store::default_classes(),
            dev_build: cfg!(debug_assertions),
        })
    })
}

#[tauri::command]
pub fn ai_profile_save(
    state: State<'_, Arc<AppState>>,
    mut profile: Profile,
) -> AppResult<ProfileView> {
    state.with_write(|c| {
        let existing = store::profile(c, &profile.id)?;
        if existing.is_none() && profile.allowed_classes.is_empty() {
            profile.allowed_classes = store::default_classes();
        }
        store::save_profile(c, &profile)?;
        let saved =
            store::profile(c, &profile.id)?.ok_or_else(|| AppError::NotFound("provider".into()))?;
        // The first provider becomes the default.
        let mut s = store::settings(c)?;
        if s.default_profile_id.is_none() {
            s.default_profile_id = Some(saved.id.clone());
            store::save_settings(c, &s)?;
        }
        Ok(view(saved))
    })
}

#[tauri::command]
pub fn ai_profile_delete(state: State<'_, Arc<AppState>>, id: String) -> AppResult<()> {
    state.with_write(|c| {
        store::delete_profile(c, &id)?;
        let mut s = store::settings(c)?;
        if s.default_profile_id.as_deref() == Some(id.as_str()) {
            s.default_profile_id = store::profiles(c)?.first().map(|p| p.id.clone());
            store::save_settings(c, &s)?;
        }
        Ok(())
    })?;
    keys::clear(&id);
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeySaved {
    pub storage: Storage,
    pub hint: String,
}

/// Store a key (write-only: it is never sent back to the window).
#[tauri::command]
pub fn ai_key_set(
    state: State<'_, Arc<AppState>>,
    profile_id: String,
    key: String,
) -> AppResult<KeySaved> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return invalid("Paste the API key.");
    }
    if key.len() > 1000 || key.chars().any(char::is_whitespace) {
        return invalid("That does not look like an API key (it has spaces or is very long).");
    }
    state.with_conn(|c| {
        store::profile(c, &profile_id)?.ok_or_else(|| AppError::NotFound("provider".into()))?;
        Ok(())
    })?;
    let storage = keys::set(&profile_id, &key);
    let hint = keys::hint(&key);
    state.with_write(|c| store::set_key_hint(c, &profile_id, Some(&hint)))?;
    Ok(KeySaved { storage, hint })
}

#[tauri::command]
pub fn ai_key_clear(state: State<'_, Arc<AppState>>, profile_id: String) -> AppResult<()> {
    keys::clear(&profile_id);
    state.with_write(|c| store::set_key_hint(c, &profile_id, None))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub models: Vec<ModelInfo>,
    pub latency_ms: u64,
}

/// Check the connection and key by listing the models (no tokens are used).
#[tauri::command]
pub async fn ai_test(state: State<'_, Arc<AppState>>, profile_id: String) -> AppResult<TestResult> {
    let profile = state
        .with_conn(|c| store::profile(c, &profile_id))?
        .ok_or_else(|| AppError::NotFound("provider".into()))?;
    let key = keys::get(&profile.id);
    let started = std::time::Instant::now();
    let models = providers::list_models(&profile, key)
        .await
        .map_err(AppError::from)?;
    Ok(TestResult {
        models,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub fn ai_routes_save(state: State<'_, Arc<AppState>>, routes: Vec<Route>) -> AppResult<()> {
    state.with_write(|c| store::save_routes(c, &routes))
}

#[tauri::command]
pub fn ai_settings_save(state: State<'_, Arc<AppState>>, settings: AiSettings) -> AppResult<()> {
    state.with_write(|c| {
        if let Some(id) = &settings.default_profile_id {
            store::profile(c, id)?
                .ok_or_else(|| AppError::Validation("That provider no longer exists.".into()))?;
        }
        store::save_settings(c, &settings)
    })
}

#[tauri::command]
pub fn ai_private_terms_save(
    state: State<'_, Arc<AppState>>,
    terms: Vec<String>,
) -> AppResult<Vec<String>> {
    state.with_write(|c| {
        store::save_private_terms(c, &terms)?;
        store::private_terms(c)
    })
}

#[tauri::command]
pub fn ai_preview(state: State<'_, Arc<AppState>>, request: AiRequest) -> AppResult<Payload> {
    state
        .with_conn(|c| run::preview(c, &request))?
        .map_err(AppError::from)
}

/// Start a request; events arrive on `on_event`. Returns the run id (for Stop).
#[tauri::command]
pub fn ai_run(
    app: AppHandle,
    runs: State<'_, Runs>,
    request: AiRequest,
    on_event: Channel<AiEvent>,
) -> AppResult<String> {
    let run_id = super::new_id("run");
    let meta = Arc::new(Mutex::new(RunMeta {
        task: request.task.clone(),
        ..Default::default()
    }));
    runs.lock().insert(
        run_id.clone(),
        RunEntry {
            meta: meta.clone(),
            channel: on_event.clone(),
            handle: None,
        },
    );
    let id = run_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let state = app.state::<Arc<AppState>>();
        let channel = on_event.clone();
        let emit = move |e: AiEvent| {
            let _ = channel.send(e);
        };
        run::execute(state.inner().as_ref(), &id, request, &emit, &meta).await;
        app.state::<Runs>().lock().remove(&id);
    });
    if let Some(entry) = runs.lock().get_mut(&run_id) {
        entry.handle = Some(handle);
    }
    Ok(run_id)
}

/// Stop a request. What arrived so far stays on screen; the request is logged as stopped.
#[tauri::command]
pub fn ai_cancel(
    state: State<'_, Arc<AppState>>,
    runs: State<'_, Runs>,
    run_id: String,
) -> AppResult<()> {
    let Some(entry) = runs.lock().remove(&run_id) else {
        return Ok(()); // already finished
    };
    if let Some(h) = &entry.handle {
        h.abort();
    }
    let meta = entry.meta.lock().unwrap_or_else(|p| p.into_inner()).clone();
    if !meta.finished && meta.started.is_some() {
        let row = run::usage_row(&meta, "cancelled", Some("ai_cancelled"), (0, 0), None);
        if let Err(e) = state.with_conn(|c| store::record_usage(c, &row)) {
            log::warn!("could not record AI usage: {e}");
        }
    }
    let e = AiError::Cancelled;
    let _ = entry.channel.send(AiEvent::Error {
        code: e.code().into(),
        message: e.to_string(),
    });
    Ok(())
}

#[tauri::command]
pub fn ai_usage(state: State<'_, Arc<AppState>>, since: String) -> AppResult<Vec<UsageRow>> {
    if chrono::NaiveDate::parse_from_str(&since, "%Y-%m-%d").is_err() {
        return invalid("Pick a start date.");
    }
    state.with_conn(|c| store::usage_since(c, &since))
}

#[tauri::command]
pub fn ai_usage_clear(state: State<'_, Arc<AppState>>) -> AppResult<()> {
    state.with_write(|c| store::clear_usage(c))
}

#[tauri::command]
pub fn ai_proposals(
    state: State<'_, Arc<AppState>>,
    lesson_id: String,
) -> AppResult<Vec<Proposal>> {
    state.with_conn(|c| store::pending_proposals(c, &lesson_id))
}

#[tauri::command]
pub fn ai_proposal_decide(
    state: State<'_, Arc<AppState>>,
    id: String,
    decision: String,
) -> AppResult<()> {
    state.with_write(|c| store::decide_proposal(c, &id, &decision))
}

// ── AI modules (Milestone 6) ─────────────────────────────────────────

/// Read a library file page by page (the first time only) and describe it: page count, printed
/// page numbers, chapters found. Reading a large PDF takes a few seconds, off the database lock.
#[tauri::command]
pub async fn ai_source_prepare(
    state: State<'_, Arc<AppState>>,
    resource_id: String,
) -> AppResult<sources::SourceInfo> {
    let blob = state.with_conn(|c| sources::blob_of(c, &resource_id))?;
    if !blob.split {
        let path = crate::library::blob_path(
            &crate::library::files_dir(&state.paths.data_dir),
            &blob.sha256,
            &blob.ext,
        );
        let ext = blob.ext.clone();
        let read = tauri::async_runtime::spawn_blocking(move || crate::extract::pages(&path, &ext))
            .await
            .map_err(|e| AppError::Unavailable(format!("background task failed: {e}")))?;
        let (kind, pages) = match read {
            Ok(x) => x,
            Err(e) => {
                return Err(AppError::Validation(format!(
                    "EduDesk could not read this file: {e}."
                )));
            }
        };
        state.with_write(|c| sources::store_pages(c, &blob.sha256, kind, &pages))?;
    }
    state.with_conn(|c| sources::info(c, &resource_id))
}

/// Printed page number of the file's first page minus one; `None` = automatic.
#[tauri::command]
pub fn ai_source_set_offset(
    state: State<'_, Arc<AppState>>,
    resource_id: String,
    offset: Option<i64>,
) -> AppResult<sources::SourceInfo> {
    if offset.is_some_and(|o| !(-100..=100_000).contains(&o)) {
        return invalid("That page number is out of range.");
    }
    state.with_write(|c| {
        let n = c.execute(
            "UPDATE resources SET page_offset = ?2 WHERE id = ?1",
            rusqlite::params![resource_id, offset],
        )?;
        if n == 0 {
            return Err(AppError::NotFound("library item".into()));
        }
        Ok(())
    })?;
    state.with_conn(|c| sources::info(c, &resource_id))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageText {
    pub page: u32,
    pub label: String,
    pub text: String,
}

/// The stored text of some pages, to check a quotation by eye.
#[tauri::command]
pub fn ai_source_pages(
    state: State<'_, Arc<AppState>>,
    resource_id: String,
    from: u32,
    to: u32,
) -> AppResult<Vec<PageText>> {
    if to < from || to - from > 20 {
        return invalid("Pick at most 20 pages at a time.");
    }
    state.with_conn(|c| {
        let blob = sources::blob_of(c, &resource_id)?;
        let info = sources::info(c, &resource_id)?;
        Ok(sources::pages(c, &blob.sha256, from, to)?
            .into_iter()
            .map(|(page, text)| PageText {
                page,
                label: sources::label(&info.page_kind, page, info.offset),
                text,
            })
            .collect())
    })
}

#[tauri::command]
pub fn ai_analyses(
    state: State<'_, Arc<AppState>>,
    kind: String,
    resource_id: Option<String>,
    lesson_id: Option<String>,
) -> AppResult<Vec<analysis::Analysis>> {
    state.with_conn(|c| analysis::list(c, &kind, resource_id.as_deref(), lesson_id.as_deref()))
}

#[tauri::command]
pub fn ai_analysis(state: State<'_, Arc<AppState>>, id: String) -> AppResult<analysis::Analysis> {
    state.with_conn(|c| analysis::get(c, &id))
}

/// Mark an analysis applied (the teacher created lessons from it) or discarded.
#[tauri::command]
pub fn ai_analysis_status(
    state: State<'_, Arc<AppState>>,
    id: String,
    status: String,
) -> AppResult<()> {
    state.with_write(|c| analysis::set_status(c, &id, &status))
}
