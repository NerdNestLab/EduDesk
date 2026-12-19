//! Commands for the community library. Every one that reaches the network is something the
//! teacher asked for: checking an address, refreshing a library, getting an entry.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::{Library, LibraryPreview};
use crate::commands::{St, blocking};
use crate::error::{AppResult, invalid};

/// Check the library at `address` (its signature and index) without adding it.
#[tauri::command]
pub async fn community_check(state: St<'_>, address: String) -> AppResult<LibraryPreview> {
    let fetched = blocking(&state, move |_| {
        super::fetch(&super::index_address(&address)?)
    })
    .await?;
    let preview = state.with_conn(|c| super::preview(c, &fetched))?;
    *state
        .inspected_library
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = Some(fetched);
    Ok(preview)
}

/// Add the library `community_check` showed, pinning the key the teacher saw.
#[tauri::command]
pub async fn community_add(state: St<'_>, public_key: String) -> AppResult<Library> {
    let Some(fetched) = state
        .inspected_library
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    else {
        return invalid("Check the library's address first.");
    };
    state.with_write(|c| super::add(c, &fetched, &public_key))
}

#[tauri::command]
pub async fn community_list(state: St<'_>) -> AppResult<Vec<Library>> {
    state.with_conn(|c| super::list(c))
}

/// Fetch a library's index again (same key, not older).
#[tauri::command]
pub async fn community_refresh(state: St<'_>, id: String) -> AppResult<Library> {
    blocking(&state, move |st| {
        let address = st.with_conn(|c| super::address_of(c, &id))?;
        let fetched = super::fetch(&address)?;
        st.with_write(|c| super::refresh(c, &id, &fetched))
    })
    .await
}

/// Forget a library (what was imported or installed from it stays).
#[tauri::command]
pub async fn community_remove(state: St<'_>, id: String) -> AppResult<()> {
    state.with_write(|c| super::remove(c, &id))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    entry_id: String,
    received: u64,
    total: u64,
}

/// What a download turned out to be, checked and ready for the usual preview.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Got {
    Package { preview: crate::packages::Preview },
    Plugin { preview: crate::plugins::Preview },
}

/// Download an entry, check it against the signed index, then check it as a package or plugin
/// would be checked when picked from a file. Nothing is imported or installed here: the window
/// shows the preview and the teacher decides, with `packages_import` or `plugins_install`.
#[tauri::command]
pub async fn community_get(
    app: AppHandle,
    state: St<'_>,
    library_id: String,
    entry_id: String,
) -> AppResult<Got> {
    let keep: Vec<std::path::PathBuf> = {
        let pkg = state
            .inspected_package
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let plg = state
            .inspected_plugin
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
            .map(|(p, _, _)| p.clone());
        pkg.into_iter()
            .chain(plg)
            .filter_map(|p| p.parent().map(|d| d.to_path_buf()))
            .collect()
    };
    let (path, entry) = blocking(&state, move |st| {
        let (u, e) = st.with_conn(|c| super::entry(c, &library_id, &entry_id))?;
        let data_dir = st.paths.data_dir.clone();
        super::tidy_downloads(&data_dir, &keep);
        let dir = super::downloads_dir(&data_dir).join(crate::ai::new_id("dl"));
        let name = super::download_name(&u, &e);
        let mut last = 0u64;
        let id = e.id.clone();
        let path = super::download(&u, e.size, &e.sha256, &dir, &name, |received, total| {
            // A few hundred updates at most.
            if received == total || received - last >= (total / 200).max(256 * 1024) {
                last = received;
                let _ = app.emit(
                    "community://progress",
                    Progress {
                        entry_id: id.clone(),
                        received,
                        total,
                    },
                );
            }
        })
        .inspect_err(|_| {
            let _ = std::fs::remove_dir_all(&dir);
        })?;
        st.with_write(|c| super::record_download(c, &library_id, &e))?;
        Ok((path, e))
    })
    .await?;
    if entry.kind == "plugin" {
        let read_from = path.clone();
        let (preview, digest) = blocking(&state, move |st| {
            let checked = crate::plugins::check_bundle(crate::plugins::read_zip(&read_from)?)?;
            let name = crate::commands::file_name(&read_from);
            let p = st.with_conn(|c| crate::plugins::preview(c, &checked, "file", &name))?;
            Ok((p, checked.digest))
        })
        .await?;
        *state
            .inspected_plugin
            .lock()
            .unwrap_or_else(|p| p.into_inner()) = Some((path, "file".into(), digest));
        Ok(Got::Plugin { preview })
    } else {
        let checked = path.clone();
        let preview = blocking(&state, move |st| {
            st.with_write(|c| crate::packages::inspect(c, &checked))
        })
        .await?;
        *state
            .inspected_package
            .lock()
            .unwrap_or_else(|p| p.into_inner()) = Some(path);
        Ok(Got::Package { preview })
    }
}
