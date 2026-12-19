//! Commands for the plugin host.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use super::broker::{self, Limiter, PluginError};
use super::{
    AuditEntry, EXTENSION, HostSettings, InstallChoices, Installed, Preview, check_bundle,
    read_folder, read_zip,
};
use crate::commands::{St, blocking};
use crate::error::{AppError, AppResult, invalid};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginsState {
    pub plugins: Vec<Installed>,
    pub settings: HostSettings,
    pub api_version: u32,
}

/// Installed plugins and the host's settings.
#[tauri::command]
pub async fn plugins_list(state: St<'_>) -> AppResult<PluginsState> {
    state.with_conn(|c| {
        Ok(PluginsState {
            plugins: super::list(c, &state.paths.data_dir)?,
            settings: super::settings(c)?,
            api_version: super::API_VERSION,
        })
    })
}

/// Ask for a `.edplugin` file (or, in Developer mode, a folder) and check it. Nothing changes.
/// `None` when the dialog was cancelled.
#[tauri::command]
pub async fn plugins_inspect(
    app: AppHandle,
    state: St<'_>,
    folder: bool,
) -> AppResult<Option<Preview>> {
    use tauri_plugin_dialog::DialogExt;
    if folder && !state.with_conn(|c| super::settings(c))?.developer_mode {
        return invalid("Plugins can be installed from a folder only with Developer mode on.");
    }
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let d = app.dialog().file();
        if folder {
            d.blocking_pick_folder()
        } else {
            d.add_filter("EduDesk plugin", &[EXTENSION])
                .blocking_pick_file()
        }
    })
    .await
    .map_err(|e| AppError::Unavailable(format!("file dialog failed: {e}")))?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Unavailable(format!("unsupported location: {e}")))?;
    let source = if folder { "folder" } else { "file" };
    let read_from = path.clone();
    let (preview, digest) = blocking(&state, move |st| {
        let bundle = if folder {
            read_folder(&read_from)?
        } else {
            read_zip(&read_from)?
        };
        let checked = check_bundle(bundle)?;
        let name = crate::commands::file_name(&read_from);
        let p = st.with_conn(|c| super::preview(c, &checked, source, &name))?;
        Ok((p, checked.digest))
    })
    .await?;
    *state
        .inspected_plugin
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = Some((path, source.to_string(), digest));
    Ok(Some(preview))
}

/// Install the plugin `plugins_inspect` checked, with the permissions the teacher allowed. Refused
/// if its files changed since they were checked.
#[tauri::command]
pub async fn plugins_install(state: St<'_>, choices: InstallChoices) -> AppResult<Installed> {
    let Some((path, source, digest)) = state
        .inspected_plugin
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    else {
        return invalid("Choose the plugin to install first.");
    };
    blocking(&state, move |st| {
        let bundle = if source == "folder" { read_folder(&path)? } else { read_zip(&path)? };
        let checked = check_bundle(bundle)?;
        if checked.digest != digest {
            return invalid("The plugin's files changed after they were checked. Open it again to see what it holds now.");
        }
        let data_dir = st.paths.data_dir.clone();
        st.with_write(|c| super::install(c, &data_dir, &checked, &source, &choices))
    })
    .await
}

#[tauri::command]
pub async fn plugins_set_enabled(state: St<'_>, id: String, enabled: bool) -> AppResult<Installed> {
    state.with_write(|c| {
        super::set_enabled(c, &id, enabled)?;
        super::installed_one(c, &state.paths.data_dir, &id)
    })
}

#[tauri::command]
pub async fn plugins_set_granted(
    state: St<'_>,
    id: String,
    granted: Vec<String>,
) -> AppResult<Installed> {
    state.with_write(|c| {
        super::set_granted(c, &id, &granted)?;
        super::installed_one(c, &state.paths.data_dir, &id)
    })
}

/// Remove a plugin; what it saved is kept when `keep_data` is true.
#[tauri::command]
pub async fn plugins_remove(state: St<'_>, id: String, keep_data: bool) -> AppResult<()> {
    blocking(&state, move |st| {
        let data_dir = st.paths.data_dir.clone();
        st.with_write(|c| super::remove(c, &data_dir, &id, keep_data))
    })
    .await
}

/// Developer mode and the switch that turns all plugins off.
#[tauri::command]
pub async fn plugins_settings_save(
    state: St<'_>,
    settings: HostSettings,
) -> AppResult<HostSettings> {
    state.with_write(|c| {
        let before = super::settings(c)?;
        super::save_settings(c, settings)?;
        if before != settings {
            log::info!(
                "plugin settings: developer mode {}, all plugins {}",
                if settings.developer_mode { "on" } else { "off" },
                if settings.all_off { "off" } else { "allowed" }
            );
        }
        super::settings(c)
    })
}

#[tauri::command]
pub async fn plugins_audit(
    state: St<'_>,
    id: String,
    limit: Option<i64>,
) -> AppResult<Vec<AuditEntry>> {
    state.with_conn(|c| super::audit_list(c, &id, limit.unwrap_or(200)))
}

/// A request from a plugin's frame, relayed by the window (which knows which frame sent it).
#[tauri::command]
pub async fn plugins_call(
    state: St<'_>,
    limiter: State<'_, Limiter>,
    id: String,
    method: String,
    params: Value,
) -> Result<Value, PluginError> {
    state
        .with_write(|c| Ok(broker::call(c, &limiter, &id, &method, params)))
        .map_err(PluginError::from)?
}

/// The window stopped a plugin's frame (it tried to leave its page): recorded in its log.
#[tauri::command]
pub async fn plugins_frame_stopped(state: St<'_>, id: String, reason: String) -> AppResult<()> {
    let detail = match reason.as_str() {
        "navigated" => "the page tried to go somewhere else; the plugin was stopped",
        "unresponsive" => "the page stopped answering; the plugin was stopped",
        _ => "the plugin was stopped",
    };
    state.with_write(|c| {
        if super::get(c, &id)?.is_some() {
            super::audit(c, &id, "frame", "blocked", detail)?;
        }
        Ok(())
    })
}
