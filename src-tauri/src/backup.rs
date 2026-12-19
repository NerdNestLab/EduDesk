//! Database snapshots: create, list, rotate, pin, delete, validate and restore.
//!
//! Each backup is `edudesk_<local time>_<kind>.db` (a compacted `VACUUM INTO` copy) plus a JSON
//! sidecar with its checksum and a few counts. The catalog lives in the sidecars, not in the
//! database, because a restore replaces the database.

use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Datelike, Local, Utc};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::db::{self, SCHEMA_VERSION, now};
use crate::error::{AppError, AppResult, invalid};
use crate::repo;

pub const KINDS: [&str; 6] = [
    "auto",
    "on_exit",
    "manual",
    "pre_migration",
    "pre_restore",
    "pre_delete",
];

/// Rotation for automatic backups (manual, pre_* and pinned backups are never rotated away).
const KEEP_LAST: usize = 10;
const KEEP_DAILY: usize = 7;
const KEEP_WEEKLY: usize = 4;
const KEEP_MONTHLY: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    /// File name of the `.db` inside the backups folder (also its id).
    #[serde(default)]
    pub file: String,
    pub kind: String,
    pub created_at: String,
    pub app_version: String,
    pub schema_version: i64,
    pub size_bytes: u64,
    pub sha256: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub courses: i64,
    pub lessons: i64,
}

fn sidecar(path: &Path) -> PathBuf {
    path.with_extension("db.json")
}

fn sha256_file(path: &Path) -> AppResult<String> {
    let mut f = fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Resolve a backup file name to a path, refusing anything outside the backups folder.
pub fn resolve(dir: &Path, file: &str) -> AppResult<PathBuf> {
    let ok = !file.is_empty()
        && file.ends_with(".db")
        && !file.contains(['/', '\\', ':'])
        && !file.starts_with('.');
    if !ok {
        return invalid(format!("not a backup file name: {file}"));
    }
    let p = dir.join(file);
    if !p.exists() {
        return Err(AppError::NotFound(format!("backup {file}")));
    }
    Ok(p)
}

/// Snapshot the live database into the backups folder.
pub fn create(
    conn: &Connection,
    dir: &Path,
    kind: &str,
    note: Option<String>,
) -> AppResult<BackupInfo> {
    if !KINDS.contains(&kind) {
        return invalid(format!("unknown backup kind {kind}"));
    }
    fs::create_dir_all(dir)?;
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    let mut path = dir.join(format!("edudesk_{stamp}_{kind}.db"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("edudesk_{stamp}_{kind}-{n}.db"));
        n += 1;
    }
    let (courses, lessons) = repo::counts(conn)?;
    let schema_version = db::user_version(conn)?;
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
    {
        // A plain rollback-journal file opens cleanly read-only, with no -wal/-shm beside it.
        let b = Connection::open(&path)?;
        b.query_row("PRAGMA journal_mode = DELETE", [], |_| Ok(()))?;
    }
    let info = BackupInfo {
        file: path.file_name().unwrap().to_string_lossy().into_owned(),
        kind: kind.into(),
        created_at: now(),
        app_version: env!("CARGO_PKG_VERSION").into(),
        schema_version,
        size_bytes: fs::metadata(&path)?.len(),
        sha256: sha256_file(&path)?,
        note,
        pinned: false,
        courses,
        lessons,
    };
    write_sidecar(&path, &info)?;
    log::info!("backup created: {} ({} bytes)", info.file, info.size_bytes);
    Ok(info)
}

pub(crate) fn write_sidecar(path: &Path, info: &BackupInfo) -> AppResult<()> {
    fs::write(sidecar(path), serde_json::to_vec_pretty(info)?)?;
    Ok(())
}

/// All backups with a readable sidecar, newest first.
pub fn list(dir: &Path) -> AppResult<Vec<BackupInfo>> {
    let mut out = Vec::new();
    if !dir.exists() {
        return Ok(out);
    }
    for entry in fs::read_dir(dir)? {
        let p = entry?.path();
        if p.extension().and_then(|e| e.to_str()) != Some("db") {
            continue;
        }
        let Ok(raw) = fs::read(sidecar(&p)) else {
            continue;
        };
        let Ok(mut info) = serde_json::from_slice::<BackupInfo>(&raw) else {
            continue;
        };
        info.file = p.file_name().unwrap().to_string_lossy().into_owned();
        out.push(info);
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.file.cmp(&a.file)));
    Ok(out)
}

pub fn set_pinned(dir: &Path, file: &str, pinned: bool) -> AppResult<BackupInfo> {
    let path = resolve(dir, file)?;
    let mut info: BackupInfo = serde_json::from_slice(&fs::read(sidecar(&path))?)?;
    info.file = file.into();
    info.pinned = pinned;
    write_sidecar(&path, &info)?;
    Ok(info)
}

/// Record a backup's new size and checksum after it was changed on purpose (student erasure),
/// so it still passes the check before a restore.
pub fn refresh_checksum(dir: &Path, file: &str) -> AppResult<BackupInfo> {
    let path = resolve(dir, file)?;
    let mut info: BackupInfo = serde_json::from_slice(&fs::read(sidecar(&path))?)?;
    info.file = file.into();
    info.size_bytes = fs::metadata(&path)?.len();
    info.sha256 = sha256_file(&path)?;
    write_sidecar(&path, &info)?;
    Ok(info)
}

pub fn delete(dir: &Path, file: &str) -> AppResult<()> {
    let path = resolve(dir, file)?;
    fs::remove_file(&path)?;
    let _ = fs::remove_file(sidecar(&path));
    Ok(())
}

/// Grandfather-father-son rotation of `auto` and `on_exit` backups. Returns the files removed.
pub fn rotate(dir: &Path) -> AppResult<Vec<String>> {
    let all = list(dir)?;
    let rotating: Vec<&BackupInfo> = all
        .iter()
        .filter(|b| (b.kind == "auto" || b.kind == "on_exit") && !b.pinned)
        .collect();
    let mut keep: HashSet<&str> = rotating
        .iter()
        .take(KEEP_LAST)
        .map(|b| b.file.as_str())
        .collect();
    let local = |b: &BackupInfo| {
        DateTime::parse_from_rfc3339(&b.created_at)
            .map(|d| d.with_timezone(&Local))
            .unwrap_or_else(|_| Local::now())
    };
    let mut bucket = |key: &dyn Fn(&BackupInfo) -> String, limit: usize| {
        let mut seen = Vec::<String>::new();
        for b in &rotating {
            let k = key(b);
            if !seen.contains(&k) {
                if seen.len() == limit {
                    break;
                }
                seen.push(k);
                keep.insert(b.file.as_str()); // newest backup in this period
            }
        }
    };
    bucket(&|b| local(b).format("%Y-%m-%d").to_string(), KEEP_DAILY);
    bucket(
        &|b| {
            let w = local(b).iso_week();
            format!("{}-W{}", w.year(), w.week())
        },
        KEEP_WEEKLY,
    );
    bucket(&|b| local(b).format("%Y-%m").to_string(), KEEP_MONTHLY);

    let mut removed = Vec::new();
    for b in rotating {
        if !keep.contains(b.file.as_str()) {
            delete(dir, &b.file)?;
            removed.push(b.file.clone());
        }
    }
    Ok(removed)
}

/// Check a backup before restoring it: checksum, SQLite integrity and a schema this build can open.
pub fn validate(dir: &Path, file: &str) -> AppResult<BackupInfo> {
    let path = resolve(dir, file)?;
    let info: Option<BackupInfo> = fs::read(sidecar(&path))
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok());
    if let Some(info) = &info
        && sha256_file(&path)? != info.sha256
    {
        return invalid("the backup file does not match its checksum — it may be damaged");
    }
    let conn = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| AppError::Validation(format!("the backup cannot be opened: {e}")))?;
    let check: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| {
            AppError::Validation(format!("the backup is not a valid EduDesk database: {e}"))
        })?;
    if check != "ok" {
        return invalid(format!("the backup failed the integrity check: {check}"));
    }
    let version = db::user_version(&conn)?;
    if version == 0 {
        return invalid("the file is not an EduDesk database");
    }
    if version > SCHEMA_VERSION {
        return Err(AppError::NewerSchema {
            found: version,
            supported: SCHEMA_VERSION,
        });
    }
    let (courses, lessons) = repo::counts(&conn)?;
    let mut info = info.unwrap_or_else(|| BackupInfo {
        file: String::new(),
        kind: "manual".into(),
        created_at: String::new(),
        app_version: String::new(),
        schema_version: version,
        size_bytes: 0,
        sha256: String::new(),
        note: None,
        pinned: false,
        courses,
        lessons,
    });
    info.file = file.into();
    info.schema_version = version;
    info.courses = courses;
    info.lessons = lessons;
    Ok(info)
}

/// Replace the database at `db_path` with the backup `file`.
///
/// `live` is the open connection to `db_path`; it is closed, the backup copied into place and a
/// fresh, migrated connection returned. A `pre_restore` backup is taken first; if anything fails
/// after the old connection is closed, that safety copy is put back. The returned connection is
/// `None` only if even that failed; the database must then be treated as unavailable.
///
/// `live` is `None` when the database could not be opened at all (damaged, or from a newer
/// version); the current file is then kept as a raw copy instead of a checked snapshot.
pub fn restore(
    live: Option<Connection>,
    db_path: &Path,
    dir: &Path,
    file: &str,
) -> (Option<Connection>, AppResult<BackupInfo>) {
    let validated = match validate(dir, file) {
        Ok(v) => v,
        Err(e) => return (live, Err(e)),
    };
    let note = Some(format!("Before restoring {file}"));
    let snapshot = match &live {
        Some(conn) => create(conn, dir, "pre_restore", note.clone()),
        None => Err(AppError::Unavailable("no open database".into())),
    };
    let safety = match snapshot.or_else(|e| {
        log::warn!("could not snapshot the current database ({e}); keeping a raw copy instead");
        raw_copy(db_path, dir, note)
    }) {
        Ok(s) => s,
        Err(e) => return (live, Err(e)),
    };
    drop(live); // closes the database and checkpoints the WAL

    let attempt = put_in_place(&dir.join(file), db_path).and_then(|_| reopen(db_path, dir));
    match attempt {
        Ok(conn) => (Some(conn), Ok(validated)),
        Err(e) => {
            log::error!("restore failed, putting the previous database back: {e}");
            match put_in_place(&dir.join(&safety.file), db_path).and_then(|_| reopen(db_path, dir))
            {
                Ok(conn) => (Some(conn), Err(e)),
                Err(e2) => {
                    log::error!("could not reopen the previous database: {e2}");
                    (
                        None,
                        Err(AppError::Unavailable(format!(
                            "{e}; the safety backup {} is in the backups folder",
                            safety.file
                        ))),
                    )
                }
            }
        }
    }
}

/// Byte-for-byte copy of the database files (used when the database cannot be read normally),
/// so nothing is ever lost by a restore.
fn raw_copy(db_path: &Path, dir: &Path, note: Option<String>) -> AppResult<BackupInfo> {
    fs::create_dir_all(dir)?;
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    let mut path = dir.join(format!("edudesk_{stamp}_pre_restore.db"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("edudesk_{stamp}_pre_restore-{n}.db"));
        n += 1;
    }
    let mut size = 0;
    if db_path.exists() {
        size = fs::copy(db_path, &path)?;
        let wal = db_path.with_extension("db-wal");
        if wal.exists() {
            fs::copy(&wal, path.with_extension("db-wal"))?;
        }
    } else {
        fs::write(&path, [])?;
    }
    let info = BackupInfo {
        file: path.file_name().unwrap().to_string_lossy().into_owned(),
        kind: "pre_restore".into(),
        created_at: now(),
        app_version: env!("CARGO_PKG_VERSION").into(),
        schema_version: 0,
        size_bytes: size,
        sha256: sha256_file(&path)?,
        note: note.map(|n| format!("{n} (unchecked copy of the files as they were)")),
        pinned: true, // never rotated away
        courses: 0,
        lessons: 0,
    };
    write_sidecar(&path, &info)?;
    Ok(info)
}

/// `quick_check` of the open database; `Some(problem)` when it is damaged.
pub fn integrity_problem(conn: &Connection) -> Option<String> {
    match conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0)) {
        Ok(s) if s == "ok" => None,
        Ok(s) => Some(s),
        Err(e) => Some(e.to_string()),
    }
}

fn put_in_place(src: &Path, db_path: &Path) -> AppResult<()> {
    let tmp = db_path.with_extension("db.restoring");
    fs::copy(src, &tmp)?;
    for ext in ["db-wal", "db-shm"] {
        let side = db_path.with_extension(ext);
        if side.exists() {
            fs::remove_file(side)?;
        }
    }
    fs::rename(&tmp, db_path)?; // atomic replace on the same volume
    Ok(())
}

fn reopen(db_path: &Path, dir: &Path) -> AppResult<Connection> {
    let (conn, _) = db::open(db_path, |c, v| {
        create(
            c,
            dir,
            "pre_migration",
            Some(format!("Before upgrading from schema v{v}")),
        )
        .map(|_| ())
    })?;
    Ok(conn)
}

/// Newest backup time of any kind.
pub fn last_backup_at(dir: &Path) -> Option<DateTime<Utc>> {
    list(dir)
        .ok()?
        .first()
        .and_then(|b| DateTime::parse_from_rfc3339(&b.created_at).ok())
        .map(|d| d.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Op;
    use crate::repo::tests::{open_temp, sample};

    fn setup() -> (tempfile::TempDir, Connection, PathBuf, PathBuf) {
        let (dir, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        let db_path = dir.path().join("t.db");
        let backups = dir.path().join("backups");
        (dir, conn, db_path, backups)
    }

    #[test]
    fn backup_restore_round_trip() {
        let (_d, mut conn, db_path, backups) = setup();
        let before = repo::load_data(&conn).unwrap();
        let b = create(&conn, &backups, "manual", Some("test".into())).unwrap();
        assert_eq!((b.courses, b.lessons), (2, 2));
        assert_eq!(list(&backups).unwrap()[0], b);

        // mutate after the backup
        let mut c = before.courses[0].clone();
        c.name = "Changed".into();
        repo::apply_ops(&mut conn, &[Op::UpsertCourse { course: c }]).unwrap();
        repo::remove_sample(&mut conn).unwrap();

        let (conn, res) = restore(Some(conn), &db_path, &backups, &b.file);
        res.unwrap();
        let conn = conn.unwrap();
        assert_eq!(repo::load_data(&conn).unwrap(), before);
        // a safety copy of the replaced state was kept
        assert!(
            list(&backups)
                .unwrap()
                .iter()
                .any(|x| x.kind == "pre_restore")
        );
        let ok: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
    }

    #[test]
    fn corrupted_backup_is_rejected_and_nothing_changes() {
        let (_d, conn, db_path, backups) = setup();
        let b = create(&conn, &backups, "manual", None).unwrap();
        let p = backups.join(&b.file);
        let mut bytes = fs::read(&p).unwrap();
        let mid = bytes.len() / 2;
        bytes[mid..mid + 64].fill(0xAB);
        fs::write(&p, bytes).unwrap();

        let before = repo::load_data(&conn).unwrap();
        let (conn, res) = restore(Some(conn), &db_path, &backups, &b.file);
        assert!(res.is_err());
        let conn = conn.unwrap();
        assert_eq!(repo::load_data(&conn).unwrap(), before);
        assert!(
            !list(&backups)
                .unwrap()
                .iter()
                .any(|x| x.kind == "pre_restore"),
            "no safety copy needed when validation fails"
        );
    }

    #[test]
    fn restore_replaces_a_damaged_database_and_keeps_a_raw_copy() {
        let (_d, conn, db_path, backups) = setup();
        let good = create(&conn, &backups, "manual", None).unwrap();
        let expected = repo::load_data(&conn).unwrap();
        drop(conn);
        // Damage the live file beyond opening.
        for ext in ["db-wal", "db-shm"] {
            let _ = fs::remove_file(db_path.with_extension(ext));
        }
        fs::write(
            &db_path,
            b"this is not a database at all, just garbage bytes................",
        )
        .unwrap();
        assert!(db::open(&db_path, |_, _| Ok(())).is_err());

        let (conn, res) = restore(None, &db_path, &backups, &good.file);
        res.unwrap();
        assert_eq!(repo::load_data(&conn.unwrap()).unwrap(), expected);
        let raw = list(&backups)
            .unwrap()
            .into_iter()
            .find(|b| b.kind == "pre_restore")
            .unwrap();
        assert!(raw.pinned);
        assert!(
            fs::read(backups.join(&raw.file))
                .unwrap()
                .starts_with(b"this is not a database")
        );
    }

    #[test]
    fn integrity_check_flags_damage() {
        let (_d, conn, _db, _b) = setup();
        assert_eq!(integrity_problem(&conn), None);
    }

    #[test]
    fn file_names_outside_the_folder_are_refused() {
        let (_d, _conn, _db, backups) = setup();
        fs::create_dir_all(&backups).unwrap();
        for bad in ["../t.db", "..\\t.db", "C:t.db", "", "x.txt"] {
            assert!(resolve(&backups, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn rotation_keeps_recent_and_pinned_backups() {
        let (_d, conn, _db, backups) = setup();
        let first = create(&conn, &backups, "auto", None).unwrap();
        set_pinned(&backups, &first.file, true).unwrap();
        let manual = create(&conn, &backups, "manual", None).unwrap();
        for _ in 0..13 {
            create(&conn, &backups, "auto", None).unwrap();
        }
        rotate(&backups).unwrap();
        let left = list(&backups).unwrap();
        let autos = left
            .iter()
            .filter(|b| b.kind == "auto" && !b.pinned)
            .count();
        assert_eq!(
            autos, KEEP_LAST,
            "same day: only the last {KEEP_LAST} plus period keepers (all today)"
        );
        assert!(left.iter().any(|b| b.file == first.file), "pinned kept");
        assert!(left.iter().any(|b| b.file == manual.file), "manual kept");
    }
}
