//! Resource library files: a content-addressed store under `<data>/files/`, imports that run
//! in the background, text extraction for search, and opening a stored file.
//!
//! A file is stored once per content (sha256) as `files/ab/abcdef….ext`. The store is never
//! changed in place: opening a file hands the default app a read-only copy in `cache/open/`.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::extract::{self, Extracted};
use crate::models::{BlobInfo, Resource};
use crate::repo;
use crate::search;
use crate::state::AppState;

/// Largest file accepted into the library.
pub const MAX_FILE_BYTES: u64 = 1024 * 1024 * 1024;
/// Most files one import may add (a folder of folders can be large).
pub const MAX_FILES_PER_IMPORT: usize = 5000;

pub fn files_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("files")
}

pub fn blob_path(files_dir: &Path, sha: &str, ext: &str) -> PathBuf {
    let name = if ext.is_empty() {
        sha.to_string()
    } else {
        format!("{sha}.{ext}")
    };
    files_dir.join(&sha[..2]).join(name)
}

/// Lower-case extension, letters and digits only (at most 10).
pub fn ext_of(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .filter(|e| e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_default()
}

pub fn kind_for(ext: &str) -> &'static str {
    match ext {
        "pdf" | "doc" | "docx" | "odt" | "rtf" | "txt" | "md" | "markdown" | "tex" | "pages"
        | "epub" => "document",
        "ppt" | "pptx" | "odp" | "key" => "slides",
        "xls" | "xlsx" | "ods" | "csv" | "tsv" | "numbers" => "spreadsheet",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "tif" | "tiff" | "heic" => {
            "image"
        }
        "mp3" | "wav" | "m4a" | "ogg" | "flac" | "aac" => "audio",
        "mp4" | "mov" | "webm" | "mkv" | "avi" | "m4v" => "video",
        "html" | "htm" => "webpage",
        _ => "other",
    }
}

pub fn mime_for(ext: &str) -> &'static str {
    match ext {
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "odt" => "application/vnd.oasis.opendocument.text",
        "odp" => "application/vnd.oasis.opendocument.presentation",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "rtf" => "application/rtf",
        "txt" | "tex" => "text/plain",
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "html" | "htm" => "text/html",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "epub" => "application/epub+zip",
        _ => "application/octet-stream",
    }
}

/// "chapter_3-cell membranes (final)" → "chapter 3-cell membranes (final)"
pub fn title_from_name(path: &Path) -> String {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let t = stem
        .replace('_', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if t.is_empty() {
        "Untitled file".into()
    } else {
        t
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    #[serde(default)]
    pub course_id: Option<String>,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub done: usize,
    pub total: usize,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Duplicate {
    pub name: String,
    pub resource_id: String,
    pub title: String,
    pub in_trash: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Failed {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub added: Vec<Resource>,
    pub duplicates: Vec<Duplicate>,
    pub failed: Vec<Failed>,
    pub cancelled: bool,
    /// Files found but not imported because of the per-import limit.
    pub over_limit: usize,
}

fn display_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.display().to_string())
}

/// Expand picked files and folders into files (folders recursively; hidden files, system
/// files and links skipped). Returns the files and how many more were left out by the limit.
pub fn collect_files(picked: &[PathBuf]) -> (Vec<PathBuf>, usize) {
    fn hidden(p: &Path) -> bool {
        let n = display_name(p);
        n.starts_with('.')
            || n.starts_with("~$")
            || n.eq_ignore_ascii_case("desktop.ini")
            || n.eq_ignore_ascii_case("thumbs.db")
    }
    let mut files = Vec::new();
    let mut extra = 0usize;
    // What the teacher picked is always taken; hidden things inside folders are skipped.
    let mut stack: Vec<(PathBuf, bool)> = picked.iter().rev().map(|p| (p.clone(), true)).collect();
    while let Some((p, picked_itself)) = stack.pop() {
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.file_type().is_symlink() || (!picked_itself && hidden(&p)) {
            continue;
        }
        if meta.is_dir() {
            let Ok(entries) = std::fs::read_dir(&p) else {
                continue;
            };
            let mut children: Vec<PathBuf> =
                entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
            children.sort();
            stack.extend(children.into_iter().rev().map(|c| (c, false)));
        } else if meta.is_file() {
            if files.len() < MAX_FILES_PER_IMPORT {
                files.push(p);
            } else {
                extra += 1;
            }
        }
    }
    (files, extra)
}

/// Copy a file into the store while hashing it (one read). Returns (sha256, size, ext).
/// An identical file already in the store is kept; a stored copy that went missing is replaced.
pub fn store_file(files_dir: &Path, src: &Path) -> std::io::Result<(String, u64, String)> {
    let incoming = files_dir.join(".incoming");
    std::fs::create_dir_all(&incoming)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = incoming.join(format!("{}-{nanos}", std::process::id()));
    let result = (|| {
        let mut input = std::fs::File::open(src)?;
        let mut out = std::fs::File::create(&tmp)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 1 << 20];
        let mut size = 0u64;
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n])?;
            size += n as u64;
        }
        out.sync_all()?;
        drop(out);
        let sha: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let ext = ext_of(src);
        let dest = blob_path(files_dir, &sha, &ext);
        if dest.exists() {
            std::fs::remove_file(&tmp)?;
        } else {
            std::fs::create_dir_all(dest.parent().expect("blob parent"))?;
            std::fs::rename(&tmp, &dest)?;
        }
        Ok((sha, size, ext))
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

fn new_resource_id(sha: &str, n: usize) -> String {
    let millis = chrono::Utc::now().timestamp_millis().max(0) as u64;
    format!("res_{millis:x}{n:x}{}", &sha[..10])
}

/// Add one stored file as a resource, unless a resource (live or in the Trash) already holds it.
fn add_blob_resource(
    conn: &mut Connection,
    (sha, size, ext): &(String, u64, String),
    src: &Path,
    opts: &ImportOptions,
    n: usize,
) -> AppResult<Result<String, Duplicate>> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let existing: Option<(String, String, bool)> = tx
        .query_row(
            "SELECT id, title, deleted_at IS NOT NULL FROM resources WHERE blob_sha256 = ?1
             ORDER BY deleted_at IS NOT NULL, created_at LIMIT 1",
            [sha],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((resource_id, title, in_trash)) = existing {
        return Ok(Err(Duplicate {
            name: display_name(src),
            resource_id,
            title,
            in_trash,
        }));
    }
    let status = if extract::has_extractor(ext) {
        "pending"
    } else {
        "none"
    };
    tx.execute(
        "INSERT INTO file_blobs (sha256, size_bytes, ext, mime, text_status) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(sha256) DO NOTHING",
        params![sha, *size as i64, ext, mime_for(ext), status],
    )?;
    let id = new_resource_id(sha, n);
    let resource = Resource {
        id: id.clone(),
        title: title_from_name(src),
        kind: kind_for(ext).into(),
        course_id: opts.course_id.clone(),
        blob: Some(BlobInfo {
            sha256: sha.clone(),
            size_bytes: *size as i64,
            ext: ext.clone(),
            mime: String::new(),
            text_status: String::new(),
        }),
        original_name: Some(display_name(src)),
        url: None,
        doi: None,
        citation: None,
        notes: String::new(),
        tags: opts.tags.clone(),
        collection_ids: opts.collection_id.iter().cloned().collect(),
        created_at: String::new(),
        updated_at: String::new(),
    };
    repo::upsert_resource(&tx, &resource)?;
    search::reindex(&tx, search::Kind::Resource, &id)?;
    tx.commit()?;
    Ok(Ok(id))
}

/// Import files one by one. The database is locked only while each file's row is written, so
/// the app stays usable; `progress` is called before each file and `cancel` is checked between files.
pub fn import_files(
    st: &AppState,
    files: &[PathBuf],
    opts: &ImportOptions,
    progress: impl Fn(ImportProgress),
    cancel: &AtomicBool,
) -> AppResult<ImportReport> {
    if let Some(c) = &opts.course_id
        && !st.with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1)",
                [c],
                |r| r.get::<_, bool>(0),
            )?)
        })?
    {
        return crate::error::invalid("That course no longer exists.");
    }
    let dir = files_dir(&st.paths.data_dir);
    let mut report = ImportReport::default();
    let mut added_ids = Vec::new();
    for (i, path) in files.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            report.cancelled = true;
            break;
        }
        progress(ImportProgress {
            done: i,
            total: files.len(),
            name: display_name(path),
        });
        let fail = |reason: String| Failed {
            name: display_name(path),
            reason,
        };
        match std::fs::metadata(path) {
            Ok(m) if m.len() > MAX_FILE_BYTES => {
                report.failed.push(fail("larger than 1 GB".into()));
                continue;
            }
            Err(e) => {
                report.failed.push(fail(format!("could not be read ({e})")));
                continue;
            }
            _ => {}
        }
        let stored = match store_file(&dir, path) {
            Ok(s) => s,
            Err(e) => {
                report
                    .failed
                    .push(fail(format!("could not be copied ({e})")));
                continue;
            }
        };
        match st.with_write(|c| add_blob_resource(c, &stored, path, opts, i))? {
            Ok(id) => added_ids.push(id),
            Err(dup) => report.duplicates.push(dup),
        }
    }
    progress(ImportProgress {
        done: files.len(),
        total: files.len(),
        name: String::new(),
    });
    if !added_ids.is_empty() {
        let all = st.with_conn(|c| repo::load_resources(c))?;
        let wanted: std::collections::HashSet<&String> = added_ids.iter().collect();
        report.added = all.into_iter().filter(|r| wanted.contains(&r.id)).collect();
    }
    Ok(report)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextIndexed {
    pub sha256: String,
    pub status: String,
}

/// Extract text for every stored file still `pending`, one at a time, without holding the
/// database lock while reading the file. Returns when nothing is left (or saving is refused).
pub fn index_pending_text(st: &AppState, on_done: impl Fn(TextIndexed)) {
    let dir = files_dir(&st.paths.data_dir);
    loop {
        let next: AppResult<Option<(String, String)>> = st.with_conn(|c| {
            Ok(c.query_row(
                "SELECT sha256, ext FROM file_blobs WHERE text_status = 'pending' ORDER BY created_at LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
        });
        let Ok(Some((sha, ext))) = next else { return };
        let (status, text) = match extract::extract(&blob_path(&dir, &sha, &ext), &ext) {
            Ok(Extracted::Text(t)) if !t.trim().is_empty() => ("done", Some(t)),
            Ok(_) => ("none", None),
            Err(e) => {
                log::info!("no text from a stored {ext} file: {e}");
                ("failed", None)
            }
        };
        let saved = st.with_write(|c| {
            let tx = c.transaction()?;
            tx.execute(
                "UPDATE file_blobs SET text_status = ?2, text_content = ?3 WHERE sha256 = ?1",
                params![sha, status, text],
            )?;
            let ids: Vec<String> = tx
                .prepare("SELECT id FROM resources WHERE blob_sha256 = ?1")?
                .query_map([&sha], |r| r.get(0))?
                .collect::<Result<_, _>>()?;
            for id in ids {
                search::reindex(&tx, search::Kind::Resource, &id)?;
            }
            tx.commit()?;
            Ok(())
        });
        if saved.is_err() {
            return;
        }
        on_done(TextIndexed {
            sha256: sha,
            status: status.into(),
        });
    }
}

/// Delete stored files no resource uses any more (after permanent deletes). Returns how many.
pub fn remove_unused_files(conn: &Connection, data_dir: &Path) -> AppResult<usize> {
    let unused: Vec<(String, String)> = conn
        .prepare(
            "SELECT sha256, ext FROM file_blobs
             WHERE sha256 NOT IN (SELECT blob_sha256 FROM resources WHERE blob_sha256 IS NOT NULL)
               AND sha256 NOT IN (SELECT sha256 FROM document_media)
               AND sha256 NOT IN (SELECT source_sha256 FROM documents WHERE source_sha256 IS NOT NULL)",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let dir = files_dir(data_dir);
    for (sha, ext) in &unused {
        conn.execute("DELETE FROM file_blobs WHERE sha256 = ?1", [sha])?;
        let path = blob_path(&dir, sha, ext);
        if let Err(e) = std::fs::remove_file(&path)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            log::warn!("could not remove an unused stored file: {e}");
        }
    }
    Ok(unused.len())
}

/// The stored file of a live resource: (path, name to show it under).
pub fn resource_file(conn: &Connection, data_dir: &Path, id: &str) -> AppResult<(PathBuf, String)> {
    let row: Option<(String, String, Option<String>, String)> = conn
        .query_row(
            "SELECT b.sha256, b.ext, r.original_name, r.title FROM resources r
             JOIN file_blobs b ON b.sha256 = r.blob_sha256 WHERE r.id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((sha, ext, original, title)) = row else {
        return Err(AppError::NotFound(
            "this resource has no stored file".into(),
        ));
    };
    let path = blob_path(&files_dir(data_dir), &sha, &ext);
    if !path.exists() {
        return Err(AppError::NotFound(
            "the stored copy of this file is missing. Add the file again to restore it.".into(),
        ));
    }
    let name = original.unwrap_or_else(|| {
        if ext.is_empty() {
            title
        } else {
            format!("{title}.{ext}")
        }
    });
    Ok((path, name))
}

/// A read-only copy, under its own name, for the default app to open. The store is never
/// handed out, so an edit in Word or PowerPoint cannot change what the library holds.
pub fn open_copy(data_dir: &Path, path: &Path, name: &str) -> std::io::Result<PathBuf> {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let sha = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let dir = data_dir
        .join("cache")
        .join("open")
        .join(&sha[..sha.len().min(12)]);
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(safe.trim());
    let same = std::fs::metadata(&dest).ok().map(|m| m.len())
        == std::fs::metadata(path).ok().map(|m| m.len());
    if !same {
        if dest.exists() {
            let mut perms = std::fs::metadata(&dest)?.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            std::fs::set_permissions(&dest, perms)?;
        }
        std::fs::copy(path, &dest)?;
        let mut perms = std::fs::metadata(&dest)?.permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&dest, perms)?;
    }
    Ok(dest)
}

/// The start of a resource's extracted text, for the preview pane.
pub fn text_preview(conn: &Connection, id: &str, max_chars: usize) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT substr(b.text_content, 1, ?2) FROM resources r JOIN file_blobs b ON b.sha256 = r.blob_sha256
             WHERE r.id = ?1",
            params![id, max_chars as i64],
            |r| r.get(0),
        )
        .optional()?
        .flatten())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo::tests::{open_temp, sample};
    use crate::state::Paths;

    fn state(dir: &Path) -> AppState {
        let (_d, conn) = open_temp();
        std::mem::forget(_d);
        AppState::new(
            Paths {
                data_dir: dir.to_path_buf(),
                db_path: dir.join("edudesk.db"),
                backups_dir: dir.join("backups"),
                logs_dir: dir.join("logs"),
            },
            Ok(conn),
            Default::default(),
        )
    }

    #[test]
    fn folders_import_with_duplicates_and_text() {
        let data = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let st = state(data.path());
        st.with_write(|c| repo::import(c, &sample(), false).map(|_| ()))
            .unwrap();
        std::fs::create_dir_all(src.path().join("week 1/.git")).unwrap();
        std::fs::write(
            src.path().join("week 1/cell_membranes notes.txt"),
            "Fluid mosaic model of membranes",
        )
        .unwrap();
        std::fs::write(
            src.path().join("week 1/copy.txt"),
            "Fluid mosaic model of membranes",
        )
        .unwrap();
        std::fs::write(src.path().join("week 1/.git/config"), "hidden").unwrap();
        std::fs::write(src.path().join("diagram.PNG"), [0x89, b'P', b'N', b'G']).unwrap();

        let (files, extra) = collect_files(&[src.path().to_path_buf()]);
        assert_eq!(files.len(), 3, "hidden folders are skipped");
        assert_eq!(extra, 0);
        let opts = ImportOptions {
            course_id: Some("c1".into()),
            collection_id: Some("col1".into()),
            tags: vec!["week 1".into()],
        };
        let seen = std::sync::Mutex::new(0);
        let report = import_files(
            &st,
            &files,
            &opts,
            |_| *seen.lock().unwrap() += 1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(report.added.len(), 2);
        assert_eq!(
            report.duplicates.len(),
            1,
            "identical content is stored once"
        );
        assert_eq!(*seen.lock().unwrap(), 4);
        let img = report.added.iter().find(|r| r.kind == "image").unwrap();
        assert_eq!(img.title, "diagram");
        assert_eq!(img.blob.as_ref().unwrap().ext, "png");
        assert_eq!(img.blob.as_ref().unwrap().text_status, "none");
        let doc = report.added.iter().find(|r| r.kind == "document").unwrap();
        assert_eq!(doc.title, "cell membranes notes");
        assert_eq!(doc.tags, vec!["week 1"]);
        assert_eq!(doc.collection_ids, vec!["col1"]);
        let sha = &doc.blob.as_ref().unwrap().sha256;
        assert!(blob_path(&files_dir(data.path()), sha, "txt").exists());

        // Text is extracted in the background and becomes searchable.
        let done = std::sync::Mutex::new(Vec::new());
        index_pending_text(&st, |t| done.lock().unwrap().push(t.status));
        assert_eq!(*done.lock().unwrap(), vec!["done"]);
        let hits = st.with_conn(|c| search::search(c, "mosaic", 5)).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, doc.id);
        let preview = st.with_conn(|c| text_preview(c, &doc.id, 5)).unwrap();
        assert_eq!(preview.as_deref(), Some("Fluid"));

        // Importing again adds nothing; a cancelled import stops before the next file.
        let again = import_files(&st, &files, &opts, |_| {}, &AtomicBool::new(false)).unwrap();
        assert_eq!((again.added.len(), again.duplicates.len()), (0, 3));
        let stopped = import_files(&st, &files, &opts, |_| {}, &AtomicBool::new(true)).unwrap();
        assert!(stopped.cancelled);

        // Permanently deleting the resource removes its stored file.
        st.with_write(|c| {
            crate::trash::move_to_trash(c, crate::trash::Kind::Resource, &doc.id)?;
            crate::trash::delete_forever(c, crate::trash::Kind::Resource, &doc.id)?;
            Ok(())
        })
        .unwrap();
        assert_eq!(
            st.with_conn(|c| remove_unused_files(c, data.path()))
                .unwrap(),
            1
        );
        assert!(!blob_path(&files_dir(data.path()), sha, "txt").exists());
        assert!(
            blob_path(
                &files_dir(data.path()),
                &img.blob.as_ref().unwrap().sha256,
                "png"
            )
            .exists()
        );
    }

    #[test]
    fn opened_files_are_read_only_copies() {
        let data = tempfile::tempdir().unwrap();
        let src = data.path().join("in.txt");
        std::fs::write(&src, "x").unwrap();
        let (sha, _, ext) = store_file(&files_dir(data.path()), &src).unwrap();
        let stored = blob_path(&files_dir(data.path()), &sha, &ext);
        let copy = open_copy(data.path(), &stored, "Week 1: notes?.txt").unwrap();
        assert_eq!(copy.file_name().unwrap(), "Week 1_ notes_.txt");
        assert!(std::fs::metadata(&copy).unwrap().permissions().readonly());
        assert_ne!(copy, stored);
        // Opening again reuses the copy.
        assert_eq!(
            open_copy(data.path(), &stored, "Week 1: notes?.txt").unwrap(),
            copy
        );
    }

    #[test]
    fn names_and_kinds() {
        assert_eq!(ext_of(Path::new("a/b/Lecture.PPTX")), "pptx");
        assert_eq!(ext_of(Path::new("noext")), "");
        assert_eq!(kind_for("pptx"), "slides");
        assert_eq!(kind_for("weird"), "other");
        assert_eq!(title_from_name(Path::new("x/__.txt")), "Untitled file");
    }
}
