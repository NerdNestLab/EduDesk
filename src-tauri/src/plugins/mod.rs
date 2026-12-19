//! The plugin host (ADR 0015, docs/02 §2.10).
//!
//! A plugin is a folder of static web files (HTML, JavaScript, CSS, pictures, fonts) with a
//! `plugin.json` manifest, shared as a `.edplugin` zip. It runs in a sandboxed frame of the window
//! with no network and no direct access to anything; it asks the host for data through
//! `broker::call`, which checks the permissions the teacher granted, limits the rate and records
//! every request. This module reads and checks plugin files, verifies signatures, installs,
//! updates and removes plugins, and keeps their settings and audit log.

pub mod broker;
pub mod commands;
pub mod serve;
#[doc(hidden)]
pub mod tool;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::archive::hex;
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};
use crate::repo;

pub const EXTENSION: &str = "edplugin";
pub const MANIFEST: &str = "plugin.json";
pub const SIGNATURE: &str = "signature.json";
const FORMAT: &str = "edplugin";
pub const FORMAT_VERSION: u32 = 1;
/// The version of the API plugins call (`app.info` reports it).
pub const API_VERSION: u32 = 1;
const SIGNED_PREFIX: &str = "EduDesk plugin signature v1\n";

pub const MAX_MANIFEST: u64 = 64 * 1024;
pub const MAX_FILES: usize = 500;
pub const MAX_FILE: u64 = 10 * 1024 * 1024;
pub const MAX_TOTAL: u64 = 25 * 1024 * 1024;
/// Entries a zip may hold at all (skipped ones included), so a crafted file cannot keep us busy.
const MAX_ENTRIES: usize = 5_000;
const MAX_PATH: usize = 200;
const MAX_DEPTH: usize = 12;
/// Audit entries kept per plugin (the newest).
pub const AUDIT_KEEP: i64 = 1_000;

const SETTING_DEVELOPER: &str = "plugins.developerMode";
const SETTING_ALL_OFF: &str = "plugins.allOff";

/// Publishers whose plugins EduDesk trusts by name: (publisher, base64 ed25519 public key).
/// Empty: EduDesk ships with no library and vouches for no publisher (ADR 0015 §3, ADR 0016 §2).
pub const TRUSTED_KEYS: &[(&str, &str)] = &[];

/// Permissions a plugin may ask for. Anything else in a manifest is refused.
pub const PERMISSIONS: &[&str] = &[
    "courses:read",
    "lessons:read",
    "lessons:write",
    "storage",
    "notifications",
];

/// File types a plugin may contain, with the type they are served as. Other files are left out.
const FILE_TYPES: &[(&str, &str)] = &[
    ("html", "text/html; charset=utf-8"),
    ("htm", "text/html; charset=utf-8"),
    ("js", "text/javascript; charset=utf-8"),
    ("mjs", "text/javascript; charset=utf-8"),
    ("css", "text/css; charset=utf-8"),
    ("json", "application/json"),
    ("txt", "text/plain; charset=utf-8"),
    ("md", "text/markdown; charset=utf-8"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
    ("woff", "font/woff"),
    ("woff2", "font/woff2"),
];

/// The type a plugin file is served as, or `None` for files plugins may not contain.
pub fn content_type(path: &str) -> Option<&'static str> {
    let ext = path.rsplit_once('.')?.1.to_ascii_lowercase();
    FILE_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, t)| *t)
}

fn not_a_plugin(why: impl std::fmt::Display) -> AppError {
    AppError::Validation(format!("this is not an EduDesk plugin ({why})"))
}

// ───────────────────────────── manifest ─────────────────────────────

fn default_entry() -> String {
    "index.html".into()
}

/// `plugin.json`. Unknown fields are ignored; a newer `formatVersion` is refused.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub format_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub homepage: Option<String>,
    #[serde(default)]
    pub min_app_version: Option<String>,
    #[serde(default = "default_entry")]
    pub entry: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub page: Option<Page>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub title: String,
}

/// `major.minor.patch`, each at most four digits.
pub fn parse_version(v: &str) -> Option<(u32, u32, u32)> {
    let mut parts = v.split('.');
    let mut next = || -> Option<u32> {
        let p = parts.next()?;
        if p.is_empty() || p.len() > 4 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse().ok()
    };
    let v = (next()?, next()?, next()?);
    parts.next().is_none().then_some(v)
}

/// Plugin ids look like reverse domain names: `org.example.word-count`.
pub fn valid_id(id: &str) -> bool {
    let re = regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$")
        .expect("valid regex");
    (3..=64).contains(&id.len()) && re.is_match(id)
}

fn plain(s: &str, field: &str, max: usize, required: bool) -> AppResult<String> {
    let t = s.trim();
    if required && t.is_empty() {
        return Err(not_a_plugin(format!("its {field} is empty")));
    }
    if t.chars().count() > max {
        return Err(not_a_plugin(format!(
            "its {field} is longer than {max} characters"
        )));
    }
    if t.chars().any(|c| c.is_control()) {
        return Err(not_a_plugin(format!(
            "its {field} holds control characters"
        )));
    }
    Ok(t.to_string())
}

/// Check a manifest and return it tidied (trimmed text, permissions without repeats).
pub fn check_manifest(mut m: Manifest) -> AppResult<Manifest> {
    if m.format != FORMAT {
        return Err(not_a_plugin("its manifest is not a plugin manifest"));
    }
    if m.format_version > FORMAT_VERSION {
        return invalid("this plugin was made for a newer EduDesk; update EduDesk to install it");
    }
    if m.format_version == 0 {
        return Err(not_a_plugin("its format version is 0"));
    }
    if !valid_id(&m.id) {
        return Err(not_a_plugin(format!(
            "its id \"{}\" is not a reverse domain name like org.example.word-count",
            m.id.chars().take(70).collect::<String>()
        )));
    }
    m.name = plain(&m.name, "name", 60, true)?;
    m.description = plain(&m.description, "description", 500, false)?;
    m.author = plain(&m.author, "author", 100, false)?;
    if parse_version(&m.version).is_none() {
        return Err(not_a_plugin("its version is not like 1.0.0"));
    }
    if let Some(h) = &m.homepage {
        let h = h.trim();
        if h.is_empty() {
            m.homepage = None;
        } else if !h.starts_with("https://")
            || h.len() > 200
            || h.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(not_a_plugin("its homepage is not an https:// address"));
        } else {
            m.homepage = Some(h.to_string());
        }
    }
    if let Some(min) = &m.min_app_version {
        let Some(need) = parse_version(min) else {
            return Err(not_a_plugin("its minAppVersion is not like 1.0.0"));
        };
        let have = parse_version(env!("CARGO_PKG_VERSION")).unwrap_or_default();
        if need > have {
            return invalid(format!(
                "this plugin needs EduDesk {min} or newer (this is {}); update EduDesk to install it",
                env!("CARGO_PKG_VERSION")
            ));
        }
    }
    if !valid_path(&m.entry)
        || !matches!(content_type(&m.entry), Some(t) if t.starts_with("text/html"))
    {
        return Err(not_a_plugin("its entry is not an .html file in the plugin"));
    }
    let mut seen = BTreeSet::new();
    let mut perms = Vec::new();
    for p in &m.permissions {
        if !PERMISSIONS.contains(&p.as_str()) {
            return invalid(format!(
                "this plugin asks for a permission EduDesk does not know (\"{}\"); it may need a newer EduDesk",
                p.chars().take(40).collect::<String>()
            ));
        }
        if seen.insert(p.clone()) {
            perms.push(p.clone());
        }
    }
    m.permissions = perms;
    let title = match &m.page {
        Some(p) => plain(&p.title, "page title", 40, false)?,
        None => String::new(),
    };
    m.page = Some(Page {
        title: if title.is_empty() {
            m.name.clone()
        } else {
            title
        },
    });
    Ok(m)
}

// ───────────────────────────── files ─────────────────────────────

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// A path inside a plugin: `/`-separated names of letters, digits, `.`, `_` and `-`, none starting
/// with a dot, and none a name Windows reserves.
pub fn valid_path(p: &str) -> bool {
    if p.is_empty() || p.len() > MAX_PATH {
        return false;
    }
    let segs: Vec<&str> = p.split('/').collect();
    segs.len() <= MAX_DEPTH
        && segs.iter().all(|s| {
            !s.is_empty()
                && !s.starts_with('.')
                && !s.ends_with('.')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                && !RESERVED.contains(
                    &s.split('.')
                        .next()
                        .unwrap_or("")
                        .to_ascii_uppercase()
                        .as_str(),
                )
        })
}

/// Junk that zip tools and editors add (hidden files, `__MACOSX`): left out without a word.
fn is_junk(p: &str) -> bool {
    // `.` and `..` are not junk: a path using them is refused.
    p.split('/').any(|s| {
        (s.starts_with('.') && s != "." && s != "..")
            || s == "__MACOSX"
            || s.eq_ignore_ascii_case("thumbs.db")
    })
}

/// A plugin's files, read from a `.edplugin` zip or a folder.
#[derive(Debug, Clone, Default)]
pub struct Bundle {
    pub files: BTreeMap<String, Vec<u8>>,
    /// Files left out because plugins may not contain that type.
    pub skipped: Vec<String>,
}

impl Bundle {
    fn add(&mut self, path: &str, bytes: Vec<u8>, total: &mut u64) -> AppResult<()> {
        if self.files.keys().any(|k| k.eq_ignore_ascii_case(path)) {
            return Err(not_a_plugin(format!("it holds {path} twice")));
        }
        *total += bytes.len() as u64;
        if *total > MAX_TOTAL {
            return invalid(format!(
                "the plugin is larger than {} MB",
                MAX_TOTAL / 1024 / 1024
            ));
        }
        self.files.insert(path.to_string(), bytes);
        if self.files.len() > MAX_FILES {
            return invalid(format!("the plugin holds more than {MAX_FILES} files"));
        }
        Ok(())
    }

    /// Decide what to do with a file found at `path`: `Some(path)` to read it.
    fn wanted(&mut self, path: &str) -> AppResult<Option<String>> {
        if is_junk(path) {
            return Ok(None);
        }
        if !valid_path(path) {
            return Err(not_a_plugin(format!(
                "it holds a file with a name plugins may not use: {}",
                path.chars().take(80).collect::<String>()
            )));
        }
        if content_type(path).is_none() && path != SIGNATURE {
            if self.skipped.len() < 50 {
                self.skipped.push(path.to_string());
            }
            return Ok(None);
        }
        Ok(Some(path.to_string()))
    }
}

fn read_limited(r: &mut impl Read, limit: u64, path: &str) -> AppResult<Vec<u8>> {
    let mut out = Vec::new();
    r.take(limit + 1).read_to_end(&mut out)?;
    if out.len() as u64 > limit {
        return invalid(format!("{path} is larger than {} MB", limit / 1024 / 1024));
    }
    Ok(out)
}

/// Read a `.edplugin` file.
pub fn read_zip(path: &Path) -> AppResult<Bundle> {
    let f = fs::File::open(path)?;
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(f)).map_err(not_a_plugin)?;
    if zip.len() > MAX_ENTRIES {
        return invalid(format!("the plugin holds more than {MAX_ENTRIES} entries"));
    }
    let mut b = Bundle::default();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(not_a_plugin)?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().map_err(not_a_plugin)?.replace('\\', "/");
        let Some(p) = b.wanted(&name)? else { continue };
        let limit = if p == MANIFEST || p == SIGNATURE {
            MAX_MANIFEST
        } else {
            MAX_FILE
        };
        let bytes = read_limited(&mut entry, limit, &p)?;
        b.add(&p, bytes, &mut total)?;
    }
    Ok(b)
}

/// Read a plugin folder (Developer mode). Links are not followed.
pub fn read_folder(dir: &Path) -> AppResult<Bundle> {
    fn walk(
        base: &Path,
        dir: &Path,
        depth: usize,
        b: &mut Bundle,
        total: &mut u64,
        seen: &mut usize,
    ) -> AppResult<()> {
        if depth > MAX_DEPTH {
            return invalid("the plugin folder is nested too deeply");
        }
        let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            *seen += 1;
            if *seen > MAX_ENTRIES {
                return invalid(format!(
                    "the plugin folder holds more than {MAX_ENTRIES} entries"
                ));
            }
            let meta = fs::symlink_metadata(e.path())?;
            let rel = e
                .path()
                .strip_prefix(base)
                .map_err(|_| not_a_plugin("a file is outside its folder"))?
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if meta.file_type().is_symlink() || is_junk(&rel) {
                continue;
            }
            if meta.is_dir() {
                walk(base, &e.path(), depth + 1, b, total, seen)?;
                continue;
            }
            let Some(p) = b.wanted(&rel)? else { continue };
            let limit = if p == MANIFEST || p == SIGNATURE {
                MAX_MANIFEST
            } else {
                MAX_FILE
            };
            let bytes = read_limited(&mut fs::File::open(e.path())?, limit, &p)?;
            b.add(&p, bytes, total)?;
        }
        Ok(())
    }
    if !dir.is_dir() {
        return Err(not_a_plugin("it is not a folder"));
    }
    let mut b = Bundle::default();
    let (mut total, mut seen) = (0u64, 0usize);
    walk(dir, dir, 0, &mut b, &mut total, &mut seen)?;
    Ok(b)
}

pub fn sha256(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// What a signature covers: every file but `signature.json`, by path (sorted by byte order) and SHA-256.
pub fn signed_message(files: &BTreeMap<String, Vec<u8>>) -> Vec<u8> {
    let mut m = String::from(SIGNED_PREFIX);
    for (p, bytes) in files {
        if p != SIGNATURE {
            m.push_str(p);
            m.push('\n');
            m.push_str(&sha256(bytes));
            m.push('\n');
        }
    }
    m.into_bytes()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignatureFile {
    pub algorithm: String,
    pub public_key: String,
    pub signature: String,
}

/// A short, readable form of a public key: the first 16 bytes of its SHA-256 in groups of four.
pub fn fingerprint(public_key_b64: &str) -> String {
    let raw = B64.decode(public_key_b64).unwrap_or_default();
    let h = sha256(&raw);
    h.as_bytes()[..32]
        .chunks(4)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect::<Vec<_>>()
        .join(" ")
}

#[derive(Debug, Clone, PartialEq)]
pub struct Trust {
    /// `verified`, `signed` or `unsigned`.
    pub level: &'static str,
    pub key: Option<String>,
    pub publisher: Option<String>,
}

/// Check the signature, if any. A signature that does not match the files is always refused.
pub fn check_signature(files: &BTreeMap<String, Vec<u8>>) -> AppResult<Trust> {
    let Some(raw) = files.get(SIGNATURE) else {
        return Ok(Trust {
            level: "unsigned",
            key: None,
            publisher: None,
        });
    };
    let bad = |why: &str| {
        AppError::Validation(format!(
            "its signature cannot be checked ({why}). It cannot be installed."
        ))
    };
    let s: SignatureFile =
        serde_json::from_slice(raw).map_err(|_| bad("signature.json cannot be read"))?;
    if s.algorithm != "ed25519" {
        return Err(bad("unknown signature type"));
    }
    let key: [u8; 32] = B64
        .decode(s.public_key.trim())
        .ok()
        .and_then(|k| k.try_into().ok())
        .ok_or_else(|| bad("the public key is not valid"))?;
    let sig: [u8; 64] = B64
        .decode(s.signature.trim())
        .ok()
        .and_then(|k| k.try_into().ok())
        .ok_or_else(|| bad("the signature is not valid"))?;
    let vk = VerifyingKey::from_bytes(&key).map_err(|_| bad("the public key is not valid"))?;
    vk.verify_strict(&signed_message(files), &Signature::from_bytes(&sig))
        .map_err(|_| {
            AppError::Validation(
                "its signature does not match its files: it was changed after it was signed, or is damaged. It cannot be installed."
                    .into(),
            )
        })?;
    let key_b64 = B64.encode(key);
    let publisher = TRUSTED_KEYS
        .iter()
        .find(|(_, k)| *k == key_b64)
        .map(|(n, _)| n.to_string());
    Ok(Trust {
        level: if publisher.is_some() {
            "verified"
        } else {
            "signed"
        },
        key: Some(key_b64),
        publisher,
    })
}

/// A checked plugin: its tidied manifest, trust and files.
#[derive(Debug, Clone)]
pub struct Checked {
    pub manifest: Manifest,
    pub trust: Trust,
    pub bundle: Bundle,
    /// SHA-256 of the signed message: identifies exactly these files.
    pub digest: String,
}

pub fn check_bundle(bundle: Bundle) -> AppResult<Checked> {
    let raw = bundle
        .files
        .get(MANIFEST)
        .ok_or_else(|| not_a_plugin("it has no plugin.json"))?;
    let manifest: Manifest = serde_json::from_slice(raw)
        .map_err(|e| not_a_plugin(format!("plugin.json cannot be read: {e}")))?;
    let manifest = check_manifest(manifest)?;
    if !bundle.files.contains_key(&manifest.entry) {
        return Err(not_a_plugin(format!(
            "its entry page {} is missing",
            manifest.entry
        )));
    }
    // Frames would give a page a fresh copy of the browser's features, outside the SDK's hardening.
    let frames = regex::Regex::new(
        r"(?i)<\s*/?\s*(i?frame|frameset|object|embed|portal|fencedframe|applet)[\s/>]",
    )
    .expect("valid regex");
    for (p, bytes) in &bundle.files {
        if matches!(content_type(p), Some(t) if t.starts_with("text/html"))
            && frames.is_match(&String::from_utf8_lossy(bytes))
        {
            return invalid(format!(
                "{p} contains a frame, object or embed; plugin pages cannot contain those"
            ));
        }
    }
    let trust = check_signature(&bundle.files)?;
    let digest = sha256(&signed_message(&bundle.files));
    Ok(Checked {
        manifest,
        trust,
        bundle,
        digest,
    })
}

// ───────────────────────────── settings ─────────────────────────────

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostSettings {
    /// Allows unsigned plugins and plugins installed from a folder.
    pub developer_mode: bool,
    /// The kill switch: no plugin runs while it is on.
    pub all_off: bool,
}

pub fn settings(conn: &Connection) -> AppResult<HostSettings> {
    let flag = |k| -> AppResult<bool> {
        Ok(repo::get_setting(conn, k)?
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    };
    Ok(HostSettings {
        developer_mode: flag(SETTING_DEVELOPER)?,
        all_off: flag(SETTING_ALL_OFF)?,
    })
}

pub fn save_settings(conn: &Connection, s: HostSettings) -> AppResult<()> {
    repo::set_setting(conn, SETTING_DEVELOPER, &Value::Bool(s.developer_mode))?;
    repo::set_setting(conn, SETTING_ALL_OFF, &Value::Bool(s.all_off))?;
    Ok(())
}

// ───────────────────────────── installed plugins ─────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

/// A plugin as stored.
#[derive(Debug, Clone)]
pub struct Row {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub homepage: Option<String>,
    pub entry: String,
    pub page_title: String,
    pub permissions: Vec<String>,
    pub granted: Vec<String>,
    pub files: Vec<FileEntry>,
    pub trust: String,
    pub signer_key: Option<String>,
    pub source: String,
    pub enabled: bool,
    pub installed_at: String,
    pub updated_at: String,
}

const ROW_COLS: &str = "id, name, version, description, author, homepage, entry, page_title, permissions_json, \
     granted_json, files_json, trust, signer_key, source, enabled, installed_at, updated_at";

fn row_from(r: &rusqlite::Row<'_>) -> rusqlite::Result<Row> {
    let json = |i: usize| -> rusqlite::Result<String> { r.get(i) };
    Ok(Row {
        id: r.get(0)?,
        name: r.get(1)?,
        version: r.get(2)?,
        description: r.get(3)?,
        author: r.get(4)?,
        homepage: r.get(5)?,
        entry: r.get(6)?,
        page_title: r.get(7)?,
        permissions: serde_json::from_str(&json(8)?).unwrap_or_default(),
        granted: serde_json::from_str(&json(9)?).unwrap_or_default(),
        files: serde_json::from_str(&json(10)?).unwrap_or_default(),
        trust: r.get(11)?,
        signer_key: r.get(12)?,
        source: r.get(13)?,
        enabled: r.get(14)?,
        installed_at: r.get(15)?,
        updated_at: r.get(16)?,
    })
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<Row>> {
    Ok(conn
        .query_row(
            &format!("SELECT {ROW_COLS} FROM plugins WHERE id = ?1"),
            [id],
            row_from,
        )
        .optional()?)
}

pub fn plugins_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins")
}

pub fn plugin_dir(data_dir: &Path, id: &str) -> PathBuf {
    plugins_dir(data_dir).join(id)
}

/// At start-up: remove folders an interrupted install left behind.
pub fn tidy_dir(data_dir: &Path) {
    let Ok(entries) = fs::read_dir(plugins_dir(data_dir)) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        // `.old-<token>-<id>` is an earlier version moved aside; if the new one never arrived, put
        // it back rather than lose the only copy.
        if let Some((_, id)) = name.strip_prefix(".old-").and_then(|r| r.split_once('-'))
            && valid_id(id)
            && !plugin_dir(data_dir, id).exists()
        {
            if let Err(err) = fs::rename(e.path(), plugin_dir(data_dir, id)) {
                log::warn!("could not put back the plugin folder {name}: {err}");
            }
            continue;
        }
        if (name.starts_with(".staging-") || name.starts_with(".old-"))
            && let Err(err) = fs::remove_dir_all(e.path())
        {
            log::warn!("could not remove the leftover plugin folder {name}: {err}");
        }
    }
}

/// Why a plugin cannot run now, or `None` when it can.
pub fn stopped_reason(row: &Row, s: HostSettings) -> Option<&'static str> {
    if s.all_off {
        Some("All plugins are turned off.")
    } else if !row.enabled {
        Some("This plugin is turned off.")
    } else if row.trust == "unsigned" && !s.developer_mode {
        Some("This unsigned plugin runs only with Developer mode on.")
    } else if row.source == "folder" && !s.developer_mode {
        Some("Plugins installed from a folder run only with Developer mode on.")
    } else {
        None
    }
}

/// An installed plugin, for the Plugins page.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub homepage: Option<String>,
    pub entry: String,
    pub page_title: String,
    pub permissions: Vec<String>,
    pub granted: Vec<String>,
    pub trust: String,
    pub fingerprint: Option<String>,
    pub publisher: Option<String>,
    pub source: String,
    pub enabled: bool,
    pub installed_at: String,
    pub updated_at: String,
    pub files: usize,
    pub bytes: u64,
    /// Its files are not all on disk as installed (removed, e.g. after restoring a backup on
    /// another computer, or changed since).
    pub files_missing: bool,
    /// Why it cannot run now, if it cannot.
    pub stopped: Option<String>,
    pub storage_keys: i64,
    pub storage_bytes: i64,
}

fn installed(
    conn: &Connection,
    data_dir: &Path,
    row: Row,
    s: HostSettings,
) -> AppResult<Installed> {
    let dir = plugin_dir(data_dir, &row.id);
    // A cheap look (sizes only); every file is also checked in full each time it is served.
    let files_missing = row.files.iter().any(|f| {
        fs::metadata(dir.join(&f.path))
            .map(|m| !m.is_file() || m.len() != f.size)
            .unwrap_or(true)
    });
    let (storage_keys, storage_bytes): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(length(key) + length(value_json)), 0) FROM plugin_kv WHERE plugin_id = ?1",
        [&row.id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let stopped = if files_missing {
        Some("Its files were changed or removed after it was installed. Remove it and install it again.".to_string())
    } else {
        stopped_reason(&row, s).map(str::to_string)
    };
    Ok(Installed {
        fingerprint: row.signer_key.as_deref().map(fingerprint),
        publisher: row
            .signer_key
            .as_deref()
            .and_then(|k| TRUSTED_KEYS.iter().find(|(_, t)| *t == k))
            .map(|(n, _)| n.to_string()),
        files: row.files.len(),
        bytes: row.files.iter().map(|f| f.size).sum(),
        files_missing,
        stopped,
        storage_keys,
        storage_bytes,
        id: row.id,
        name: row.name,
        version: row.version,
        description: row.description,
        author: row.author,
        homepage: row.homepage,
        entry: row.entry,
        page_title: row.page_title,
        permissions: row.permissions,
        granted: row.granted,
        trust: row.trust,
        source: row.source,
        enabled: row.enabled,
        installed_at: row.installed_at,
        updated_at: row.updated_at,
    })
}

pub fn list(conn: &Connection, data_dir: &Path) -> AppResult<Vec<Installed>> {
    let s = settings(conn)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {ROW_COLS} FROM plugins ORDER BY name COLLATE NOCASE, id"
    ))?;
    let rows = stmt
        .query_map([], row_from)?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|r| installed(conn, data_dir, r, s))
        .collect()
}

pub fn installed_one(conn: &Connection, data_dir: &Path, id: &str) -> AppResult<Installed> {
    let row = get(conn, id)?.ok_or_else(|| AppError::NotFound(format!("plugin {id}")))?;
    installed(conn, data_dir, row, settings(conn)?)
}

// ───────────────────────────── inspect and install ─────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVersion {
    pub version: String,
    pub granted: Vec<String>,
    pub trust: String,
}

/// What the install dialog shows before anything changes.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub homepage: Option<String>,
    pub page_title: String,
    pub permissions: Vec<String>,
    pub trust: String,
    pub fingerprint: Option<String>,
    pub publisher: Option<String>,
    pub source: String,
    pub file_name: String,
    pub files: usize,
    pub bytes: u64,
    pub skipped: Vec<String>,
    /// The version already installed, if any (this is an update).
    pub installed: Option<InstalledVersion>,
    /// Permissions this version asks for that the installed one did not.
    pub new_permissions: Vec<String>,
    /// Why it cannot be installed, if it cannot. Shown instead of the Install button.
    pub blocked: Option<String>,
    pub warnings: Vec<String>,
}

pub fn preview(
    conn: &Connection,
    c: &Checked,
    source: &str,
    file_name: &str,
) -> AppResult<Preview> {
    let s = settings(conn)?;
    let m = &c.manifest;
    let current = get(conn, &m.id)?;
    let mut warnings = Vec::new();
    let mut blocked = None;
    if c.trust.level == "unsigned" && !s.developer_mode {
        blocked = Some(
            "This plugin is not signed, so nobody vouches for where it came from. Unsigned plugins can only be installed with Developer mode on."
                .to_string(),
        );
    } else if source == "folder" && !s.developer_mode {
        blocked =
            Some("Plugins can be installed from a folder only with Developer mode on.".to_string());
    }
    if let Some(cur) = &current {
        if let Some(k) = &cur.signer_key
            && c.trust.key.as_ref() != Some(k)
        {
            blocked = Some(format!(
                "The installed {} was signed by the publisher key {}. This file is {}, so it may not come from the same publisher. Remove the installed plugin first if you trust this one.",
                cur.name,
                fingerprint(k),
                match &c.trust.key {
                    Some(k) => format!("signed by another key ({})", fingerprint(k)),
                    None => "not signed".to_string(),
                }
            ));
        }
        match (parse_version(&m.version), parse_version(&cur.version)) {
            (Some(new), Some(old)) if new < old => warnings.push(format!(
                "This is an older version ({}) than the one installed ({}).",
                m.version, cur.version
            )),
            (Some(new), Some(old)) if new == old => warnings.push(format!(
                "Version {} is already installed; installing replaces its files.",
                m.version
            )),
            _ => {}
        }
    }
    if c.trust.level == "signed" {
        warnings.push(
            "It is signed, but by a publisher EduDesk does not know. Install it only if you trust where you got it. Later versions must be signed with the same key."
                .to_string(),
        );
    }
    if !c.bundle.skipped.is_empty() {
        warnings.push(format!(
            "{} file(s) of a type plugins may not use will be left out.",
            c.bundle.skipped.len()
        ));
    }
    let new_permissions = match &current {
        Some(cur) => m
            .permissions
            .iter()
            .filter(|p| !cur.permissions.contains(p))
            .cloned()
            .collect(),
        None => Vec::new(),
    };
    Ok(Preview {
        id: m.id.clone(),
        name: m.name.clone(),
        version: m.version.clone(),
        description: m.description.clone(),
        author: m.author.clone(),
        homepage: m.homepage.clone(),
        page_title: m.page.as_ref().map(|p| p.title.clone()).unwrap_or_default(),
        permissions: m.permissions.clone(),
        trust: c.trust.level.to_string(),
        fingerprint: c.trust.key.as_deref().map(fingerprint),
        publisher: c.trust.publisher.clone(),
        source: source.to_string(),
        file_name: file_name.to_string(),
        files: c.bundle.files.len(),
        bytes: c.bundle.files.values().map(|b| b.len() as u64).sum(),
        skipped: c.bundle.skipped.clone(),
        installed: current.map(|cur| InstalledVersion {
            version: cur.version,
            granted: cur.granted,
            trust: cur.trust,
        }),
        new_permissions,
        blocked,
        warnings,
    })
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct InstallChoices {
    /// The permissions the teacher allows (only ones the plugin asks for count).
    pub granted: Vec<String>,
}

fn write_files(dir: &Path, files: &BTreeMap<String, Vec<u8>>) -> AppResult<()> {
    fs::create_dir_all(dir)?;
    for (p, bytes) in files {
        if p == SIGNATURE {
            continue;
        }
        let dest = dir.join(p);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(dest, bytes)?;
    }
    Ok(())
}

/// Install (or update) a checked plugin: files first, into a new folder that replaces the old one,
/// then the database. Nothing of the old version is lost if either step fails.
pub fn install(
    conn: &mut Connection,
    data_dir: &Path,
    c: &Checked,
    source: &str,
    choices: &InstallChoices,
) -> AppResult<Installed> {
    let p = preview(conn, c, source, "")?;
    if let Some(why) = p.blocked {
        return Err(AppError::Validation(why));
    }
    let m = &c.manifest;
    let granted: Vec<String> = m
        .permissions
        .iter()
        .filter(|p| choices.granted.contains(p))
        .cloned()
        .collect();
    let files: Vec<FileEntry> = c
        .bundle
        .files
        .iter()
        .filter(|(p, _)| p.as_str() != SIGNATURE)
        .map(|(p, b)| FileEntry {
            path: p.clone(),
            size: b.len() as u64,
            sha256: sha256(b),
        })
        .collect();

    let root = plugins_dir(data_dir);
    fs::create_dir_all(&root)?;
    let token = crate::ai::new_id("tmp");
    let staging = root.join(format!(".staging-{token}"));
    let old = root.join(format!(".old-{token}-{}", m.id));
    let dest = plugin_dir(data_dir, &m.id);
    if let Err(e) = write_files(&staging, &c.bundle.files) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }
    let had_old = dest.exists();
    if had_old && let Err(e) = fs::rename(&dest, &old) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e.into());
    }
    if let Err(e) = fs::rename(&staging, &dest) {
        if had_old {
            let _ = fs::rename(&old, &dest);
        }
        let _ = fs::remove_dir_all(&staging);
        return Err(e.into());
    }

    let update = p.installed.is_some();
    let saved = (|| -> AppResult<()> {
        let tx = conn.transaction()?;
        let ts = now();
        tx.execute(
            "INSERT INTO plugins (id, name, version, description, author, homepage, entry, page_title,
               permissions_json, granted_json, files_json, trust, signer_key, source, enabled, installed_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 1, ?15, ?15)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, version = excluded.version,
               description = excluded.description, author = excluded.author, homepage = excluded.homepage,
               entry = excluded.entry, page_title = excluded.page_title, permissions_json = excluded.permissions_json,
               granted_json = excluded.granted_json, files_json = excluded.files_json, trust = excluded.trust,
               signer_key = excluded.signer_key, source = excluded.source, updated_at = excluded.updated_at",
            params![
                m.id,
                m.name,
                m.version,
                m.description,
                m.author,
                m.homepage,
                m.entry,
                m.page.as_ref().map(|p| p.title.as_str()).unwrap_or(&m.name),
                serde_json::to_string(&m.permissions)?,
                serde_json::to_string(&granted)?,
                serde_json::to_string(&files)?,
                c.trust.level,
                c.trust.key,
                source,
                ts
            ],
        )?;
        let detail = format!(
            "{} {} ({}); allowed: {}",
            if update { "updated to" } else { "installed" },
            m.version,
            c.trust.level,
            if granted.is_empty() {
                "nothing".to_string()
            } else {
                granted.join(", ")
            }
        );
        audit(
            &tx,
            &m.id,
            if update { "update" } else { "install" },
            "changed",
            &detail,
        )?;
        tx.commit()?;
        Ok(())
    })();
    if let Err(e) = saved {
        let _ = fs::remove_dir_all(&dest);
        if had_old {
            let _ = fs::rename(&old, &dest);
        }
        return Err(e);
    }
    if had_old {
        let _ = fs::remove_dir_all(&old);
    }
    installed_one(conn, data_dir, &m.id)
}

pub fn set_enabled(conn: &Connection, id: &str, enabled: bool) -> AppResult<()> {
    let n = conn.execute(
        "UPDATE plugins SET enabled = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, enabled, now()],
    )?;
    if n == 0 {
        return Err(AppError::NotFound(format!("plugin {id}")));
    }
    audit(
        conn,
        id,
        if enabled { "turn on" } else { "turn off" },
        "changed",
        "",
    )
}

/// Change the permissions allowed. Only ones the plugin asks for can be allowed.
pub fn set_granted(conn: &Connection, id: &str, granted: &[String]) -> AppResult<Vec<String>> {
    let row = get(conn, id)?.ok_or_else(|| AppError::NotFound(format!("plugin {id}")))?;
    let next: Vec<String> = row
        .permissions
        .iter()
        .filter(|p| granted.contains(p))
        .cloned()
        .collect();
    conn.execute(
        "UPDATE plugins SET granted_json = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, serde_json::to_string(&next)?, now()],
    )?;
    let added: Vec<&str> = next
        .iter()
        .filter(|p| !row.granted.contains(p))
        .map(String::as_str)
        .collect();
    let removed: Vec<&str> = row
        .granted
        .iter()
        .filter(|p| !next.contains(p))
        .map(String::as_str)
        .collect();
    let mut detail = Vec::new();
    if !added.is_empty() {
        detail.push(format!("allowed {}", added.join(", ")));
    }
    if !removed.is_empty() {
        detail.push(format!("withdrew {}", removed.join(", ")));
    }
    if !detail.is_empty() {
        audit(conn, id, "permissions", "changed", &detail.join("; "))?;
    }
    Ok(next)
}

/// Remove a plugin: its files, its record and its log. What it saved is kept unless `keep_data`
/// is false; kept data comes back if the plugin is installed again.
pub fn remove(conn: &mut Connection, data_dir: &Path, id: &str, keep_data: bool) -> AppResult<()> {
    if get(conn, id)?.is_none() {
        return Err(AppError::NotFound(format!("plugin {id}")));
    }
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM plugins WHERE id = ?1", [id])?;
    tx.execute("DELETE FROM plugin_audit WHERE plugin_id = ?1", [id])?;
    if !keep_data {
        tx.execute("DELETE FROM plugin_kv WHERE plugin_id = ?1", [id])?;
    }
    tx.commit()?;
    let dir = plugin_dir(data_dir, id);
    if dir.exists()
        && let Err(e) = fs::remove_dir_all(&dir)
    {
        log::warn!("plugin {id}: its folder could not be removed: {e}");
    }
    Ok(())
}

// ───────────────────────────── audit ─────────────────────────────

/// Record what a plugin asked for (or what the teacher changed) and what happened. Never the data.
pub fn audit(
    conn: &Connection,
    plugin_id: &str,
    method: &str,
    outcome: &str,
    detail: &str,
) -> AppResult<()> {
    let clean =
        |s: &str, n: usize| -> String { s.chars().filter(|c| !c.is_control()).take(n).collect() };
    conn.execute(
        "INSERT INTO plugin_audit (plugin_id, at, method, outcome, detail) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![plugin_id, now(), clean(method, 60), outcome, clean(detail, 300)],
    )?;
    if conn.last_insert_rowid() % 50 == 0 {
        conn.execute(
            "DELETE FROM plugin_audit WHERE plugin_id = ?1 AND id <= (
               SELECT id FROM plugin_audit WHERE plugin_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)",
            params![plugin_id, AUDIT_KEEP],
        )?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub id: i64,
    pub at: String,
    pub method: String,
    pub outcome: String,
    pub detail: String,
}

pub fn audit_list(conn: &Connection, plugin_id: &str, limit: i64) -> AppResult<Vec<AuditEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, at, method, outcome, detail FROM plugin_audit WHERE plugin_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![plugin_id, limit.clamp(1, AUDIT_KEEP)], |r| {
            Ok(AuditEntry {
                id: r.get(0)?,
                at: r.get(1)?,
                method: r.get(2)?,
                outcome: r.get(3)?,
                detail: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
