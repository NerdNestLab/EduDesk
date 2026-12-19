//! Full backup archives (`.edudesk-backup`): the whole workspace in one file, to keep elsewhere
//! or move to another computer.
//!
//! The archive is a zip holding
//! - `manifest.json`: format, app and schema version, counts, and the size and SHA-256 of
//!   every other entry;
//! - `edudesk.db`: a `VACUUM INTO` snapshot of the database;
//! - `files/<xx>/<sha256>.<ext>`: every stored library file (content-addressed).
//!
//! Reading trusts nothing in the zip: only entries the manifest lists, with exactly those names,
//! are read; sizes are capped as they are read and every checksum must match. Library files are
//! written under names computed from their verified hash, never from the zip's own paths.
//! Restoring adds the archive's files to the file store (existing files are never replaced) and
//! then replaces the database through [`backup::restore`], which keeps a safety copy first.

use std::collections::HashSet;
use std::fs;
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

use crate::backup::{self, BackupInfo};
use crate::db::{self, SCHEMA_VERSION, now};
use crate::error::{AppError, AppResult, invalid};
use crate::library::{blob_path, files_dir};
use crate::repo;

pub const EXTENSION: &str = "edudesk-backup";
const FORMAT: &str = "edudesk-backup";
const FORMAT_VERSION: u32 = 1;
const DB_ENTRY: &str = "edudesk.db";
const MANIFEST_ENTRY: &str = "manifest.json";
/// Largest manifest read (a few hundred bytes per file).
const MAX_MANIFEST: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub format_version: u32,
    pub app_version: String,
    pub schema_version: i64,
    pub created_at: String,
    pub courses: i64,
    pub lessons: i64,
    pub resources: i64,
    pub database: Entry,
    pub files: Vec<Entry>,
}

/// What the restore dialog shows about an archive.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveInfo {
    pub name: String,
    pub created_at: String,
    pub app_version: String,
    pub schema_version: i64,
    pub courses: i64,
    pub lessons: i64,
    pub resources: i64,
    pub files: usize,
    /// Database plus library files, uncompressed.
    pub total_bytes: u64,
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Copy `r` into `w` (if any), hashing it, and refuse more than `limit` bytes.
pub(crate) fn copy_hashed(
    r: &mut impl Read,
    mut w: Option<&mut dyn Write>,
    limit: u64,
) -> AppResult<(u64, String)> {
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut total = 0u64;
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return invalid(
                "the archive holds more data than its manifest says; it may be damaged",
            );
        }
        h.update(&buf[..n]);
        if let Some(w) = w.as_deref_mut() {
            w.write_all(&buf[..n])?;
        }
    }
    Ok((total, hex(&h.finalize())))
}

pub(crate) fn hash_file(path: &Path) -> AppResult<(u64, String)> {
    copy_hashed(&mut fs::File::open(path)?, None, u64::MAX)
}

/// `files/ab/<64 hex>[.ext]` → (sha, ext); anything else is not a library file entry.
pub(crate) fn parse_file_entry(path: &str) -> Option<(String, String)> {
    let rest = path.strip_prefix("files/")?;
    let (dir, name) = rest.split_once('/')?;
    let (sha, ext) = name.split_once('.').unwrap_or((name, ""));
    let hex_ok = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    };
    let ok = sha.len() == 64
        && hex_ok(sha)
        && dir == &sha[..2]
        && ext.len() <= 10
        && ext
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    ok.then(|| (sha.to_string(), ext.to_string()))
}

pub(crate) fn temp_path(near: &Path, tag: &str) -> PathBuf {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%3f");
    near.with_file_name(format!(".{tag}-{stamp}.tmp"))
}

// ───────────────────────────── create ─────────────────────────────

/// Write the whole workspace to `dest` (written beside it first, then renamed into place).
/// `snapshot` runs `VACUUM INTO` on the live database; it is the only step that needs it.
pub fn create(
    snapshot: impl FnOnce(&Path) -> AppResult<()>,
    data_dir: &Path,
    dest: &Path,
) -> AppResult<Manifest> {
    let work = data_dir.join(".archive");
    fs::create_dir_all(&work)?;
    let db_copy = temp_path(&work.join("x"), "snapshot");
    let result = (|| {
        snapshot(&db_copy)?;
        let snap = Connection::open(&db_copy)?;
        snap.query_row("PRAGMA journal_mode = DELETE", [], |_| Ok(()))?;
        let schema_version = db::user_version(&snap)?;
        let (courses, lessons) = repo::counts(&snap)?;
        let resources: i64 = snap.query_row(
            "SELECT count(*) FROM resources WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        let blobs: Vec<(String, String)> = snap
            .prepare("SELECT sha256, ext FROM file_blobs ORDER BY sha256")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        drop(snap);

        let tmp = temp_path(dest, "edudesk-backup");
        let out = (|| {
            let mut zip = zip::ZipWriter::new(io::BufWriter::new(fs::File::create(&tmp)?));
            let packed = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated)
                .large_file(true);
            // Office files, PDFs and pictures are compressed already.
            let stored = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Stored)
                .large_file(true);

            zip.start_file(DB_ENTRY, packed)?;
            let (size, sha256) =
                copy_hashed(&mut fs::File::open(&db_copy)?, Some(&mut zip), u64::MAX)?;
            let database = Entry {
                path: DB_ENTRY.into(),
                size,
                sha256,
            };

            let store = files_dir(data_dir);
            let mut files = Vec::new();
            for (sha, ext) in &blobs {
                let src = blob_path(&store, sha, ext);
                let Ok(mut f) = fs::File::open(&src) else {
                    log::warn!("archive: stored file {sha} is missing; the archive leaves it out");
                    continue;
                };
                let path = format!(
                    "files/{}/{}",
                    &sha[..2],
                    src.file_name().unwrap().to_string_lossy()
                );
                let text_like = matches!(
                    ext.as_str(),
                    "txt"
                        | "md"
                        | "csv"
                        | "html"
                        | "htm"
                        | "rtf"
                        | "svg"
                        | "json"
                        | "xml"
                        | "tex"
                        | "bib"
                        | "ris"
                );
                zip.start_file(&path, if text_like { packed } else { stored })?;
                let (size, actual) = copy_hashed(&mut f, Some(&mut zip), u64::MAX)?;
                if &actual != sha {
                    return Err(AppError::Validation(format!(
                        "the stored file {path} has changed on disk since it was added; run Check files in the Library first"
                    )));
                }
                files.push(Entry {
                    path,
                    size,
                    sha256: actual,
                });
            }

            let manifest = Manifest {
                format: FORMAT.into(),
                format_version: FORMAT_VERSION,
                app_version: env!("CARGO_PKG_VERSION").into(),
                schema_version,
                created_at: now(),
                courses,
                lessons,
                resources,
                database,
                files,
            };
            zip.start_file(MANIFEST_ENTRY, packed)?;
            zip.write_all(&serde_json::to_vec_pretty(&manifest)?)?;
            zip.finish()?.flush()?;
            Ok::<_, AppError>(manifest)
        })();
        match out {
            Ok(m) => {
                fs::rename(&tmp, dest).inspect_err(|_| {
                    let _ = fs::remove_file(&tmp);
                })?;
                Ok(m)
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                Err(e)
            }
        }
    })();
    let _ = fs::remove_file(&db_copy);
    if let Ok(m) = &result {
        log::info!(
            "archive written: {} ({} files)",
            dest.display(),
            m.files.len()
        );
    }
    result
}

// ───────────────────────────── read & check ─────────────────────────────

fn open_zip(path: &Path) -> AppResult<zip::ZipArchive<io::BufReader<fs::File>>> {
    zip::ZipArchive::new(io::BufReader::new(fs::File::open(path)?))
        .map_err(|e| AppError::Validation(format!("this is not an EduDesk backup archive ({e})")))
}

fn read_manifest<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> AppResult<Manifest> {
    let mut entry = zip.by_name(MANIFEST_ENTRY).map_err(|_| {
        AppError::Validation("this is not an EduDesk backup archive (no manifest)".into())
    })?;
    let mut raw = Vec::new();
    copy_hashed(&mut entry, Some(&mut raw), MAX_MANIFEST)?;
    let m: Manifest = serde_json::from_slice(&raw)
        .map_err(|e| AppError::Validation(format!("the archive's manifest cannot be read: {e}")))?;
    if m.format != FORMAT {
        return invalid("this is not an EduDesk backup archive");
    }
    if m.format_version > FORMAT_VERSION {
        return invalid("this archive was made by a newer EduDesk; update EduDesk to restore it");
    }
    if m.schema_version > SCHEMA_VERSION {
        return Err(AppError::NewerSchema {
            found: m.schema_version,
            supported: SCHEMA_VERSION,
        });
    }
    if m.database.path != DB_ENTRY {
        return invalid("the archive's manifest is not valid");
    }
    let mut seen = HashSet::new();
    for f in &m.files {
        match parse_file_entry(&f.path) {
            Some((sha, _)) if sha == f.sha256 && seen.insert(sha.clone()) => {}
            _ => return invalid(format!("the archive lists an unexpected entry: {}", f.path)),
        }
    }
    Ok(m)
}

fn info_of(path: &Path, m: &Manifest) -> ArchiveInfo {
    ArchiveInfo {
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        created_at: m.created_at.clone(),
        app_version: m.app_version.clone(),
        schema_version: m.schema_version,
        courses: m.courses,
        lessons: m.lessons,
        resources: m.resources,
        files: m.files.len(),
        total_bytes: m.database.size + m.files.iter().map(|f| f.size).sum::<u64>(),
    }
}

/// Read one entry fully, checking its size and checksum against the manifest.
pub(crate) fn verify_entry<R: Read + Seek>(
    zip: &mut zip::ZipArchive<R>,
    e: &Entry,
    out: Option<&mut dyn Write>,
) -> AppResult<()> {
    let mut f = zip
        .by_name(&e.path)
        .map_err(|_| AppError::Validation(format!("the archive is missing {}", e.path)))?;
    let (size, sha) = copy_hashed(&mut f, out, e.size)?;
    if size != e.size || sha != e.sha256 {
        return invalid(format!(
            "{} in the archive does not match its checksum; the archive may be damaged",
            e.path
        ));
    }
    Ok(())
}

/// Check everything in the archive: manifest, every checksum and the database's integrity.
pub fn inspect(path: &Path, work_dir: &Path) -> AppResult<ArchiveInfo> {
    let mut zip = open_zip(path)?;
    let m = read_manifest(&mut zip)?;
    for f in &m.files {
        verify_entry(&mut zip, f, None)?;
    }
    fs::create_dir_all(work_dir)?;
    let db_copy = temp_path(&work_dir.join("x"), "inspect");
    let checked = (|| {
        let mut out = fs::File::create(&db_copy)?;
        verify_entry(&mut zip, &m.database, Some(&mut out))?;
        drop(out);
        check_database(&db_copy)
    })();
    let _ = fs::remove_file(&db_copy);
    checked?;
    Ok(info_of(path, &m))
}

fn check_database(path: &Path) -> AppResult<()> {
    let conn = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| {
            AppError::Validation(format!("the archive's database cannot be opened: {e}"))
        })?;
    let check: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| AppError::Validation(format!("the archive's database is not valid: {e}")))?;
    if check != "ok" {
        return invalid(format!(
            "the archive's database failed the integrity check: {check}"
        ));
    }
    let v = db::user_version(&conn)?;
    if v == 0 || v > SCHEMA_VERSION {
        return invalid("the archive's database is not one this EduDesk can open");
    }
    Ok(())
}

// ───────────────────────────── restore ─────────────────────────────

/// Unpack an archive for restoring: library files go into the file store (only those not
/// already there), and the database becomes a regular backup in `backups_dir`, which the
/// caller restores with [`backup::restore`]. Returns that backup's file name and the archive's info.
pub fn unpack(
    path: &Path,
    data_dir: &Path,
    backups_dir: &Path,
) -> AppResult<(String, ArchiveInfo)> {
    let mut zip = open_zip(path)?;
    let m = read_manifest(&mut zip)?;
    let info = info_of(path, &m);

    // Library files first: adding unused files is harmless if the rest fails.
    let store = files_dir(data_dir);
    let mut added = 0;
    for f in &m.files {
        let (sha, ext) = parse_file_entry(&f.path).expect("checked in read_manifest");
        let dest = blob_path(&store, &sha, &ext);
        if dest.exists() && hash_file(&dest).map(|(_, h)| h == sha).unwrap_or(false) {
            continue; // same content already stored
        }
        fs::create_dir_all(dest.parent().unwrap())?;
        let tmp = temp_path(&dest, "incoming");
        let written = (|| {
            let mut out = fs::File::create(&tmp)?;
            verify_entry(&mut zip, f, Some(&mut out))?;
            out.sync_all()?;
            drop(out);
            fs::rename(&tmp, &dest)?;
            Ok::<_, AppError>(())
        })();
        if let Err(e) = written {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
        added += 1;
    }

    // The database, as a backup with a sidecar, so the normal restore (with its safety copy) applies.
    fs::create_dir_all(backups_dir)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut db_path = backups_dir.join(format!("edudesk_{stamp}_archive.db"));
    let mut n = 2;
    while db_path.exists() {
        db_path = backups_dir.join(format!("edudesk_{stamp}_archive-{n}.db"));
        n += 1;
    }
    let unpacked = (|| {
        let mut out = fs::File::create(&db_path)?;
        verify_entry(&mut zip, &m.database, Some(&mut out))?;
        out.sync_all()?;
        drop(out);
        check_database(&db_path)?;
        let (courses, lessons) = repo::counts(&Connection::open_with_flags(
            &db_path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?)?;
        backup::write_sidecar(
            &db_path,
            &BackupInfo {
                file: String::new(),
                kind: "archive".into(),
                created_at: m.created_at.clone(),
                app_version: m.app_version.clone(),
                schema_version: m.schema_version,
                size_bytes: m.database.size,
                sha256: m.database.sha256.clone(),
                note: Some(format!("From {}", info.name)),
                pinned: true,
                courses,
                lessons,
            },
        )
    })();
    if let Err(e) = unpacked {
        let _ = fs::remove_file(&db_path);
        return Err(e);
    }
    log::info!("archive unpacked: {} library files added", added);
    Ok((
        db_path.file_name().unwrap().to_string_lossy().into_owned(),
        info,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo::tests::{open_temp, sample};
    use std::io::Cursor;

    /// A workspace with the sample data and one stored library file.
    fn workspace() -> (tempfile::TempDir, Connection, PathBuf) {
        let (dir, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        let data = dir.path().to_path_buf();
        let src = data.join("notes.txt");
        fs::write(&src, "Osmosis worksheet").unwrap();
        let (sha, size, ext) = crate::library::store_file(&files_dir(&data), &src).unwrap();
        conn.execute(
            "INSERT INTO file_blobs (sha256, size_bytes, ext, mime) VALUES (?1, ?2, ?3, 'text/plain')",
            rusqlite::params![sha, size as i64, ext],
        )
        .unwrap();
        (dir, conn, data)
    }

    fn snapshot(conn: &Connection) -> impl FnOnce(&Path) -> AppResult<()> + '_ {
        move |p: &Path| {
            conn.execute("VACUUM INTO ?1", [p.to_string_lossy()])?;
            Ok(())
        }
    }

    #[test]
    fn archives_round_trip_with_their_files() {
        let (dir, conn, data) = workspace();
        let dest = dir.path().join("all.edudesk-backup");
        let m = create(snapshot(&conn), &data, &dest).unwrap();
        assert_eq!(m.files.len(), 1);
        assert!(m.courses > 0);
        assert!(
            !data.join(".archive").read_dir().unwrap().any(|_| true),
            "temporary files are removed"
        );

        let info = inspect(&dest, &data.join(".archive")).unwrap();
        assert_eq!(
            (info.courses, info.lessons, info.files),
            (m.courses, m.lessons, 1)
        );

        // Unpack on "another computer": the file arrives under its hash, the database as a backup.
        let other = tempfile::tempdir().unwrap();
        let (file, _) = unpack(&dest, other.path(), &other.path().join("backups")).unwrap();
        let sha = &m.files[0].sha256;
        let stored = blob_path(&files_dir(other.path()), sha, "txt");
        assert_eq!(fs::read_to_string(stored).unwrap(), "Osmosis worksheet");
        let b = backup::validate(&other.path().join("backups"), &file).unwrap();
        assert_eq!(
            (b.kind.as_str(), b.courses, b.pinned),
            ("archive", m.courses, true)
        );

        // Unpacking again adds nothing new and never replaces stored files.
        unpack(&dest, other.path(), &other.path().join("backups")).unwrap();
    }

    #[test]
    fn damaged_or_foreign_archives_are_refused() {
        let (dir, conn, data) = workspace();
        let dest = dir.path().join("all.edudesk-backup");
        create(snapshot(&conn), &data, &dest).unwrap();
        let work = data.join(".archive");

        // Not a zip.
        let junk = dir.path().join("junk.edudesk-backup");
        fs::write(&junk, b"hello").unwrap();
        assert!(inspect(&junk, &work).is_err());

        // A zip with a tampered library file.
        let mut src = zip::ZipArchive::new(fs::File::open(&dest).unwrap()).unwrap();
        let tampered = dir.path().join("tampered.edudesk-backup");
        let mut w = zip::ZipWriter::new(fs::File::create(&tampered).unwrap());
        for i in 0..src.len() {
            let mut e = src.by_index(i).unwrap();
            let name = e.name().unwrap().to_string();
            let mut bytes = Vec::new();
            e.read_to_end(&mut bytes).unwrap();
            if name.starts_with("files/") {
                bytes = b"Something else entirely".to_vec();
            }
            w.start_file(name, SimpleFileOptions::default()).unwrap();
            w.write_all(&bytes).unwrap();
        }
        w.finish().unwrap();
        let err = inspect(&tampered, &work).unwrap_err().to_string();
        assert!(
            err.contains("checksum") || err.contains("more data"),
            "{err}"
        );
        let other = tempfile::tempdir().unwrap();
        assert!(unpack(&tampered, other.path(), &other.path().join("backups")).is_err());
        assert!(
            !files_dir(other.path()).exists() || walk(&files_dir(other.path())).is_empty(),
            "nothing bad is kept"
        );

        // A manifest naming a path outside the store.
        let evil = dir.path().join("evil.edudesk-backup");
        let mut w = zip::ZipWriter::new(fs::File::create(&evil).unwrap());
        let manifest = serde_json::json!({
            "format": "edudesk-backup", "formatVersion": 1, "appVersion": "x", "schemaVersion": 1,
            "createdAt": "", "courses": 0, "lessons": 0, "resources": 0,
            "database": { "path": "edudesk.db", "size": 0, "sha256": "" },
            "files": [{ "path": "files/../../evil.txt", "size": 1, "sha256": "ab" }],
        });
        w.start_file(MANIFEST_ENTRY, SimpleFileOptions::default())
            .unwrap();
        w.write_all(manifest.to_string().as_bytes()).unwrap();
        w.finish().unwrap();
        assert!(
            inspect(&evil, &work)
                .unwrap_err()
                .to_string()
                .contains("unexpected entry")
        );

        // A manifest from a newer format.
        let newer = dir.path().join("newer.edudesk-backup");
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        w.start_file(MANIFEST_ENTRY, SimpleFileOptions::default())
            .unwrap();
        w.write_all(
            manifest
                .to_string()
                .replace("\"formatVersion\":1", "\"formatVersion\":9")
                .as_bytes(),
        )
        .unwrap();
        fs::write(&newer, w.finish().unwrap().into_inner()).unwrap();
        assert!(
            inspect(&newer, &work)
                .unwrap_err()
                .to_string()
                .contains("newer")
        );
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for e in fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(walk(&p));
            } else {
                out.push(p);
            }
        }
        out
    }

    #[test]
    fn entry_names_are_strict() {
        let sha = "a".repeat(64);
        assert_eq!(
            parse_file_entry(&format!("files/aa/{sha}.pdf")),
            Some((sha.clone(), "pdf".into()))
        );
        assert_eq!(
            parse_file_entry(&format!("files/aa/{sha}")),
            Some((sha.clone(), String::new()))
        );
        assert_eq!(parse_file_entry(&format!("files/ab/{sha}.pdf")), None);
        assert_eq!(parse_file_entry(&format!("files/aa/{sha}.PDF")), None);
        assert_eq!(parse_file_entry(&format!("files/aa/../{sha}")), None);
        assert_eq!(parse_file_entry("edudesk.db"), None);
    }
}
