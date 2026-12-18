//! Opening the SQLite database and running schema migrations.

use std::path::Path;

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

/// Embedded, forward-only migrations. Index + 1 = the `user_version` after applying it.
/// Released files are immutable; add a new entry for every schema change.
const MIGRATIONS: &[(&str, &str)] = &[
    (
        "0001_foundation",
        include_str!("../migrations/0001_foundation.sql"),
    ),
    ("0002_drafts", include_str!("../migrations/0002_drafts.sql")),
];

/// Schema version this build understands.
pub const SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

/// Current UTC time as ISO-8601 with milliseconds, matching the SQL defaults.
pub fn now() -> String {
    chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

pub fn apply_pragmas(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;
         PRAGMA temp_store = MEMORY;",
    )?;
    Ok(())
}

pub fn user_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

/// What happened while opening, for logging and the UI.
#[derive(Debug, Default)]
pub struct OpenReport {
    pub created: bool,
    pub migrated_from: Option<i64>,
}

/// Open (or create) the database at `path` and bring its schema up to date.
///
/// `before_migrate` is called with the open connection and the old version when an existing
/// database needs migrating, so the caller can take a pre-migration backup first.
pub fn open(
    path: &Path,
    before_migrate: impl FnOnce(&Connection, i64) -> AppResult<()>,
) -> AppResult<(Connection, OpenReport)> {
    let existed = path.exists();
    let conn = Connection::open(path)?;
    // Check the version before any pragma that could write to the file.
    let version = user_version(&conn)?;
    if version > SCHEMA_VERSION {
        return Err(AppError::NewerSchema {
            found: version,
            supported: SCHEMA_VERSION,
        });
    }
    apply_pragmas(&conn)?;
    let mut report = OpenReport {
        created: !existed || version == 0,
        migrated_from: None,
    };
    if version < SCHEMA_VERSION {
        if version > 0 {
            before_migrate(&conn, version)?;
            report.migrated_from = Some(version);
        }
        migrate(&conn, version)?;
    }
    Ok((conn, report))
}

/// Apply every migration after `from` in a single transaction, then verify foreign keys.
fn migrate(conn: &Connection, from: i64) -> AppResult<()> {
    conn.execute_batch("BEGIN IMMEDIATE")?;
    let result = (|| -> AppResult<()> {
        for (i, (name, sql)) in MIGRATIONS.iter().enumerate() {
            let target = i as i64 + 1;
            if target <= from {
                continue;
            }
            log::info!("applying migration {name}");
            conn.execute_batch(sql)?;
            conn.pragma_update(None, "user_version", target)?;
        }
        let violations: i64 =
            conn.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })?;
        if violations > 0 {
            return Err(AppError::Validation(format!(
                "migration left {violations} foreign-key violations"
            )));
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            conn.execute_batch("COMMIT")?;
            Ok(())
        }
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_database_migrates_to_latest() {
        let dir = tempfile::tempdir().unwrap();
        let (conn, report) = open(&dir.path().join("t.db"), |_, _| Ok(())).unwrap();
        assert!(report.created);
        assert_eq!(user_version(&conn).unwrap(), SCHEMA_VERSION);
        let fk: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);
        let ok: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
    }

    #[test]
    fn reopening_does_not_migrate_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        drop(open(&path, |_, _| Ok(())).unwrap());
        let (_, report) = open(&path, |_, _| panic!("no migration expected")).unwrap();
        assert!(!report.created);
        assert_eq!(report.migrated_from, None);
    }

    #[test]
    fn older_database_is_backed_up_then_upgraded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        {
            let (c, _) = open(&path, |_, _| Ok(())).unwrap();
            // Pretend this file was made by a build that only knew migration 1.
            c.execute_batch("DROP TABLE drafts; PRAGMA user_version = 1;")
                .unwrap();
        }
        let mut seen = None;
        let (conn, report) = open(&path, |_, v| {
            seen = Some(v);
            Ok(())
        })
        .unwrap();
        assert_eq!((seen, report.migrated_from), (Some(1), Some(1)));
        assert_eq!(user_version(&conn).unwrap(), SCHEMA_VERSION);
        let drafts: i64 = conn
            .query_row("SELECT count(*) FROM drafts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(drafts, 0);
    }

    #[test]
    fn newer_schema_is_refused_without_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        {
            let c = Connection::open(&path).unwrap();
            c.pragma_update(None, "user_version", SCHEMA_VERSION + 5)
                .unwrap();
        }
        match open(&path, |_, _| Ok(())) {
            Err(AppError::NewerSchema { found, .. }) => assert_eq!(found, SCHEMA_VERSION + 5),
            other => panic!("expected NewerSchema, got {:?}", other.map(|_| ())),
        }
    }
}
