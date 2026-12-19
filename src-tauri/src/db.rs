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
    (
        "0003_trash_search",
        include_str!("../migrations/0003_trash_search.sql"),
    ),
    (
        "0004_calendar",
        include_str!("../migrations/0004_calendar.sql"),
    ),
    (
        "0005_resources",
        include_str!("../migrations/0005_resources.sql"),
    ),
    (
        "0006_workspace",
        include_str!("../migrations/0006_workspace.sql"),
    ),
    ("0007_ai", include_str!("../migrations/0007_ai.sql")),
    (
        "0008_ai_modules",
        include_str!("../migrations/0008_ai_modules.sql"),
    ),
    (
        "0009_students",
        include_str!("../migrations/0009_students.sql"),
    ),
    (
        "0010_assessments",
        include_str!("../migrations/0010_assessments.sql"),
    ),
    (
        "0011_gradebook",
        include_str!("../migrations/0011_gradebook.sql"),
    ),
    (
        "0012_documents",
        include_str!("../migrations/0012_documents.sql"),
    ),
    (
        "0013_planning",
        include_str!("../migrations/0013_planning.sql"),
    ),
    (
        "0014_differentiation_maps",
        include_str!("../migrations/0014_differentiation_maps.sql"),
    ),
    (
        "0015_substitute_portfolio",
        include_str!("../migrations/0015_substitute_portfolio.sql"),
    ),
    (
        "0016_analytics_packages",
        include_str!("../migrations/0016_analytics_packages.sql"),
    ),
    (
        "0017_plugins",
        include_str!("../migrations/0017_plugins.sql"),
    ),
    (
        "0018_community",
        include_str!("../migrations/0018_community.sql"),
    ),
];

/// The first `n` migrations, for tests that start from an older schema.
#[cfg(test)]
pub fn migrations_up_to(n: usize) -> Vec<&'static str> {
    MIGRATIONS[..n].iter().map(|(_, sql)| *sql).collect()
}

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
pub(crate) mod tests {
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

    /// Released migrations never change (docs/03 §3.4, ADR 0017 §3). `migrations/migrations.lock`
    /// holds each one's SHA-256 (line endings ignored); a new migration adds a line, nothing else.
    #[test]
    fn released_migrations_are_unchanged() {
        use sha2::{Digest, Sha256};
        let lock: Vec<(&str, &str)> = include_str!("../migrations/migrations.lock")
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .map(|l| l.split_once(char::is_whitespace).expect("name and SHA-256"))
            .map(|(n, h)| (n, h.trim()))
            .collect();
        for (i, (name, sql)) in MIGRATIONS.iter().enumerate() {
            let hash = crate::archive::hex(&Sha256::digest(sql.replace('\r', "").as_bytes()));
            let Some((locked, want)) = lock.get(i) else {
                panic!("{name} is not in migrations/migrations.lock. Add the line:\n{name} {hash}");
            };
            assert_eq!(
                locked,
                name,
                "migrations.lock line {} is for another migration",
                i + 1
            );
            assert_eq!(
                *want, hash,
                "{name} was changed after it was released. Put it back and add a new migration instead."
            );
        }
        assert_eq!(
            lock.len(),
            MIGRATIONS.len(),
            "migrations.lock lists a migration that no longer exists"
        );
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

    /// A database exactly as an older build (knowing only the first `n` migrations) left it.
    pub(crate) fn database_at_version(path: &Path, n: usize) -> Connection {
        let c = Connection::open(path).unwrap();
        apply_pragmas(&c).unwrap();
        for (_, sql) in &MIGRATIONS[..n] {
            c.execute_batch(sql).unwrap();
        }
        c.pragma_update(None, "user_version", n as i64).unwrap();
        c
    }

    #[test]
    fn older_database_is_backed_up_then_upgraded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        drop(database_at_version(&path, 1));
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
    fn weekly_slots_become_weekly_events_for_their_term() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        {
            let c = database_at_version(&path, 3);
            c.execute_batch(
                "INSERT INTO academic_years (id, name, start_date, end_date) VALUES ('y', '2026', '2026-08-24', '2027-05-14');
                 INSERT INTO terms (id, academic_year_id, name, start_date, end_date) VALUES ('t', 'y', 'Fall', '2026-08-24', '2026-12-23');
                 INSERT INTO courses (id, term_id, code, name) VALUES ('c', 't', 'BIO 201', 'Cell Biology');
                 INSERT INTO schedule_slots (id, course_id, title, kind, weekday, start_time, end_time, room, is_sample) VALUES
                   ('mon', 'c', 'Lecture', 'class', 1, '09:00', '09:50', 'SCI 204', 1),
                   ('fri', 'c', 'Lab', 'lab', 5, '11:00', '12:50', NULL, 0),
                   ('sun', NULL, 'Office hours', 'office-hours', 7, '15:00', '16:00', 'SCI 310', 0);",
            )
            .unwrap();
        }
        let (conn, _) = open(&path, |_, _| Ok(())).unwrap();
        let rows: Vec<(String, String, String, String, String, i64)> = conn
            .prepare("SELECT id, start_date, start_time, rrule, location, is_sample FROM calendar_events ORDER BY start_date")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let week = "FREQ=WEEKLY;UNTIL=20261223";
        assert_eq!(
            rows,
            vec![
                (
                    "mon".into(),
                    "2026-08-24".into(),
                    "09:00".into(),
                    week.into(),
                    "SCI 204".into(),
                    1
                ),
                (
                    "fri".into(),
                    "2026-08-28".into(),
                    "11:00".into(),
                    week.into(),
                    "".into(),
                    0
                ),
                // No course: it runs through the academic years on file.
                (
                    "sun".into(),
                    "2026-08-30".into(),
                    "15:00".into(),
                    "FREQ=WEEKLY;UNTIL=20270514".into(),
                    "SCI 310".into(),
                    0
                ),
            ]
        );
        let gone: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'schedule_slots'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(gone, 0);
    }

    #[test]
    fn every_older_version_upgrades_cleanly() {
        for n in 1..MIGRATIONS.len() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("t.db");
            drop(database_at_version(&path, n));
            let (conn, report) = open(&path, |_, _| Ok(())).unwrap();
            assert_eq!(report.migrated_from, Some(n as i64));
            assert_eq!(user_version(&conn).unwrap(), SCHEMA_VERSION);
            let ok: String = conn
                .query_row("PRAGMA quick_check", [], |r| r.get(0))
                .unwrap();
            assert_eq!(ok, "ok", "upgrade from v{n}");
        }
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
