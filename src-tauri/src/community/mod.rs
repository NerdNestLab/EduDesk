//! The community library (Milestone 16, docs/adr/0016-community-library.md).
//!
//! A library is a folder of static files on any web server: `index.json` lists what it offers
//! (course packages and plugins, each with its size and SHA-256), and `index.json.sig` signs the
//! index with the library's ed25519 key. EduDesk ships with no library: the teacher adds one by
//! its address. Its key is pinned then, so a later index signed by anyone else is refused, and so
//! is an index older than the one already seen. Nothing is fetched unless the teacher asks (add,
//! refresh, get). A download must match the size and SHA-256 the signed index gives; it is then
//! checked again by the package import or the plugin install, and previewed, like a file the
//! teacher picked. M16 only downloads; sharing to a library is not part of the app yet.

pub mod commands;
#[cfg(test)]
mod tests;
pub mod tool;

use std::collections::BTreeSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use url::{Host, Url};

use crate::archive::hex;
use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const INDEX_FILE: &str = "index.json";
pub const SIGNATURE_SUFFIX: &str = ".sig";
const FORMAT: &str = "edlibrary";
pub const FORMAT_VERSION: u32 = 1;
/// What the library's key signs: this line, then the exact bytes of `index.json`.
pub const SIGNED_PREFIX: &[u8] = b"EduDesk library index v1\n";

const MAX_INDEX: u64 = 8 * 1024 * 1024;
const MAX_SIGNATURE: u64 = 8 * 1024;
const MAX_ENTRIES: usize = 5_000;
/// Largest download of each kind (a package's own limits are larger still; see ADR 0016 §3).
pub const MAX_PACKAGE: u64 = 2 * 1024 * 1024 * 1024;
pub const MAX_PLUGIN: u64 = 32 * 1024 * 1024;
/// Folder (in the data folder) where downloads wait to be imported or installed.
pub const DOWNLOADS: &str = "downloads";

// ───────────────────────────── the index ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// `package` (a `.edupkg` course package) or `plugin` (a `.edplugin` plugin).
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub subjects: Vec<String>,
    #[serde(default)]
    pub levels: Vec<String>,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub licence: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub tags: Vec<String>,
    /// Where to get it: a path relative to the index, or an `https://` address.
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIndex {
    format: String,
    format_version: u32,
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    homepage: Option<String>,
    updated: String,
    #[serde(default)]
    entries: Vec<Entry>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Index {
    pub name: String,
    pub description: String,
    pub homepage: Option<String>,
    pub updated: chrono::DateTime<chrono::Utc>,
    pub entries: Vec<Entry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignatureFile {
    pub algorithm: String,
    pub public_key: String,
    pub signature: String,
}

fn not_a_library(why: impl std::fmt::Display) -> AppError {
    AppError::Validation(format!("This is not a library EduDesk can use: {why}."))
}

fn text(s: &str, what: &str, max: usize, required: bool) -> AppResult<String> {
    let t = s.trim();
    if required && t.is_empty() {
        return Err(not_a_library(format!("{what} is empty")));
    }
    if t.chars().count() > max {
        return Err(not_a_library(format!(
            "{what} is longer than {max} characters"
        )));
    }
    if t.chars().any(|c| c.is_control() && c != '\n') {
        return Err(not_a_library(format!("{what} holds control characters")));
    }
    Ok(t.to_string())
}

fn words(list: &[String], what: &str, most: usize, max: usize) -> AppResult<Vec<String>> {
    if list.len() > most {
        return Err(not_a_library(format!(
            "{what} lists more than {most} items"
        )));
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for w in list {
        let w = text(w, what, max, false)?;
        if !w.is_empty() && seen.insert(w.to_lowercase()) {
            out.push(w);
        }
    }
    Ok(out)
}

/// The file extension an entry of `kind` must have.
pub fn extension(kind: &str) -> &'static str {
    if kind == "plugin" {
        crate::plugins::EXTENSION
    } else {
        crate::packages::EXTENSION
    }
}

fn max_size(kind: &str) -> u64 {
    if kind == "plugin" {
        MAX_PLUGIN
    } else {
        MAX_PACKAGE
    }
}

fn valid_entry_id(id: &str) -> bool {
    let b = id.as_bytes();
    (1..=100).contains(&b.len())
        && b[0].is_ascii_alphanumeric()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(c))
}

fn check_entry(e: &Entry) -> AppResult<Entry> {
    let id = e.id.trim().to_string();
    if !valid_entry_id(&id) {
        return Err(not_a_library(format!(
            "an entry has the id \"{}\" (use lowercase letters, digits, . _ -)",
            id.chars().take(60).collect::<String>()
        )));
    }
    let at = |what: &str| format!("entry {id}: {what}");
    if e.kind != "package" && e.kind != "plugin" {
        return Err(not_a_library(at("its kind is not package or plugin")));
    }
    let file = e.file.trim().to_string();
    if file.is_empty()
        || file.len() > 1000
        || file.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(not_a_library(at("its file address is not valid")));
    }
    let ext = format!(".{}", extension(&e.kind));
    let path_part = file.split(['?', '#']).next().unwrap_or("");
    if !path_part.to_ascii_lowercase().ends_with(&ext) {
        return Err(not_a_library(at(&format!("its file is not a {ext} file"))));
    }
    if e.size == 0 || e.size > max_size(&e.kind) {
        return Err(not_a_library(at("its size is missing or too large")));
    }
    let sha = e.sha256.trim().to_ascii_lowercase();
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(not_a_library(at("its SHA-256 is not valid")));
    }
    Ok(Entry {
        id: id.clone(),
        kind: e.kind.clone(),
        title: text(&e.title, &at("title"), 120, true)?,
        summary: text(&e.summary, &at("summary"), 1000, false)?,
        subjects: words(&e.subjects, &at("subjects"), 10, 60)?,
        levels: words(&e.levels, &at("levels"), 10, 60)?,
        language: text(&e.language, &at("language"), 20, false)?,
        licence: text(&e.licence, &at("licence"), 60, false)?,
        author: text(&e.author, &at("author"), 120, false)?,
        version: text(&e.version, &at("version"), 30, false)?,
        updated: text(&e.updated, &at("updated"), 40, false)?,
        tags: words(&e.tags, &at("tags"), 20, 40)?,
        file,
        size: e.size,
        sha256: sha,
    })
}

/// Read and check an index (its signature is checked separately, first).
pub fn parse_index(bytes: &[u8]) -> AppResult<Index> {
    let raw: RawIndex = serde_json::from_slice(bytes)
        .map_err(|e| not_a_library(format!("its index cannot be read ({e})")))?;
    if raw.format != FORMAT {
        return Err(not_a_library("its index is not a library index"));
    }
    if raw.format_version == 0 {
        return Err(not_a_library("its format version is 0"));
    }
    if raw.format_version > FORMAT_VERSION {
        return invalid(
            "This library was made for a newer EduDesk. Update EduDesk to use it.".to_string(),
        );
    }
    let updated = chrono::DateTime::parse_from_rfc3339(raw.updated.trim())
        .map_err(|_| not_a_library("its \"updated\" time is not a date and time"))?
        .with_timezone(&chrono::Utc);
    let homepage = match raw.homepage.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(h)
            if h.starts_with("https://") && h.len() <= 200 && !h.contains(char::is_whitespace) =>
        {
            Some(h.to_string())
        }
        Some(_) => return Err(not_a_library("its homepage is not an https:// address")),
    };
    if raw.entries.len() > MAX_ENTRIES {
        return Err(not_a_library(format!(
            "it lists more than {MAX_ENTRIES} entries"
        )));
    }
    let mut ids = BTreeSet::new();
    let mut entries = Vec::with_capacity(raw.entries.len());
    for e in &raw.entries {
        let e = check_entry(e)?;
        if !ids.insert(e.id.clone()) {
            return Err(not_a_library(format!("it lists the entry {} twice", e.id)));
        }
        entries.push(e);
    }
    Ok(Index {
        name: text(&raw.name, "its name", 80, true)?,
        description: text(&raw.description, "its description", 1000, false)?,
        homepage,
        updated,
        entries,
    })
}

/// Check `index.json.sig` against the index's bytes; returns the library's public key (base64).
pub fn verify_index(index: &[u8], signature: &[u8]) -> AppResult<String> {
    let bad = |why: &str| {
        AppError::Validation(format!(
            "The library's signature cannot be checked ({why}), so EduDesk cannot trust it."
        ))
    };
    let s: SignatureFile =
        serde_json::from_slice(signature).map_err(|_| bad("index.json.sig cannot be read"))?;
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
    let mut message = SIGNED_PREFIX.to_vec();
    message.extend_from_slice(index);
    vk.verify_strict(&message, &Signature::from_bytes(&sig))
        .map_err(|_| {
            AppError::Validation(
                "The library's index does not match its signature: it was changed after it was signed, or is damaged. EduDesk will not use it."
                    .into(),
            )
        })?;
    Ok(B64.encode(key))
}

// ───────────────────────────── addresses ─────────────────────────────

fn is_loopback(u: &Url) -> bool {
    match u.host() {
        Some(Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// `https://`, or plain `http://` to this computer only (nothing on a network can change it).
fn allowed(u: &Url) -> bool {
    match u.scheme() {
        "https" => u.host().is_some(),
        "http" => is_loopback(u),
        _ => false,
    }
}

/// The address of a library's `index.json`, from what the teacher typed (the index itself, or
/// the folder it is in).
pub fn index_address(input: &str) -> AppResult<Url> {
    let t = input.trim();
    if t.is_empty() {
        return invalid("Type the library's address.");
    }
    let with_scheme = if t.contains("://") {
        t.to_string()
    } else {
        format!("https://{t}")
    };
    let mut u = Url::parse(&with_scheme)
        .map_err(|_| AppError::Validation("That is not a web address.".into()))?;
    if !allowed(&u) {
        return invalid(
            "A library address must start with https:// (plain http:// only for this computer).",
        );
    }
    if !u.username().is_empty() || u.password().is_some() {
        return invalid("A library address cannot hold a user name or password.");
    }
    u.set_fragment(None);
    if !u.path().to_ascii_lowercase().ends_with(".json") {
        let p = u.path().trim_end_matches('/').to_string();
        u.set_path(&format!("{p}/{INDEX_FILE}"));
    }
    Ok(u)
}

pub fn signature_address(index: &Url) -> Url {
    let mut u = index.clone();
    let p = format!("{}{SIGNATURE_SUFFIX}", u.path());
    u.set_path(&p);
    u
}

/// Where an entry's file is: relative to the index, or its own `https://` address. Plain
/// `http://` only when the library itself is on this computer.
pub fn entry_address(index: &Url, e: &Entry) -> AppResult<Url> {
    let u = index
        .join(&e.file)
        .map_err(|_| AppError::Validation(format!("The address of {} is not valid.", e.title)))?;
    let ok = match u.scheme() {
        "https" => u.host().is_some(),
        "http" => is_loopback(&u) && is_loopback(index) && index.scheme() == "http",
        _ => false,
    };
    if !ok || !u.username().is_empty() || u.password().is_some() {
        return invalid(format!(
            "{} is offered from an address EduDesk does not download from (only https://).",
            e.title
        ));
    }
    Ok(u)
}

// ───────────────────────────── fetching ─────────────────────────────

fn agent(u: &Url, whole: Duration) -> ureq::Agent {
    let https = u.scheme() == "https";
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_global(Some(whole))
        // Redirects only between https addresses (hosting services use them); none on this computer.
        .https_only(https)
        .max_redirects(if https { 5 } else { 0 })
        .http_status_as_error(false)
        .user_agent(concat!(
            "EduDesk/",
            env!("CARGO_PKG_VERSION"),
            " (community library)"
        ))
        .build()
        .into()
}

fn network_error(e: ureq::Error, what: &str) -> AppError {
    use ureq::Error as E;
    match e {
        E::HostNotFound | E::ConnectionFailed | E::Io(_) | E::Tls(_) | E::Rustls(_) => {
            AppError::Offline(format!(
                "Could not reach {what}. Check the address and the internet connection."
            ))
        }
        E::Timeout(_) => AppError::Offline(format!("{what} took too long to answer.")),
        E::BodyExceedsLimit(_) => AppError::Validation(format!("{what} is larger than expected.")),
        E::RequireHttpsOnly(_) => AppError::Validation(format!(
            "{what} sent EduDesk to a plain http:// address, which it does not follow."
        )),
        E::TooManyRedirects => AppError::Validation(format!("{what} redirected too many times.")),
        other => AppError::Unavailable(format!("{what} could not be read ({other})")),
    }
}

fn get(u: &Url, what: &str, whole: Duration) -> AppResult<ureq::http::Response<ureq::Body>> {
    use ureq::ResponseExt;
    let resp = agent(u, whole)
        .get(u.as_str())
        .call()
        .map_err(|e| network_error(e, what))?;
    let status = resp.status().as_u16();
    if status == 404 {
        return Err(AppError::NotFound(format!("{what} is not at {u}")));
    }
    if !(200..300).contains(&status) {
        return invalid(format!(
            "{what} could not be read (the server answered {status})."
        ));
    }
    // Belt and braces: wherever redirects led, the answer must come from an allowed address.
    if let Ok(final_url) = Url::parse(&resp.get_uri().to_string())
        && !(final_url.scheme() == u.scheme() && allowed(&final_url))
    {
        return invalid(format!("{what} came from an address EduDesk does not use."));
    }
    Ok(resp)
}

fn get_bytes(u: &Url, max: u64, what: &str) -> AppResult<Vec<u8>> {
    let mut resp = get(u, what, Duration::from_secs(60))?;
    resp.body_mut()
        .with_config()
        .limit(max)
        .read_to_vec()
        .map_err(|e| network_error(e, what))
}

/// A library as fetched and checked: its signature first, then its index.
#[derive(Debug, Clone)]
pub struct Fetched {
    pub address: Url,
    pub raw: String,
    pub key: String,
    pub index: Index,
}

pub fn fetch(address: &Url) -> AppResult<Fetched> {
    let raw = get_bytes(address, MAX_INDEX, "The library's index")?;
    let sig = match get_bytes(
        &signature_address(address),
        MAX_SIGNATURE,
        "The library's signature",
    ) {
        Err(AppError::NotFound(_)) => {
            return invalid(
                "This library is not signed (it has no index.json.sig), so EduDesk cannot check it.",
            );
        }
        other => other?,
    };
    let key = verify_index(&raw, &sig)?;
    let index = parse_index(&raw)?;
    let raw = String::from_utf8(raw).map_err(|_| not_a_library("its index is not UTF-8 text"))?;
    Ok(Fetched {
        address: address.clone(),
        raw,
        key,
        index,
    })
}

/// Download `u` into `dir` as `name`, checking it against the size and SHA-256 the signed index
/// gives. `progress(received, total)` is called as it arrives. Nothing is left behind on failure.
pub fn download(
    u: &Url,
    size: u64,
    sha256: &str,
    dir: &Path,
    name: &str,
    mut progress: impl FnMut(u64, u64),
) -> AppResult<PathBuf> {
    fs::create_dir_all(dir)?;
    let part = dir.join(format!("{name}.part"));
    let result = (|| -> AppResult<()> {
        // A large course may take a while; a stalled one stops after an hour.
        let mut resp = get(u, "The file", Duration::from_secs(3600))?;
        // No reader limit here: the size check below stops at the first byte too many.
        let mut body = resp.body_mut().as_reader();
        let mut out = std::io::BufWriter::new(fs::File::create(&part)?);
        let mut hasher = Sha256::new();
        let mut got: u64 = 0;
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let n = body.read(&mut buf).map_err(|e| {
                AppError::Offline(format!(
                    "The download stopped before it was complete ({e})."
                ))
            })?;
            if n == 0 {
                break;
            }
            got += n as u64;
            if got > size {
                return invalid("The file is larger than the library says; it was not kept.");
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n])?;
            progress(got, size);
        }
        out.flush()?;
        if got != size {
            return invalid(format!(
                "The download stopped before it was complete ({got} of {size} bytes)."
            ));
        }
        if hex(&hasher.finalize()) != sha256 {
            return invalid(
                "The file does not match what the library's signed index says (its SHA-256 differs); it was not kept.",
            );
        }
        Ok(())
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&part);
        return Err(e);
    }
    let dest = dir.join(name);
    fs::rename(&part, &dest)?;
    Ok(dest)
}

/// A file name for a download: the last part of its address, made safe, with the right extension.
pub fn download_name(u: &Url, e: &Entry) -> String {
    let ext = extension(&e.kind);
    let last = u
        .path_segments()
        .and_then(|mut s| s.next_back())
        .map(|s| {
            url::form_urlencoded::parse(format!("x={s}").as_bytes())
                .next()
                .map(|(_, v)| v.into_owned())
                .unwrap_or_default()
        })
        .unwrap_or_default();
    let stem = last
        .rsplit_once('.')
        .map(|(s, _)| s.to_string())
        .unwrap_or(last);
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect::<String>()
        .trim_matches(['.', ' '])
        .to_string();
    let stem = if clean.is_empty() {
        e.id.clone()
    } else {
        clean
    };
    // Names Windows keeps for devices (CON, NUL, COM1…) cannot be files, whatever their extension.
    let upper = stem.to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str())
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit());
    if reserved {
        format!("{stem}_.{ext}")
    } else {
        format!("{stem}.{ext}")
    }
}

pub fn downloads_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(DOWNLOADS)
}

/// Remove downloads, except the folders holding `keep` (files being previewed now).
pub fn tidy_downloads(data_dir: &Path, keep: &[PathBuf]) {
    let Ok(dir) = fs::read_dir(downloads_dir(data_dir)) else {
        return;
    };
    for e in dir.flatten() {
        let p = e.path();
        if keep.iter().any(|k| k.starts_with(&p)) {
            continue;
        }
        let r = if p.is_dir() {
            fs::remove_dir_all(&p)
        } else {
            fs::remove_file(&p)
        };
        if let Err(err) = r {
            log::warn!("could not remove the old download {}: {err}", p.display());
        }
    }
}

// ───────────────────────────── libraries in the database ─────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    pub version: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryView {
    #[serde(flatten)]
    pub entry: Entry,
    pub downloaded: Option<Downloaded>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub id: String,
    pub address: String,
    pub name: String,
    pub description: String,
    pub homepage: Option<String>,
    pub fingerprint: String,
    pub updated: String,
    pub fetched_at: String,
    pub added_at: String,
    pub entries: Vec<EntryView>,
    /// Set when the stored index can no longer be read (refresh it).
    pub problem: Option<String>,
}

/// What adding a library would add, for the teacher to confirm (nothing is stored).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreview {
    pub address: String,
    pub name: String,
    pub description: String,
    pub homepage: Option<String>,
    pub public_key: String,
    pub fingerprint: String,
    pub updated: String,
    pub packages: usize,
    pub plugins: usize,
    /// The id of this library if it was added before.
    pub already: Option<String>,
}

pub fn preview(conn: &Connection, f: &Fetched) -> AppResult<LibraryPreview> {
    let already: Option<String> = conn
        .query_row(
            "SELECT id FROM community_libraries WHERE address = ?1",
            [f.address.as_str()],
            |r| r.get(0),
        )
        .optional()?;
    let count = |k: &str| f.index.entries.iter().filter(|e| e.kind == k).count();
    Ok(LibraryPreview {
        address: f.address.to_string(),
        name: f.index.name.clone(),
        description: f.index.description.clone(),
        homepage: f.index.homepage.clone(),
        public_key: f.key.clone(),
        fingerprint: crate::plugins::fingerprint(&f.key),
        updated: f.index.updated.to_rfc3339(),
        packages: count("package"),
        plugins: count("plugin"),
        already,
    })
}

fn stamp(t: &chrono::DateTime<chrono::Utc>) -> String {
    t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Add a library the teacher checked; `public_key` is the key they saw in the preview.
pub fn add(conn: &Connection, f: &Fetched, public_key: &str) -> AppResult<Library> {
    if f.key != public_key {
        return invalid(
            "The library's signing key changed while you were looking. Check it again before adding it.",
        );
    }
    if preview(conn, f)?.already.is_some() {
        return invalid("This library is already in your list.");
    }
    let id = crate::ai::new_id("lib");
    conn.execute(
        "INSERT INTO community_libraries
           (id, address, name, description, homepage, public_key, index_json, index_updated, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            f.address.as_str(),
            f.index.name,
            f.index.description,
            f.index.homepage,
            f.key,
            f.raw,
            stamp(&f.index.updated),
            now()
        ],
    )?;
    log::info!("community library added: {} ({})", f.index.name, f.address);
    one(conn, &id)
}

/// Store a fresh copy of a library's index: signed by the pinned key, and not older.
pub fn refresh(conn: &Connection, id: &str, f: &Fetched) -> AppResult<Library> {
    let (key, updated): (String, String) = conn
        .query_row(
            "SELECT public_key, index_updated FROM community_libraries WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("library {id}")))?;
    if f.key != key {
        return invalid(format!(
            "This library is now signed by another key ({}, it was {}). It may not come from the same people. Remove it and add it again only if you trust the new key.",
            crate::plugins::fingerprint(&f.key),
            crate::plugins::fingerprint(&key)
        ));
    }
    if stamp(&f.index.updated) < updated {
        return invalid(
            "The library sent an older index than the one EduDesk already has, so it was not used. Try again later.",
        );
    }
    conn.execute(
        "UPDATE community_libraries SET name = ?2, description = ?3, homepage = ?4, index_json = ?5,
           index_updated = ?6, fetched_at = ?7 WHERE id = ?1",
        params![
            id,
            f.index.name,
            f.index.description,
            f.index.homepage,
            f.raw,
            stamp(&f.index.updated),
            now()
        ],
    )?;
    one(conn, id)
}

pub fn remove(conn: &Connection, id: &str) -> AppResult<()> {
    let n = conn.execute("DELETE FROM community_libraries WHERE id = ?1", [id])?;
    if n == 0 {
        return Err(AppError::NotFound(format!("library {id}")));
    }
    Ok(())
}

pub fn address_of(conn: &Connection, id: &str) -> AppResult<Url> {
    let a: String = conn
        .query_row(
            "SELECT address FROM community_libraries WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("library {id}")))?;
    index_address(&a)
}

const COLS: &str = "id, address, name, description, homepage, public_key, index_json, index_updated, fetched_at, added_at";

fn from_row(conn: &Connection, r: &rusqlite::Row) -> rusqlite::Result<Library> {
    let id: String = r.get(0)?;
    let key: String = r.get(5)?;
    let raw: String = r.get(6)?;
    let (entries, problem) = match parse_index(raw.as_bytes()) {
        Ok(ix) => (ix.entries, None),
        Err(e) => (Vec::new(), Some(e.to_string())),
    };
    let mut stmt = conn.prepare_cached(
        "SELECT entry_id, version, downloaded_at FROM community_downloads WHERE library_id = ?1 ORDER BY id",
    )?;
    let mut got = std::collections::HashMap::new();
    for row in stmt.query_map([&id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })? {
        let (e, version, at) = row?;
        got.insert(e, Downloaded { version, at });
    }
    Ok(Library {
        address: r.get(1)?,
        name: r.get(2)?,
        description: r.get(3)?,
        homepage: r.get(4)?,
        fingerprint: crate::plugins::fingerprint(&key),
        updated: r.get(7)?,
        fetched_at: r.get(8)?,
        added_at: r.get(9)?,
        entries: entries
            .into_iter()
            .map(|e| EntryView {
                downloaded: got.remove(&e.id),
                entry: e,
            })
            .collect(),
        problem,
        id,
    })
}

pub fn one(conn: &Connection, id: &str) -> AppResult<Library> {
    conn.query_row(
        &format!("SELECT {COLS} FROM community_libraries WHERE id = ?1"),
        [id],
        |r| from_row(conn, r),
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("library {id}")))
}

pub fn list(conn: &Connection) -> AppResult<Vec<Library>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLS} FROM community_libraries ORDER BY name COLLATE NOCASE, added_at"
    ))?;
    let rows = stmt
        .query_map([], |r| from_row(conn, r))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// An entry of a stored library, with the address its file comes from.
pub fn entry(conn: &Connection, library_id: &str, entry_id: &str) -> AppResult<(Url, Entry)> {
    let lib = one(conn, library_id)?;
    if let Some(p) = lib.problem {
        return invalid(format!("Refresh the library first. {p}"));
    }
    let e = lib
        .entries
        .into_iter()
        .map(|v| v.entry)
        .find(|e| e.id == entry_id)
        .ok_or_else(|| {
            AppError::NotFound(format!(
                "{entry_id} is no longer in this library; refresh it to see what it offers now"
            ))
        })?;
    let u = entry_address(&index_address(&lib.address)?, &e)?;
    Ok((u, e))
}

pub fn record_download(conn: &Connection, library_id: &str, e: &Entry) -> AppResult<()> {
    conn.execute(
        "INSERT INTO community_downloads (library_id, entry_id, kind, version, sha256) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![library_id, e.id, e.kind, e.version, e.sha256],
    )?;
    Ok(())
}
