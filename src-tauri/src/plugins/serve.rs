//! Serves plugin files to their sandboxed frames through the `edplugin` protocol
//! (`edplugin://localhost/<id>/<path>`; `http://edplugin.localhost/<id>/<path>` on Windows).
//!
//! Every answer carries a content security policy that lets the page load only its own files and
//! the host's SDK, and reach nothing else: no network, no frames, no workers, no forms. A file is
//! served only while its plugin may run, and only if it still matches the checksum recorded when
//! the plugin was installed.

use std::fs;
use std::path::Path;

use rusqlite::Connection;

use super::{content_type, get, plugin_dir, settings, sha256, stopped_reason, valid_path};

pub const SCHEME: &str = "edplugin";
pub const SDK_PATH: &str = "/_sdk/edudesk-plugin.js";
const SDK: &str = include_str!("sdk.js");

/// The ways the protocol's addresses are written on the different platforms.
fn bases() -> [String; 3] {
    [
        format!("http://{SCHEME}.localhost"),
        format!("https://{SCHEME}.localhost"),
        format!("{SCHEME}://localhost"),
    ]
}

/// The policy for plugin `id`'s pages: its own files and the SDK, nothing else.
pub fn csp(id: &str) -> String {
    let own: Vec<String> = bases().iter().map(|b| format!("{b}/{id}/")).collect();
    let sdk: Vec<String> = bases().iter().map(|b| format!("{b}{SDK_PATH}")).collect();
    let own = own.join(" ");
    format!(
        "default-src 'none'; script-src {own} {sdk}; style-src {own} 'unsafe-inline'; img-src {own} data: blob:; \
         font-src {own} data:; media-src 'none'; connect-src 'none'; frame-src 'none'; child-src 'none'; \
         worker-src 'none'; object-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'; \
         require-trusted-types-for 'script'; trusted-types default; webrtc 'block'; sandbox allow-scripts",
        sdk = sdk.join(" ")
    )
}

/// The policy for every other file: if one is opened as a page, nothing in it runs.
const STATIC_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

const PERMISSIONS_POLICY: &str = "accelerometer=(), autoplay=(), bluetooth=(), camera=(), clipboard-read=(), \
     clipboard-write=(), display-capture=(), encrypted-media=(), fullscreen=(), gamepad=(), geolocation=(), \
     gyroscope=(), hid=(), idle-detection=(), magnetometer=(), microphone=(), midi=(), payment=(), \
     publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), web-share=(), xr-spatial-tracking=()";

#[derive(Debug, Clone, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

fn status(code: u16) -> Reply {
    Reply {
        status: code,
        headers: vec![
            ("Content-Type", "text/plain; charset=utf-8".into()),
            ("Cache-Control", "no-store".into()),
            (
                "Content-Security-Policy",
                "default-src 'none'; sandbox".into(),
            ),
        ],
        body: match code {
            403 => b"This plugin is not running.".to_vec(),
            405 => b"Only GET.".to_vec(),
            _ => b"Not found.".to_vec(),
        },
    }
}

/// `page_of`: the plugin whose page this is (it gets that plugin's policy); `None` for other files.
fn ok(page_of: Option<&str>, kind: &str, body: Vec<u8>) -> Reply {
    Reply {
        status: 200,
        headers: vec![
            ("Content-Type", kind.to_string()),
            (
                "Content-Security-Policy",
                page_of.map(csp).unwrap_or_else(|| STATIC_CSP.into()),
            ),
            ("X-Content-Type-Options", "nosniff".into()),
            ("Cache-Control", "no-store".into()),
            ("Referrer-Policy", "no-referrer".into()),
            ("X-DNS-Prefetch-Control", "off".into()),
            ("Permissions-Policy", PERMISSIONS_POLICY.into()),
        ],
        body,
    }
}

/// Put the SDK first in an HTML page, so it runs before any of the plugin's own scripts.
pub fn inject_sdk(html: &[u8]) -> Vec<u8> {
    let tag = format!("<script src=\"{SDK_PATH}\"></script>");
    let text = String::from_utf8_lossy(html);
    let lower = text.to_ascii_lowercase();
    // After <head ...>, else after <!doctype ...>, else at the very start.
    let at = lower
        .find("<head")
        .and_then(|i| lower[i..].find('>').map(|j| i + j + 1))
        .or_else(|| {
            lower
                .find("<!doctype")
                .and_then(|i| lower[i..].find('>').map(|j| i + j + 1))
        })
        .unwrap_or(0);
    let mut out = String::with_capacity(text.len() + tag.len());
    out.push_str(&text[..at]);
    out.push_str(&tag);
    out.push_str(&text[at..]);
    out.into_bytes()
}

/// Answer a request for `path` (the URL path, e.g. `/org.example.timer/index.html`).
pub fn respond(conn: &Connection, data_dir: &Path, method: &str, path: &str) -> Reply {
    if method != "GET" && method != "HEAD" {
        return status(405);
    }
    if path == SDK_PATH {
        return ok(
            None,
            "text/javascript; charset=utf-8",
            SDK.as_bytes().to_vec(),
        );
    }
    let Some((id, file)) = path.strip_prefix('/').and_then(|p| p.split_once('/')) else {
        return status(404);
    };
    if !super::valid_id(id) || !valid_path(file) {
        return status(404);
    }
    let row = match get(conn, id) {
        Ok(Some(r)) => r,
        Ok(None) => return status(404),
        Err(e) => {
            log::warn!("plugin file request failed: {e}");
            return status(404);
        }
    };
    let running = settings(conn)
        .map(|s| stopped_reason(&row, s).is_none())
        .unwrap_or(false);
    if !running {
        return status(403);
    }
    let Some(entry) = row.files.iter().find(|f| f.path == file) else {
        return status(404);
    };
    let Some(kind) = content_type(file) else {
        return status(404);
    };
    let Ok(bytes) = fs::read(plugin_dir(data_dir, id).join(file)) else {
        return status(404);
    };
    if bytes.len() as u64 != entry.size || sha256(&bytes) != entry.sha256 {
        log::warn!("plugin {id}: {file} was changed on disk after it was installed; not served");
        // Shown in the plugin's Activity. A read-only database just skips the note.
        let _ = super::audit(
            conn,
            id,
            "file check",
            "blocked",
            &format!("{file} was changed after it was installed, so it was not loaded"),
        );
        return status(403);
    }
    if kind.starts_with("text/html") {
        ok(Some(id), kind, inject_sdk(&bytes))
    } else {
        ok(None, kind, bytes)
    }
}

/// Register the protocol. Requests are answered off the window's thread.
pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    use std::sync::Arc;
    use tauri::Manager;
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, |ctx, request, responder| {
        let app = ctx.app_handle().clone();
        let from_main = ctx.webview_label() == "main";
        let method = request.method().as_str().to_string();
        let path = request.uri().path().to_string();
        std::thread::spawn(move || {
            let reply = match app.try_state::<Arc<crate::state::AppState>>() {
                Some(st) if from_main => st
                    .with_conn(|c| Ok(respond(c, &st.paths.data_dir, &method, &path)))
                    .unwrap_or_else(|_| status(404)),
                _ => status(404),
            };
            let mut res = tauri::http::Response::builder().status(reply.status);
            for (k, v) in &reply.headers {
                res = res.header(*k, v);
            }
            let body = if method == "HEAD" {
                Vec::new()
            } else {
                reply.body
            };
            match res.body(body) {
                Ok(r) => responder.respond(r),
                Err(e) => log::warn!("plugin file answer failed: {e}"),
            }
        });
    })
}
