use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::models::Health;

pub struct Paths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
}

/// Shared application state. A single connection serialises all database access, which is
/// plenty for one teacher's workspace and keeps writes strictly ordered.
pub struct AppState {
    pub paths: Paths,
    conn: Mutex<Option<Connection>>,
    open_error: Mutex<Option<AppError>>,
    health: Mutex<Health>,
    /// Set to stop a running library import between two files.
    pub import_cancel: AtomicBool,
    /// True while an import runs (one at a time).
    pub importing: AtomicBool,
    /// True while the background text extractor runs.
    pub indexing: AtomicBool,
    /// Files saved by exports in this run: the only outside files the window may ask to open.
    pub exported: Mutex<Vec<std::path::PathBuf>>,
    /// The backup archive last checked in the restore dialog: the only one that may be restored.
    pub inspected_archive: Mutex<Option<std::path::PathBuf>>,
    /// The course package checked by `packages_inspect`, imported by `packages_import`.
    pub inspected_package: Mutex<Option<std::path::PathBuf>>,
    /// The plugin checked by `plugins_inspect`: (path, "file" or "folder", digest of its files).
    pub inspected_plugin: Mutex<Option<(std::path::PathBuf, String, String)>>,
    /// The library checked by `community_check`, added by `community_add`.
    pub inspected_library: Mutex<Option<crate::community::Fetched>>,
    /// Student records are refused while this is set (privacy lock, see students/lock.rs).
    pub locked: AtomicBool,
    /// Wrong passphrases in a row, to slow down guessing.
    pub unlock_failures: std::sync::atomic::AtomicU32,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl AppState {
    pub fn new(paths: Paths, opened: AppResult<Connection>, health: Health) -> Self {
        let (conn, err) = match opened {
            Ok(c) => (Some(c), None),
            Err(e) => (None, Some(e)),
        };
        Self {
            paths,
            conn: Mutex::new(conn),
            open_error: Mutex::new(err),
            health: Mutex::new(health),
            import_cancel: AtomicBool::new(false),
            importing: AtomicBool::new(false),
            indexing: AtomicBool::new(false),
            exported: Mutex::new(Vec::new()),
            inspected_archive: Mutex::new(None),
            inspected_package: Mutex::new(None),
            inspected_plugin: Mutex::new(None),
            inspected_library: Mutex::new(None),
            locked: AtomicBool::new(false),
            unlock_failures: std::sync::atomic::AtomicU32::new(0),
        }
    }

    pub fn health(&self) -> Health {
        lock(&self.health).clone()
    }

    fn unavailable(&self) -> AppError {
        match &*lock(&self.open_error) {
            Some(AppError::NewerSchema { found, supported }) => AppError::NewerSchema {
                found: *found,
                supported: *supported,
            },
            Some(e) => AppError::Unavailable(e.to_string()),
            None => AppError::Unavailable("the database is closed".into()),
        }
    }

    /// Run `f` with the open connection (reading, backups).
    pub fn with_conn<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut guard = lock(&self.conn);
        match guard.as_mut() {
            Some(c) => f(c),
            None => Err(self.unavailable()),
        }
    }

    /// Like `with_conn`, but refused while the database is read-only (failed integrity check).
    pub fn with_write<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        if let Some(reason) = &lock(&self.health).read_only_reason {
            return Err(AppError::ReadOnly(reason.clone()));
        }
        self.with_conn(f)
    }

    /// Take the connection (if any) out for a restore and put back whatever `f` returns.
    /// A successful restore clears the start-up error and read-only state.
    pub fn replace_conn<T>(
        &self,
        f: impl FnOnce(Option<Connection>) -> (Option<Connection>, AppResult<T>),
    ) -> AppResult<T> {
        let mut guard = lock(&self.conn);
        let (next, result) = f(guard.take());
        match (&next, &result) {
            (Some(_), Ok(_)) => {
                *lock(&self.open_error) = None;
                lock(&self.health).read_only_reason = None;
            }
            (None, Err(e)) => *lock(&self.open_error) = Some(AppError::Unavailable(e.to_string())),
            _ => {}
        }
        *guard = next;
        result
    }
}
